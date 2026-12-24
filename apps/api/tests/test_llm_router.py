from unittest.mock import AsyncMock, patch
import httpx
import pytest
from fastapi.testclient import TestClient
from openai import APIConnectionError
from app.auth import get_current_user_id, get_supabase_admin
from app.config import Settings, get_settings
from app.main import app
from app.models import ExtractedMedia, NormalizedSocialItem
from app.services.llm_router import LLMRouter, check_local_llm_health, normalize_provider
from app.services.orchestrator import _describe_media


def _fake_chat_response(content: str):
    class Msg:
        def __init__(self, text: str):
            self.content = text

    class Choice:
        def __init__(self, text: str):
            self.message = Msg(text)

    class Resp:
        def __init__(self, text: str):
            self.choices = [Choice(text)]

    return Resp(content)


def test_normalize_provider():
    assert normalize_provider("local") == "local"
    assert normalize_provider("AUTO") == "auto"
    assert normalize_provider("openrouter") == "openrouter"
    assert normalize_provider("unknown", default="openrouter") == "openrouter"
    assert normalize_provider(None, default="local") == "local"


def test_router_provider_targets_and_capabilities():
    local_router = LLMRouter(
        Settings(
            _env_file=None,
            llm_provider="local",
            local_llm_base_url="http://127.0.0.1:8081/v1",
            local_llm_model="qwen2.5-1.5b-instruct",
            openrouter_api_key="",
        )
    )
    assert local_router.active_provider == "local"
    assert local_router.is_local_only is True
    assert local_router.supports_vision is False
    assert str(local_router.client.base_url).startswith("http://127.0.0.1:8081/v1")
    assert local_router.model_for("draft") == "qwen2.5-1.5b-instruct"

    or_override = LLMRouter(
        Settings(
            _env_file=None,
            llm_provider="local",
            openrouter_api_key="or-key",
        ),
        provider_override="openrouter",
    )
    assert or_override.active_provider == "openrouter"
    assert or_override.is_local_only is False
    assert or_override.supports_vision is True
    assert str(or_override.client.base_url).startswith("https://openrouter.ai/api/v1")


@pytest.mark.asyncio
async def test_local_mode_skips_vision_and_uses_local_timeout():
    captured_kwargs: dict = {}

    class FakeLocalCompletions:
        async def create(self, **kwargs):
            captured_kwargs.update(kwargs)
            return _fake_chat_response('{"score": 8, "draftText": "Solid benchmark drop."}')

    class FakeClient:
        base_url = "http://127.0.0.1:8081/v1"
        chat = type("Chat", (), {"completions": FakeLocalCompletions()})()

    settings = Settings(
        _env_file=None,
        llm_provider="local",
        local_llm_model="qwen2.5-1.5b-instruct",
        local_llm_timeout_sec=35.0,
    )
    router = LLMRouter(settings, client=FakeClient())  # type: ignore[arg-type]

    item = NormalizedSocialItem(
        id="img-1",
        platform="x",
        url="https://x.com/a/status/1",
        author="Builder",
        text="Benchmark chart attached",
        media=[ExtractedMedia(type="image", url="https://pbs.twimg.com/chart.png")],
        capturedAt="2026-12-23T10:00:00Z",
    )
    assert await _describe_media(item, router) == ""

    out = await router.complete_json("draft", "sys", "usr", max_tokens=480)
    assert out["draftText"] == "Solid benchmark drop."
    assert captured_kwargs["model"] == "qwen2.5-1.5b-instruct"
    assert captured_kwargs["timeout"] == 35.0
    assert captured_kwargs["max_tokens"] == 360
    assert "extra_body" not in captured_kwargs


@pytest.mark.asyncio
async def test_auto_mode_falls_back_to_openrouter_when_local_unreachable():
    router = LLMRouter(
        Settings(
            _env_file=None,
            llm_provider="auto",
            openrouter_api_key="or-key",
        )
    )
    req = httpx.Request("POST", "http://127.0.0.1:8081/v1/chat/completions")
    with (
        patch.object(
            router,
            "_complete_on_local",
            new=AsyncMock(side_effect=APIConnectionError(request=req)),
        ) as local_mock,
        patch.object(
            router,
            "_complete_on_openrouter",
            new=AsyncMock(return_value={"draftText": "from openrouter"}),
        ) as or_mock,
    ):
        out = await router.complete_json("draft", "sys", "usr")
        assert out == {"draftText": "from openrouter"}
        assert local_mock.await_count == 1
        assert or_mock.await_count == 1

        # Vision goes directly to OpenRouter without trying local
        await router.complete_json("vision", "sys", "usr")
        assert local_mock.await_count == 1
        assert or_mock.await_count == 2


