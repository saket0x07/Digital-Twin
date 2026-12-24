import asyncio
import json
import re
import time
from collections import OrderedDict
from functools import lru_cache
from typing import Any, AsyncIterator, Literal
import httpx
from fastembed import TextEmbedding
from openai import APIConnectionError, APIStatusError, APITimeoutError, AsyncOpenAI, RateLimitError
from app.config import Settings

LLMProvider = Literal["local", "auto", "openrouter"]
VALID_LLM_PROVIDERS: frozenset[str] = frozenset({"local", "auto", "openrouter"})

TEXT_FREE_FALLBACKS = [
    "nvidia/nemotron-3.5-lightning:free",
    "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
    "openrouter/free",
    "google/gemma-4-26b-a4b-it:free",
]
VISION_FREE_FALLBACKS = [
    "nvidia/nemotron-3.5-super-vl:free",
    "google/gemma-4-31b-it:free",
    "openrouter/free",
]

_CLIENT_POOL: dict[tuple[str, str, float], AsyncOpenAI] = {}
_SHARED_HTTP_POOL: dict[float, httpx.AsyncClient] = {}
_EMBED_CACHE: OrderedDict[tuple[str, str], list[float]] = OrderedDict()
_EMBED_CACHE_MAX = 256


def normalize_provider(raw: str | None, default: str = "openrouter") -> LLMProvider:
    candidate = (raw or default or "openrouter").strip().lower()
    if candidate in VALID_LLM_PROVIDERS:
        return candidate  # type: ignore[return-value]
    return "openrouter"


def _get_shared_http(timeout_sec: float = 10.0) -> httpx.AsyncClient:
    key = round(float(timeout_sec), 1)
    client = _SHARED_HTTP_POOL.get(key)
    if client is None or client.is_closed:
        client = httpx.AsyncClient(
            timeout=key,
            limits=httpx.Limits(max_connections=32, max_keepalive_connections=16),
        )
        _SHARED_HTTP_POOL[key] = client
    return client


def _get_or_create_client(
    base_url: str,
    api_key: str,
    timeout_sec: float,
    headers: dict[str, str] | None = None,
) -> AsyncOpenAI:
    timeout_key = round(float(timeout_sec), 1)
    cache_key = (base_url, api_key, timeout_key)
    cached = _CLIENT_POOL.get(cache_key)
    if cached is None:
        cached = AsyncOpenAI(
            api_key=api_key,
            base_url=base_url,
            default_headers=headers or None,
            http_client=_get_shared_http(timeout_key),
        )
        _CLIENT_POOL[cache_key] = cached
    return cached


@lru_cache(maxsize=2)
def _get_local_embedder(model_name: str) -> TextEmbedding:
    return TextEmbedding(model_name=model_name)


def warm_local_embedder(model_name: str) -> None:
    if model_name.startswith("BAAI/"):
        _get_local_embedder(model_name)


def _parse_json_lenient(raw: str) -> dict[str, Any]:
    cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", raw.strip(), flags=re.DOTALL).strip()
    try:
        return json.loads(cleaned or "{}")
    except json.JSONDecodeError:
        match = re.search(r"\{.*\}", cleaned, flags=re.DOTALL)
        if match:
            return json.loads(match.group(0))
        raise


async def check_local_llm_health(settings: Settings, timeout_sec: float = 1.5) -> dict[str, Any]:
    """Probe the local OpenAI-compatible sidecar (/models) without blocking API startup."""
    url = f"{settings.local_llm_base_url.rstrip('/')}/models"
    started = time.monotonic()
    try:
        async with httpx.AsyncClient(timeout=timeout_sec) as client:
            resp = await client.get(url)
            latency_ms = int((time.monotonic() - started) * 1000)
            if resp.status_code != 200:
                return {"available": False, "model": None, "latencyMs": None}
            payload = resp.json() if resp.content else {}
            models = payload.get("data") or []
            model_id = (
                str(models[0].get("id"))
                if models and isinstance(models[0], dict) and models[0].get("id")
                else settings.local_llm_model
            )
            return {"available": True, "model": model_id, "latencyMs": latency_ms}
    except Exception:
        return {"available": False, "model": None, "latencyMs": None}


