"""
ZARA Memory Manager.

Orchestrates short-term and long-term memory systems.
"""

from app.memory.short_term import ShortTermMemory
from app.memory.long_term import LongTermMemory
from app.memory.models import MemoryEntry, MemoryCategory, MemoryType
from app.core.brain.base import Message, MessageRole
from app.core.config.settings import get_config
from app.utils.logger import get_logger

log = get_logger("memory.manager")


class MemoryManager:
    """Unified interface for all memory operations."""

    def __init__(self):
        config = get_config()
        self.short_term = ShortTermMemory(max_messages=config.memory.max_context_messages)
        self.long_term = LongTermMemory(db_path=config.memory.db_path)

    async def initialize(self) -> None:
        """Initialize all memory systems."""
        await self.long_term.initialize()
        log.info("Memory manager initialized")

    def add_conversation_message(self, role: str, content: str) -> None:
        """Add a message to the conversation history."""
        msg_role = MessageRole.USER if role == "user" else MessageRole.ASSISTANT
        self.short_term.add_message(Message(role=msg_role, content=content))

    def get_conversation_messages(self) -> list[Message]:
        """Get the current conversation context."""
        return self.short_term.get_messages()

    def get_context_string(self) -> str:
        """Get extra context for the AI (current task, project, etc.)."""
        return self.short_term.get_context_string()

    async def remember(
        self,
        content: str,
        category: MemoryCategory = MemoryCategory.IMPORTANT,
        memory_type: MemoryType = MemoryType.GENERAL,
        tags: list[str] | None = None,
    ) -> str:
        """Store something in long-term memory."""
        entry = MemoryEntry(
            content=content,
            category=category,
            memory_type=memory_type,
            tags=tags or [],
        )
        memory_id = await self.long_term.store(entry)
        return memory_id

    async def recall(self, query: str, limit: int = 5) -> list[MemoryEntry]:
        """Search long-term memory."""
        return await self.long_term.search(query, limit=limit)

    async def forget(self, query: str) -> int:
        """Delete memories matching a query."""
        return await self.long_term.delete_by_query(query)

    async def delete_by_id(self, memory_id: str) -> bool:
        """Delete a single memory by its ID (used by the dashboard's Memory panel)."""
        return await self.long_term.delete(memory_id)

    async def get_all_memories(self, limit: int = 50) -> list[MemoryEntry]:
        """Get all stored memories."""
        return await self.long_term.get_all(limit=limit)

    async def get_relevant_context(self, user_message: str) -> str:
        """Build relevant context from memory for the current query."""
        parts = []

        # Short-term context
        stm_context = self.short_term.get_context_string()
        if stm_context:
            parts.append(stm_context)

        # Search long-term memory for relevant info
        try:
            memories = await self.long_term.search(user_message, limit=3)
            if memories:
                memory_context = "\n".join(
                    [f"- {m.content}" for m in memories]
                )
                parts.append(f"Relevant memories:\n{memory_context}")
        except Exception:
            pass  # FTS might not match — that's fine

        return "\n\n".join(parts)

    async def get_stats(self) -> dict:
        """Get memory system stats."""
        ltm_stats = await self.long_term.get_stats()
        return {
            "short_term_messages": self.short_term.message_count,
            "long_term": ltm_stats,
        }
