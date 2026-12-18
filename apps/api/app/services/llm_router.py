import asyncio
import json
import re
from collections import OrderedDict
from functools import lru_cache
from typing import Any, Literal
import httpx
from fastembed import TextEmbedding
from openai import APIStatusError, APITimeoutError, AsyncOpenAI, RateLimitError
from app.config import Settings

TEXT_FREE_FALLBACKS = ["openrouter/free", "z-ai/glm-5.3:free", "liquid/lfm-3-1.7b:free"]
VISION_FREE_FALLBACKS = ["google/gemma-4-31b-it:free", "meta/muse-ember-1.1:free", "openrouter/free"]

_CLIENT_POOL: dict[tuple[str, str], AsyncOpenAI] = {}
_SHARED_HTTP: httpx.AsyncClient | None = None
_EMBED_CACHE: OrderedDict[tuple[str, str], list[float]] = OrderedDict()
_EMBED_CACHE_MAX = 256


def _get_shared_http() -> httpx.AsyncClient:
    global _SHARED_HTTP
    if _SHARED_HTTP is None or _SHARED_HTTP.is_closed:
        _SHARED_HTTP = httpx.AsyncClient(
            timeout=10.0,
            limits=httpx.Limits(max_connections=32, max_keepalive_connections=16),
        )
    return _SHARED_HTTP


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


class LLMRouter:
    """OpenAI-compatible tiered router: pooled OpenRouter/local clients + cached local BGE."""

    def __init__(
        self,
        settings: Settings,
        client: AsyncOpenAI | None = None,
        api_key_override: str | None = None,
    ):
        self.settings = settings
        api_key = (api_key_override or settings.openrouter_api_key or "local-llm").strip()
        if client is not None:
            self.client = client
            return

        cache_key = (settings.llm_base_url, api_key)
        cached = _CLIENT_POOL.get(cache_key)
        if cached is None:
            headers = (
                {"HTTP-Referer": "https://digitaltwin.local", "X-Title": "Digital Twin"}
                if "openrouter.ai" in settings.llm_base_url
                else {}
            )
            cached = AsyncOpenAI(
                api_key=api_key,
                base_url=settings.llm_base_url,
                default_headers=headers or None,
                http_client=_get_shared_http(),
            )
            _CLIENT_POOL[cache_key] = cached
        self.client = cached

    def model_for(self, tier: Literal["triage", "draft", "vision"]) -> str:
        return {
            "triage": self.settings.triage_model,
            "draft": self.settings.draft_model,
            "vision": self.settings.vision_model,
        }[tier]

    def _candidate_models(self, tier: Literal["triage", "draft", "vision"]) -> list[str]:
        primary = self.model_for(tier)
        if "openrouter.ai" not in self.settings.llm_base_url:
            return [primary]
        extras = VISION_FREE_FALLBACKS if tier == "vision" else TEXT_FREE_FALLBACKS
        return list(dict.fromkeys([primary, *extras]))

    async def complete_json(
        self,
        tier: Literal["triage", "draft", "vision"],
        system_prompt: str,
        user_content: str | list[dict[str, Any]],
        max_tokens: int = 260,
    ) -> dict[str, Any]:
        last_err: Exception | None = None
        for model in self._candidate_models(tier):
            try:
                resp = await self.client.chat.completions.create(
                    model=model,
                    messages=[
                        {"role": "system", "content": system_prompt},
                        {"role": "user", "content": user_content},
                    ],
                    response_format={"type": "json_object"},
                    temperature=0.2 if tier == "triage" else 0.6,
                    max_tokens=max_tokens,
                    timeout=8.5,
                )
                return _parse_json_lenient(resp.choices[0].message.content or "{}")
            except (RateLimitError, APITimeoutError) as exc:
                last_err = exc
                continue
            except APIStatusError as exc:
                last_err = exc
                if exc.status_code in (400, 402, 429, 500, 502, 503, 504):
                    continue
                raise
        assert last_err is not None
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