class LLMRouter:
    """Provider-aware OpenAI-compatible router: local llama-server, OpenRouter, or auto fallback."""

    def __init__(
        self,
        settings: Settings,
        client: AsyncOpenAI | None = None,
        api_key_override: str | None = None,
        provider_override: str | None = None,
    ):
        self.settings = settings
        self.active_provider: LLMProvider = normalize_provider(
            provider_override or settings.llm_provider
        )
        self._effective_openrouter_key = (
            api_key_override or settings.openrouter_api_key or ""
        ).strip()
        self._has_openrouter_key = bool(self._effective_openrouter_key)
        self._injected_client = client is not None

        if client is not None:
            self.client = client
            self._local_client: AsyncOpenAI | None = client if self.active_provider in ("local", "auto") else None
            self._openrouter_client: AsyncOpenAI | None = client
            return

        or_headers = (
            {"HTTP-Referer": "https://digitaltwin.local", "X-Title": "Digital Twin"}
            if "openrouter.ai" in settings.llm_base_url
            else {}
        )
        self._openrouter_client = _get_or_create_client(
            base_url=settings.llm_base_url,
            api_key=self._effective_openrouter_key or "local-llm",
            timeout_sec=10.0,
            headers=or_headers,
        )
        self._local_client = _get_or_create_client(
            base_url=settings.local_llm_base_url,
            api_key="local-llm",
            timeout_sec=settings.local_llm_timeout_sec,
        )
        self.client = (
            self._local_client if self.active_provider == "local" else self._openrouter_client
        )

    @property
    def is_local_only(self) -> bool:
        return self.active_provider == "local"

    @property
    def supports_vision(self) -> bool:
        if self.active_provider == "local":
            return False
        if self.active_provider == "auto":
            return self._has_openrouter_key or "openrouter.ai" not in self.settings.llm_base_url
        return True

    def model_for(self, tier: Literal["triage", "draft", "vision"]) -> str:
        if self.active_provider == "local":
            return self.settings.local_llm_model
        return {
            "triage": self.settings.triage_model,
            "draft": self.settings.draft_model,
            "vision": self.settings.vision_model,
        }[tier]

    def _candidate_models(self, tier: Literal["triage", "draft", "vision"]) -> list[str]:
        primary = {
            "triage": self.settings.triage_model,
            "draft": self.settings.draft_model,
            "vision": self.settings.vision_model,
        }[tier]
        if "openrouter.ai" not in self.settings.llm_base_url:
            return [primary]
        extras = VISION_FREE_FALLBACKS if tier == "vision" else TEXT_FREE_FALLBACKS
        return list(dict.fromkeys([primary, *extras]))

    async def _complete_on_local(
        self,
        tier: Literal["triage", "draft", "vision"],
        system_prompt: str,
        user_content: str | list[dict[str, Any]],
        max_tokens: int,
    ) -> dict[str, Any]:
        if tier == "vision":
            raise ValueError("Local Qwen2.5-1.5B model is text-only and does not support vision.")
        assert self._local_client is not None
        resp = await self._local_client.chat.completions.create(
            model=self.settings.local_llm_model,
            messages=[
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_content},
            ],
            response_format={"type": "json_object"},
            temperature=0.2 if tier == "triage" else 0.35,
            max_tokens=min(max_tokens, 360),
            timeout=self.settings.local_llm_timeout_sec,
        )
        raw_text = resp.choices[0].message.content or ""
        parsed = _parse_json_lenient(raw_text or "{}")
        if not parsed:
            raise ValueError(f"Empty JSON from local model {self.settings.local_llm_model}")
        return parsed

    async def _complete_on_openrouter(
        self,
        tier: Literal["triage", "draft", "vision"],
        system_prompt: str,
        user_content: str | list[dict[str, Any]],
        max_tokens: int,
    ) -> dict[str, Any]:
        assert self._openrouter_client is not None
        last_err: Exception | None = None
        for model in self._candidate_models(tier):
            try:
                is_reasoning_heavy = (
                    "reasoning" in model or model == "openrouter/free" or "glm" in model
                )
                extra: dict[str, Any] = {}
                if model == "openrouter/free":
                    extra["extra_body"] = {"reasoning": {"effort": "none", "exclude": True}}
                resp = await self._openrouter_client.chat.completions.create(
                    model=model,
                    messages=[
                        {"role": "system", "content": system_prompt},
                        {"role": "user", "content": user_content},
                    ],
                    response_format={"type": "json_object"},
                    temperature=0.25 if tier == "triage" else 0.55,
                    max_tokens=max(max_tokens, 1000) if is_reasoning_heavy else max_tokens,
                    timeout=9.0,
                    **extra,
                )
                msg = resp.choices[0].message
                raw_text = msg.content or ""
                if not raw_text.strip():
                    reasoning_text = getattr(msg, "reasoning", None) or ""
                    if "{" in reasoning_text and "}" in reasoning_text:
                        raw_text = reasoning_text
                parsed = _parse_json_lenient(raw_text or "{}")
                if not parsed:
                    last_err = ValueError(f"Empty JSON from {model}")
                    continue
                return parsed
            except APIConnectionError as exc:
                last_err = exc
                await asyncio.sleep(0.4)
                continue
            except RateLimitError as exc:
                last_err = exc
                if "free-models-per-day" in str(exc):
                    break
                continue
            except (APITimeoutError, json.JSONDecodeError) as exc:
                last_err = exc
                continue
            except APIStatusError as exc:
                last_err = exc
                if exc.status_code in (400, 402, 404, 429, 500, 502, 503, 504):
                    continue
                raise
        assert last_err is not None
        raise last_err

    async def complete_json(
        self,
        tier: Literal["triage", "draft", "vision"],
        system_prompt: str,
        user_content: str | list[dict[str, Any]],
        max_tokens: int = 480,
    ) -> dict[str, Any]:
        if self.active_provider == "local":
            return await self._complete_on_local(tier, system_prompt, user_content, max_tokens)

        if self.active_provider == "auto":
            if tier == "vision":
                if not self._has_openrouter_key and not self._injected_client:
                    raise ValueError("Vision requires OpenRouter API key when using auto mode.")
                return await self._complete_on_openrouter(
                    tier, system_prompt, user_content, max_tokens
                )
            try:
                return await self._complete_on_local(tier, system_prompt, user_content, max_tokens)
            except (
                APIConnectionError,
                APITimeoutError,
                APIStatusError,
                json.JSONDecodeError,
                ValueError,
            ):
                if not self._has_openrouter_key and not self._injected_client:
                    raise
                return await self._complete_on_openrouter(
                    tier, system_prompt, user_content, max_tokens
                )

        return await self._complete_on_openrouter(tier, system_prompt, user_content, max_tokens)

    async def _stream_on_client(
        self,
        client: AsyncOpenAI,
        model: str,
        system_prompt: str,
        user_content: str,
        max_tokens: int,
        timeout_sec: float,
    ) -> AsyncIterator[str]:
        stream = await client.chat.completions.create(
            model=model,
            messages=[
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_content},
            ],
            temperature=0.35,
            max_tokens=max_tokens,
            timeout=timeout_sec,
            stream=True,
        )
        async for chunk in stream:
            if not chunk.choices:
                continue
            delta = chunk.choices[0].delta.content if chunk.choices[0].delta else None
            if delta:
                yield delta

    async def stream_text(
        self,
        system_prompt: str,
        user_content: str,
        max_tokens: int = 160,
    ) -> AsyncIterator[str]:
        """Yield plain-text reply tokens live as the active provider generates them."""
        if self.active_provider == "local":
            assert self._local_client is not None
            async for delta in self._stream_on_client(
                self._local_client,
                self.settings.local_llm_model,
                system_prompt,
                user_content,
                min(max_tokens, 200),
                self.settings.local_llm_timeout_sec,
            ):
                yield delta
            return

        if self.active_provider == "auto":
            yielded_any = False
            assert self._local_client is not None
            try:
                async for delta in self._stream_on_client(
                    self._local_client,
                    self.settings.local_llm_model,
                    system_prompt,
                    user_content,
                    min(max_tokens, 200),
                    self.settings.local_llm_timeout_sec,
                ):
                    yielded_any = True
                    yield delta
                if yielded_any:
                    return
            except (APIConnectionError, APITimeoutError, APIStatusError):
                if yielded_any or (not self._has_openrouter_key and not self._injected_client):
                    raise

        assert self._openrouter_client is not None
        last_err: Exception | None = None
        for model in self._candidate_models("triage"):
            yielded_any = False
            try:
                async for delta in self._stream_on_client(
                    self._openrouter_client,
                    model,
                    system_prompt,
                    user_content,
                    max_tokens,
                    9.0,
                ):
                    yielded_any = True
                    yield delta
                if yielded_any:
                    return
            except (APIConnectionError, APITimeoutError, RateLimitError, APIStatusError) as exc:
                last_err = exc
                if yielded_any:
                    raise
                if isinstance(exc, RateLimitError) and "free-models-per-day" in str(exc):
                    break
                continue
        if last_err is not None:
            raise last_err

    async def embed(self, texts: list[str]) -> list[list[float]]:
        if not texts:
            return []
        model = self.settings.embedding_model
        if model.startswith("BAAI/"):
            results: list[list[float] | None] = [None] * len(texts)
            missing_idx: list[int] = []
            for i, txt in enumerate(texts):
                hit = _EMBED_CACHE.get((model, txt))
                if hit is not None:
                    _EMBED_CACHE.move_to_end((model, txt))
                    results[i] = hit
                else:
                    missing_idx.append(i)
            if missing_idx:
                embedder = _get_local_embedder(model)
                missing_texts = [texts[i] for i in missing_idx]
                vectors = await asyncio.to_thread(lambda: list(embedder.embed(missing_texts)))
                for idx, vec in zip(missing_idx, vectors, strict=True):
                    lst = vec.tolist()
                    _EMBED_CACHE[(model, texts[idx])] = lst
                    if len(_EMBED_CACHE) > _EMBED_CACHE_MAX:
                        _EMBED_CACHE.popitem(last=False)
                    results[idx] = lst
            return [r for r in results if r is not None]
        resp = await self.client.embeddings.create(model=model, input=texts)
        return [row.embedding for row in resp.data]
