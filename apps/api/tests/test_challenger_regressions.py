from __future__ import annotations

from copy import deepcopy
from types import SimpleNamespace
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.config import Settings, get_settings
from app.main import app
from app.routers import agent as agent_router
from app.routers import auth as auth_router
from app.routers import ingest as ingest_router
from app.services.llm_router import LLMRouter
from tests.test_profile_auth import FakeSupabaseClient, FakeSupabaseStore


@pytest.fixture
def challenger_env(monkeypatch: pytest.MonkeyPatch):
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
        yield client, store, fake_client
    finally:
        app.dependency_overrides.clear()
        auth_router._SIGNUP_IP_BUCKETS.clear()
        auth_router._SIGNUP_EMAIL_BUCKETS.clear()
        agent_router._PROFILE_CACHE.clear()


def test_signup_concurrent_gotrue_database_error_returns_409_conflict(
    challenger_env, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Reproduces live bug: concurrent duplicate signup in GoTrue raises
    'Database error creating new user', which must map to 409 Conflict (not 400).
    """
    client, _store, fake_client = challenger_env

    def raise_concurrent_db_error(_payload: dict[str, Any]) -> SimpleNamespace:
        raise RuntimeError("Database error creating new user")

    monkeypatch.setattr(fake_client.auth.admin, "create_user", raise_concurrent_db_error)

    res = client.post(
        "/api/auth/signup",
        json={
            "email": "race@example.com",
            "password": "password123",
            "fullName": "Race User",
        },
    )
    assert res.status_code == 409


def test_profile_bundle_honors_empty_db_columns_over_stale_metadata(challenger_env) -> None:
    """Reproduces bug: when 0005 columns exist on public.profiles and a field is
    explicitly empty (''), get_profile_bundle must not resurrect stale user_metadata.
    """
    client, store, _fake_client = challenger_env
    token = store.add_user(
        user_id="user-cleared",
        email="cleared@example.com",
        user_metadata={
            "full_name": "Stale Name",
            "headline": "Stale Headline",
            "company": "Stale Corp",
            "location": "Stale City",
            "bio": "Stale bio",
            "github_url": "https://github.com/stale",
            "portfolio_url": "https://stale.dev",
        },
    )
    store.tables["profiles"].append(
        {
            "id": "user-cleared",
            "email": "cleared@example.com",
            "full_name": "",
            "headline": "",
            "company": "",
            "location": "",
            "bio": "",
            "github_url": "",
            "portfolio_url": "",
            "networking_goals": "",
            "target_personas": [],
            "onboarding_completed": True,
            "onboarding_completed_at": "2026-12-22T10:00:00+00:00",
        }
    )

    res = client.get("/api/profile", headers={"Authorization": f"Bearer {token}"})
    assert res.status_code == 200
    body = res.json()
    assert body["fullName"] == ""
    assert body["headline"] == ""
    assert body["company"] == ""
    assert body["location"] == ""
    assert body["bio"] == ""
    assert body["githubUrl"] == ""
    assert body["portfolioUrl"] == ""


def test_auth_and_privilege_boundaries_return_401(challenger_env) -> None:
    client, _store, _fake_client = challenger_env
    protected = [
        ("GET", "/api/profile", None),
        ("PUT", "/api/profile", {"fullName": "Ada"}),
        ("PATCH", "/api/profile", {"fullName": "Ada"}),
        ("GET", "/api/onboarding/status", None),
        ("POST", "/api/onboarding/complete", {"fullName": "Ada"}),
        ("GET", "/api/auth/me", None),
    ]
    for method, path, payload in protected:
        no_auth = client.request(method, path, json=payload)
        assert no_auth.status_code == 401, f"Expected 401 for unauth {method} {path}"

        bad_auth = client.request(
            method,
            path,
            headers={"Authorization": "Bearer invalid-token"},
            json=payload,
        )
        assert bad_auth.status_code == 401, f"Expected 401 for invalid token {method} {path}"


def test_login_and_refresh_preserve_extension_shape_and_reject_invalid_creds(
    challenger_env, monkeypatch: pytest.MonkeyPatch
) -> None:
    client, store, fake_client = challenger_env
    store.add_user("user-ext", "ext@example.com", password="correct-password")

    def fake_refresh(refresh_tok: str) -> SimpleNamespace:
        if refresh_tok != "ref-user-ext":
            raise RuntimeError("Invalid refresh token")
        return SimpleNamespace(
            session=SimpleNamespace(
                access_token="tok-user-ext-2",
                refresh_token="ref-user-ext-2",
            )
        )

    monkeypatch.setattr(fake_client.auth, "refresh_session", fake_refresh, raising=False)

    bad_login = client.post(
        "/api/auth/login",
        json={"email": "ext@example.com", "password": "wrong-password"},
    )
    assert bad_login.status_code == 401

    ok_login = client.post(
        "/api/auth/login",
        json={"email": "ext@example.com", "password": "correct-password"},
    )
    assert ok_login.status_code == 200
    assert set(ok_login.json().keys()) == {"accessToken", "refreshToken"}

    ok_refresh = client.post(
        "/api/auth/refresh",
        json={"refreshToken": ok_login.json()["refreshToken"]},
    )
    assert ok_refresh.status_code == 200
    assert set(ok_refresh.json().keys()) == {"accessToken", "refreshToken"}


def test_xss_and_unsafe_url_schemes_rejected_with_422(
    challenger_env, monkeypatch: pytest.MonkeyPatch
) -> None:
    client, store, _fake_client = challenger_env
    token = store.add_user("user-xss", "xss@example.com")
    headers = {"Authorization": f"Bearer {token}"}

    class StubLLM(LLMRouter):
        async def embed(self, texts: list[str]) -> list[list[float]]:
            return [[0.01] * 768 for _ in texts]

    monkeypatch.setattr(ingest_router, "LLMRouter", lambda settings: StubLLM(settings))

    for bad_url in (
        "javascript:alert(1)",
        "data:text/html,<script>alert(1)</script>",
        "vbscript:msgbox(1)",
    ):
        assert client.patch("/api/profile", headers=headers, json={"githubUrl": bad_url}).status_code == 422
        assert client.patch("/api/profile", headers=headers, json={"portfolioUrl": bad_url}).status_code == 422
        assert client.post("/api/ingest/knowledge", headers=headers, data={"github_url": bad_url}).status_code == 422
        assert client.post("/api/ingest/knowledge", headers=headers, data={"portfolio_url": bad_url}).status_code == 422
