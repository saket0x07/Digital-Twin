import re
from typing import Literal
from urllib.parse import urlparse
from pydantic import BaseModel, Field, field_validator

PlatformId = Literal["x", "linkedin"]

DEFAULT_BANNED_PHRASES = ["delve", "game-changer", "tapestry", "testament"]

_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def validate_http_url(
    value: str | None,
    field_name: str = "url",
    max_len: int = 300,
) -> str | None:
    if value is None:
        return None
    cleaned = value.strip()
    if cleaned == "":
        return ""
    if len(cleaned) > max_len:
        raise ValueError(f"{field_name} must be at most {max_len} characters")
    parsed = urlparse(cleaned)
    if parsed.scheme.lower() not in {"http", "https"} or not parsed.netloc:
        raise ValueError(f"{field_name} must be a valid http:// or https:// URL")
    return cleaned


def _validate_optional_text(value: str | None, max_len: int, field_name: str) -> str | None:
    if value is None:
        return None
    cleaned = value.strip()
    if len(cleaned) > max_len:
        raise ValueError(f"{field_name} must be at most {max_len} characters")
    return cleaned


def _validate_str_list(
    value: list[str] | None,
    max_items: int,
    max_item_len: int,
    field_name: str,
) -> list[str] | None:
    if value is None:
        return None
    cleaned = [str(item).strip() for item in value if str(item).strip()]
    if len(cleaned) > max_items:
        raise ValueError(f"{field_name} supports at most {max_items} items")
    for item in cleaned:
        if len(item) > max_item_len:
            raise ValueError(f"Each item in {field_name} must be at most {max_item_len} characters")
    return cleaned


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

    @field_validator("url")
    @classmethod
    def _val_url(cls, value: str) -> str:
        return validate_http_url(value, "url", max_len=2048) or ""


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

    @field_validator("itemUrl")
    @classmethod
    def _val_item_url(cls, value: str) -> str:
        return validate_http_url(value, "itemUrl", max_len=2048) or ""


class SignupRequest(BaseModel):
    email: str
    password: str
    fullName: str = ""

    @field_validator("email")
    @classmethod
    def _validate_email(cls, value: str) -> str:
        cleaned = value.strip().lower()
        if not cleaned or len(cleaned) > 320 or not _EMAIL_RE.match(cleaned):
            raise ValueError("Enter a valid email address")
        return cleaned

    @field_validator("password")
    @classmethod
    def _validate_password(cls, value: str) -> str:
        if len(value) < 6 or len(value) > 256:
            raise ValueError("Password must be between 6 and 256 characters")
        return value

    @field_validator("fullName")
    @classmethod
    def _validate_full_name(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) > 120:
            raise ValueError("fullName must be at most 120 characters")
        return cleaned


class AuthUserSummary(BaseModel):
    id: str
    email: str
    fullName: str = ""


class AuthSignupResponse(BaseModel):
    accessToken: str
    refreshToken: str
    user: AuthUserSummary
    onboardingCompleted: bool = False


class AuthMeResponse(BaseModel):
    userId: str
    email: str = ""
    fullName: str = ""
    onboardingCompleted: bool = False


class KnowledgeSourceSummary(BaseModel):
    id: str
    sourceType: str
    sourceUrl: str | None = None
    status: str = "ready"
    createdAt: str


class VoiceCalibrationProfile(VoiceFingerprint):
    platform: Literal["global", "x", "linkedin"] = "global"
    updatedAt: str | None = None


