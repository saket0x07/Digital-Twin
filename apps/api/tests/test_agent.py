import pytest
from app.config import Settings
from app.models import (
    DmTurn,
    ExtractedMedia,
    NormalizedSocialItem,
    SearchCitation,
    TriageResult,
    VoiceFingerprint,
)
from app.services.llm_router import LLMRouter
from app.services.orchestrator import draft_batch, draft_for_item, triage_items
from app.services.search import SearchService


class RecordingLLM(LLMRouter):
    def __init__(self):
        super().__init__(Settings(openrouter_api_key="stub"))
        self.calls: list[str] = []

    async def complete_json(self, tier, system_prompt, user_content):
        self.calls.append(tier)
        if tier == "triage":
            return {
                "results": [
                    {
                        "itemId": "noise-1",
                        "score": 3,
                        "reason": "meme",
                        "needsWebSearch": False,
                        "needsVision": False,
                        "isControversialOrMeme": True,
                    },
                    {
                        "itemId": "sig-1",
                        "score": 9,
                        "reason": "AI agent paper",
                        "needsWebSearch": True,
                        "searchQuery": "DeepSeek R1 benchmark",
                        "needsVision": True,
                        "isControversialOrMeme": False,
                    },
                ]
            }
        if tier == "vision":
            return {"visualSummary": "Chart shows 2.1x lower p95 latency."}
        return {
            "draftText": "Impressive p95 drop — did you quantize KV cache too?",
            "summaryBullets": ["Cuts p95 latency 2.1x", "Uses sparse attention"],
            "confidence": 9,
        }


class StubSearch(SearchService):
    def __init__(self):
        super().__init__(Settings())
        self.queries: list[str] = []

    async def search(self, query: str, max_results: int = 3):
        self.queries.append(query)
        return [SearchCitation(title="Paper", url="https://arxiv.org/abs/2501.0001")]


@pytest.mark.asyncio
async def test_triage_and_conditional_enrichment():
    llm = RecordingLLM()
    search = StubSearch()
    items = [
        NormalizedSocialItem(
            id="noise-1",
            platform="x",
            url="https://x.com/a/status/1",
            author="Memer",
            text="Funny cat video",
            capturedAt="2026-12-14T10:00:00Z",
        ),
        NormalizedSocialItem(
            id="sig-1",
            platform="x",
            url="https://x.com/b/status/2",
            author="Researcher",
            text="New benchmark on inference latency",
            media=[ExtractedMedia(type="image", url="https://pbs.twimg.com/b.png")],
            capturedAt="2026-12-14T10:00:00Z",
        ),
    ]

    triages = await triage_items(items, "AI infrastructure", llm)
    assert triages[0].score == 3
    assert triages[1].score == 9

    dropped = await draft_for_item(items[0], triages[0], [], VoiceFingerprint(), llm, search)
    assert dropped is None
    assert search.queries == []

    kept_low = await draft_for_item(
        items[0], triages[0], [], VoiceFingerprint(), llm, search, min_score=2
    )
    assert kept_low is not None

    draft = await draft_for_item(
        items[1], triages[1], ["Built Rust inference engine"], VoiceFingerprint(), llm, search
    )
    assert draft is not None
    assert draft.summaryBullets == ("Cuts p95 latency 2.1x", "Uses sparse attention")
    assert len(draft.searchCitations) == 1
    assert "vision" in llm.calls


@pytest.mark.asyncio
async def test_dm_skips_vision_and_search_when_not_flagged():
    llm = RecordingLLM()
    search = StubSearch()
    dm_item = NormalizedSocialItem(
        id="dm-7",
        platform="linkedin",
        url="https://www.linkedin.com/messaging/thread/7",
        author="Founder",
        text="Want to collaborate on our agent SDK?",
        isDM=True,
        dmHistory=[DmTurn(sender="other", authorName="Founder", text="Want to collaborate?")],
        capturedAt="2026-12-14T10:00:00Z",
    )
    triage = TriageResult(itemId="dm-7", score=9, needsWebSearch=False, needsVision=False)
    draft = await draft_for_item(dm_item, triage, [], VoiceFingerprint(), llm, search)
    assert draft is not None
    assert "vision" not in llm.calls
    assert search.queries == []


@pytest.mark.asyncio
async def test_draft_batch_generates_customized_reply_for_every_kept_post():
    class BatchLLM(LLMRouter):
        def __init__(self):
            super().__init__(Settings(openrouter_api_key="stub"))

        async def complete_json(self, tier, system_prompt, user_content):
            return {
                "drafts": [
                    {"itemId": "p1", "draftText": "Reply for p1", "summaryBullets": None, "confidence": 8},
                    {"itemId": "p2", "draftText": "Reply for p2", "summaryBullets": None, "confidence": 7},
                ]
            }

    kept = [
        (
            NormalizedSocialItem(
                id="p1",
                platform="x",
                url="https://x.com/a/status/1",
                author="A",
                text="If you are in tech, let's connect!!",
                capturedAt="2026-12-15T10:00:00Z",
            ),
            TriageResult(itemId="p1", score=3),
            ["Built AI backend"],
        ),
        (
            NormalizedSocialItem(
                id="p2",
                platform="x",
                url="https://x.com/b/status/2",
                author="B",
                text="Shipping our FastAPI vector search service today.",
                capturedAt="2026-12-15T10:00:00Z",
            ),
            TriageResult(itemId="p2", score=9),
            ["Built RAG pipeline"],
        ),
    ]
    out = await draft_batch(kept, VoiceFingerprint(), BatchLLM(), StubSearch())
    assert [d.itemId for d in out] == ["p1", "p2"]
    assert [d.draftText for d in out] == ["Reply for p1", "Reply for p2"]
