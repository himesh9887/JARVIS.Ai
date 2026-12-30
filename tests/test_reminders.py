"""Tests for ZARA's persistent reminder system."""

import pytest
from datetime import datetime, timedelta

import app.tasks.reminders as reminders_module
from app.tasks.reminders import ReminderStore
from app.tasks.models import Reminder, RecurrenceType, ReminderStatus
from app.tools.reminders.tools import CreateReminderTool, ListRemindersTool, CompleteReminderTool, DeleteReminderTool


@pytest.fixture
def reminder_store(tmp_path, monkeypatch):
    """Point the module-level singleton at a temp DB so reminder tools (which
    fetch the store via get_reminder_store()) are test-isolated."""
    store = ReminderStore(db_path=str(tmp_path / "test_tool_reminders.db"))
    monkeypatch.setattr(reminders_module, "_reminder_store", store)
    return store


class TestReminderStore:
    @pytest.fixture
    def db_path(self, tmp_path):
        return str(tmp_path / "test_reminders.db")

    @pytest.mark.asyncio
    async def test_initialize(self, db_path):
        store = ReminderStore(db_path=db_path)
        await store.initialize()
        import os
        assert os.path.exists(db_path)

    @pytest.mark.asyncio
    async def test_create_and_get(self, db_path):
        store = ReminderStore(db_path=db_path)
        await store.initialize()

        due = (datetime.now() + timedelta(days=1)).isoformat()
        reminder = Reminder(title="Call client", due_at=due)
        reminder_id = await store.create(reminder)
        assert reminder_id

        fetched = await store.get(reminder_id)
        assert fetched is not None
        assert fetched.title == "Call client"
        assert fetched.status == ReminderStatus.PENDING

    @pytest.mark.asyncio
    async def test_list_by_filter_upcoming_and_overdue(self, db_path):
        store = ReminderStore(db_path=db_path)
        await store.initialize()

        future = (datetime.now() + timedelta(days=3)).isoformat()
        past = (datetime.now() - timedelta(hours=1)).isoformat()
        await store.create(Reminder(title="Future thing", due_at=future))
        await store.create(Reminder(title="Missed thing", due_at=past))

        upcoming = await store.list_by_filter("upcoming")
        overdue = await store.list_by_filter("overdue")

        assert any(r.title == "Future thing" for r in upcoming)
        assert any(r.title == "Missed thing" for r in overdue)

    @pytest.mark.asyncio
    async def test_get_due_unnotified(self, db_path):
        store = ReminderStore(db_path=db_path)
        await store.initialize()

        past = (datetime.now() - timedelta(minutes=5)).isoformat()
        future = (datetime.now() + timedelta(days=1)).isoformat()
        await store.create(Reminder(title="Due now", due_at=past))
        await store.create(Reminder(title="Not yet", due_at=future))

        due = await store.get_due_unnotified()
        assert len(due) == 1
        assert due[0].title == "Due now"

    @pytest.mark.asyncio
    async def test_mark_notified_one_off(self, db_path):
        store = ReminderStore(db_path=db_path)
        await store.initialize()

        past = (datetime.now() - timedelta(minutes=5)).isoformat()
        reminder_id = await store.create(Reminder(title="One-off", due_at=past, recurrence=RecurrenceType.NONE))

        await store.mark_notified(reminder_id)

        due_again = await store.get_due_unnotified()
        assert due_again == []
        fetched = await store.get(reminder_id)
        assert fetched.notified_at is not None

    @pytest.mark.asyncio
    async def test_mark_notified_recurring_reschedules(self, db_path):
        store = ReminderStore(db_path=db_path)
        await store.initialize()

        past = (datetime.now() - timedelta(minutes=5)).isoformat()
        reminder_id = await store.create(Reminder(title="Weekly report", due_at=past, recurrence=RecurrenceType.WEEKLY))

        await store.mark_notified(reminder_id)

        fetched = await store.get(reminder_id)
        assert fetched.notified_at is None  # reset so it can fire again next cycle
        assert fetched.status == ReminderStatus.PENDING
        new_due = datetime.fromisoformat(fetched.due_at)
        assert new_due > datetime.now()  # rescheduled into the future

        due_again = await store.get_due_unnotified()
        assert due_again == []  # not due again until the next occurrence

    @pytest.mark.asyncio
    async def test_update_status_and_delete(self, db_path):
        store = ReminderStore(db_path=db_path)
        await store.initialize()

        due = (datetime.now() + timedelta(days=1)).isoformat()
        reminder_id = await store.create(Reminder(title="Finish report", due_at=due))

        updated = await store.update_status(reminder_id, ReminderStatus.COMPLETED)
        assert updated
        fetched = await store.get(reminder_id)
        assert fetched.status == ReminderStatus.COMPLETED

        deleted = await store.delete(reminder_id)
        assert deleted
        assert await store.get(reminder_id) is None

    @pytest.mark.asyncio
    async def test_get_counts(self, db_path):
        store = ReminderStore(db_path=db_path)
        await store.initialize()

        future = (datetime.now() + timedelta(days=3)).isoformat()
        past = (datetime.now() - timedelta(hours=1)).isoformat()
        await store.create(Reminder(title="A", due_at=future))
        await store.create(Reminder(title="B", due_at=past))

        counts = await store.get_counts()
        assert counts["upcoming"] == 1
        assert counts["overdue"] == 1


