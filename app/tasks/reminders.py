"""
ZARA Reminder Store.

Persistent, SQLite-backed storage for user reminders — the same shape as
app/memory/long_term.py (own connection per call, own table) so a reminder
survives a restart and a due one is never silently lost.
"""

import uuid
from pathlib import Path
from datetime import datetime, timedelta

import aiosqlite

from app.tasks.models import Reminder, RecurrenceType, ReminderStatus
from app.utils.logger import get_logger

log = get_logger("tasks.reminders")


class ReminderStore:
    """Async SQLite-backed reminder storage with due-time polling support."""

    def __init__(self, db_path: str = "data/tasks/reminders.db"):
        self._db_path = Path(db_path)
        self._db_path.parent.mkdir(parents=True, exist_ok=True)

    async def initialize(self) -> None:
        async with aiosqlite.connect(str(self._db_path)) as db:
            await db.execute("""
                CREATE TABLE IF NOT EXISTS reminders (
                    id TEXT PRIMARY KEY,
                    title TEXT NOT NULL,
                    description TEXT DEFAULT '',
                    due_at TEXT NOT NULL,
                    recurrence TEXT NOT NULL DEFAULT 'none',
                    status TEXT NOT NULL DEFAULT 'pending',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    notified_at TEXT
                )
            """)
            await db.execute("CREATE INDEX IF NOT EXISTS idx_reminders_due ON reminders(due_at)")
            await db.execute("CREATE INDEX IF NOT EXISTS idx_reminders_status ON reminders(status)")
            await db.commit()
        log.info("Reminder store initialized")

    async def create(self, reminder: Reminder) -> str:
        if not reminder.id:
            reminder.id = str(uuid.uuid4())[:8]
        async with aiosqlite.connect(str(self._db_path)) as db:
            await db.execute(
                """INSERT INTO reminders
                   (id, title, description, due_at, recurrence, status, created_at, updated_at, notified_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    reminder.id, reminder.title, reminder.description, reminder.due_at,
                    reminder.recurrence.value, reminder.status.value,
                    reminder.created_at, reminder.updated_at, reminder.notified_at,
                ),
            )
            await db.commit()
        log.info(f"Created reminder {reminder.id}: {reminder.title!r} due {reminder.due_at}")
        return reminder.id

    async def get(self, reminder_id: str) -> Reminder | None:
        async with aiosqlite.connect(str(self._db_path)) as db:
            db.row_factory = aiosqlite.Row
            cursor = await db.execute("SELECT * FROM reminders WHERE id = ?", (reminder_id,))
            row = await cursor.fetchone()
            return self._row_to_reminder(row) if row else None

    async def get_all(self, limit: int = 200) -> list[Reminder]:
        async with aiosqlite.connect(str(self._db_path)) as db:
            db.row_factory = aiosqlite.Row
            cursor = await db.execute(
                "SELECT * FROM reminders ORDER BY due_at ASC LIMIT ?", (limit,)
            )
            rows = await cursor.fetchall()
            return [self._row_to_reminder(r) for r in rows]

    async def list_by_filter(self, filter: str = "all") -> list[Reminder]:
        """filter: today | upcoming | completed | overdue | all"""
        all_reminders = await self.get_all()
        now = datetime.now()
        today_end = datetime(now.year, now.month, now.day) + timedelta(days=1)

        if filter == "all":
            return all_reminders

        result = []
        for r in all_reminders:
            due = self._parse(r.due_at)
            if filter == "overdue":
                if r.status == ReminderStatus.PENDING and due and due < now:
                    result.append(r)
            elif filter == "today":
                if r.status == ReminderStatus.PENDING and due and now <= due < today_end:
                    result.append(r)
            elif filter == "upcoming":
                if r.status == ReminderStatus.PENDING and due and due >= today_end:
                    result.append(r)
            elif filter == "completed":
                if r.status in (ReminderStatus.COMPLETED, ReminderStatus.CANCELLED):
                    result.append(r)
        return result

    async def get_due_unnotified(self) -> list[Reminder]:
        """Pending reminders whose due time has passed and haven't fired yet —
        including ones that came due while the server was offline."""
        now_iso = datetime.now().isoformat()
        async with aiosqlite.connect(str(self._db_path)) as db:
            db.row_factory = aiosqlite.Row
            cursor = await db.execute(
                """SELECT * FROM reminders
                   WHERE status = 'pending' AND due_at <= ? AND notified_at IS NULL""",
                (now_iso,),
            )
            rows = await cursor.fetchall()
            return [self._row_to_reminder(r) for r in rows]

    async def mark_notified(self, reminder_id: str) -> None:
        """Mark a reminder as fired. For a recurring reminder, immediately
        reschedule it to its next occurrence and clear notified_at so it can
        fire again; a one-off reminder just records when it fired."""
        reminder = await self.get(reminder_id)
        if not reminder:
            return
        now = datetime.now()

        if reminder.recurrence == RecurrenceType.NONE:
            async with aiosqlite.connect(str(self._db_path)) as db:
                await db.execute(
                    "UPDATE reminders SET notified_at = ?, updated_at = ? WHERE id = ?",
                    (now.isoformat(), now.isoformat(), reminder_id),
                )
                await db.commit()
            return

        next_due = self._next_occurrence(reminder)
        async with aiosqlite.connect(str(self._db_path)) as db:
            await db.execute(
                "UPDATE reminders SET due_at = ?, notified_at = NULL, updated_at = ? WHERE id = ?",
                (next_due.isoformat(), now.isoformat(), reminder_id),
            )
            await db.commit()
        log.info(f"Rescheduled recurring reminder {reminder_id} -> {next_due.isoformat()}")

    def _next_occurrence(self, reminder: Reminder) -> datetime:
        due = self._parse(reminder.due_at) or datetime.now()
        now = datetime.now()
        step = timedelta(days=1) if reminder.recurrence == RecurrenceType.DAILY else timedelta(days=7)
        # Advance from the original due time (not "now") so the time-of-day stays
        # fixed, but skip past any occurrences already missed while offline.
        next_due = due + step
        while next_due < now:
            next_due += step
        return next_due

    async def update_status(self, reminder_id: str, status: ReminderStatus) -> bool:
        async with aiosqlite.connect(str(self._db_path)) as db:
            result = await db.execute(
                "UPDATE reminders SET status = ?, updated_at = ? WHERE id = ?",
                (status.value, datetime.now().isoformat(), reminder_id),
            )
            await db.commit()
            return result.rowcount > 0

    async def delete(self, reminder_id: str) -> bool:
        async with aiosqlite.connect(str(self._db_path)) as db:
            result = await db.execute("DELETE FROM reminders WHERE id = ?", (reminder_id,))
            await db.commit()
            return result.rowcount > 0

    async def get_counts(self) -> dict:
        counts = {"today": 0, "upcoming": 0, "overdue": 0, "completed": 0}
        for key in counts:
            counts[key] = len(await self.list_by_filter(key))
        return counts

    def _parse(self, iso_str: str) -> datetime | None:
        try:
            return datetime.fromisoformat(iso_str)
        except (ValueError, TypeError):
            return None

    def _row_to_reminder(self, row) -> Reminder:
        return Reminder(
            id=row["id"],
            title=row["title"],
            description=row["description"] or "",
            due_at=row["due_at"],
            recurrence=RecurrenceType(row["recurrence"]),
            status=ReminderStatus(row["status"]),
            created_at=row["created_at"],
            updated_at=row["updated_at"],
            notified_at=row["notified_at"],
        )


_reminder_store: ReminderStore | None = None


def get_reminder_store() -> ReminderStore:
    """Lazy singleton, mirroring app.core.config.settings.get_config() — lets
    the reminder tools reach shared storage without changing BaseTool's
    no-argument constructor pattern."""
    global _reminder_store
    if _reminder_store is None:
        from app.core.config.settings import get_config
        config = get_config()
        db_path = str(config.project_root / "data" / "tasks" / "reminders.db")
        _reminder_store = ReminderStore(db_path=db_path)
    return _reminder_store
