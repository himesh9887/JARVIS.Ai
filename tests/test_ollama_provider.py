"""Tests for OllamaProvider.is_available caching.

BrainManager.chat() evaluates `is_available` for every registered provider
(not just the active one) on every single chat message, to build the
fallback candidate list. Ollama's check used to be a synchronous network
probe with no cache — meaning a request to Gemini/OpenAI/OpenRouter would
also block the whole asyncio event loop (all WebSocket connections, not
just the current request) for up to the probe's timeout on every message,
even when no local Ollama server is running. Caching the result keeps this
off the hot path.
"""

from app.core.brain.ollama_provider import OllamaProvider


class _FakeResponse:
    def __init__(self, status_code: int):
        self.status_code = status_code


class TestOllamaAvailabilityCaching:
    def test_repeated_checks_within_ttl_hit_the_network_once(self, monkeypatch):
        calls = {"count": 0}

        def fake_get(url, timeout=None):
            calls["count"] += 1
            return _FakeResponse(200)

        monkeypatch.setattr("app.core.brain.ollama_provider.httpx.get", fake_get)

        provider = OllamaProvider()
        assert provider.is_available is True
        assert provider.is_available is True
        assert provider.is_available is True

        assert calls["count"] == 1

    def test_reprobes_once_the_cache_ttl_elapses(self, monkeypatch):
        calls = {"count": 0}

        def fake_get(url, timeout=None):
            calls["count"] += 1
            return _FakeResponse(200)

        monkeypatch.setattr("app.core.brain.ollama_provider.httpx.get", fake_get)
        # A zero TTL means "never cache" — every check must reprobe. This
        # exercises the same branch a real elapsed TTL would, without a sleep.
        monkeypatch.setattr("app.core.brain.ollama_provider._AVAILABILITY_CACHE_SECONDS", 0.0)

        provider = OllamaProvider()
        assert provider.is_available is True
        assert provider.is_available is True

        assert calls["count"] == 2

    def test_network_failure_is_treated_as_unavailable_and_still_cached(self, monkeypatch):
        calls = {"count": 0}

        def fake_get(url, timeout=None):
            calls["count"] += 1
            raise ConnectionRefusedError("no local server")

        monkeypatch.setattr("app.core.brain.ollama_provider.httpx.get", fake_get)

        provider = OllamaProvider()
        assert provider.is_available is False
        assert provider.is_available is False

        assert calls["count"] == 1