class TestReminderTools:
    @pytest.mark.asyncio
    async def test_create_reminder_tool(self, reminder_store):
        await reminder_store.initialize()
        due = (datetime.now() + timedelta(days=1)).isoformat()

        result = await CreateReminderTool().execute(title="Client call", due_at=due)
        assert result.success
        assert result.data["title"] == "Client call"

    @pytest.mark.asyncio
    async def test_create_reminder_rejects_past_date(self, reminder_store):
        await reminder_store.initialize()
        past = (datetime.now() - timedelta(days=1)).isoformat()

        result = await CreateReminderTool().execute(title="Too late", due_at=past)
        assert not result.success
        assert result.error == "DUE_IN_PAST"

    @pytest.mark.asyncio
    async def test_create_reminder_rejects_invalid_date(self, reminder_store):
        await reminder_store.initialize()

        result = await CreateReminderTool().execute(title="Bad date", due_at="not-a-date")
        assert not result.success
        assert result.error == "INVALID_DUE_AT"

    @pytest.mark.asyncio
    async def test_list_complete_delete_roundtrip(self, reminder_store):
        await reminder_store.initialize()
        due = (datetime.now() + timedelta(days=1)).isoformat()
        created = await CreateReminderTool().execute(title="Ship feature", due_at=due)
        reminder_id = created.data["id"]

        listed = await ListRemindersTool().execute(filter="upcoming")
        assert any(r["id"] == reminder_id for r in listed.data)

        completed = await CompleteReminderTool().execute(reminder_id=reminder_id)
        assert completed.success

        deleted = await DeleteReminderTool().execute(reminder_id=reminder_id)
        assert deleted.success

        missing = await DeleteReminderTool().execute(reminder_id=reminder_id)
        assert not missing.success
        assert missing.error == "NOT_FOUND"


class TestReminderModel:
    def test_serialization_roundtrip(self):
        reminder = Reminder(
            id="r1",
            title="Water the plants",
            due_at="2026-08-29T18:00:00",
            recurrence=RecurrenceType.DAILY,
        )
        d = reminder.to_dict()
        assert d["id"] == "r1"
        assert d["recurrence"] == "daily"

        restored = Reminder.from_dict(d)
        assert restored.title == "Water the plants"
        assert restored.recurrence == RecurrenceType.DAILY
        assert restored.status == ReminderStatus.PENDING
