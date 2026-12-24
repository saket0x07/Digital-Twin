import io
import fitz
import httpx
import pytest
from docx import Document
from app.config import Settings
from app.models import DEFAULT_BANNED_PHRASES
from app.services.ingest import (
    chunk_text,
    extract_resume_text,
    extract_voice_fingerprint,
    fetch_markdown_url,
)
from app.services.llm_router import LLMRouter


def test_extract_pdf_and_docx_and_chunking():
    pdf = fitz.open()
    page = pdf.new_page()
    page.insert_text((72, 72), "Built distributed FastAPI and pgvector RAG pipelines.")
    pdf_bytes = pdf.tobytes()
    assert "pgvector RAG pipelines" in extract_resume_text("resume.pdf", pdf_bytes)

    doc = Document()
    doc.add_paragraph("Staff engineer specializing in TypeScript and AI agents.")
    buf = io.BytesIO()
    doc.save(buf)
    assert "Staff engineer" in extract_resume_text("cv.docx", buf.getvalue())

    long_text = "\n\n".join([f"Paragraph {i}: " + ("x" * 180) for i in range(6)])
    chunks = chunk_text(long_text, max_chars=450, overlap=60)
    assert len(chunks) >= 3


@pytest.mark.asyncio
async def test_fetch_markdown_url_uses_jina_reader():
    async def handler(request: httpx.Request) -> httpx.Response:
        assert str(request.url) == "https://r.jina.ai/https://example.com/bio"
        return httpx.Response(200, text="# Portfolio\n\nOpen-source contributor.")

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        md = await fetch_markdown_url("https://example.com/bio", http=client)
        assert "Open-source contributor." in md


@pytest.mark.asyncio
async def test_voice_fingerprint_enforces_default_banned_phrases():
    class StubLLM(LLMRouter):
        def __init__(self):
            super().__init__(Settings(openrouter_api_key="stub"))

        async def complete_json(self, tier, system_prompt, user_content, max_tokens=260):
            return {
                "toneMarkers": ["direct", "technical"],
                "avgSentenceLength": 11.5,
                "casingStyle": "lowercase_casual",
                "punctuationHabits": ["em-dash"],
                "technicalDensity": "high",
                "bannedPhrases": ["synergy"],
                "fewShotAnchors": ["shipped v2 today — latency cut 40%"],
            }

    fp = await extract_voice_fingerprint(
        ["shipped v2 today — latency cut 40%", "pgvector beats naive flat scan", "keeping prompts tiny"],
        StubLLM(),
    )
    for phrase in DEFAULT_BANNED_PHRASES:
        assert phrase in fp.bannedPhrases
    assert "synergy" in fp.bannedPhrases


def test_extract_resume_profile_details():
    from app.services.ingest import extract_resume_profile_details

    sample = """Saket Gupta
AI & Backend Engineer
Noida, Uttar Pradesh
https://github.com/saket0x07 | https://saket.dev

Summary
Building local RAG pipelines, FastAPI backends, and agentic developer tools.

Experience
Software Engineer Intern
"""
    extracted = extract_resume_profile_details(sample)
    assert extracted["fullName"] == "Saket Gupta"
    assert extracted["headline"] == "AI & Backend Engineer"
    assert extracted["location"] == "Noida, Uttar Pradesh"
    assert extracted["githubUrl"] == "https://github.com/saket0x07"
    assert extracted["portfolioUrl"] == "https://saket.dev"
    assert "RAG pipelines" in (extracted["bio"] or "")
