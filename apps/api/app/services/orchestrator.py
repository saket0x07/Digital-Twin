import asyncio
import re
from typing import Any
from app.models import (
    DEFAULT_BANNED_PHRASES,
    DraftResult,
    NormalizedSocialItem,
    SearchCitation,
    TriageResult,
    VoiceFingerprint,
)
from app.services.llm_router import LLMRouter
from app.services.search import SearchService

MIN_SCORE = 7


def _extract_draft_text(res: dict[str, Any]) -> str:
    """Pull reply text across common LLM JSON key variations, never leaving raw quotes."""
    for key in ("draftText", "draft_text", "reply", "comment", "draft", "text", "suggestion"):
        val = res.get(key)
        if isinstance(val, str) and val.strip():
            cleaned = val.strip()
            if len(cleaned) >= 2 and cleaned[0] == cleaned[-1] and cleaned[0] in ('"', "'"):
                cleaned = cleaned[1:-1].strip()
            if cleaned:
                return cleaned
    return ""


def _is_echo_of_post(draft: str, post_text: str) -> bool:
    """Detect when a weak model copies/echoes the original post instead of replying to it."""
    d_words = set(re.findall(r"[a-z0-9]+", draft.lower()))
    p_words = set(re.findall(r"[a-z0-9]+", post_text.lower()))
    if len(d_words) < 4 or len(p_words) < 4:
        return False
    overlap = len(d_words & p_words) / max(len(d_words), 1)
    return overlap >= 0.72


async def _retry_non_empty_draft(
    item: NormalizedSocialItem,
    rag_chunks: list[str],
    voice: VoiceFingerprint,
    llm: LLMRouter,
    tone_hint: str | None = None,
) -> str:
    """Single compact fallback call if the primary JSON payload omitted draftText or echoed the post."""
    banned = list(dict.fromkeys([*DEFAULT_BANNED_PHRASES, *voice.bannedPhrases]))
    limit_rule = "Under 200 chars, punchy, no quotes." if item.platform == "x" and not item.isDM else "Concise professional comment."
    hint = f"Angle: {tone_hint}. " if tone_hint else ""
    res = await llm.complete_json(
        "triage",
        (
            f"Write ONE original first-person reply FROM the user TO {item.author}. {limit_rule} {hint}"
            "NEVER repeat or paraphrase the author's tweet back as your own intro. "
            f"Forbidden words: {banned}. Return JSON {{\"draftText\": \"...\"}} with a non-empty string."
        ),
        str(
            {
                "replyingToAuthor": item.author,
                "authorsOriginalPost": item.text[:500],
                "threadContext": (item.threadContext or [])[:3],
                "usersKnowledgeBase": rag_chunks[:2],
            }
        ),
        max_tokens=300,
    )
    return _extract_draft_text(res)


async def triage_items(
    items: list[NormalizedSocialItem], goals: str, llm: LLMRouter
) -> list[TriageResult]:
    if not items:
        return []
    payload = [
        {
            "itemId": it.id,
            "platform": it.platform,
            "author": it.author,
            "isDM": it.isDM,
            "hasMedia": len(it.media) > 0,
            "text": it.text[:600],
            "threadContext": (it.threadContext or [])[:2],
        }
        for it in items
    ]
    system = (
        "Score each social item 1-10 for networking relevance against user goals. "
        "Return JSON {\"results\": [{\"itemId\": str, \"score\": int, \"reason\": str, "
        "\"needsWebSearch\": bool, \"searchQuery\": str|null, \"needsVision\": bool, "
        "\"isControversialOrMeme\": bool}]}. Set needsWebSearch=true only when external "
        "papers, repos, or breaking releases are cited. Set needsVision=true only when hasMedia=true."
    )
    raw = await llm.complete_json(
        "triage",
        system,
        f"User goals: {goals or 'Engineering, AI agents, startups'}\nItems: {payload}",
        max_tokens=480,
    )
    by_id = {
        r["itemId"]: TriageResult.model_validate(r)
        for r in raw.get("results", [])
        if isinstance(r, dict) and r.get("itemId")
    }
    return [
        by_id.get(
            it.id,
            TriageResult(itemId=it.id, score=8 if it.isDM else 5, reason="default"),
        )
        for it in items
    ]


