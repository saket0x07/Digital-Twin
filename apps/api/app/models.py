from typing import Literal
from pydantic import BaseModel, Field

PlatformId = Literal["x", "linkedin"]

DEFAULT_BANNED_PHRASES = ["delve", "game-changer", "tapestry", "testament"]


class DmTurn(BaseModel):
    sender: Literal["self", "other"]
    authorName: str
    text: str
    timestamp: str | None = None


class ExtractedMedia(BaseModel):
    type: Literal["image", "video_poster", "svg_chart"]
    url: str | None = None
    altText: str | None = None


class NormalizedSocialItem(BaseModel):
    id: str
    platform: PlatformId
    url: str
    author: str
    authorHandle: str | None = None
    authorBio: str | None = None
    text: str
    isDM: bool = False
    dmHistory: list[DmTurn] | None = None
    threadContext: list[str] | None = None
    media: list[ExtractedMedia] = Field(default_factory=list)
    capturedAt: str


class TriageResult(BaseModel):
    itemId: str
    score: int = Field(ge=1, le=10)
    reason: str = ""
    needsWebSearch: bool = False
    searchQuery: str | None = None
    needsVision: bool = False
    isControversialOrMeme: bool = False


class SearchCitation(BaseModel):
    title: str
    url: str
    snippet: str = ""


class DraftResult(BaseModel):
    itemId: str
    platform: PlatformId
    score: int = Field(ge=1, le=10)
    summaryBullets: tuple[str, str] | None = None
    searchCitations: list[SearchCitation] = Field(default_factory=list)
    draftText: str
    confidence: int = Field(ge=1, le=10)
    isControversialOrMeme: bool = False


class VoiceFingerprint(BaseModel):
    toneMarkers: list[str] = Field(default_factory=list)
    avgSentenceLength: float = 14.0
    casingStyle: str = "standard"
    punctuationHabits: list[str] = Field(default_factory=list)
    technicalDensity: Literal["low", "medium", "high"] = "medium"
    bannedPhrases: list[str] = Field(default_factory=lambda: list(DEFAULT_BANNED_PHRASES))
    fewShotAnchors: list[str] = Field(default_factory=list)


class BatchProcessRequest(BaseModel):
    items: list[NormalizedSocialItem]
    minScore: int = Field(default=1, ge=1, le=10)


class BatchProcessResponse(BaseModel):
    drafts: list[DraftResult]
    droppedCount: int


class SingleProcessRequest(BaseModel):
    item: NormalizedSocialItem
    minScore: int = Field(default=1, ge=1, le=10)
    bypassCache: bool = False
    toneHint: str | None = None


class SingleProcessResponse(BaseModel):
    draft: DraftResult | None = None
    dropped: bool = False


class VoiceIngestRequest(BaseModel):
    platform: Literal["x", "linkedin", "global"] = "global"
    samples: list[str] = Field(min_length=3, max_length=30)


class ActionLogPayload(BaseModel):
    platform: PlatformId
    itemId: str
    itemUrl: str
    isDM: bool = False
    relevanceScore: int = Field(ge=1, le=10)
    mode: Literal["copilot", "autopilot"] = "copilot"
    status: Literal[
        "queued", "suggested", "approved", "edited_and_approved", "auto_posted", "dismissed"
    ]
    draftText: str
    finalText: str | None = None
    searchUsed: bool = False
    visionUsed: bool = False
    authorName: str | None = None
    authorHandle: str | None = None
    postText: str | None = None
    summaryBullets: tuple[str, str] | None = None
