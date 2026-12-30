"""Tests for ZARA's AI provider retry/fallback logic.

Covers a real latency bug: a quota-exhausted (429) provider used to be
retried locally with a short exponential backoff (1s, 2s, ...) even though a
daily quota exhaustion can't possibly resolve in a few seconds — wasting
several guaranteed-to-fail calls per provider in the fallback chain before
ever reaching cooldown. QUOTA must fail fast to cooldown/fallback instead;
only genuinely transient NETWORK/TIMEOUT errors are worth a local retry.
"""

import pytest

from app.core.brain.base import (
    AIProvider, AIResponse, Message, MessageRole, ProviderError, ProviderErrorKind,
)
from app.core.brain.manager import BrainManager, _RETRYABLE_KINDS


class _FakeProvider(AIProvider):
    """A provider that fails with a given error kind `fail_times` times in a
    row, then succeeds — lets tests assert exactly how many attempts were
    actually made."""

    def __init__(self, name: str, kind: ProviderErrorKind, fail_times: int = 999):
        self._name = name
        self._kind = kind
        self._fail_times = fail_times
        self.calls = 0

    @property
    def name(self) -> str:
        return self._name

    @property
    def is_available(self) -> bool:
        return True

    async def chat(self, messages, tools=None, temperature=0.7, max_tokens=None) -> AIResponse:
        self.calls += 1
        if self.calls <= self._fail_times:
            raise ProviderError(self._name, self._kind, "simulated failure")
        return AIResponse(content="ok")

    async def stream_chat(self, messages, tools=None, temperature=0.7, max_tokens=None):
        if False:  # pragma: no cover - satisfies the async generator interface
            yield ""


def _no_sleep(monkeypatch):
    """Skip real backoff delays so retry tests run instantly."""
    async def _instant(_seconds):
        return None
    monkeypatch.setattr("app.core.brain.manager.asyncio.sleep", _instant)


class TestRetryableKinds:
    def test_quota_is_not_retryable(self):
        assert ProviderErrorKind.QUOTA not in _RETRYABLE_KINDS

    def test_network_and_timeout_are_retryable(self):
        assert ProviderErrorKind.NETWORK in _RETRYABLE_KINDS
        assert ProviderErrorKind.TIMEOUT in _RETRYABLE_KINDS


class TestCallWithRetry:
    @pytest.mark.asyncio
    async def test_quota_error_fails_immediately_with_no_local_retries(self, monkeypatch):
        _no_sleep(monkeypatch)
        manager = BrainManager()
        provider = _FakeProvider("gemini", ProviderErrorKind.QUOTA)

        with pytest.raises(ProviderError):
            await manager._call_with_retry(
                provider, [Message(role=MessageRole.USER, content="hi")], None, 0.7
            )

        assert provider.calls == 1

    @pytest.mark.asyncio
    async def test_network_error_is_retried_and_can_recover(self, monkeypatch):
        _no_sleep(monkeypatch)
        manager = BrainManager()
        provider = _FakeProvider("openai", ProviderErrorKind.NETWORK, fail_times=1)

        response = await manager._call_with_retry(
            provider, [Message(role=MessageRole.USER, content="hi")], None, 0.7
        )

        assert response.content == "ok"
        assert provider.calls == 2


class TestChatFallback:
    @pytest.mark.asyncio
    async def test_quota_failure_falls_back_to_next_provider_without_wasted_retries(self, monkeypatch):
        _no_sleep(monkeypatch)
        manager = BrainManager()
        primary = _FakeProvider("gemini", ProviderErrorKind.QUOTA)
        backup = _FakeProvider("openai", ProviderErrorKind.QUOTA, fail_times=0)
        manager.register_provider(primary)
        manager.register_provider(backup)
        manager.set_active_provider("gemini")

        response = await manager.chat([Message(role=MessageRole.USER, content="hi")])

        assert response.content == "ok"
        # The whole point: a quota-exhausted provider must not burn extra
        # guaranteed-to-fail attempts before the manager moves on.
        assert primary.calls == 1
        assert backup.calls == 1