async def _describe_media(item: NormalizedSocialItem, llm: LLMRouter) -> str:
    if not llm.supports_vision:
        return ""
    urls = [m.url for m in item.media if m.url][:3]
    if not urls:
        return ""
    content: list[dict[str, Any]] = [
        {
            "type": "text",
            "text": "Summarize chart numbers, code, or technical meaning in 2 concise lines as JSON {\"visualSummary\": str}.",
        }
    ]
    for url in urls:
        content.append({"type": "image_url", "image_url": {"url": url}})
    try:
        res = await llm.complete_json(
            "vision", "Extract concise factual context from attached images.", content
        )
        return str(res.get("visualSummary", ""))
    except Exception:
        return ""


async def draft_for_item(
    item: NormalizedSocialItem,
    triage: TriageResult,
    rag_chunks: list[str],
    voice: VoiceFingerprint,
    llm: LLMRouter,
    search_svc: SearchService,
    min_score: int = MIN_SCORE,
    tone_hint: str | None = None,
) -> DraftResult | None:
    if triage.score < min_score:
        return None

    search_task = (
        search_svc.search(triage.searchQuery or item.text[:120], max_results=3)
        if triage.needsWebSearch
        else asyncio.sleep(0, result=[])
    )
    vision_task = (
        _describe_media(item, llm)
        if triage.needsVision and item.media
        else asyncio.sleep(0, result="")
    )
    citations: list[SearchCitation]
    vision_summary: str
    citations, vision_summary = await asyncio.gather(search_task, vision_task)

    banned = list(dict.fromkeys([*DEFAULT_BANNED_PHRASES, *voice.bannedPhrases]))
    platform_rule = (
        "Keep reply punchy, direct, specific to the post/thread, and under 200 characters."
        if item.platform == "x" and not item.isDM
        else "Write a structured, thoughtful professional reply with clean paragraph breaks."
    )
    dm_rule = (
        "This is a DM conversation. Synthesize the prior turns and end with a natural open-ended follow-up question."
        if item.isDM
        else ""
    )
    angle_rule = f"Tone/angle adjustment: {tone_hint}." if tone_hint else ""

    system = (
        "Draft ONE original, accurate first-person reply responding TO the author's post and thread context in the user's exact voice. "
        "NEVER copy, repeat, or echo the author's tweet as your own statement. "
        "Avoid generic greetings unless the post is literally a 'let's connect' invite — in that case introduce the user's real stack from knowledgeBase.\n"
        f"Voice rules: {voice.model_dump(exclude={'bannedPhrases'})}\n"
        f"STRICTLY FORBIDDEN WORDS: {banned}\n"
        f"{platform_rule} {dm_rule} {angle_rule}\n"
        "Return JSON {\"draftText\": str, \"summaryBullets\": [str, str] | null, \"confidence\": int}."
    )
    local_compact = llm.is_local_only
    max_rag = 2 if local_compact else 4
    trimmed_chunks = [c[:320] for c in rag_chunks[:max_rag]]
    context = {
        "replyingToAuthor": item.author,
        "authorHandle": item.authorHandle,
        "authorsOriginalPost": item.text[:480 if local_compact else 600],
        "threadContext": (item.threadContext or [])[:2 if local_compact else 3],
        "isDM": item.isDM,
        "dmHistory": [d.model_dump() for d in (item.dmHistory or [])],
        "usersKnowledgeBase": trimmed_chunks,
        "searchCitations": [c.model_dump() for c in citations],
        "visualContext": vision_summary or None,
    }
    draft_max_tokens = (220 if item.platform == "x" and not item.isDM else 320) if local_compact else 480
    res = await llm.complete_json("draft", system, str(context), max_tokens=draft_max_tokens)
    draft_text = _extract_draft_text(res)
    if not draft_text or _is_echo_of_post(draft_text, item.text):
        retry = await _retry_non_empty_draft(item, rag_chunks, voice, llm, tone_hint=tone_hint)
        if retry and not _is_echo_of_post(retry, item.text):
            draft_text = retry
    if not draft_text:
        return None

    raw_bullets = res.get("summaryBullets")
    bullets = (
        (str(raw_bullets[0]), str(raw_bullets[1]))
        if isinstance(raw_bullets, list) and len(raw_bullets) == 2
        else None
    )
    return DraftResult(
        itemId=item.id,
        platform=item.platform,
        score=triage.score,
        summaryBullets=bullets,
        searchCitations=citations,
        draftText=draft_text,
        confidence=max(1, min(10, int(res.get("confidence", triage.score)))),
        isControversialOrMeme=triage.isControversialOrMeme,
    )


