from __future__ import annotations

from copy import deepcopy
from dataclasses import dataclass
from types import SimpleNamespace
from typing import Any
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.config import Settings, get_settings
from app.main import app
from app.models import DEFAULT_BANNED_PHRASES
from app.routers import agent as agent_router
from app.routers import auth as auth_router
from app.routers import ingest as ingest_router
from app.services.llm_router import LLMRouter

_BASE_0001_PROFILE_COLS = {
    "id",
    "email",
    "full_name",
    "networking_goals",
    "target_personas",
    "autopilot_consent_at",
    "autopilot_daily_cap",
    "created_at",
    "updated_at",
}
_EXT_0005_PROFILE_COLS = {
    "onboarding_completed",
    "onboarding_completed_at",
    "headline",
    "company",
    "location",
    "bio",
    "github_url",
    "portfolio_url",
}


@dataclass
class _UserRecord:
    id: str
    email: str
    password: str
    user_metadata: dict[str, Any]


class _FakeAuthAdmin:
    def __init__(self, store: FakeSupabaseStore) -> None:
        self._store = store

    def create_user(self, payload: dict[str, Any]) -> SimpleNamespace:
        email = str(payload["email"]).strip().lower()
        for existing in self._store.users_by_id.values():
            if existing.email == email:
                raise RuntimeError("User already registered (email_exists)")
        uid = f"user-{len(self._store.users_by_id) + 1}"
        meta = deepcopy(payload.get("user_metadata") or {})
        rec = _UserRecord(
            id=uid,
            email=email,
            password=str(payload["password"]),
            user_metadata=meta,
        )
        self._store.users_by_id[uid] = rec
        self._store.tokens[f"tok-{uid}"] = uid
        return SimpleNamespace(
            user=SimpleNamespace(id=rec.id, email=rec.email, user_metadata=deepcopy(rec.user_metadata))
        )

    def get_user_by_id(self, user_id: str) -> SimpleNamespace:
        rec = self._store.users_by_id.get(user_id)
        if not rec:
            raise KeyError(user_id)
        return SimpleNamespace(
            user=SimpleNamespace(id=rec.id, email=rec.email, user_metadata=deepcopy(rec.user_metadata))
        )

    def update_user_by_id(self, user_id: str, payload: dict[str, Any]) -> SimpleNamespace:
        rec = self._store.users_by_id[user_id]
        rec.user_metadata = deepcopy(payload.get("user_metadata") or {})
        return SimpleNamespace(
            user=SimpleNamespace(id=rec.id, email=rec.email, user_metadata=deepcopy(rec.user_metadata))
        )


class _FakeAuthClient:
    def __init__(self, store: FakeSupabaseStore) -> None:
        self._store = store
        self.admin = _FakeAuthAdmin(store)

    def sign_in_with_password(self, creds: dict[str, Any]) -> SimpleNamespace:
        email = str(creds["email"]).strip().lower()
        password = str(creds["password"])
        for rec in self._store.users_by_id.values():
            if rec.email == email and rec.password == password:
                return SimpleNamespace(
                    session=SimpleNamespace(
                        access_token=f"tok-{rec.id}",
                        refresh_token=f"ref-{rec.id}",
                    )
                )
        raise RuntimeError("Invalid login credentials")

    def get_user(self, token: str) -> SimpleNamespace:
        uid = self._store.tokens.get(token)
        if not uid or uid not in self._store.users_by_id:
            raise RuntimeError("Invalid JWT")
        rec = self._store.users_by_id[uid]
        return SimpleNamespace(
            user=SimpleNamespace(id=rec.id, email=rec.email, user_metadata=deepcopy(rec.user_metadata))
        )


