"""Tests for ZARA's device-pairing gate. Never touches the real project
.env — token persistence is tested against a tmp_path file instead."""

import pytest

import app.security.pairing as pairing_module
from app.security.pairing import (
    is_local_host, is_authorized, get_pairing_token,
    _read_token_from_env, _append_token_to_env,
)


class TestLocalHostTrust:
    def test_localhost_variants_are_trusted(self):
        assert is_local_host("127.0.0.1")
        assert is_local_host("::1")
        assert is_local_host("localhost")

    def test_lan_ip_is_not_trusted(self):
        assert not is_local_host("192.168.1.42")

    def test_none_is_not_trusted(self):
        assert not is_local_host(None)


class TestIsAuthorized:
    @pytest.fixture(autouse=True)
    def fixed_token(self, monkeypatch):
        monkeypatch.setattr(pairing_module, "_token_cache", "secret-token-123")

    def test_local_always_authorized_without_token(self):
        assert is_authorized("127.0.0.1", None)

    def test_remote_with_correct_token(self):
        assert is_authorized("192.168.1.42", "secret-token-123")

    def test_remote_with_wrong_token(self):
        assert not is_authorized("192.168.1.42", "wrong-token")

    def test_remote_with_no_token(self):
        assert not is_authorized("192.168.1.42", None)


class TestTokenPersistence:
    def test_read_returns_none_when_missing(self, tmp_path):
        env_path = tmp_path / ".env"
        env_path.write_text("AI_PROVIDER=openrouter\n")
        assert _read_token_from_env(env_path) is None

    def test_append_then_read_roundtrip(self, tmp_path):
        env_path = tmp_path / ".env"
        env_path.write_text("AI_PROVIDER=openrouter\n")
        _append_token_to_env(env_path, "abc123")
        assert _read_token_from_env(env_path) == "abc123"

    def test_append_to_nonexistent_file(self, tmp_path):
        env_path = tmp_path / ".env"
        _append_token_to_env(env_path, "abc123")
        assert _read_token_from_env(env_path) == "abc123"

    def test_get_pairing_token_generates_and_persists(self, tmp_path, monkeypatch):
        monkeypatch.setattr(pairing_module, "_token_cache", None)

        class _FakeConfig:
            project_root = tmp_path

        monkeypatch.setattr("app.core.config.settings.get_config", lambda: _FakeConfig())

        token = get_pairing_token()
        assert token
        # Second call returns the same token from cache, no regeneration
        assert get_pairing_token() == token
        # And it's actually persisted to the (fake) .env
        assert _read_token_from_env(tmp_path / ".env") == token


class TestPairingGateIntegration:
    @pytest.fixture(autouse=True)
    def fixed_token(self, monkeypatch):
        monkeypatch.setattr(pairing_module, "_token_cache", "integration-secret")

    def test_local_client_bypasses_pairing(self):
        from fastapi.testclient import TestClient
        from app.main import app

        client = TestClient(app, client=("127.0.0.1", 12345))
        resp = client.get("/api/status")
        assert resp.status_code == 200

    def test_remote_client_without_token_is_rejected(self):
        from fastapi.testclient import TestClient
        from app.main import app

        client = TestClient(app, client=("203.0.113.5", 12345))
        resp = client.get("/api/status")
        assert resp.status_code == 401
        assert resp.json()["error"] == "pairing_required"

    def test_remote_client_with_correct_token_is_allowed(self):
        from fastapi.testclient import TestClient
        from app.main import app

        client = TestClient(app, client=("203.0.113.5", 12345))
        resp = client.get("/api/status?token=integration-secret")
        assert resp.status_code == 200

    def test_remote_client_with_header_token_is_allowed(self):
        from fastapi.testclient import TestClient
        from app.main import app

        client = TestClient(app, client=("203.0.113.5", 12345))
        resp = client.get("/api/status", headers={"X-Zara-Token": "integration-secret"})
        assert resp.status_code == 200
