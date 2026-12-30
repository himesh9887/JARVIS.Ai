"""Tests for ZARA task manager."""

import pytest
from app.tasks.manager import TaskManager
from app.tasks.models import TaskState, Task


class TestTaskManager:
    def test_initial_state(self):
        tm = TaskManager()
        assert tm.state == TaskState.IDLE
        assert tm.current_task is None

    def test_create_task(self):
        tm = TaskManager()
        task = tm.create_task("Test task", ["Step 1", "Step 2", "Step 3"])

        assert task.id
        assert task.description == "Test task"
        assert len(task.steps) == 3
        assert tm.state == TaskState.PLANNING

    def test_task_lifecycle(self):
        tm = TaskManager()
        task = tm.create_task("Build feature")

        tm.start_execution()
        assert tm.state == TaskState.EXECUTING

        tm.complete_task("Feature built")
        assert tm.state == TaskState.IDLE
        assert tm.current_task is None
        assert len(tm.history) == 1

    def test_task_failure(self):
        tm = TaskManager()
        tm.create_task("Failing task")
        tm.start_execution()

        tm.fail_task("Something broke")
        assert tm.state == TaskState.IDLE
        assert len(tm.history) == 1
        assert tm.history[0].state == TaskState.FAILED

    def test_cancel_task(self):
        tm = TaskManager()
        tm.create_task("Cancelled task")

        tm.cancel_task()
        assert tm.state == TaskState.IDLE
        assert len(tm.history) == 1
        assert tm.history[0].state == TaskState.CANCELLED

    def test_step_progression(self):
        tm = TaskManager()
        task = tm.create_task("Multi-step", ["Step 1", "Step 2"])

        tm.complete_step("Done")
        assert task.current_step == 1

        tm.complete_step("Done")
        assert task.current_step == 2

    def test_state_change_listener(self):
        tm = TaskManager()
        states = []
        tm.on_state_change(lambda old, new: states.append((old.value, new.value)))

        tm.create_task("Test")
        tm.start_execution()
        tm.complete_task()

        assert len(states) == 3
        assert states[0] == ("idle", "planning")
        assert states[1] == ("planning", "executing")

    def test_get_status(self):
        tm = TaskManager()
        status = tm.get_status()

        assert status["state"] == "idle"
        assert status["current_task"] is None
        assert status["history_count"] == 0
