import asyncio
import json
import re
from functools import lru_cache
from typing import Any, Literal
from fastembed import TextEmbedding
from openai import APIStatusError, APITimeoutError, AsyncOpenAI, RateLimitError
from app.config import Settings

TEXT_FREE_FALLBACKS = ["openrouter/free", "z-ai/glm-5.3:free", "liquid/lfm-3-1.7b:free"]
VISION_FREE_FALLBACKS = ["google/gemma-4-31b-it:free", "meta/muse-ember-1.1:free", "openrouter/free"]


@lru_cache(maxsize=2)
def _get_local_embedder(model_name: str) -> TextEmbedding:
    return TextEmbedding(model_name=model_name)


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
    """OpenAI-compatible tiered router: defaults to OpenRouter, swappable to local LLMs via base_url."""

    def __init__(self, settings: Settings, client: AsyncOpenAI | None = None):
        self.settings = settings
        # Local OpenAI-compatible servers (Ollama/vLLM) accept any non-empty api_key placeholder
        api_key = settings.openrouter_api_key or "local-llm"
        headers = (
            {"HTTP-Referer": "https://digitaltwin.local", "X-Title": "Digital Twin"}
            if "openrouter.ai" in settings.llm_base_url
            else {}
        )
        self.client = client or AsyncOpenAI(
            api_key=api_key,
            base_url=settings.llm_base_url,
            default_headers=headers or None,
        )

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
                    timeout=18.0,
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
            embedder = _get_local_embedder(model)
            vectors = await asyncio.to_thread(lambda: list(embedder.embed(texts)))
            return [vec.tolist() for vec in vectors]
        resp = await self.client.embeddings.create(model=model, input=texts)
        return [row.embedding for row in resp.data]