class VoiceCalibrationUpdate(BaseModel):
    platform: Literal["global", "x", "linkedin"] = "global"
    toneMarkers: list[str] | None = None
    avgSentenceLength: float | None = Field(default=None, ge=1.0, le=100.0)
    casingStyle: str | None = None
    punctuationHabits: list[str] | None = None
    technicalDensity: Literal["low", "medium", "high"] | None = None
    bannedPhrases: list[str] | None = None
    fewShotAnchors: list[str] | None = None

    @field_validator("toneMarkers")
    @classmethod
    def _val_tone_markers(cls, v: list[str] | None) -> list[str] | None:
        return _validate_str_list(v, 20, 60, "toneMarkers")

    @field_validator("casingStyle")
    @classmethod
    def _val_casing(cls, v: str | None) -> str | None:
        return _validate_optional_text(v, 60, "casingStyle")

    @field_validator("punctuationHabits")
    @classmethod
    def _val_punctuation(cls, v: list[str] | None) -> list[str] | None:
        return _validate_str_list(v, 20, 60, "punctuationHabits")

    @field_validator("bannedPhrases")
    @classmethod
    def _val_banned(cls, v: list[str] | None) -> list[str] | None:
        return _validate_str_list(v, 50, 80, "bannedPhrases")

    @field_validator("fewShotAnchors")
    @classmethod
    def _val_anchors(cls, v: list[str] | None) -> list[str] | None:
        return _validate_str_list(v, 30, 1000, "fewShotAnchors")


class ProfileUpdateRequest(BaseModel):
    fullName: str | None = None
    headline: str | None = None
    company: str | None = None
    location: str | None = None
    bio: str | None = None
    githubUrl: str | None = None
    portfolioUrl: str | None = None
    networkingGoals: str | None = None
    targetPersonas: list[str] | None = None
    autopilotConsentAccepted: bool | None = None
    autopilotDailyCap: int | None = Field(default=None, ge=1, le=15)
    voiceCalibration: VoiceCalibrationUpdate | None = None

    @field_validator("fullName")
    @classmethod
    def _val_full_name(cls, v: str | None) -> str | None:
        return _validate_optional_text(v, 120, "fullName")

    @field_validator("headline")
    @classmethod
    def _val_headline(cls, v: str | None) -> str | None:
        return _validate_optional_text(v, 160, "headline")

    @field_validator("company")
    @classmethod
    def _val_company(cls, v: str | None) -> str | None:
        return _validate_optional_text(v, 120, "company")

    @field_validator("location")
    @classmethod
    def _val_location(cls, v: str | None) -> str | None:
        return _validate_optional_text(v, 120, "location")

    @field_validator("bio")
    @classmethod
    def _val_bio(cls, v: str | None) -> str | None:
        return _validate_optional_text(v, 1000, "bio")

    @field_validator("githubUrl")
    @classmethod
    def _val_github(cls, v: str | None) -> str | None:
        return validate_http_url(v, "githubUrl")

    @field_validator("portfolioUrl")
    @classmethod
    def _val_portfolio(cls, v: str | None) -> str | None:
        return validate_http_url(v, "portfolioUrl")

    @field_validator("networkingGoals")
    @classmethod
    def _val_goals(cls, v: str | None) -> str | None:
        return _validate_optional_text(v, 1000, "networkingGoals")

    @field_validator("targetPersonas")
    @classmethod
    def _val_personas(cls, v: list[str] | None) -> list[str] | None:
        return _validate_str_list(v, 20, 60, "targetPersonas")


class OnboardingCompleteRequest(ProfileUpdateRequest):
    fullName: str

    @field_validator("fullName")
    @classmethod
    def _val_required_full_name(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("fullName is required")
        if len(cleaned) > 120:
            raise ValueError("fullName must be at most 120 characters")
        return cleaned


class OnboardingStatusResponse(BaseModel):
    onboardingCompleted: bool
    onboardingCompletedAt: str | None = None


class ProfileResponse(BaseModel):
    id: str
    email: str = ""
    fullName: str = ""
    headline: str = ""
    company: str = ""
    location: str = ""
    bio: str = ""
    githubUrl: str = ""
    portfolioUrl: str = ""
    networkingGoals: str = ""
    targetPersonas: list[str] = Field(default_factory=list)
    onboardingCompleted: bool = False
    onboardingCompletedAt: str | None = None
    autopilotConsentAccepted: bool = False
    autopilotConsentAt: str | None = None
    autopilotDailyCap: int = 12
    knowledgeSources: list[KnowledgeSourceSummary] = Field(default_factory=list)
    knowledgeChunkCount: int = 0
    voiceFingerprint: VoiceCalibrationProfile | None = None
