import httpx
from app.config import Settings
from app.models import SearchCitation


class SearchService:
    """Conditional search via Tavily API with automatic SearXNG fallback."""

    def __init__(self, settings: Settings, http: httpx.AsyncClient | None = None):
        self.settings = settings
        self.http = http

    async def search(self, query: str, max_results: int = 3) -> list[SearchCitation]:
        if not query.strip():
            return []

        owns_client = self.http is None
        client = self.http or httpx.AsyncClient(timeout=8.0)
        try:
            if self.settings.tavily_api_key:
                try:
                    results = await self._search_tavily(client, query, max_results)
                    if results:
                        return results
                except Exception:
                    pass
            return await self._search_searxng(client, query, max_results)
        except Exception:
            return []
        finally:
            if owns_client:
                await client.aclose()

    async def _search_tavily(
        self, client: httpx.AsyncClient, query: str, max_results: int
    ) -> list[SearchCitation]:
        resp = await client.post(
            "https://api.tavily.com/search",
            json={
                "api_key": self.settings.tavily_api_key,
                "query": query,
                "max_results": max_results,
                "search_depth": "basic",
            },
        )
        resp.raise_for_status()
        data = resp.json()
        return [
            SearchCitation(
                title=r.get("title", ""),
                url=r.get("url", ""),
                snippet=(r.get("content") or "")[:300],
            )
            for r in data.get("results", [])[:max_results]
            if r.get("url")
        ]

    async def _search_searxng(
        self, client: httpx.AsyncClient, query: str, max_results: int
    ) -> list[SearchCitation]:
        base = self.settings.searxng_base_url.rstrip("/")
        resp = await client.get(f"{base}/search", params={"q": query, "format": "json"})
        resp.raise_for_status()
        data = resp.json()
        return [
            SearchCitation(
                title=r.get("title", ""),
                url=r.get("url", ""),
                snippet=(r.get("content") or "")[:300],
            )
            for r in data.get("results", [])[:max_results]
            if r.get("url")
        ]
