"""Tests for ZARA's interactive Q&A tool (ask_user) and expanded laptop
control tools + safety checks + dashboard API endpoints."""

import sys
import types
import pytest

from app.core.conversation.engine import ConversationEngine
from app.security.permissions import PermissionManager
from app.tools.agent.tools import AskUserTool
from app.tools.base import RiskLevel, ToolResult
from app.tools.system.tools import (
    BrightnessControlTool,
    DesktopHotkeyTool,
    ListRunningAppsTool,
    MediaControlTool,
    TypeTextTool,
)


class TestAskUserTool:
    @pytest.mark.asyncio
    async def test_returns_question_and_options(self):
        result = await AskUserTool().execute(
            question="Kaunsa app kholu boss?",
            options=["VS Code", "Chrome", "Terminal"],
            context="Multiple apps match your request",
        )
        assert result.success
        assert result.data["awaiting_user_reply"] is True
        assert result.data["question"] == "Kaunsa app kholu boss?"
        assert result.data["options"] == ["VS Code", "Chrome", "Terminal"]

    @pytest.mark.asyncio
    async def test_rejects_empty_question(self):
        result = await AskUserTool().execute(question="   ")
        assert not result.success


class _AskThenFinishBrain:
    """First call invokes ask_user; second call responds with the user's answer."""

    def __init__(self):
        self.calls = 0
        self.last_extra_context = ""

    async def chat(self, messages, tools=None, extra_context=""):
        self.calls += 1
        self.last_extra_context = extra_context
        if self.calls == 1:
            return types.SimpleNamespace(
                content="",
                tool_calls=[{
                    "name": "ask_user",
                    "arguments": {
                        "question": "Kaunsa project kholu?",
                        "options": ["Zara", "Portfolio"],
                    },
                }],
                has_tool_calls=True,
            )
        return types.SimpleNamespace(
            content="Theek hai boss, Zara khol rahi hoon.",
            tool_calls=[],
            has_tool_calls=False,
        )


class _AskTools:
    def get(self, name):
        return AskUserTool() if name == "ask_user" else None

    async def execute(self, name, **kwargs):
        return await AskUserTool().execute(**kwargs)

    def get_ai_tool_definitions(self):
        return []


class _DummyMemory:
    def add_conversation_message(self, role, text):
        pass

    async def get_relevant_context(self, user_message):
        return ""

    def get_conversation_messages(self):
        return []


class _DummyAudit:
    def log_tool_execution(self, *a, **kw):
        pass


class _DummyTaskManager:
    def __init__(self):
        self.state = None

    def create_task(self, description):
        pass

    def complete_task(self, text):
        pass

    def fail_task(self, err):
        pass

    def cancel_task(self):
        pass


class TestInteractiveQAFlow:
    @pytest.mark.asyncio
    async def test_ask_user_pauses_and_resumes_on_reply(self):
        brain = _AskThenFinishBrain()
        eng = ConversationEngine(
            brain=brain,
            memory=_DummyMemory(),
            tools=_AskTools(),
            permissions=PermissionManager(),
            audit=_DummyAudit(),
            task_manager=_DummyTaskManager(),
        )

        first = await eng.process_message("Mera project kholo")
        assert first["state"] == "waiting_for_answer"
        assert first["needs_question"] is True
        assert first["question_data"]["options"] == ["Zara", "Portfolio"]

        second = await eng.process_message("Zara")
        assert second["state"] == "idle"
        assert second["path"] == "question_answer"
        assert "Zara" in brain.last_extra_context
        assert eng._pending_question is None


class TestExpandedLaptopTools:
    @pytest.mark.asyncio
    async def test_brightness_up(self, monkeypatch):
        set_calls = []
        fake_sbc = types.SimpleNamespace(
            get_brightness=lambda: [40],
            set_brightness=lambda lvl: set_calls.append(lvl),
        )
        monkeypatch.setitem(sys.modules, "screen_brightness_control", fake_sbc)

        result = await BrightnessControlTool().execute(action="up")
        assert result.success
        assert set_calls == [55]

    @pytest.mark.asyncio
    async def test_media_control(self, monkeypatch):
        pressed = []
        monkeypatch.setattr("pyautogui.press", lambda k: pressed.append(k))
        result = await MediaControlTool().execute(action="play_pause")
        assert result.success
        assert pressed == ["playpause"]

    @pytest.mark.asyncio
    async def test_desktop_hotkey_snap_left(self, monkeypatch):
        hotkeys = []
        monkeypatch.setattr("pyautogui.hotkey", lambda *keys: hotkeys.append(keys))
        result = await DesktopHotkeyTool().execute(action="snap_left")
        assert result.success
        assert hotkeys == [("win", "left")]

    @pytest.mark.asyncio
    async def test_type_text_ascii(self, monkeypatch):
        typed = []
        monkeypatch.setattr("pyautogui.write", lambda text, interval=0: typed.append(text))
        result = await TypeTextTool().execute(text="Hello Zara", press_enter=False)
        assert result.success
        assert typed == ["Hello Zara"]

    @pytest.mark.asyncio
    async def test_list_running_apps(self):
        result = await ListRunningAppsTool().execute(limit=5)
        assert result.success
        assert isinstance(result.data["apps"], list)
        assert len(result.data["apps"]) <= 5

    def test_close_window_hotkey_requires_confirmation(self):
        pm = PermissionManager()
        pm.set_confirmation_policy(confirm_high=True, confirm_medium=True)
        info = pm.assess_risk("desktop_hotkey", {"action": "close_window"}, base_risk_level=RiskLevel.LOW)
        assert info["needs_confirmation"] is True
        assert info["risk_level"] == "medium"

    def test_fast_path_brightness_and_media_intents(self):
        eng = ConversationEngine.__new__(ConversationEngine)
        assert eng._match_system_control_intent("brightness badhao") == ("control_brightness", {"action": "up"})
        assert eng._match_system_control_intent("brightness down") == ("control_brightness", {"action": "down"})
        assert eng._match_system_control_intent("next song") == ("media_control", {"action": "next"})
        assert eng._match_system_control_intent("pause music") == ("media_control", {"action": "play_pause"})
        assert eng._match_system_control_intent("running apps") == ("list_running_apps", {"limit": 12})


class TestNewApiEndpoints:
    def test_system_metrics_and_mobile_info(self):
        from fastapi.testclient import TestClient
        from app.main import app

        client = TestClient(app, client=("127.0.0.1", 50000))
        r1 = client.get("/api/system/metrics")
        assert r1.status_code == 200
        data = r1.json()
        assert "cpu_percent" in data
        assert "memory_percent" in data
        assert "top_apps" in data

        r2 = client.get("/api/mobile/info")
        assert r2.status_code == 200
        m = r2.json()
        assert "port" in m
        assert "is_lan_enabled" in m
