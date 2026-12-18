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
    urls = [m.url for m in item.media if m.url][:3]
    if not urls:
        return ""
    content: list[dict[str, Any]] = [
        {"type": "text", "text": "Summarize chart numbers, code, or technical meaning in 2 concise lines as JSON {\"visualSummary\": str}."}
    ]
    for url in urls:
        content.append({"type": "image_url", "image_url": {"url": url}})
    res = await llm.complete_json("vision", "Extract concise factual context from attached images.", content)
    return str(res.get("visualSummary", ""))


async def draft_for_item(
    item: NormalizedSocialItem,
    triage: TriageResult,
    rag_chunks: list[str],
    voice: VoiceFingerprint,
    llm: LLMRouter,
    search_svc: SearchService,
    min_score: int = MIN_SCORE,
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
        "Keep reply punchy, direct, and under 200 characters."
        if item.platform == "x" and not item.isDM
        else "Write a structured, thoughtful professional reply with clean paragraph breaks."
    )
    dm_rule = (
        "This is a DM conversation. Synthesize the prior turns and end with a natural open-ended follow-up question."
        if item.isDM
        else ""
    )

    system = (
        f"Draft a high-signal reply in the user's exact voice.\n"
        f"Voice rules: {voice.model_dump(exclude={'bannedPhrases'})}\n"
        f"STRICTLY FORBIDDEN WORDS: {banned}\n"
        f"{platform_rule} {dm_rule}\n"
        "Return JSON {\"draftText\": str, \"summaryBullets\": [str, str] | null, \"confidence\": int}."
    )
    context = {
        "item": item.model_dump(include={"platform", "author", "text", "isDM", "dmHistory", "threadContext"}),
        "knowledgeBase": rag_chunks[:4],
        "searchCitations": [c.model_dump() for c in citations],
        "visualContext": vision_summary or None,
    }
    res = await llm.complete_json("draft", system, str(context))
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
        draftText=str(res.get("draftText", "")).strip(),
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
        "For X feed replies: punchy, specific, under 200 chars. For LinkedIn: thoughtful paragraphs. "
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
            "dmHistory": [d.model_dump() for d in (it.dmHistory or [])],
            "knowledgeBase": chunks[:3],
            "searchCitations": [c.model_dump() for c in cites],
            "visualContext": vis or None,
        }
        for i, ((it, _tr, chunks), (cites, vis)) in enumerate(zip(kept, enriched, strict=True))
    ]
    res = await llm.complete_json("draft", system, str(payload), max_tokens=700)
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
        if not row or not str(row.get("draftText", "")).strip():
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
                draftText=str(row["draftText"]).strip(),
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
) -> DraftResult | None:
    has_ext_url = bool(_EXTERNAL_URL_RE.search(item.text))
    has_media = len(item.media) > 0

    # Fast single-pass path: simple text posts skip separate triage + search + vision roundtrips
    if min_score <= 2 and not has_ext_url and not has_media:
        banned = list(dict.fromkeys([*DEFAULT_BANNED_PHRASES, *voice.bannedPhrases]))
        platform_rule = (
            "Punchy, direct, under 200 chars."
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
            f"Score relevance 1-10 for goals ({goals or 'AI engineering, startups'}) and draft a reply in user's exact voice.\n"
            f"Voice: {voice.model_dump(exclude={'bannedPhrases'})}\n"
            f"FORBIDDEN WORDS: {banned}\n"
            f"{platform_rule} {dm_rule} {bullet_rule}\n"
            "Return JSON {\"score\": int, \"draftText\": str, \"summaryBullets\": [str, str] | null, \"isControversialOrMeme\": bool}."
        )
        context = {
            "author": item.author,
            "text": item.text[:600],
            "isDM": item.isDM,
            "dmHistory": [d.model_dump() for d in (item.dmHistory or [])],
            "knowledgeBase": rag_chunks[:3],
        }
        res = await llm.complete_json("triage", system, str(context), max_tokens=220)
        score = max(1, min(10, int(res.get("score", 5))))
        if score < min_score:
            return None
        raw_b = res.get("summaryBullets")
        bullets = (
            (str(raw_b[0]), str(raw_b[1]))
            if isinstance(raw_b, list) and len(raw_b) == 2
            else None
        )
        draft_text = str(res.get("draftText", "")).strip()
        if not draft_text:
            return None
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
        item, triages[0], rag_chunks, voice, llm, search_svc, min_score=min_score
    )
