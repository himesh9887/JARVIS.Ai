"""
ZARA Reminder Tools.

Lets the AI create/list/complete/delete persistent reminders. Natural-language
date phrases ("kal 6 baje", "har Monday") are resolved by the model itself —
ConversationEngine injects the current local date/time into context on every
turn so the model can ground relative dates correctly — these tools only
validate the resulting ISO-8601 timestamp and persist it.
"""

from datetime import datetime

from app.tools.base import BaseTool, ToolResult, RiskLevel
from app.tasks.models import Reminder, RecurrenceType, ReminderStatus
from app.tasks.reminders import get_reminder_store
from app.utils.logger import get_logger

log = get_logger("tools.reminders")

_VALID_RECURRENCE = {r.value for r in RecurrenceType}
_VALID_FILTERS = {"today", "upcoming", "completed", "overdue", "all"}


def _format_due(due_at: str) -> str:
    try:
        dt = datetime.fromisoformat(due_at)
        return dt.strftime("%A, %d %B %Y at %I:%M %p")
    except (ValueError, TypeError):
        return due_at


class CreateReminderTool(BaseTool):
    name = "create_reminder"
    description = (
        "Create a reminder for the user, due at a specific date/time. `due_at` MUST be a "
        "full ISO-8601 local datetime (e.g. '2026-08-29T18:00:00') computed from the current "
        "date/time given in context — never guess a date if the request is ambiguous, ask the "
        "user to clarify instead. Use recurrence='daily' or 'weekly' for repeating reminders "
        "(e.g. 'har Monday')."
    )
    parameters = {
        "type": "object",
        "properties": {
            "title": {"type": "string", "description": "Short description of what to remind the user about"},
            "due_at": {"type": "string", "description": "ISO-8601 local datetime, e.g. 2026-08-29T18:00:00"},
            "recurrence": {"type": "string", "enum": ["none", "daily", "weekly"], "description": "Repeat pattern, default 'none'"},
            "description": {"type": "string", "description": "Optional extra detail"},
        },
        "required": ["title", "due_at"],
    }
    risk_level = RiskLevel.SAFE

    async def execute(self, title: str, due_at: str, recurrence: str = "none", description: str = "", **kwargs) -> ToolResult:
        title = title.strip()
        if not title:
            return ToolResult(success=False, message="Reminder needs a title", error="TITLE_REQUIRED")

        try:
            due_dt = datetime.fromisoformat(due_at)
        except (ValueError, TypeError):
            return ToolResult(
                success=False,
                message=f"'{due_at}' isn't a valid date/time — expected ISO-8601 like 2026-08-29T18:00:00",
                error="INVALID_DUE_AT",
            )

        recurrence = recurrence.lower().strip() or "none"
        if recurrence not in _VALID_RECURRENCE:
            return ToolResult(success=False, message=f"Unknown recurrence '{recurrence}'", error="INVALID_RECURRENCE")

        if recurrence == "none" and due_dt < datetime.now():
            return ToolResult(
                success=False,
                message=f"{_format_due(due_at)} is in the past — did you mean a different date?",
                error="DUE_IN_PAST",
            )

        store = get_reminder_store()
        reminder = Reminder(
            title=title,
            description=description,
            due_at=due_dt.isoformat(),
            recurrence=RecurrenceType(recurrence),
        )
        reminder_id = await store.create(reminder)

        return ToolResult(
            success=True,
            message=f"Reminder set for {_format_due(reminder.due_at)}: {title}",
            data=reminder.to_dict(),
        )


class ListRemindersTool(BaseTool):
    name = "list_reminders"
    description = "List the user's reminders, optionally filtered by today/upcoming/completed/overdue"
    parameters = {
        "type": "object",
        "properties": {
            "filter": {"type": "string", "enum": ["today", "upcoming", "completed", "overdue", "all"], "description": "Default 'all'"},
        },
        "required": [],
    }
    risk_level = RiskLevel.SAFE

    async def execute(self, filter: str = "all", **kwargs) -> ToolResult:
        filter = (filter or "all").lower().strip()
        if filter not in _VALID_FILTERS:
            filter = "all"

        store = get_reminder_store()
        reminders = await store.list_by_filter(filter)

        if not reminders:
            return ToolResult(success=True, message=f"No {filter} reminders.", data=[])

        lines = [f"- {r.title} ({_format_due(r.due_at)}, {r.status.value})" for r in reminders]
        return ToolResult(
            success=True,
            message=f"{len(reminders)} {filter} reminder(s):\n" + "\n".join(lines),
            data=[r.to_dict() for r in reminders],
        )


class CompleteReminderTool(BaseTool):
    name = "complete_reminder"
    description = "Mark a reminder as completed by its ID"
    parameters = {
        "type": "object",
        "properties": {"reminder_id": {"type": "string", "description": "The reminder's ID"}},
        "required": ["reminder_id"],
    }
    risk_level = RiskLevel.SAFE

    async def execute(self, reminder_id: str, **kwargs) -> ToolResult:
        store = get_reminder_store()
        reminder = await store.get(reminder_id)
        if not reminder:
            return ToolResult(success=False, message=f"No reminder found with ID '{reminder_id}'", error="NOT_FOUND")

        await store.update_status(reminder_id, ReminderStatus.COMPLETED)
        return ToolResult(success=True, message=f"Marked '{reminder.title}' as completed", data={"id": reminder_id})


class DeleteReminderTool(BaseTool):
    name = "delete_reminder"
    description = "Permanently delete a reminder by its ID"
    parameters = {
        "type": "object",
        "properties": {"reminder_id": {"type": "string", "description": "The reminder's ID"}},
        "required": ["reminder_id"],
    }
    risk_level = RiskLevel.SAFE

    async def execute(self, reminder_id: str, **kwargs) -> ToolResult:
        store = get_reminder_store()
        reminder = await store.get(reminder_id)
        if not reminder:
            return ToolResult(success=False, message=f"No reminder found with ID '{reminder_id}'", error="NOT_FOUND")

        deleted = await store.delete(reminder_id)
        return ToolResult(
            success=deleted,
            message=f"Deleted reminder '{reminder.title}'" if deleted else "Failed to delete reminder",
        )


REMINDER_TOOLS = [CreateReminderTool(), ListRemindersTool(), CompleteReminderTool(), DeleteReminderTool()]