@pytest.mark.asyncio
async def test_config_llm_endpoint_reports_health():
    settings = Settings(
        _env_file=None,
        llm_provider="local",
        local_llm_base_url="http://127.0.0.1:8081/v1",
        local_llm_model="qwen2.5-1.5b-instruct",
        openrouter_api_key="or-test",
    )

    with patch(
        "app.routers.config.check_local_llm_health",
        new=AsyncMock(
            return_value={"available": True, "model": "qwen2.5-1.5b-instruct", "latencyMs": 12}
        ),
    ):
        app.dependency_overrides[get_settings] = lambda: settings
        try:
            client = TestClient(app)
            res = client.get("/api/config/llm")
            assert res.status_code == 200
            assert res.json() == {
                "defaultProvider": "local",
                "localAvailable": True,
                "localModel": "qwen2.5-1.5b-instruct",
                "localLatencyMs": 12,
                "openRouterConfigured": True,
            }
        finally:
            app.dependency_overrides.clear()

    offline = await check_local_llm_health(
        Settings(_env_file=None, local_llm_base_url="http://127.0.0.1:1/v1"),
        timeout_sec=0.2,
    )
    assert offline == {"available": False, "model": None, "latencyMs": None}


def test_agent_rejects_invalid_provider_and_maps_offline_local_to_503():
    settings = Settings(_env_file=None, llm_provider="local", openrouter_api_key="")
    app.dependency_overrides[get_current_user_id] = lambda: "user-123"
    app.dependency_overrides[get_supabase_admin] = lambda: object()
    app.dependency_overrides[get_settings] = lambda: settings
    try:
        client = TestClient(app)
        payload = {
            "item": {
                "id": "post-1",
                "platform": "x",
                "url": "https://x.com/a/status/1",
                "author": "Alice",
                "text": "Testing local model routing",
                "capturedAt": "2026-12-23T10:00:00Z",
            },
            "minScore": 1,
        }
        bad = client.post(
            "/api/agent/process-one",
            json=payload,
            headers={"x-llm-provider": "invalid-engine"},
        )
        assert bad.status_code == 400

        req = httpx.Request("POST", "http://127.0.0.1:8081/v1/chat/completions")
        with (
            patch("app.routers.agent._load_user_context", return_value=("AI infra", __import__("app.models", fromlist=["VoiceFingerprint"]).VoiceFingerprint())),
            patch("app.routers.agent._fetch_chunks", return_value=[]),
            patch("app.routers.agent.LLMRouter.embed", new=AsyncMock(return_value=[[0.0] * 768])),
            patch(
                "app.routers.agent.process_single_item",
                new=AsyncMock(side_effect=APIConnectionError(request=req)),
            ),
        ):
            down = client.post(
                "/api/agent/process-one",
                json=payload,
                headers={"x-llm-provider": "local"},
            )
            assert down.status_code == 503
            assert "start-local-llm.sh" in down.json()["detail"]
    finally:
        app.dependency_overrides.clear()


def test_should_skip_non_tech_or_ad_filter():
    from app.routers.agent import _should_skip_non_tech_or_ad

    def make_item(text: str, is_dm: bool = False) -> NormalizedSocialItem:
        return NormalizedSocialItem(
            id="t1",
            platform="x",
            url="https://x.com/u/status/1",
            author="Tester",
            text=text,
            isDM=is_dm,
            capturedAt="2026-12-24T10:00:00Z",
        )

    assert _should_skip_non_tech_or_ad(make_item("Ad from entryleveljobs.co — apply today")) == "ad_or_unwanted"
    assert _should_skip_non_tech_or_ad(make_item("MERRY CHRISTMAS! FDJN5-VWGNL-AJQYD")) == "ad_or_unwanted"
    assert _should_skip_non_tech_or_ad(make_item("HIRING INDIAN CALLERS cold call deals")) == "ad_or_unwanted"
    assert _should_skip_non_tech_or_ad(make_item("What a crazy cricket match last night!")) == "ad_or_unwanted"
    assert _should_skip_non_tech_or_ad(make_item("Just had the best iced coffee in Mumbai")) == "non_tech"
    assert _should_skip_non_tech_or_ad(make_item("Just had coffee", is_dm=True)) is None
    assert _should_skip_non_tech_or_ad(make_item("Shipped our FastAPI + pgvector RAG pipeline with 40% lower latency")) is None
    assert _should_skip_non_tech_or_ad(make_item("Building an open-source LLM agent eval harness in TypeScript")) is None