class _FakeQuery:
    def __init__(self, store: FakeSupabaseStore, table_name: str) -> None:
        self._store = store
        self._table = table_name
        self._op: str = "select"
        self._cols: str = "*"
        self._count: str | None = None
        self._head: bool = False
        self._filters: list[tuple[str, Any]] = []
        self._order_col: str | None = None
        self._order_desc: bool = False
        self._limit: int | None = None
        self._payload: Any = None
        self._on_conflict: str | None = None

    def select(self, cols: str = "*", count: str | None = None, head: bool = False) -> _FakeQuery:
        self._op = "select"
        self._cols = cols
        self._count = count
        self._head = head
        return self

    def eq(self, col: str, val: Any) -> _FakeQuery:
        self._filters.append((col, val))
        return self

    def order(self, col: str, desc: bool = False) -> _FakeQuery:
        self._order_col = col
        self._order_desc = desc
        return self

    def limit(self, n: int) -> _FakeQuery:
        self._limit = n
        return self

    def upsert(self, row: dict[str, Any], on_conflict: str | None = None) -> _FakeQuery:
        self._op = "upsert"
        self._payload = deepcopy(row)
        self._on_conflict = on_conflict
        return self

    def insert(self, rows: dict[str, Any] | list[dict[str, Any]]) -> _FakeQuery:
        self._op = "insert"
        self._payload = deepcopy(rows)
        return self

    def _check_legacy_columns(self, cols: set[str]) -> None:
        if self._table == "profiles" and self._store.legacy_0001_only:
            bad = cols & _EXT_0005_PROFILE_COLS
            if bad:
                first = sorted(bad)[0]
                raise RuntimeError(
                    f"PGRST204: Could not find the '{first}' column of 'profiles' in the schema cache"
                )

    def execute(self) -> SimpleNamespace:
        rows = self._store.tables[self._table]
        if self._op == "select":
            if self._cols != "*":
                requested = {c.strip() for c in self._cols.split(",") if c.strip()}
                self._check_legacy_columns(requested)
            matched = [
                deepcopy(r)
                for r in rows
                if all(r.get(col) == val for col, val in self._filters)
            ]
            if self._order_col:
                matched.sort(
                    key=lambda r: str(r.get(self._order_col) or ""),
                    reverse=self._order_desc,
                )
            total_count = len(matched)
            if self._limit is not None:
                matched = matched[: self._limit]
            if self._head:
                return SimpleNamespace(data=[], count=total_count)
            return SimpleNamespace(
                data=matched,
                count=total_count if self._count == "exact" else None,
            )

        if self._op == "upsert":
            row = dict(self._payload)
            self._check_legacy_columns(set(row.keys()))
            conflict_cols = [c.strip() for c in (self._on_conflict or "id").split(",")]
            existing_idx = next(
                (
                    idx
                    for idx, existing in enumerate(rows)
                    if all(existing.get(c) == row.get(c) for c in conflict_cols)
                ),
                None,
            )
            if existing_idx is not None:
                merged = {**rows[existing_idx], **row}
                rows[existing_idx] = merged
                return SimpleNamespace(data=[deepcopy(merged)])
            if "id" not in row:
                row["id"] = str(uuid4())
            rows.append(row)
            return SimpleNamespace(data=[deepcopy(row)])

        if self._op == "insert":
            items = self._payload if isinstance(self._payload, list) else [self._payload]
            inserted = []
            for item in items:
                entry = dict(item)
                entry.setdefault("id", str(uuid4()))
                entry.setdefault("created_at", "2026-12-22T10:00:00+00:00")
                rows.append(entry)
                inserted.append(deepcopy(entry))
            return SimpleNamespace(data=inserted)

        raise AssertionError(f"Unsupported op {self._op}")


class FakeSupabaseStore:
    def __init__(self, *, legacy_0001_only: bool = False) -> None:
        self.legacy_0001_only = legacy_0001_only
        self.users_by_id: dict[str, _UserRecord] = {}
        self.tokens: dict[str, str] = {}
        self.tables: dict[str, list[dict[str, Any]]] = {
            "profiles": [],
            "knowledge_sources": [],
            "knowledge_chunks": [],
            "voice_fingerprints": [],
            "activity_logs": [],
        }

    def add_user(
        self,
        user_id: str = "user-1",
        email: str = "ada@example.com",
        password: str = "secret123",
        user_metadata: dict[str, Any] | None = None,
    ) -> str:
        rec = _UserRecord(
            id=user_id,
            email=email,
            password=password,
            user_metadata=deepcopy(user_metadata or {}),
        )
        self.users_by_id[user_id] = rec
        token = f"tok-{user_id}"
        self.tokens[token] = user_id
        return token


class FakeSupabaseClient:
    def __init__(self, store: FakeSupabaseStore) -> None:
        self._store = store
        self.auth = _FakeAuthClient(store)

    def table(self, name: str) -> _FakeQuery:
        return _FakeQuery(self._store, name)


