"""
ZARA Task Manager.

Manages task lifecycle, state transitions, and task history.
"""

import uuid
from datetime import datetime

from app.tasks.models import Task, TaskStep, TaskState
from app.utils.logger import get_logger

log = get_logger("tasks.manager")


class TaskManager:
    """Manages task creation, execution tracking, and state."""

    def __init__(self):
        self._current_task: Task | None = None
        self._task_history: list[Task] = []
        self._state = TaskState.IDLE
        self._state_listeners: list = []

    @property
    def state(self) -> TaskState:
        return self._state

    @state.setter
    def state(self, new_state: TaskState) -> None:
        old_state = self._state
        self._state = new_state
        if old_state != new_state:
            log.info(f"State transition: {old_state.value} → {new_state.value}")
            for listener in self._state_listeners:
                listener(old_state, new_state)

    def on_state_change(self, callback) -> None:
        """Register a state change listener."""
        self._state_listeners.append(callback)

    def create_task(self, description: str, steps: list[str] | None = None) -> Task:
        """Create a new task."""
        task = Task(
            id=str(uuid.uuid4())[:8],
            description=description,
            state=TaskState.PLANNING,
        )
        if steps:
            task.steps = [TaskStep(description=s) for s in steps]

        self._current_task = task
        self.state = TaskState.PLANNING
        log.info(f"Created task: {task.id} — {description}")
        return task

    def start_execution(self) -> None:
        """Mark the current task as executing."""
        if self._current_task:
            self._current_task.state = TaskState.EXECUTING
            self.state = TaskState.EXECUTING

    def complete_step(self, result: str = "") -> None:
        """Complete the current step and advance."""
        if self._current_task and self._current_task.current_step < len(self._current_task.steps):
            step = self._current_task.steps[self._current_task.current_step]
            step.status = TaskState.COMPLETED
            step.result = result
            step.completed_at = datetime.now().isoformat()
            self._current_task.current_step += 1

    def fail_step(self, error: str) -> None:
        """Mark the current step as failed."""
        if self._current_task and self._current_task.current_step < len(self._current_task.steps):
            step = self._current_task.steps[self._current_task.current_step]
            step.status = TaskState.FAILED
            step.error = error

    def complete_task(self, result: str = "") -> None:
        """Mark the current task as completed."""
        if self._current_task:
            self._current_task.state = TaskState.COMPLETED
            self._current_task.result = result
            self._current_task.updated_at = datetime.now().isoformat()
            self._task_history.append(self._current_task)
            log.info(f"Task completed: {self._current_task.id}")
            self._current_task = None
            self.state = TaskState.IDLE

    def fail_task(self, error: str) -> None:
        """Mark the current task as failed."""
        if self._current_task:
            self._current_task.state = TaskState.FAILED
            self._current_task.error = error
            self._task_history.append(self._current_task)
            log.error(f"Task failed: {self._current_task.id} — {error}")
            self._current_task = None
            self.state = TaskState.IDLE

    def cancel_task(self) -> None:
        """Cancel the current task."""
        if self._current_task:
            self._current_task.state = TaskState.CANCELLED
            self._task_history.append(self._current_task)
            log.info(f"Task cancelled: {self._current_task.id}")
            self._current_task = None
            self.state = TaskState.IDLE

    @property
    def current_task(self) -> Task | None:
        return self._current_task

    @property
    def history(self) -> list[Task]:
        return self._task_history

    def get_status(self) -> dict:
        """Get current task status for UI."""
        return {
            "state": self.state.value,
            "current_task": self._current_task.to_dict() if self._current_task else None,
            "history_count": len(self._task_history),
            "recent_history": [t.to_dict() for t in self._task_history[-5:][::-1]],
        }