async def draft_batch(
    kept: list[tuple[NormalizedSocialItem, TriageResult, list[str]]],
    voice: VoiceFingerprint,
    llm: LLMRouter,
    search_svc: SearchService,
) -> list[DraftResult]:
    if not kept:
        return []
    if len(kept) == 1:
        item, triage, chunks = kept[0]
        single = await draft_for_item(item, triage, chunks, voice, llm, search_svc, min_score=1)
        return [single] if single else []

    async def enrich(item: NormalizedSocialItem, triage: TriageResult):
        cites = (
            await search_svc.search(triage.searchQuery or item.text[:120], max_results=2)
            if triage.needsWebSearch
            else []
        )
        vis = await _describe_media(item, llm) if triage.needsVision and item.media else ""
        return cites, vis

    enriched = await asyncio.gather(*(enrich(it, tr) for it, tr, _ in kept))
    banned = list(dict.fromkeys([*DEFAULT_BANNED_PHRASES, *voice.bannedPhrases]))
    system = (
        "Draft a dedicated, customized reply for EACH post below in the user's authentic voice.\n"
        f"Voice rules: {voice.model_dump(exclude={'bannedPhrases'})}\n"
        f"STRICTLY FORBIDDEN WORDS: {banned}\n"
        "For X feed replies: punchy, specific to the post & threadContext, under 200 chars. For LinkedIn: thoughtful paragraphs. "
        "For DMs: synthesize prior turns and end with a natural follow-up question.\n"
        "Return JSON {\"drafts\": [{\"itemId\": str, \"draftText\": str, "
        "\"summaryBullets\": [str, str] | null, \"confidence\": int}]}."
    )
    payload = [
        {
            "idx": i,
            "itemId": it.id,
            "platform": it.platform,
            "author": it.author,
            "isDM": it.isDM,
            "text": it.text[:600],
            "threadContext": (it.threadContext or [])[:2],
            "dmHistory": [d.model_dump() for d in (it.dmHistory or [])],
            "knowledgeBase": chunks[:3],
            "searchCitations": [c.model_dump() for c in cites],
            "visualContext": vis or None,
        }
        for i, ((it, _tr, chunks), (cites, vis)) in enumerate(zip(kept, enriched, strict=True))
    ]
    res = await llm.complete_json("draft", system, str(payload), max_tokens=1200)
    rows = res.get("drafts") or res.get("replies") or []
    by_id: dict[str, dict] = {}
    for pos, d in enumerate(rows):
        if not isinstance(d, dict):
            continue
        if d.get("itemId"):
            by_id[str(d["itemId"])] = d
        if isinstance(d.get("idx"), int) and 0 <= d["idx"] < len(kept):
            by_id.setdefault(kept[d["idx"]][0].id, d)
        elif pos < len(kept) and not d.get("itemId"):
            by_id.setdefault(kept[pos][0].id, d)

    out: list[DraftResult] = []
    for (it, tr, _chunks), (cites, _vis) in zip(kept, enriched, strict=True):
        row = by_id.get(it.id)
        if not row:
            continue
        draft_text = _extract_draft_text(row)
        if not draft_text:
            continue
        raw_b = row.get("summaryBullets")
        bullets = (
            (str(raw_b[0]), str(raw_b[1]))
            if isinstance(raw_b, list) and len(raw_b) == 2
            else None
        )
        out.append(
            DraftResult(
                itemId=it.id,
                platform=it.platform,
                score=tr.score,
                summaryBullets=bullets,
                searchCitations=cites,
                draftText=draft_text,
                confidence=max(1, min(10, int(row.get("confidence", tr.score)))),
                isControversialOrMeme=tr.isControversialOrMeme,
            )
        )
    return out


_EXTERNAL_URL_RE = re.compile(r"https?://(?!(?:x|twitter|pic\.x|t)\.com)\S+", re.IGNORECASE)


