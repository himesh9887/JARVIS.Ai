"""
ZARA AI Brain — OpenRouter Provider.

OpenRouter exposes an OpenAI-compatible /chat/completions API, so this reuses
the `openai` SDK pointed at OpenRouter's base URL instead of a bespoke HTTP
client.
"""

from typing import Any, AsyncIterator
import openai
from openai import AsyncOpenAI

from app.core.brain.base import (
    AIProvider, AIResponse, Message, ToolDefinition,
    ProviderError, ProviderErrorKind,
)
from app.core.config.settings import get_config
from app.utils.logger import get_logger

log = get_logger("brain.openrouter")

OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1"


def _extract_retry_after(e: Exception) -> float | None:
    """Pull the standard Retry-After header out of an openai SDK HTTP error,
    when the SDK actually surfaced one, instead of guessing a cooldown."""
    response = getattr(e, "response", None)
    headers = getattr(response, "headers", None)
    if not headers:
        return None
    value = headers.get("retry-after") or headers.get("Retry-After")
    if not value:
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _classify_error(e: Exception) -> ProviderError:
    """Turn a raw openai SDK exception into a ProviderError with the
    correct kind, based on the actual exception type raised."""
    retry_after = None
    if isinstance(e, openai.AuthenticationError) or isinstance(e, openai.PermissionDeniedError):
        kind = ProviderErrorKind.AUTH
    elif isinstance(e, openai.RateLimitError):
        kind = ProviderErrorKind.QUOTA
        retry_after = _extract_retry_after(e)
    elif isinstance(e, openai.NotFoundError):
        kind = ProviderErrorKind.MODEL_UNAVAILABLE
    elif isinstance(e, openai.APITimeoutError):
        kind = ProviderErrorKind.TIMEOUT
    elif isinstance(e, openai.APIConnectionError):
        kind = ProviderErrorKind.NETWORK
    elif isinstance(e, openai.APIStatusError) and e.status_code >= 500:
        kind = ProviderErrorKind.NETWORK
    else:
        kind = ProviderErrorKind.UNKNOWN
    return ProviderError("openrouter", kind, str(e), retry_after_seconds=retry_after)


class OpenRouterProvider(AIProvider):
    """OpenRouter API provider (OpenAI-compatible chat completions)."""

    def __init__(self):
        config = get_config()
        self._api_key = config.ai.openrouter_api_key
        self._model = config.ai.openrouter_model
        self._client: AsyncOpenAI | None = None

    @property
    def name(self) -> str:
        return "openrouter"

    @property
    def is_available(self) -> bool:
        return bool(self._api_key)

    def _get_client(self) -> AsyncOpenAI:
        if self._client is None:
            self._client = AsyncOpenAI(
                api_key=self._api_key,
                base_url=OPENROUTER_BASE_URL,
                timeout=12.0,
                max_retries=0,
                default_headers={
                    "HTTP-Referer": "https://github.com/zara-assistant",
                    "X-Title": "ZARA",
                },
            )
        return self._client

    def _convert_tools(self, tools: list[ToolDefinition] | None) -> list[dict] | None:
        if not tools:
            return None
        return [
            {
                "type": "function",
                "function": {
                    "name": t.name,
                    "description": t.description,
                    "parameters": t.parameters,
                },
            }
            for t in tools
        ]

    async def chat(
        self,
        messages: list[Message],
        tools: list[ToolDefinition] | None = None,
        temperature: float = 0.7,
        max_tokens: int | None = None,
    ) -> AIResponse:
        client = self._get_client()
        msg_dicts = [m.to_dict() for m in messages]
        or_tools = self._convert_tools(tools)

        kwargs: dict[str, Any] = {
            "model": self._model,
            "messages": msg_dicts,
            "temperature": temperature,
        }
        if or_tools:
            kwargs["tools"] = or_tools
        if max_tokens:
            kwargs["max_tokens"] = max_tokens

        try:
            response = await client.chat.completions.create(**kwargs)
            choice = response.choices[0]

            tool_calls = []
            if choice.message.tool_calls:
                import json
                for tc in choice.message.tool_calls:
                    tool_calls.append({
                        "name": tc.function.name,
                        "arguments": json.loads(tc.function.arguments) if tc.function.arguments else {},
                        "id": tc.id,
                    })

            return AIResponse(
                content=choice.message.content or "",
                tool_calls=tool_calls,
                finish_reason=choice.finish_reason or "stop",
                model=self._model,
                usage={
                    "prompt_tokens": response.usage.prompt_tokens if response.usage else 0,
                    "completion_tokens": response.usage.completion_tokens if response.usage else 0,
                },
            )

        except Exception as e:
            log.error(f"OpenRouter API error: {e}")
            raise _classify_error(e) from e

    async def stream_chat(
        self,
        messages: list[Message],
        tools: list[ToolDefinition] | None = None,
        temperature: float = 0.7,
        max_tokens: int | None = None,
    ) -> AsyncIterator[str]:
        client = self._get_client()
        msg_dicts = [m.to_dict() for m in messages]

        kwargs: dict[str, Any] = {
            "model": self._model,
            "messages": msg_dicts,
            "temperature": temperature,
            "stream": True,
        }
        if max_tokens:
            kwargs["max_tokens"] = max_tokens

        try:
            stream = await client.chat.completions.create(**kwargs)
            async for chunk in stream:
                if chunk.choices and chunk.choices[0].delta.content:
                    yield chunk.choices[0].delta.content

        except Exception as e:
            log.error(f"OpenRouter stream error: {e}")
            raise _classify_error(e) from e
