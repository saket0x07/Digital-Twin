import pytest
from fastapi import HTTPException
from app.config import Settings
from app.models import (
    DmTurn,
    ExtractedMedia,
    NormalizedSocialItem,
    SearchCitation,
    TriageResult,
    VoiceFingerprint,
)
from app.routers.agent import _save_generated_suggestions, enforce_rate_limit
from app.services.llm_router import LLMRouter
from app.services.orchestrator import (
    _extract_draft_text,
    _is_echo_of_post,
    draft_batch,
    draft_for_item,
    process_single_item,
    triage_items,
)
from app.services.search import SearchService


class RecordingLLM(LLMRouter):
    def __init__(self):
        super().__init__(Settings(_env_file=None, openrouter_api_key="stub"))
        self.calls: list[str] = []

    async def complete_json(self, tier, system_prompt, user_content, max_tokens=260):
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
            super().__init__(Settings(_env_file=None, openrouter_api_key="stub"))

        async def complete_json(self, tier, system_prompt, user_content, max_tokens=260):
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


@pytest.mark.asyncio
async def test_process_single_item_uses_one_fast_call_for_simple_tweets():
    class CountingLLM(LLMRouter):
        def __init__(self):
            super().__init__(Settings(_env_file=None, openrouter_api_key="stub"))
            self.tiers: list[str] = []

        async def complete_json(self, tier, system_prompt, user_content, max_tokens=260):
            self.tiers.append(tier)
            return {
                "score": 4,
                "draftText": "hey! building RAG & agent evals — let's connect!",
                "summaryBullets": None,
                "isControversialOrMeme": False,
            }

    llm = CountingLLM()
    search = StubSearch()
    simple = NormalizedSocialItem(
        id="fast-1",
        platform="x",
        url="https://x.com/u/status/1",
        author="Dev",
        text="If you're in AI, let's connect!",
        capturedAt="2026-12-17T10:00:00Z",
    )
    draft = await process_single_item(simple, "AI engineering", ["Built RAG"], VoiceFingerprint(), llm, search, min_score=1)
    assert draft is not None
    assert draft.draftText.startswith("hey!")
    assert llm.tiers == ["triage"]  # Single fast LLM call, zero extra roundtrips
    assert search.queries == []


def test_rate_limiter_blocks_excess_requests():
    enforce_rate_limit("user-rl-test", 2)
    enforce_rate_limit("user-rl-test", 2)
    with pytest.raises(HTTPException) as exc:
        enforce_rate_limit("user-rl-test", 2)
    assert exc.value.status_code == 429


@pytest.mark.asyncio
async def test_never_returns_empty_draft_text_and_extracts_alt_keys():
    assert _extract_draft_text({"reply": '"Shipped with FastAPI!"'}) == "Shipped with FastAPI!"
    assert _extract_draft_text({"draftText": "   "}) == ""

    class EmptyFirstDraftLLM(LLMRouter):
        def __init__(self):
            super().__init__(Settings(_env_file=None, openrouter_api_key="stub"))
            self.calls = 0

        async def complete_json(self, tier, system_prompt, user_content, max_tokens=480):
            self.calls += 1
            if self.calls == 1:
                return {"draftText": "   ", "confidence": 5}
            return {"draftText": "git rm --cached .env fixes that cleanly!"}

    item = NormalizedSocialItem(
        id="tw-empty-guard",
        platform="x",
        url="https://x.com/tanuj/status/123",
        author="Tanuj",
        text="You need to remove .env from tracked files",
        threadContext=["Thread parent (Sakshi): git rm --cached .env"],
        capturedAt="2026-12-21T10:00:00Z",
    )
    draft = await draft_for_item(
        item,
        TriageResult(itemId=item.id, score=6),
        [],
        VoiceFingerprint(),
        EmptyFirstDraftLLM(),
        StubSearch(),
        min_score=1,
    )
    assert draft is not None
    assert draft.draftText == "git rm --cached .env fixes that cleanly!"


def test_save_generated_suggestions_skips_if_already_approved():
    upserts: list[dict] = []

    class FakeQuery:
        def __init__(self, table_name: str):
            self.table_name = table_name
            self._action = "select"

        def select(self, *_args):
            self._action = "select"
            return self

        def eq(self, *_args):
            return self

        def limit(self, *_args):
            return self

        def upsert(self, data, **_kwargs):
            self._action = "upsert"
            if self.table_name == "activity_logs":
                upserts.append(data)
            return self

        def execute(self):
            class Resp:
                data = [{"status": "approved"}] if self.table_name == "activity_logs" and self._action == "select" else []

            return Resp()

    class FakeDB:
        def table(self, name: str):
            return FakeQuery(name)

    from app.models import DraftResult

    item = NormalizedSocialItem(
        id="tw-already-approved",
        platform="x",
        url="https://x.com/a/status/1",
        author="Sakshi",
        authorHandle="@Sakshi",
        text="Use git rm --cached .env",
        capturedAt="2026-12-21T10:00:00Z",
    )
    draft = DraftResult(
        itemId=item.id,
        platform="x",
        score=8,
        draftText="Clean fix!",
        confidence=8,
    )
    _save_generated_suggestions(FakeDB(), "user-1", [(item, draft)])  # type: ignore[arg-type]
    assert upserts == []


def test_is_echo_of_post_detects_verbatim_copy():
    orig = "Hi, I'm from India If you're into tech and AI, let's connect!"
    echo = "Hi! I'm from India If you're into tech and AI, let's connect!"
    reply = "Hey Vanshika! Building RAG & AI agents right now — happy to connect!"
    assert _is_echo_of_post(echo, orig) is True
    assert _is_echo_of_post(reply, orig) is False