async def process_single_item(
    item: NormalizedSocialItem,
    goals: str,
    rag_chunks: list[str],
    voice: VoiceFingerprint,
    llm: LLMRouter,
    search_svc: SearchService,
    min_score: int = 1,
    tone_hint: str | None = None,
) -> DraftResult | None:
    has_ext_url = bool(_EXTERNAL_URL_RE.search(item.text))
    has_media = len(item.media) > 0

    # Fast single-pass path: simple text posts skip separate triage + search + vision roundtrips
    if min_score <= 2 and not has_ext_url and not has_media and not tone_hint:
        local_compact = llm.is_local_only
        if local_compact:
            short_kb = (rag_chunks[0][:180] if rag_chunks else "")
            limit_note = "under 180 chars" if item.platform == "x" and not item.isDM else "2-3 concise sentences"
            system = (
                f"Reply as a real engineer ({goals[:80] or 'AI & backend'}) TO {item.author} in {limit_note}. "
                "Do not echo their post. Return JSON {\"score\": int, \"draftText\": str}."
            )
            user_text = (
                f"Author: {item.author}\n"
                f"Post: {item.text[:320]}\n"
                f"My background: {short_kb}"
            )
            res = await llm.complete_json(
                "triage",
                system,
                user_text,
                max_tokens=120 if item.platform == "x" and not item.isDM else 200,
            )
        else:
            banned = list(dict.fromkeys([*DEFAULT_BANNED_PHRASES, *voice.bannedPhrases]))
            platform_rule = (
                "Punchy, direct, specific to the tweet & threadContext, under 200 chars."
                if item.platform == "x" and not item.isDM
                else "Structured professional reply with clean paragraph breaks."
            )
            dm_rule = (
                "DM: synthesize prior turns and end with an open-ended follow-up question."
                if item.isDM
                else ""
            )
            bullet_rule = (
                "Include summaryBullets (2 concise strings)"
                if len(item.text) > 160
                else "summaryBullets: null"
            )
            system = (
                f"Score relevance 1-10 for goals ({goals or 'AI engineering, startups'}) and draft an original first-person reply TO {item.author} in the user's exact voice.\n"
                "NEVER repeat or echo the author's original tweet back at them. If it's a 'let's connect' post, reply introducing the user's AI/RAG background from usersKnowledgeBase.\n"
                f"Voice: {voice.model_dump(exclude={'bannedPhrases'})}\n"
                f"FORBIDDEN WORDS: {banned}\n"
                f"{platform_rule} {dm_rule} {bullet_rule}\n"
                "Return JSON {\"score\": int, \"draftText\": str, \"summaryBullets\": [str, str] | null, \"isControversialOrMeme\": bool}."
            )
            context = {
                "replyingToAuthor": item.author,
                "authorHandle": item.authorHandle,
                "authorsOriginalPost": item.text[:600],
                "threadContext": (item.threadContext or [])[:3],
                "isDM": item.isDM,
                "dmHistory": [d.model_dump() for d in (item.dmHistory or [])],
                "usersKnowledgeBase": rag_chunks[:3],
            }
            res = await llm.complete_json("triage", system, str(context), max_tokens=420)
        score = max(1, min(10, int(res.get("score", 5))))
        if score < min_score:
            return None
        draft_text = _extract_draft_text(res)
        if not draft_text or _is_echo_of_post(draft_text, item.text):
            retry = await _retry_non_empty_draft(item, rag_chunks, voice, llm)
            if retry and not _is_echo_of_post(retry, item.text):
                draft_text = retry
        if not draft_text:
            return None
        raw_b = res.get("summaryBullets")
        bullets = (
            (str(raw_b[0]), str(raw_b[1]))
            if isinstance(raw_b, list) and len(raw_b) == 2
            else None
        )
        return DraftResult(
            itemId=item.id,
            platform=item.platform,
            score=score,
            summaryBullets=bullets,
            searchCitations=[],
            draftText=draft_text,
            confidence=score,
            isControversialOrMeme=bool(res.get("isControversialOrMeme", False)),
        )

    triages = await triage_items([item], goals, llm)
    return await draft_for_item(
        item, triages[0], rag_chunks, voice, llm, search_svc, min_score=min_score, tone_hint=tone_hint
    )