@pytest.fixture
def env(monkeypatch: pytest.MonkeyPatch):
    store = FakeSupabaseStore()
    fake_client = FakeSupabaseClient(store)

    test_settings = Settings(
        _env_file=None,
        supabase_url="https://stub.supabase.co",
        supabase_anon_key="stub-anon-key",
        supabase_service_role_key="stub-service-key",
        openrouter_api_key="stub-or-key",
    )

    monkeypatch.setattr("app.auth.create_client", lambda *_args, **_kwargs: fake_client)
    monkeypatch.setattr("app.routers.auth.create_client", lambda *_args, **_kwargs: fake_client)
    app.dependency_overrides[get_settings] = lambda: test_settings

    auth_router._SIGNUP_IP_BUCKETS.clear()
    auth_router._SIGNUP_EMAIL_BUCKETS.clear()
    agent_router._PROFILE_CACHE.clear()

    client = TestClient(app)
    try:
        yield client, store
    finally:
        app.dependency_overrides.clear()
        auth_router._SIGNUP_IP_BUCKETS.clear()
        auth_router._SIGNUP_EMAIL_BUCKETS.clear()
        agent_router._PROFILE_CACHE.clear()


def _auth_header(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


# ---------------------------------------------------------------------------
# POST /api/auth/signup & GET /api/auth/me
# ---------------------------------------------------------------------------


def test_signup_validation_rejects_bad_email_short_password_and_long_name(env) -> None:
    client, _store = env

    bad_email = client.post(
        "/api/auth/signup",
        json={"email": "not-an-email", "password": "strongpassword", "fullName": "Ada"},
    )
    assert bad_email.status_code == 422

    short_pw = client.post(
        "/api/auth/signup",
        json={"email": "ada@example.com", "password": "12345", "fullName": "Ada"},
    )
    assert short_pw.status_code == 422

    long_name = client.post(
        "/api/auth/signup",
        json={"email": "ada@example.com", "password": "strongpassword", "fullName": "A" * 121},
    )
    assert long_name.status_code == 422


def test_signup_happy_path_and_duplicate_conflict(env) -> None:
    client, store = env

    res = client.post(
        "/api/auth/signup",
        json={
            "email": "  Ada.Lovelace@Example.com ",
            "password": "password123",
            "fullName": "  Ada Lovelace ",
        },
    )
    assert res.status_code == 201
    body = res.json()
    assert body["accessToken"].startswith("tok-")
    assert body["refreshToken"].startswith("ref-")
    assert body["onboardingCompleted"] is False
    assert body["user"]["email"] == "ada.lovelace@example.com"
    assert body["user"]["fullName"] == "Ada Lovelace"

    uid = body["user"]["id"]
    assert store.users_by_id[uid].user_metadata["onboarding_completed"] is False
    assert store.tables["profiles"][0]["email"] == "ada.lovelace@example.com"

    dup = client.post(
        "/api/auth/signup",
        json={"email": "ada.lovelace@example.com", "password": "password123", "fullName": "Ada"},
    )
    assert dup.status_code == 409


def test_signup_rate_limit_isolates_by_email_and_forwarded_ip(env) -> None:
    client, _store = env

    # 5 attempts for alice@example.com from IP 203.0.113.10 -> 6th returns 429
    for _ in range(5):
        r = client.post(
            "/api/auth/signup",
            headers={"X-Forwarded-For": "203.0.113.10, 10.0.0.1"},
            json={"email": "alice@example.com", "password": "password123"},
        )
        assert r.status_code in (201, 409)

    blocked_email = client.post(
        "/api/auth/signup",
        headers={"X-Forwarded-For": "203.0.113.10"},
        json={"email": "alice@example.com", "password": "password123"},
    )
    assert blocked_email.status_code == 429

    # Different email on the same IP still succeeds (IP cap is 20/min)
    other_email = client.post(
        "/api/auth/signup",
        headers={"X-Forwarded-For": "203.0.113.10"},
        json={"email": "bob@example.com", "password": "password123"},
    )
    assert other_email.status_code == 201

    # Exhaust remaining IP slots on 203.0.113.10 (6 used so far -> 14 more allowed)
    for i in range(14):
        r = client.post(
            "/api/auth/signup",
            headers={"X-Forwarded-For": "203.0.113.10"},
            json={"email": f"u{i}@example.com", "password": "password123"},
        )
        assert r.status_code == 201

    blocked_ip = client.post(
        "/api/auth/signup",
        headers={"X-Forwarded-For": "203.0.113.10"},
        json={"email": "fresh@example.com", "password": "password123"},
    )
    assert blocked_ip.status_code == 429

    # Different X-Forwarded-For IP is isolated and succeeds
    other_ip = client.post(
        "/api/auth/signup",
        headers={"X-Forwarded-For": "203.0.113.11"},
        json={"email": "fresh@example.com", "password": "password123"},
    )
    assert other_ip.status_code == 201


def test_auth_me_requires_auth_and_returns_onboarding_status(env) -> None:
    client, store = env

    assert client.get("/api/auth/me").status_code == 401
    assert client.get("/api/auth/me", headers=_auth_header("invalid")).status_code == 401

    token = store.add_user(
        user_id="user-me",
        email="grace@example.com",
        user_metadata={"full_name": "Grace Hopper", "onboarding_completed": False},
    )
    res = client.get("/api/auth/me", headers=_auth_header(token))
    assert res.status_code == 200
    assert res.json() == {
        "userId": "user-me",
        "email": "grace@example.com",
        "fullName": "Grace Hopper",
        "onboardingCompleted": False,
    }


# ---------------------------------------------------------------------------
# GET / PUT / PATCH /api/profile
# ---------------------------------------------------------------------------


def test_profile_preserve_vs_clear_and_validation_bounds(env) -> None:
    client, store = env
    assert client.get("/api/profile").status_code == 401

    token = store.add_user("user-p", "linus@example.com", user_metadata={"full_name": "Linus"})

    # Populate fields via PUT /api/profile
    put_res = client.put(
        "/api/profile",
        headers=_auth_header(token),
        json={
            "fullName": "Linus Torvalds",
            "headline": "Kernel Maintainer",
            "company": "Linux Foundation",
            "location": "Portland, OR",
            "bio": "Building kernels and git.",
            "githubUrl": "https://github.com/torvalds",
            "portfolioUrl": "http://kernel.org",
            "networkingGoals": "Connect with systems engineers",
            "targetPersonas": ["Systems Engineers", "Maintainers"],
            "autopilotConsentAccepted": True,
            "autopilotDailyCap": 15,
        },
    )
    assert put_res.status_code == 200
    data = put_res.json()
    assert data["fullName"] == "Linus Torvalds"
    assert data["headline"] == "Kernel Maintainer"
    assert data["company"] == "Linux Foundation"
    assert data["autopilotConsentAccepted"] is True
    assert data["autopilotConsentAt"] is not None
    assert data["autopilotDailyCap"] == 15

    # PATCH with omitted fields preserves existing values, while "" explicitly clears
    patch_res = client.patch(
        "/api/profile",
        headers=_auth_header(token),
        json={
            "headline": "",
            "portfolioUrl": "",
            "targetPersonas": [],
        },
    )
    assert patch_res.status_code == 200
    patched = patch_res.json()
    assert patched["fullName"] == "Linus Torvalds"
    assert patched["company"] == "Linux Foundation"
    assert patched["bio"] == "Building kernels and git."
    assert patched["githubUrl"] == "https://github.com/torvalds"
    assert patched["headline"] == ""
    assert patched["portfolioUrl"] == ""
    assert patched["targetPersonas"] == []

    # Invalid URL schemes rejected with 422
    for bad_url in ("javascript:alert(1)", "data:text/html,<h1>x</h1>", "ftp://files.example.com", "not-a-url"):
        r_gh = client.patch("/api/profile", headers=_auth_header(token), json={"githubUrl": bad_url})
        r_pf = client.patch("/api/profile", headers=_auth_header(token), json={"portfolioUrl": bad_url})
        assert r_gh.status_code == 422
        assert r_pf.status_code == 422

    # Field length caps & autopilotDailyCap bounds rejected with 422
    invalid_payloads = [
        {"fullName": "x" * 121},
        {"headline": "x" * 161},
        {"company": "x" * 121},
        {"location": "x" * 121},
        {"bio": "x" * 1001},
        {"networkingGoals": "x" * 1001},
        {"githubUrl": "https://example.com/" + "a" * 290},
        {"targetPersonas": [f"p{i}" for i in range(21)]},
        {"targetPersonas": ["x" * 61]},
        {"autopilotDailyCap": 0},
        {"autopilotDailyCap": 16},
    ]
    for bad_payload in invalid_payloads:
        resp = client.patch("/api/profile", headers=_auth_header(token), json=bad_payload)
        assert resp.status_code == 422, f"Expected 422 for {bad_payload}"


def test_profile_voice_calibration_preserves_samples_merges_defaults_and_prefers_global(env) -> None:
    client, store = env
    token = store.add_user("user-v", "voice@example.com")

    # Seed an 'x' voice row and a 'global' voice row with existing sample_posts
    store.tables["voice_fingerprints"].extend(
        [
            {
                "user_id": "user-v",
                "platform": "x",
                "sample_posts": ["x post sample"],
                "style_ruleset": {"toneMarkers": ["snappy"], "technicalDensity": "low"},
                "banned_phrases": ["synergy"],
                "updated_at": "2026-12-22T09:00:00Z",
            },
            {
                "user_id": "user-v",
                "platform": "global",
                "sample_posts": ["existing anchor 1", "existing anchor 2"],
                "style_ruleset": {"toneMarkers": ["direct"]},
                "banned_phrases": ["circle back"],
                "updated_at": "2026-12-22T09:00:00Z",
            },
        ]
    )

    # Seed agent profile cache to verify PATCH invalidates it
    agent_router._PROFILE_CACHE["user-v"] = ("stale", agent_router._load_voice(FakeSupabaseClient(store), "user-v"), 9999999999.0)

    # Update voiceCalibration omitting fewShotAnchors and platform (defaults to 'global')
    res = client.patch(
        "/api/profile",
        headers=_auth_header(token),
        json={
            "voiceCalibration": {
                "technicalDensity": "high",
                "bannedPhrases": ["synergy"],
            }
        },
    )
    assert res.status_code == 200
    assert "user-v" not in agent_router._PROFILE_CACHE

    body = res.json()
    vf = body["voiceFingerprint"]
    assert vf["platform"] == "global"
    assert vf["technicalDensity"] == "high"
    # Existing toneMarkers from style_ruleset and VoiceFingerprint defaults are preserved/merged
    assert vf["toneMarkers"] == ["direct"]
    assert vf["avgSentenceLength"] == 14.0
    assert vf["casingStyle"] == "standard"
    assert vf["punctuationHabits"] == []
    # Existing sample_posts preserved when fewShotAnchors omitted
    assert vf["fewShotAnchors"] == ["existing anchor 1", "existing anchor 2"]
    # DEFAULT_BANNED_PHRASES always merged with custom banned phrases
    for phrase in DEFAULT_BANNED_PHRASES:
        assert phrase in vf["bannedPhrases"]
    assert "synergy" in vf["bannedPhrases"]

    # Persisted 'global' ruleset must instantiate VoiceFingerprint cleanly (all defaults merged)
    from app.models import VoiceFingerprint

    global_row = next(
        r for r in store.tables["voice_fingerprints"] if r["user_id"] == "user-v" and r["platform"] == "global"
    )
    instantiated = VoiceFingerprint(
        **global_row["style_ruleset"],
        bannedPhrases=global_row["banned_phrases"],
        fewShotAnchors=global_row["sample_posts"][:3],
    )
    assert instantiated.technicalDensity == "high"
    assert instantiated.fewShotAnchors == ["existing anchor 1", "existing anchor 2"]

    # agent._load_voice on a user with only a partially-updated 'global' row also succeeds
    token_single = store.add_user("user-v2", "voice2@example.com")
    patch_single = client.patch(
        "/api/profile",
        headers=_auth_header(token_single),
        json={"voiceCalibration": {"technicalDensity": "high"}},
    )
    assert patch_single.status_code == 200
    loaded_voice = agent_router._load_voice(FakeSupabaseClient(store), "user-v2")
    assert loaded_voice.technicalDensity == "high"
    assert loaded_voice.casingStyle == "standard"

    # Explicitly providing fewShotAnchors replaces sample_posts
    res2 = client.put(
        "/api/profile",
        headers=_auth_header(token),
        json={"voiceCalibration": {"fewShotAnchors": ["new anchor"]}},
    )
    assert res2.status_code == 200
    assert res2.json()["voiceFingerprint"]["fewShotAnchors"] == ["new anchor"]


def test_profile_voice_falls_back_to_first_platform_when_global_missing(env) -> None:
    client, store = env
    token = store.add_user("user-x", "onlyx@example.com")
    store.tables["voice_fingerprints"].append(
        {
            "user_id": "user-x",
            "platform": "linkedin",
            "sample_posts": ["li post"],
            "style_ruleset": {"toneMarkers": ["thoughtful"]},
            "banned_phrases": [],
            "updated_at": "2026-12-22T09:00:00Z",
        }
    )

    res = client.get("/api/profile", headers=_auth_header(token))
    assert res.status_code == 200
    vf = res.json()["voiceFingerprint"]
    assert vf["platform"] == "linkedin"
    assert vf["toneMarkers"] == ["thoughtful"]
    assert vf["fewShotAnchors"] == ["li post"]


# ---------------------------------------------------------------------------
# GET /api/onboarding/status & POST /api/onboarding/complete + 0001 fallback
# ---------------------------------------------------------------------------


def test_onboarding_complete_validation_persistence_and_idempotency(env) -> None:
    client, store = env
    token = store.add_user("user-onb", "onb@example.com", user_metadata={"onboarding_completed": False})

    status_before = client.get("/api/onboarding/status", headers=_auth_header(token))
    assert status_before.status_code == 200
    assert status_before.json() == {"onboardingCompleted": False, "onboardingCompletedAt": None}

    # Blank fullName -> 422
    blank = client.post(
        "/api/onboarding/complete",
        headers=_auth_header(token),
        json={"fullName": "   ", "headline": "Founder"},
    )
    assert blank.status_code == 422

    # Seed cache to confirm completion invalidates it
    agent_router._PROFILE_CACHE["user-onb"] = ("stale", agent_router._load_voice(FakeSupabaseClient(store), "user-onb"), 9999999999.0)

    first = client.post(
        "/api/onboarding/complete",
        headers=_auth_header(token),
        json={
            "fullName": "Ada Lovelace",
            "headline": "Principal Engineer",
            "company": "Babbage Co",
            "location": "London",
            "bio": "Writing engines.",
            "githubUrl": "https://github.com/ada",
            "portfolioUrl": "https://ada.dev",
            "networkingGoals": "Meet AI infra founders",
            "targetPersonas": ["Founders"],
            "autopilotConsentAccepted": True,
            "autopilotDailyCap": 10,
            "voiceCalibration": {"technicalDensity": "high"},
        },
    )
    assert first.status_code == 200
    assert "user-onb" not in agent_router._PROFILE_CACHE
    first_body = first.json()
    assert first_body["onboardingCompleted"] is True
    first_ts = first_body["onboardingCompletedAt"]
    assert first_ts is not None

    # Idempotent onboardingCompletedAt on second call
    second = client.post(
        "/api/onboarding/complete",
        headers=_auth_header(token),
        json={"fullName": "Ada Lovelace", "headline": "Staff Engineer"},
    )
    assert second.status_code == 200
    second_body = second.json()
    assert second_body["onboardingCompleted"] is True
    assert second_body["onboardingCompletedAt"] == first_ts
    assert second_body["headline"] == "Staff Engineer"

    status_after = client.get("/api/onboarding/status", headers=_auth_header(token))
    assert status_after.status_code == 200
    assert status_after.json() == {
        "onboardingCompleted": True,
        "onboardingCompletedAt": first_ts,
    }


def test_dual_layer_0001_fallback_and_bio_truncation_in_user_metadata(env) -> None:
    client, store = env
    store.legacy_0001_only = True
    token = store.add_user("user-legacy", "legacy@example.com")

    long_bio = "B" * 500  # valid <= 1000 for request, must be capped at [:300] in user_metadata
    complete_res = client.post(
        "/api/onboarding/complete",
        headers=_auth_header(token),
        json={
            "fullName": "Legacy User",
            "headline": "ML Architect",
            "company": "Old Schema Inc",
            "location": "NYC",
            "bio": long_bio,
            "githubUrl": "https://github.com/legacy",
            "portfolioUrl": "https://legacy.dev",
            "networkingGoals": "Build OSS community",
            "targetPersonas": ["OSS Maintainers"],
        },
    )
    assert complete_res.status_code == 200

    # public.profiles only holds 0001 columns
    profile_row = store.tables["profiles"][0]
    assert set(profile_row.keys()) <= _BASE_0001_PROFILE_COLS
    assert profile_row["full_name"] == "Legacy User"
    assert profile_row["networking_goals"] == "Build OSS community"

    # user_metadata holds 0005 fields with bio[:300]
    meta = store.users_by_id["user-legacy"].user_metadata
    assert meta["onboarding_completed"] is True
    assert meta["headline"] == "ML Architect"
    assert meta["company"] == "Old Schema Inc"
    assert len(meta["bio"]) == 300
    assert meta["bio"] == "B" * 300

    # Simulate a fresh request where JWT/get_user carries the updated user_metadata
    fetched_profile = client.get("/api/profile", headers=_auth_header(token))
    assert fetched_profile.status_code == 200
    p = fetched_profile.json()
    assert p["onboardingCompleted"] is True
    assert p["headline"] == "ML Architect"
    assert p["bio"] == "B" * 300
    assert p["githubUrl"] == "https://github.com/legacy"

    fetched_status = client.get("/api/onboarding/status", headers=_auth_header(token))
    assert fetched_status.status_code == 200
    assert fetched_status.json()["onboardingCompleted"] is True

    fetched_me = client.get("/api/auth/me", headers=_auth_header(token))
    assert fetched_me.status_code == 200
    assert fetched_me.json()["onboardingCompleted"] is True


# ---------------------------------------------------------------------------
# POST /api/ingest/knowledge URL sync to profile
# ---------------------------------------------------------------------------


def test_ingest_knowledge_syncs_valid_urls_to_profile_and_rejects_bad_schemes(
    env, monkeypatch: pytest.MonkeyPatch
) -> None:
    client, store = env
    token = store.add_user("user-ing", "ingest@example.com")

    async def fake_fetch_markdown(url: str, _base: str = "") -> str:
        return f"# Content from {url}\n\nBuilt distributed systems."

    class StubLLM(LLMRouter):
        async def embed(self, texts: list[str]) -> list[list[float]]:
            return [[0.01] * 768 for _ in texts]

    monkeypatch.setattr(ingest_router, "fetch_markdown_url", fake_fetch_markdown)
    monkeypatch.setattr(ingest_router, "LLMRouter", lambda settings: StubLLM(settings))

    # Invalid URL schemes rejected with 422
    bad_gh = client.post(
        "/api/ingest/knowledge",
        headers=_auth_header(token),
        data={"github_url": "javascript:alert(1)"},
    )
    assert bad_gh.status_code == 422

    bad_pf = client.post(
        "/api/ingest/knowledge",
        headers=_auth_header(token),
        data={"portfolio_url": "data:text/plain,hello"},
    )
    assert bad_pf.status_code == 422

    # Seed cache to confirm ingest invalidates it
    agent_router._PROFILE_CACHE["user-ing"] = ("stale", agent_router._load_voice(FakeSupabaseClient(store), "user-ing"), 9999999999.0)

    ok_res = client.post(
        "/api/ingest/knowledge",
        headers=_auth_header(token),
        data={
            "github_url": "https://github.com/octocat",
            "portfolio_url": "http://octocat.dev",
            "networking_goals": "Collaborate on OSS tools",
        },
    )
    assert ok_res.status_code == 200
    assert ok_res.json()["sourcesIngested"] == 2
    assert ok_res.json()["chunksStored"] == 2
    assert "user-ing" not in agent_router._PROFILE_CACHE

    profile_res = client.get("/api/profile", headers=_auth_header(token))
    assert profile_res.status_code == 200
    prof = profile_res.json()
    assert prof["githubUrl"] == "https://github.com/octocat"
    assert prof["portfolioUrl"] == "http://octocat.dev"
    assert prof["networkingGoals"] == "Collaborate on OSS tools"
    assert prof["knowledgeChunkCount"] == 2
    assert len(prof["knowledgeSources"]) == 2
