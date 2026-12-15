import httpx
import pytest
from fastapi.testclient import TestClient
from openai import RateLimitError
from app.config import Settings
from app.main import app
from app.services.llm_router import LLMRouter
from app.services.search import SearchService


def test_unauthenticated_route_returns_401():
    client = TestClient(app)
    res = client.get("/api/me")
    assert res.status_code == 401


def test_llm_router_supports_openrouter_and_local_override():
    or_router = LLMRouter(Settings(_env_file=None, openrouter_api_key="or-key"))
    assert str(or_router.client.base_url).startswith("https://openrouter.ai/api/v1")
    assert or_router.model_for("triage") == "google/gemini-2.5-flash"

    local_router = LLMRouter(
        Settings(_env_file=None, llm_base_url="http://localhost:11434/v1", triage_model="qwen2.5:7b")
    )
    assert str(local_router.client.base_url).startswith("http://localhost:11434/v1")
    assert local_router.model_for("triage") == "qwen2.5:7b"


@pytest.mark.asyncio
async def test_search_falls_back_to_searxng_when_tavily_fails():
    async def handler(request: httpx.Request) -> httpx.Response:
        if "api.tavily.com" in str(request.url):
            return httpx.Response(503, json={"error": "rate limit"})
        if "searxng.local/search" in str(request.url):
            return httpx.Response(
                200,
                json={
                    "results": [
                        {"title": "pgvector HNSW", "url": "https://example.com/pg", "content": "Fast index"}
                    ]
                },
            )
        return httpx.Response(404)

    transport = httpx.MockTransport(handler)
    async with httpx.AsyncClient(transport=transport) as client:
        svc = SearchService(
            Settings(tavily_api_key="tvly-test", searxng_base_url="http://searxng.local"),
            http=client,
        )
        results = await svc.search("pgvector hnsw", max_results=2)
        assert len(results) == 1
        assert results[0].url == "https://example.com/pg"


@pytest.mark.asyncio
async def test_local_bge_embeddings_run_offline():
    router = LLMRouter(Settings(embedding_model="BAAI/bge-base-en-v1.5"))
    vecs = await router.embed(["Built FastAPI + pgvector RAG pipeline."])
    assert len(vecs) == 1
    assert len(vecs[0]) == 768


@pytest.mark.asyncio
async def test_llm_router_falls_back_on_openrouter_429():
    tried: list[str] = []

    class FakeCompletions:
        async def create(self, **kwargs):
            model = kwargs["model"]
            tried.append(model)
            if len(tried) == 1:
                req = httpx.Request("POST", "https://openrouter.ai/api/v1/chat/completions")
                raise RateLimitError("rate limited", response=httpx.Response(429, request=req), body=None)

            class Msg:
                content = '```json\n{"ok": true}\n```'

            class Choice:
                message = Msg()

            class Resp:
                choices = [Choice()]

            return Resp()

    class FakeClient:
        base_url = "https://openrouter.ai/api/v1"
        chat = type("Chat", (), {"completions": FakeCompletions()})()

    router = LLMRouter(Settings(_env_file=None, openrouter_api_key="or-key"), client=FakeClient())  # type: ignore[arg-type]
    out = await router.complete_json("triage", "sys", "usr")
    assert out == {"ok": True}
    assert tried == ["google/gemini-2.5-flash", "openrouter/free"]
