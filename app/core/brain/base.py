"""
ZARA AI Brain — Abstract Provider Interface.

All AI providers must implement this interface.
"""

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from enum import Enum
from typing import Any


class MessageRole(str, Enum):
    SYSTEM = "system"
    USER = "user"
    ASSISTANT = "assistant"
    TOOL = "tool"


@dataclass
class Message:
    role: MessageRole
    content: str
    name: str | None = None
    tool_calls: list[dict] | None = None
    tool_call_id: str | None = None

    def to_dict(self) -> dict[str, Any]:
        d = {"role": self.role.value, "content": self.content}
        if self.name:
            d["name"] = self.name
        if self.tool_calls:
            d["tool_calls"] = self.tool_calls
        if self.tool_call_id:
            d["tool_call_id"] = self.tool_call_id
        return d


@dataclass
class ToolDefinition:
    """Schema for a tool that the AI model can call."""
    name: str
    description: str
    parameters: dict[str, Any]  # JSON Schema


@dataclass
class AIResponse:
    """Standardized response from any AI provider."""
    content: str
    tool_calls: list[dict[str, Any]] = field(default_factory=list)
    finish_reason: str = "stop"
    model: str = ""
    usage: dict[str, int] = field(default_factory=dict)

    @property
    def has_tool_calls(self) -> bool:
        return len(self.tool_calls) > 0


class ProviderErrorKind(str, Enum):
    """Classification of an AI provider failure, so the conversation layer
    can show a message that actually matches what went wrong instead of one
    generic fallback string."""
    AUTH = "auth"
    QUOTA = "quota"
    MODEL_UNAVAILABLE = "model_unavailable"
    NETWORK = "network"
    TIMEOUT = "timeout"
    UNKNOWN = "unknown"


class ProviderError(Exception):
    """Standardized error raised by AIProvider implementations. Wraps the
    provider-specific SDK exception with a classification used both for
    picking a fallback provider and for the user-facing message."""

    def __init__(
        self,
        provider: str,
        kind: ProviderErrorKind,
        message: str,
        retry_after_seconds: float | None = None,
    ):
        self.provider = provider
        self.kind = kind
        # Provider-suggested cooldown (e.g. Gemini's RetryInfo.retryDelay),
        # when the SDK actually told us how long to wait. None means "we
        # don't know" — callers fall back to a sane default.
        self.retry_after_seconds = retry_after_seconds
        super().__init__(message)


class ProviderHealth(str, Enum):
    """Live health of a single AI provider, surfaced to the dashboard so
    'rate limited' doesn't show up looking identical to 'fully connected'."""
    CONNECTED = "connected"
    DEGRADED = "degraded"
    RATE_LIMITED = "rate_limited"
    AUTH_ERROR = "auth_error"
    MODEL_ERROR = "model_error"
    OFFLINE = "offline"


_ERROR_KIND_TO_HEALTH = {
    ProviderErrorKind.AUTH: ProviderHealth.AUTH_ERROR,
    ProviderErrorKind.QUOTA: ProviderHealth.RATE_LIMITED,
    ProviderErrorKind.MODEL_UNAVAILABLE: ProviderHealth.MODEL_ERROR,
    ProviderErrorKind.NETWORK: ProviderHealth.DEGRADED,
    ProviderErrorKind.TIMEOUT: ProviderHealth.DEGRADED,
    ProviderErrorKind.UNKNOWN: ProviderHealth.DEGRADED,
}


def health_for_error_kind(kind: ProviderErrorKind) -> ProviderHealth:
    return _ERROR_KIND_TO_HEALTH.get(kind, ProviderHealth.DEGRADED)


class AIProvider(ABC):
    """Abstract base class for AI providers."""

    @property
    @abstractmethod
    def name(self) -> str:
        """Provider name (e.g. 'openai', 'gemini', 'ollama')."""
        ...

    @property
    @abstractmethod
    def is_available(self) -> bool:
        """Check if this provider is configured and available."""
        ...

    @abstractmethod
    async def chat(
        self,
        messages: list[Message],
        tools: list[ToolDefinition] | None = None,
        temperature: float = 0.7,
        max_tokens: int | None = None,
    ) -> AIResponse:
        """Send messages and get a response, optionally with tool definitions."""
        ...

    @abstractmethod
    async def stream_chat(
        self,
        messages: list[Message],
        tools: list[ToolDefinition] | None = None,
        temperature: float = 0.7,
        max_tokens: int | None = None,
    ):
        """Stream a response token by token. Yields partial content strings."""
        ...
