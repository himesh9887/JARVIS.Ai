"""Tests for ZARA memory system."""

import pytest
import asyncio
import tempfile
import os

from app.memory.short_term import ShortTermMemory
from app.memory.long_term import LongTermMemory
from app.memory.models import MemoryEntry, MemoryCategory, MemoryType
from app.core.brain.base import Message, MessageRole


class TestShortTermMemory:
    def test_add_and_retrieve_messages(self):
        stm = ShortTermMemory(max_messages=10)
        stm.add_message(Message(role=MessageRole.USER, content="Hello"))
        stm.add_message(Message(role=MessageRole.ASSISTANT, content="Hi there!"))

        messages = stm.get_messages()
        assert len(messages) == 2
        assert messages[0].content == "Hello"
        assert messages[1].content == "Hi there!"

    def test_sliding_window(self):
        stm = ShortTermMemory(max_messages=3)
        for i in range(5):
            stm.add_message(Message(role=MessageRole.USER, content=f"Message {i}"))

        messages = stm.get_messages()
        assert len(messages) == 3
        assert messages[0].content == "Message 2"

    def test_context_string(self):
        stm = ShortTermMemory()
        stm.set_current_task("Fix the login bug")
        stm.set_current_project("MyWebApp")

        context = stm.get_context_string()
        assert "Fix the login bug" in context
        assert "MyWebApp" in context

    def test_clear(self):
        stm = ShortTermMemory()
        stm.add_message(Message(role=MessageRole.USER, content="Test"))
        stm.set_current_task("Task")
        stm.clear()

        assert stm.message_count == 0
        assert stm.get_context_string() == ""


class TestLongTermMemory:
    @pytest.fixture
    def db_path(self, tmp_path):
        return str(tmp_path / "test_memory.db")

    @pytest.mark.asyncio
    async def test_initialize(self, db_path):
        ltm = LongTermMemory(db_path=db_path)
        await ltm.initialize()
        assert os.path.exists(db_path)

    @pytest.mark.asyncio
    async def test_store_and_search(self, db_path):
        ltm = LongTermMemory(db_path=db_path)
        await ltm.initialize()

        entry = MemoryEntry(
            content="User prefers dark theme",
            category=MemoryCategory.PERSISTENT,
            memory_type=MemoryType.PREFERENCE,
            tags=["theme", "preference"],
        )
        memory_id = await ltm.store(entry)
        assert memory_id

        results = await ltm.search("dark theme")
        assert len(results) > 0
        assert "dark theme" in results[0].content

    @pytest.mark.asyncio
    async def test_delete(self, db_path):
        ltm = LongTermMemory(db_path=db_path)
        await ltm.initialize()

        entry = MemoryEntry(content="Temporary info", category=MemoryCategory.TEMPORARY)
        memory_id = await ltm.store(entry)

        deleted = await ltm.delete(memory_id)
        assert deleted

    @pytest.mark.asyncio
    async def test_sensitive_blocked(self, db_path):
        ltm = LongTermMemory(db_path=db_path)
        await ltm.initialize()

        entry = MemoryEntry(content="password123", category=MemoryCategory.SENSITIVE)
        memory_id = await ltm.store(entry)
        assert memory_id == ""  # Should be blocked

    @pytest.mark.asyncio
    async def test_get_stats(self, db_path):
        ltm = LongTermMemory(db_path=db_path)
        await ltm.initialize()

        await ltm.store(MemoryEntry(content="Test memory 1"))
        await ltm.store(MemoryEntry(content="Test memory 2"))

        stats = await ltm.get_stats()
        assert stats["total"] == 2


class TestMemoryModels:
    def test_memory_entry_serialization(self):
        entry = MemoryEntry(
            id="test1",
            content="Remember this",
            category=MemoryCategory.IMPORTANT,
            memory_type=MemoryType.PREFERENCE,
            tags=["test"],
        )

        d = entry.to_dict()
        assert d["id"] == "test1"
        assert d["category"] == "important"

        restored = MemoryEntry.from_dict(d)
        assert restored.content == "Remember this"
        assert restored.category == MemoryCategory.IMPORTANT
