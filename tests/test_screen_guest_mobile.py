"""Tests for ZARA's screen/mouse/cursor control tools, Guest Mode,
mobile deep-link actions (call/search/research/WhatsApp share), and
speed fast-paths."""

import types
import pytest

from app.core.conversation.engine import ConversationEngine
from app.security.permissions import PermissionManager
from app.tools.base import ToolResult
from app.tools.screen_control.tools import (
    ClickScreenTool,
    GetScreenInfoTool,
    MoveMouseTool,
    PressKeyTool,
    ScrollScreenTool,
)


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


class _StubTools:
    def get(self, name):
        return types.SimpleNamespace(risk_level=types.SimpleNamespace(value="safe"))

    async def execute(self, name, **kwargs):
        if name == "web_search":
            return ToolResult(
                success=True,
                message="Found 1 result",
                data=[{"title": "FastAPI Docs", "body": "Modern Python API framework", "href": "https://fastapi.tiangolo.com"}],
            )
        return ToolResult(success=True, message=f"Executed {name}")

    def get_ai_tool_definitions(self):
        return []


class _GuestBrain:
    def __init__(self):
        self.saw_tools = None
        self.last_ctx = ""

    async def chat(self, messages, tools=None, extra_context=""):
        self.saw_tools = tools
        self.last_ctx = extra_context
        return types.SimpleNamespace(content="Namaste! Kaise hain aap?", tool_calls=[], has_tool_calls=False)


class TestScreenControlTools:
    @pytest.mark.asyncio
    async def test_move_mouse_percent(self, monkeypatch):
        moves = []
        monkeypatch.setattr("pyautogui.size", lambda: (1000, 500))
        monkeypatch.setattr("pyautogui.moveTo", lambda x, y, duration=0: moves.append((x, y)))
        res = await MoveMouseTool().execute(x=50, y=50, percent=True)
        assert res.success
        assert moves[0][0] in (499, 500)

    @pytest.mark.asyncio
    async def test_click_screen_double(self, monkeypatch):
        clicks = []
        monkeypatch.setattr("pyautogui.position", lambda: types.SimpleNamespace(x=100, y=200))
        monkeypatch.setattr("pyautogui.click", lambda **kw: clicks.append(kw))
        res = await ClickScreenTool().execute(button="left", clicks=2)
        assert res.success
        assert clicks[0]["clicks"] == 2

    @pytest.mark.asyncio
    async def test_scroll_screen_down(self, monkeypatch):
        scrolls = []
        monkeypatch.setattr("pyautogui.scroll", lambda n: scrolls.append(n))
        res = await ScrollScreenTool().execute(direction="down", amount=4)
        assert res.success
        assert scrolls == [-480]

    @pytest.mark.asyncio
    async def test_press_key_rejects_unknown(self):
        res = await PressKeyTool().execute(key="invalidkey")
        assert not res.success

    @pytest.mark.asyncio
    async def test_get_screen_info(self, monkeypatch):
        monkeypatch.setattr("pyautogui.size", lambda: (1920, 1080))
        monkeypatch.setattr("pyautogui.position", lambda: types.SimpleNamespace(x=10, y=20))
        res = await GetScreenInfoTool().execute()
        assert res.success
        assert res.data["width"] == 1920


