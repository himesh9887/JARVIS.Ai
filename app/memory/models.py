"""
ZARA Memory — Data Models.
"""

from dataclasses import dataclass, field
from datetime import datetime
from enum import Enum
from typing import Any


class MemoryCategory(str, Enum):
    TEMPORARY = "temporary"
    IMPORTANT = "important"
    PERSISTENT = "persistent"
    SENSITIVE = "sensitive"


class MemoryType(str, Enum):
    PREFERENCE = "preference"
    FACT = "fact"
    PROJECT = "project"
    WORKFLOW = "workflow"
    CONVERSATION_SUMMARY = "conversation_summary"
    TASK = "task"
    GENERAL = "general"


@dataclass
class MemoryEntry:
    """A single memory entry."""
    id: str = ""
    content: str = ""
    category: MemoryCategory = MemoryCategory.IMPORTANT
    memory_type: MemoryType = MemoryType.GENERAL
    tags: list[str] = field(default_factory=list)
    created_at: str = field(default_factory=lambda: datetime.now().isoformat())
    updated_at: str = field(default_factory=lambda: datetime.now().isoformat())
    access_count: int = 0
    metadata: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "content": self.content,
            "category": self.category.value,
            "memory_type": self.memory_type.value,
            "tags": self.tags,
            "created_at": self.created_at,
            "updated_at": self.updated_at,
            "access_count": self.access_count,
            "metadata": self.metadata,
        }

    @classmethod
    def from_dict(cls, data: dict) -> "MemoryEntry":
        return cls(
            id=data.get("id", ""),
            content=data.get("content", ""),
            category=MemoryCategory(data.get("category", "important")),
            memory_type=MemoryType(data.get("memory_type", "general")),
            tags=data.get("tags", []),
            created_at=data.get("created_at", ""),
            updated_at=data.get("updated_at", ""),
            access_count=data.get("access_count", 0),
            metadata=data.get("metadata", {}),
        )
