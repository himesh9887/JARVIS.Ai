"""
ZARA AI Brain — Google Gemini Provider.
"""

from typing import Any, AsyncIterator
from google import genai
from google.genai import errors as genai_errors
from google.genai import types

from app.core.brain.base import (
    AIProvider, AIResponse, Message, ToolDefinition, MessageRole,
    ProviderError, ProviderErrorKind,
)
from app.core.config.settings import get_config
from app.utils.logger import get_logger

log = get_logger("brain.gemini")


def _extract_retry_delay(e: genai_errors.APIError) -> float | None:
    """Pull Google's own suggested cooldown out of the error's RetryInfo
    detail (e.g. {'@type': '.../google.rpc.RetryInfo', 'retryDelay': '53s'}),
    so our cooldown matches what the API actually told us instead of a guess.
    APIError.details is the raw response JSON, which may or may not still be
    wrapped in an outer {'error': {...}} — handle both shapes defensively."""
    details = getattr(e, "details", None)
    if not isinstance(details, dict):
        return None
    inner = details.get("error", details)
    violations = inner.get("details") if isinstance(inner, dict) else None
    if not isinstance(violations, list):
        return None
    for item in violations:
        if isinstance(item, dict) and "retryDelay" in item:
            try:
                return float(str(item["retryDelay"]).rstrip("s"))
            except ValueError:
                return None
    return None


def _classify_error(e: Exception) -> ProviderError:
    """Turn a raw google-genai exception into a ProviderError with the
    correct kind, based on the actual HTTP status the API returned."""
    if isinstance(e, genai_errors.APIError):
        code = getattr(e, "code", None)
        retry_after = None
        if code in (401, 403):
            kind = ProviderErrorKind.AUTH
        elif code == 429:
            kind = ProviderErrorKind.QUOTA
            retry_after = _extract_retry_delay(e)
        elif code == 404:
            kind = ProviderErrorKind.MODEL_UNAVAILABLE
        elif code is not None and code >= 500:
            kind = ProviderErrorKind.NETWORK
        else:
            kind = ProviderErrorKind.UNKNOWN
        return ProviderError("gemini", kind, str(e), retry_after_seconds=retry_after)

    import asyncio
    if isinstance(e, (asyncio.TimeoutError, TimeoutError)):
        return ProviderError("gemini", ProviderErrorKind.TIMEOUT, str(e))

    import httpx
    if isinstance(e, httpx.HTTPError):
        return ProviderError("gemini", ProviderErrorKind.NETWORK, str(e))

    return ProviderError("gemini", ProviderErrorKind.UNKNOWN, str(e))


class GeminiProvider(AIProvider):
    """Google Gemini AI provider using the google-genai SDK."""

    def __init__(self):
        config = get_config()
        self._api_key = config.ai.gemini_api_key
        self._model = config.ai.gemini_model
        self._client: genai.Client | None = None

    @property
    def name(self) -> str:
        return "gemini"

    @property
    def is_available(self) -> bool:
        return bool(self._api_key)

    def _get_client(self) -> genai.Client:
        if self._client is None:
            self._client = genai.Client(api_key=self._api_key)
        return self._client

    def _convert_messages(self, messages: list[Message]) -> tuple[str | None, list[types.Content]]:
        """Convert standard messages to Gemini format, extracting system instruction."""
        system_instruction = None
        contents: list[types.Content] = []

        for msg in messages:
            if msg.role == MessageRole.SYSTEM:
                system_instruction = msg.content
            elif msg.role == MessageRole.USER:
                contents.append(types.Content(role="user", parts=[types.Part(text=msg.content)]))
            elif msg.role == MessageRole.ASSISTANT:
                contents.append(types.Content(role="model", parts=[types.Part(text=msg.content)]))

        return system_instruction, contents

    def _convert_tools(self, tools: list[ToolDefinition] | None) -> list[types.Tool] | None:
        """Convert standard tool definitions to Gemini format."""
        if not tools:
            return None

        declarations = []
        for tool in tools:
            declarations.append(types.FunctionDeclaration(
                name=tool.name,
                description=tool.description,
                parameters=tool.parameters,
            ))

        return [types.Tool(function_declarations=declarations)]

    async def chat(
        self,
        messages: list[Message],
        tools: list[ToolDefinition] | None = None,
        temperature: float = 0.7,
        max_tokens: int | None = None,
    ) -> AIResponse:
        client = self._get_client()
        system_instruction, contents = self._convert_messages(messages)
        gemini_tools = self._convert_tools(tools)

        config_params: dict[str, Any] = {"temperature": temperature}
        if max_tokens:
            config_params["max_output_tokens"] = max_tokens

        gen_config = types.GenerateContentConfig(
            system_instruction=system_instruction,
            tools=gemini_tools,
            **config_params,
        )

        try:
            response = await client.aio.models.generate_content(
                model=self._model,
                contents=contents,
                config=gen_config,
            )

            # Extract tool calls if present
            tool_calls = []
            text_content = ""

            if response.candidates and response.candidates[0].content:
                for part in response.candidates[0].content.parts:
                    if part.text:
                        text_content += part.text
                    if part.function_call:
                        tool_calls.append({
                            "name": part.function_call.name,
                            "arguments": dict(part.function_call.args) if part.function_call.args else {},
                        })

            return AIResponse(
                content=text_content,
                tool_calls=tool_calls,
                model=self._model,
                finish_reason="tool_calls" if tool_calls else "stop",
            )

        except Exception as e:
            log.error(f"Gemini API error: {e}")
            raise _classify_error(e) from e

    async def stream_chat(
        self,
        messages: list[Message],
        tools: list[ToolDefinition] | None = None,
        temperature: float = 0.7,
        max_tokens: int | None = None,
    ) -> AsyncIterator[str]:
        client = self._get_client()
        system_instruction, contents = self._convert_messages(messages)

        config_params: dict[str, Any] = {"temperature": temperature}
        if max_tokens:
            config_params["max_output_tokens"] = max_tokens

        gen_config = types.GenerateContentConfig(
            system_instruction=system_instruction,
            **config_params,
        )

        try:
            async for chunk in await client.aio.models.generate_content_stream(
                model=self._model,
                contents=contents,
                config=gen_config,
            ):
                if chunk.text:
                    yield chunk.text

        except Exception as e:
            log.error(f"Gemini stream error: {e}")
            raise _classify_error(e) from e
