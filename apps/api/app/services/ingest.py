import io
import re
import httpx
import pymupdf
from docx import Document
from app.models import DEFAULT_BANNED_PHRASES, VoiceFingerprint
from app.services.llm_router import LLMRouter


def extract_resume_text(filename: str, raw_bytes: bytes) -> str:
    lower = filename.lower()
    if lower.endswith(".pdf"):
        with pymupdf.open(stream=raw_bytes, filetype="pdf") as doc:
            return "\n\n".join(page.get_text("text").strip() for page in doc).strip()
    if lower.endswith(".docx"):
        doc = Document(io.BytesIO(raw_bytes))
        return "\n".join(p.text.strip() for p in doc.paragraphs if p.text.strip())
    if lower.endswith((".txt", ".md")):
        return raw_bytes.decode("utf-8", errors="replace").strip()
    raise ValueError(f"Unsupported file type: {filename}")


async def fetch_markdown_url(
    url: str, jina_base: str = "https://r.jina.ai", http: httpx.AsyncClient | None = None
) -> str:
    if not url.strip():
        return ""
    owns = http is None
    client = http or httpx.AsyncClient(timeout=12.0, follow_redirects=True)
    try:
        target = f"{jina_base.rstrip('/')}/{url}"
        resp = await client.get(target)
        if resp.status_code < 400 and resp.text.strip():
            return re.sub(r"\n{3,}", "\n\n", resp.text.strip())[:16_000]
        fallback = await client.get(url)
        fallback.raise_for_status()
        return re.sub(r"\s+", " ", fallback.text)[:16_000]
    finally:
        if owns:
            await client.aclose()


def chunk_text(text: str, max_chars: int = 800, overlap: int = 120) -> list[str]:
    cleaned = re.sub(r"\n{3,}", "\n\n", text.strip())
    if not cleaned:
        return []
    if len(cleaned) <= max_chars:
        return [cleaned]

    chunks: list[str] = []
    start = 0
    while start < len(cleaned):
        end = min(len(cleaned), start + max_chars)
        if end < len(cleaned):
            split = cleaned.rfind("\n\n", start, end)
            if split > start + max_chars // 3:
                end = split
        chunk = cleaned[start:end].strip()
        if chunk:
            chunks.append(chunk)
        if end >= len(cleaned):
            break
        start = max(end - overlap, start + 1)
    return chunks


def _as_str_list(val: object) -> list[str]:
    if isinstance(val, list):
        return [str(x).strip() for x in val if str(x).strip()]
    if isinstance(val, str) and val.strip():
        return [val.strip()]
    return []


async def extract_voice_fingerprint(
    samples: list[str], llm: LLMRouter
) -> VoiceFingerprint:
    joined = "\n---\n".join(s.strip() for s in samples[:20] if s.strip())
    system = (
        "Analyze the user's real social posts and return JSON matching keys: "
        "toneMarkers (list[str]), avgSentenceLength (float), casingStyle (str), "
        "punctuationHabits (list[str]), technicalDensity ('low'|'medium'|'high'), "
        "bannedPhrases (list[str]), fewShotAnchors (list[str] of 3 short examples)."
    )
    raw = await llm.complete_json("triage", system, joined, max_tokens=450)
    density_raw = str(raw.get("technicalDensity", "medium")).lower()
    density = "high" if "high" in density_raw else ("low" if "low" in density_raw else "medium")
    try:
        avg_len = float(raw.get("avgSentenceLength", 14.0))
    except (TypeError, ValueError):
        avg_len = 14.0

    normalized = {
        "toneMarkers": _as_str_list(raw.get("toneMarkers")),
        "avgSentenceLength": avg_len,
        "casingStyle": str(raw.get("casingStyle") or "standard"),
        "punctuationHabits": _as_str_list(raw.get("punctuationHabits")),
        "technicalDensity": density,
        "bannedPhrases": list(
            dict.fromkeys([*DEFAULT_BANNED_PHRASES, *_as_str_list(raw.get("bannedPhrases"))])
        ),
        "fewShotAnchors": _as_str_list(raw.get("fewShotAnchors"))
        or [s.strip() for s in samples[:3] if s.strip()],
    }
    return VoiceFingerprint.model_validate(normalized)
