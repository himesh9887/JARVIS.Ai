"""
ZARA Task Models.
"""

from dataclasses import dataclass, field
from datetime import datetime
from enum import Enum
from typing import Any


class TaskState(str, Enum):
    IDLE = "idle"
    LISTENING = "listening"
    THINKING = "thinking"
    PLANNING = "planning"
    EXECUTING = "executing"
    WAITING_FOR_CONFIRMATION = "waiting_for_confirmation"
    WAITING_FOR_ANSWER = "waiting_for_answer"
    VERIFYING = "verifying"
    SPEAKING = "speaking"
    COMPLETED = "completed"
    FAILED = "failed"
    CANCELLED = "cancelled"


@dataclass
class TaskStep:
    """A single step in a task plan."""
    description: str
    status: TaskState = TaskState.IDLE
    tool_name: str | None = None
    tool_params: dict[str, Any] = field(default_factory=dict)
    result: str | None = None
    error: str | None = None
    started_at: str | None = None
    completed_at: str | None = None

    def to_dict(self) -> dict:
        return {
            "description": self.description,
            "status": self.status.value,
            "tool_name": self.tool_name,
            "result": self.result,
            "error": self.error,
            "started_at": self.started_at,
            "completed_at": self.completed_at,
        }


@dataclass
class Task:
    """Represents a multi-step task."""
    id: str = ""
    description: str = ""
    state: TaskState = TaskState.IDLE
    steps: list[TaskStep] = field(default_factory=list)
    created_at: str = field(default_factory=lambda: datetime.now().isoformat())
    updated_at: str = field(default_factory=lambda: datetime.now().isoformat())
    current_step: int = 0
    result: str | None = None
    error: str | None = None

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "description": self.description,
            "state": self.state.value,
            "steps": [s.to_dict() for s in self.steps],
            "current_step": self.current_step,
            "created_at": self.created_at,
            "result": self.result,
            "error": self.error,
        }


class RecurrenceType(str, Enum):
    """How a reminder repeats after it fires. NONE fires once and stays
    COMPLETED/CANCELLED forever after; DAILY/WEEKLY reschedule themselves and
    stay PENDING."""
    NONE = "none"
    DAILY = "daily"
    WEEKLY = "weekly"


class ReminderStatus(str, Enum):
    PENDING = "pending"
    COMPLETED = "completed"
    CANCELLED = "cancelled"


@dataclass
class Reminder:
    """A persistent, user-created reminder — distinct from `Task` above, which
    only tracks the live state of the current conversational turn and is never
    persisted. A Reminder has a real due date/time and survives restarts."""
    id: str = ""
    title: str = ""
    description: str = ""
    due_at: str = ""  # ISO 8601, local naive (matches the rest of the codebase's datetime.now() convention)
    recurrence: RecurrenceType = RecurrenceType.NONE
    status: ReminderStatus = ReminderStatus.PENDING
    created_at: str = field(default_factory=lambda: datetime.now().isoformat())
    updated_at: str = field(default_factory=lambda: datetime.now().isoformat())
    notified_at: str | None = None

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "title": self.title,
            "description": self.description,
            "due_at": self.due_at,
            "recurrence": self.recurrence.value,
            "status": self.status.value,
            "created_at": self.created_at,
            "updated_at": self.updated_at,
            "notified_at": self.notified_at,
        }

    @classmethod
    def from_dict(cls, data: dict) -> "Reminder":
        return cls(
            id=data.get("id", ""),
            title=data.get("title", ""),
            description=data.get("description", ""),
            due_at=data.get("due_at", ""),
            recurrence=RecurrenceType(data.get("recurrence", "none")),
            status=ReminderStatus(data.get("status", "pending")),
            created_at=data.get("created_at", ""),
            updated_at=data.get("updated_at", ""),
            notified_at=data.get("notified_at"),
        )
