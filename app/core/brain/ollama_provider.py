"""
ZARA AI Brain — Ollama (Local) Provider.
"""

import time
from typing import Any, AsyncIterator
import httpx

from app.core.brain.base import AIProvider, AIResponse, Message
from app.core.brain.base import ToolDefinition, ProviderError, ProviderErrorKind
from app.core.config.settings import get_config
from app.utils.logger import get_logger

log = get_logger("brain.ollama")

# is_available is checked on every single chat() call in BrainManager (for
# every registered provider, not just the active one) to build the fallback
# candidate list — so a synchronous network probe there used to block the
# whole asyncio event loop (all WebSocket connections, not just this
# request) for up to its timeout on every single message, even when Ollama
# isn't configured as the active provider and nothing is listening on
# localhost:11434. Caching the result for a short TTL keeps this off the hot
# path while still noticing within a few seconds if a local Ollama server
# starts or stops.
_AVAILABILITY_CACHE_SECONDS = 15.0


def _classify_error(e: Exception) -> ProviderError:
    if isinstance(e, httpx.HTTPStatusError):
        kind = ProviderErrorKind.MODEL_UNAVAILABLE if e.response.status_code == 404 else ProviderErrorKind.NETWORK
    elif isinstance(e, httpx.TimeoutException):
        kind = ProviderErrorKind.TIMEOUT
    elif isinstance(e, httpx.HTTPError):
        kind = ProviderErrorKind.NETWORK
    else:
        kind = ProviderErrorKind.UNKNOWN
    return ProviderError("ollama", kind, str(e))


class OllamaProvider(AIProvider):
    """Local Ollama AI provider for offline use."""

    def __init__(self):
        config = get_config()
        self._base_url = config.ai.ollama_base_url.rstrip("/")
        self._model = config.ai.ollama_model
        self._availability_cache: bool | None = None
        self._availability_checked_at: float = 0.0

    @property
    def name(self) -> str:
        return "ollama"

    @property
    def is_available(self) -> bool:
        # Ollama is available if we can reach the server. See the module-level
        # comment on _AVAILABILITY_CACHE_SECONDS for why this is cached rather
        # than probed on every call.
        now = time.monotonic()
        if self._availability_cache is not None and (now - self._availability_checked_at) < _AVAILABILITY_CACHE_SECONDS:
            return self._availability_cache
        try:
            resp = httpx.get(f"{self._base_url}/api/tags", timeout=0.5)
            result = resp.status_code == 200
        except Exception:
            result = False
        self._availability_cache = result
        self._availability_checked_at = now
        return result

    async def chat(
        self,
        messages: list[Message],
        tools: list[ToolDefinition] | None = None,
        temperature: float = 0.7,
        max_tokens: int | None = None,
    ) -> AIResponse:
        msg_dicts = [m.to_dict() for m in messages]

        payload: dict[str, Any] = {
            "model": self._model,
            "messages": msg_dicts,
            "stream": False,
            "options": {"temperature": temperature},
        }
        if max_tokens:
            payload["options"]["num_predict"] = max_tokens

        try:
            async with httpx.AsyncClient(timeout=120.0) as client:
                response = await client.post(
                    f"{self._base_url}/api/chat",
                    json=payload,
                )
                response.raise_for_status()
                data = response.json()

            return AIResponse(
                content=data.get("message", {}).get("content", ""),
                model=self._model,
                finish_reason="stop",
            )

        except Exception as e:
            log.error(f"Ollama API error: {e}")
            raise _classify_error(e) from e

    async def stream_chat(
        self,
        messages: list[Message],
        tools: list[ToolDefinition] | None = None,
        temperature: float = 0.7,
        max_tokens: int | None = None,
    ) -> AsyncIterator[str]:
        msg_dicts = [m.to_dict() for m in messages]

        payload: dict[str, Any] = {
            "model": self._model,
            "messages": msg_dicts,
            "stream": True,
            "options": {"temperature": temperature},
        }
        if max_tokens:
            payload["options"]["num_predict"] = max_tokens

        try:
            async with httpx.AsyncClient(timeout=120.0) as client:
                async with client.stream(
                    "POST",
                    f"{self._base_url}/api/chat",
                    json=payload,
                ) as response:
                    import json
                    async for line in response.aiter_lines():
                        if line:
                            data = json.loads(line)
                            content = data.get("message", {}).get("content", "")
                            if content:
                                yield content

        except Exception as e:
            log.error(f"Ollama stream error: {e}")
            raise _classify_error(e) from e
