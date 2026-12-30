"""
ZARA Short-Term Memory.

Manages the current conversation context window.
"""

from collections import deque
from app.core.brain.base import Message
from app.utils.logger import get_logger

log = get_logger("memory.short_term")


class ShortTermMemory:
    """Manages recent conversation history with a sliding window."""

    def __init__(self, max_messages: int = 20):
        self._messages: deque[Message] = deque(maxlen=max_messages)
        self._max_messages = max_messages
        self._current_task: str | None = None
        self._current_project: str | None = None
        self._active_tools: list[str] = []

    def add_message(self, message: Message) -> None:
        """Add a message to the conversation history."""
        self._messages.append(message)

    def get_messages(self, limit: int | None = None) -> list[Message]:
        """Get recent messages, optionally limited."""
        messages = list(self._messages)
        if limit:
            return messages[-limit:]
        return messages

    def get_context_string(self) -> str:
        """Get a formatted context string for the AI."""
        parts = []
        if self._current_task:
            parts.append(f"Current task: {self._current_task}")
        if self._current_project:
            parts.append(f"Current project: {self._current_project}")
        if self._active_tools:
            parts.append(f"Active tools: {', '.join(self._active_tools)}")
        return "\n".join(parts)

    def set_current_task(self, task: str | None) -> None:
        self._current_task = task

    def set_current_project(self, project: str | None) -> None:
        self._current_project = project

    def set_active_tools(self, tools: list[str]) -> None:
        self._active_tools = tools

    def clear(self) -> None:
        """Clear all short-term memory."""
        self._messages.clear()
        self._current_task = None
        self._current_project = None
        self._active_tools = []
        log.info("Short-term memory cleared")

    @property
    def message_count(self) -> int:
        return len(self._messages)