class TestFastPathsAndGuestMode:
    def _engine(self, brain=None):
        return ConversationEngine(
            brain=brain or _GuestBrain(),
            memory=_DummyMemory(),
            tools=_StubTools(),
            permissions=PermissionManager(),
            audit=_DummyAudit(),
            task_manager=_DummyTaskManager(),
        )

    @pytest.mark.asyncio
    async def test_guest_mode_on_chat_and_off(self):
        brain = _GuestBrain()
        eng = self._engine(brain=brain)

        on = await eng.process_message("Ye aapse baat karna chahta hai")
        assert on["guest_mode"] is True
        assert on["auto_listen"] is True
        assert eng.guest_mode is True

        chat = await eng.process_message("Aapka naam kya hai?")
        assert chat["path"] == "guest_chat"
        assert brain.saw_tools is None  # Guest mode MUST block tools for safety!
        assert "GUEST CONVERSATION MODE" in brain.last_ctx

        off = await eng.process_message("boss back")
        assert off["guest_mode"] is False
        assert eng.guest_mode is False

    @pytest.mark.asyncio
    async def test_google_search_fast_path_returns_client_action(self):
        eng = self._engine()
        res = await eng.process_message("Google par Python AI search karo")
        assert res["path"] == "fast_path_search"
        assert res["client_action"]["type"] == "open_url"
        assert "google.com/search" in res["client_action"]["url"]

    @pytest.mark.asyncio
    async def test_research_fast_path_returns_summary_and_link(self):
        eng = self._engine()
        res = await eng.process_message("Research FastAPI")
        assert res["path"] == "fast_path_research"
        assert "FastAPI Docs" in res["response"]
        assert res["client_action"]["url"] == "https://fastapi.tiangolo.com"

    @pytest.mark.asyncio
    async def test_call_with_number_returns_tel_action(self):
        eng = self._engine()
        res = await eng.process_message("Call 9876543210")
        assert res["path"] == "fast_path_call"
        assert res["client_action"]["type"] == "tel"
        assert res["client_action"]["url"] == "tel:9876543210"

    @pytest.mark.asyncio
    async def test_call_by_name_asks_for_number(self):
        eng = self._engine()
        res = await eng.process_message("Rahul ko call karo")
        assert res["needs_question"] is True
        assert "number" in res["response"].lower()

    @pytest.mark.asyncio
    async def test_whatsapp_share_fast_path(self):
        eng = self._engine()
        res = await eng.process_message("WhatsApp par share Hello boss")
        assert res["path"] == "fast_path_whatsapp_share"
        assert "wa.me/?text=" in res["client_action"]["url"]

    @pytest.mark.asyncio
    async def test_instant_app_picker_prompt(self):
        eng = self._engine()
        res = await eng.process_message("Mujhe ek app kholna hai, mujhse poochho kaunsi kholni hai")
        assert res["path"] == "fast_path_ask_app"
        assert res["needs_question"] is True
        assert "Chrome" in res["question_data"]["options"]

    @pytest.mark.asyncio
    async def test_instant_polite_greeting(self):
        eng = self._engine()
        res = await eng.process_message("Hii")
        assert res["path"] == "fast_path_greeting"
        assert "tu" not in res["response"].lower().split()
        assert "aap" in res["response"].lower()

    @pytest.mark.asyncio
    async def test_open_app_with_cursor_taskbar_click(self, monkeypatch):
        from app.tools.screen_control.tools import OpenAppWithCursorTool
        import app.tools.screen_control.tools as sc_mod

        moves = []
        clicks = []
        monkeypatch.setattr(sc_mod, "_find_taskbar_target", lambda kws: (320, 1055))
        monkeypatch.setattr("pyautogui.moveTo", lambda x, y, *a, **k: moves.append((x, y)))
        monkeypatch.setattr("pyautogui.click", lambda x, y, *a, **k: clicks.append((x, y)))

        res = await OpenAppWithCursorTool().execute(application="whatsapp")
        assert res.success
        assert res.data["method"] == "taskbar_click"
        assert moves == [(320, 1055)]
        assert clicks == [(320, 1055)]

    def test_mouse_and_scroll_fast_paths(self):
        eng = ConversationEngine.__new__(ConversationEngine)
        assert eng._match_system_control_intent("scroll down") == ("scroll_screen", {"direction": "down", "amount": 6})
        assert eng._match_system_control_intent("double click") == ("click_screen", {"button": "left", "clicks": 2})
        assert eng._match_system_control_intent("mouse center") == ("move_mouse", {"x": 50, "y": 50, "percent": True})
        assert eng._match_system_control_intent("press enter") == ("press_key", {"key": "enter"})
        assert eng._match_system_control_intent("नीचे स्क्रॉल करो") == ("scroll_screen", {"direction": "down", "amount": 6})
        assert eng._match_system_control_intent("वॉल्यूम बढ़ाओ") == ("control_volume", {"action": "up"})

    @pytest.mark.asyncio
    async def test_devanagari_greeting_and_emotion(self):
        from app.voice.emotion import classify_user_tone
        eng = self._engine()
        res = await eng.process_message("नमस्ते जरा कैसी हो")
        assert res["path"] == "fast_path_greeting"
        tone = classify_user_tone("मैं बहुत परेशान हूं, कुछ सही से काम नहीं कर रहा")
        assert tone is not None and tone["tone"] == "frustrated"

    @pytest.mark.asyncio
    async def test_download_name_triggers_official_search(self):
        eng = self._engine()
        res = await eng.process_message("download VS Code")
        assert res["path"] == "fast_path_download_search"
        assert "download" in res["response"].lower()

    @pytest.mark.asyncio
    async def test_devanagari_open_whatsapp_matches_cursor(self):
        eng = ConversationEngine.__new__(ConversationEngine)
        assert eng._match_fast_intent("व्हाट्सएप खोलो") == ("open_app_with_cursor", {"application": "whatsapp"})
        assert eng._match_fast_intent("क्रोम खोलो") == ("open_app_with_cursor", {"application": "chrome"})
