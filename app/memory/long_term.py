"""
ZARA Long-Term Memory.

Persistent memory storage using SQLite for user preferences, facts, and projects.
"""

import uuid
import json
import aiosqlite
from pathlib import Path
from datetime import datetime

from app.memory.models import MemoryEntry, MemoryCategory, MemoryType
from app.utils.logger import get_logger

log = get_logger("memory.long_term")


class LongTermMemory:
    """SQLite-backed persistent memory system."""

    def __init__(self, db_path: str = "data/memory/zara.db"):
        self._db_path = Path(db_path)
        self._db_path.parent.mkdir(parents=True, exist_ok=True)
        self._initialized = False

    async def initialize(self) -> None:
        """Create database tables if they don't exist."""
        async with aiosqlite.connect(str(self._db_path)) as db:
            await db.execute("""
                CREATE TABLE IF NOT EXISTS memories (
                    id TEXT PRIMARY KEY,
                    content TEXT NOT NULL,
                    category TEXT NOT NULL DEFAULT 'important',
                    memory_type TEXT NOT NULL DEFAULT 'general',
                    tags TEXT DEFAULT '[]',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    access_count INTEGER DEFAULT 0,
                    metadata TEXT DEFAULT '{}'
                )
            """)
            await db.execute("""
                CREATE INDEX IF NOT EXISTS idx_memories_category ON memories(category)
            """)
            await db.execute("""
                CREATE INDEX IF NOT EXISTS idx_memories_type ON memories(memory_type)
            """)
            # Full-text search support
            await db.execute("""
                CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts 
                USING fts5(id, content, tags, tokenize='porter ascii')
            """)
            await db.commit()
        self._initialized = True
        log.info("Long-term memory initialized")

    async def store(self, entry: MemoryEntry) -> str:
        """Store a memory entry. Returns the ID."""
        if not entry.id:
            entry.id = str(uuid.uuid4())[:8]

        # Don't store sensitive info by default
        if entry.category == MemoryCategory.SENSITIVE:
            log.warning("Sensitive memory blocked from storage by default")
            return ""

        async with aiosqlite.connect(str(self._db_path)) as db:
            await db.execute(
                """INSERT OR REPLACE INTO memories 
                   (id, content, category, memory_type, tags, created_at, updated_at, access_count, metadata)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    entry.id,
                    entry.content,
                    entry.category.value,
                    entry.memory_type.value,
                    json.dumps(entry.tags),
                    entry.created_at,
                    entry.updated_at,
                    entry.access_count,
                    json.dumps(entry.metadata),
                ),
            )
            # Update FTS index
            await db.execute("DELETE FROM memories_fts WHERE id = ?", (entry.id,))
            await db.execute(
                "INSERT INTO memories_fts (id, content, tags) VALUES (?, ?, ?)",
                (entry.id, entry.content, " ".join(entry.tags)),
            )
            await db.commit()

        log.info(f"Stored memory: {entry.id} ({entry.category.value})")
        return entry.id

    async def search(self, query: str, limit: int = 10) -> list[MemoryEntry]:
        """Search memories using full-text search."""
        results = []
        async with aiosqlite.connect(str(self._db_path)) as db:
            db.row_factory = aiosqlite.Row
            cursor = await db.execute(
                """SELECT m.* FROM memories m
                   JOIN memories_fts fts ON m.id = fts.id
                   WHERE memories_fts MATCH ?
                   ORDER BY rank
                   LIMIT ?""",
                (query, limit),
            )
            rows = await cursor.fetchall()
            for row in rows:
                entry = self._row_to_entry(row)
                # Update access count
                await db.execute(
                    "UPDATE memories SET access_count = access_count + 1, updated_at = ? WHERE id = ?",
                    (datetime.now().isoformat(), entry.id),
                )
                results.append(entry)
            await db.commit()
        return results

    async def get_by_type(self, memory_type: MemoryType, limit: int = 20) -> list[MemoryEntry]:
        """Get memories by type."""
        async with aiosqlite.connect(str(self._db_path)) as db:
            db.row_factory = aiosqlite.Row
            cursor = await db.execute(
                "SELECT * FROM memories WHERE memory_type = ? ORDER BY updated_at DESC LIMIT ?",
                (memory_type.value, limit),
            )
            rows = await cursor.fetchall()
            return [self._row_to_entry(row) for row in rows]

    async def get_all(self, limit: int = 50) -> list[MemoryEntry]:
        """Get all memories, most recent first."""
        async with aiosqlite.connect(str(self._db_path)) as db:
            db.row_factory = aiosqlite.Row
            cursor = await db.execute(
                "SELECT * FROM memories ORDER BY updated_at DESC LIMIT ?",
                (limit,),
            )
            rows = await cursor.fetchall()
            return [self._row_to_entry(row) for row in rows]

    async def delete(self, memory_id: str) -> bool:
        """Delete a memory by ID."""
        async with aiosqlite.connect(str(self._db_path)) as db:
            result = await db.execute("DELETE FROM memories WHERE id = ?", (memory_id,))
            await db.execute("DELETE FROM memories_fts WHERE id = ?", (memory_id,))
            await db.commit()
            deleted = result.rowcount > 0
            if deleted:
                log.info(f"Deleted memory: {memory_id}")
            return deleted

    async def delete_by_query(self, query: str) -> int:
        """Delete memories matching a search query."""
        matches = await self.search(query)
        count = 0
        for entry in matches:
            if await self.delete(entry.id):
                count += 1
        return count

    async def get_stats(self) -> dict:
        """Get memory statistics."""
        async with aiosqlite.connect(str(self._db_path)) as db:
            cursor = await db.execute("SELECT COUNT(*) FROM memories")
            total = (await cursor.fetchone())[0]

            cursor = await db.execute(
                "SELECT category, COUNT(*) FROM memories GROUP BY category"
            )
            by_category = {row[0]: row[1] for row in await cursor.fetchall()}

            cursor = await db.execute(
                "SELECT memory_type, COUNT(*) FROM memories GROUP BY memory_type"
            )
            by_type = {row[0]: row[1] for row in await cursor.fetchall()}

        return {
            "total": total,
            "by_category": by_category,
            "by_type": by_type,
        }

    def _row_to_entry(self, row) -> MemoryEntry:
        """Convert a database row to a MemoryEntry."""
        return MemoryEntry(
            id=row["id"],
            content=row["content"],
            category=MemoryCategory(row["category"]),
            memory_type=MemoryType(row["memory_type"]),
            tags=json.loads(row["tags"]) if row["tags"] else [],
            created_at=row["created_at"],
            updated_at=row["updated_at"],
            access_count=row["access_count"],
            metadata=json.loads(row["metadata"]) if row["metadata"] else {},
        )
