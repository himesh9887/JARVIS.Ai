"""Tests for ZARA's WhatsApp Web automation tool. Uses a fake Playwright
page/session so this never launches a real browser or touches the real
WhatsApp Web site — mirrors the fake-session pattern in test_browser_tools.py."""

import pytest

import app.tools.whatsapp.tools as whatsapp_module
from app.tools.whatsapp.tools import SendWhatsappMessageTool
from app.tools.base import RiskLevel


class _FakeKeyboard:
    def __init__(self):
        self.typed = []
        self.pressed = []

    async def type(self, text, delay=None):
        self.typed.append(text)

    async def press(self, key):
        self.pressed.append(key)


class _MissingLocator:
    async def wait_for(self, state=None, timeout=None):
        raise Exception("element not found")

    async def click(self, timeout=None):
        raise Exception("element not found")

    async def fill(self, text):
        raise Exception("element not found")

    @property
    def first(self):
        return self

    def filter(self, has_text=None):
        return self


class _SearchLocator:
    def __init__(self, page):
        self.page = page

    async def wait_for(self, state=None, timeout=None):
        if not self.page.logged_in:
            raise Exception("timed out waiting for search box (not logged in)")

    async def click(self, timeout=None):
        if not self.page.logged_in:
            raise Exception("timed out waiting for search box (not logged in)")

    async def fill(self, text):
        pass

    @property
    def first(self):
        return self


class _ComposeLocator:
    def __init__(self, page):
        self.page = page

    async def click(self, timeout=None):
        if not self.page.compose_available:
            raise Exception("compose box not found")

    @property
    def first(self):
        return self


class _ListItemsLocator:
    def __init__(self, page, text_filter=None):
        self.page = page
        self.text_filter = text_filter

    def filter(self, has_text=None):
        return _ListItemsLocator(self.page, text_filter=has_text)

    @property
    def first(self):
        return self

    async def count(self):
        return self.page.contact_counts.get(self.text_filter, 0)

    async def click(self, timeout=None):
        if self.page.contact_counts.get(self.text_filter, 0) != 1:
            raise Exception(f"contact '{self.text_filter}' not found in chat list")
        self.page.clicked_contact = self.text_filter


class _FakeWhatsAppPage:
    def __init__(self, logged_in=True, known_contacts=None, compose_available=True, contact_counts=None):
        self.url = "https://web.whatsapp.com"
        self.logged_in = logged_in
        # known_contacts (a set) is the simple "exactly one match" case;
        # contact_counts lets a test set up zero/multiple matches for the
        # same name (e.g. an ambiguous "Mayank" -> 2 chats).
        self.contact_counts = {name: 1 for name in (known_contacts or set())}
        if contact_counts:
            self.contact_counts.update(contact_counts)
        self.compose_available = compose_available
        self.keyboard = _FakeKeyboard()
        self.clicked_contact = None
        self.goto_calls = []

    async def goto(self, url, wait_until=None, timeout=None):
        self.goto_calls.append(url)
        self.url = url

    def get_by_role(self, role, name=None):
        if name == "Search input textbox":
            return _SearchLocator(self)
        if name == "Type a message":
            return _ComposeLocator(self)
        return _MissingLocator()

    def locator(self, selector):
        if "listitem" in selector:
            return _ListItemsLocator(self)
        if "footer" in selector:
            return _ComposeLocator(self)
        if "contenteditable" in selector:
            return _SearchLocator(self)
        return _MissingLocator()


class _FakeSession:
    def __init__(self, page):
        self.page = page

    async def ensure_started(self):
        pass


@pytest.fixture(autouse=True)
def fast_sleep(monkeypatch):
    """The tool sleeps briefly to let WhatsApp's filtered chat list render —
    skip the real wait so the test suite stays fast."""
    async def _no_sleep(_seconds):
        pass
    monkeypatch.setattr(whatsapp_module.asyncio, "sleep", _no_sleep)


def _install_session(monkeypatch, **page_kwargs):
    page = _FakeWhatsAppPage(**page_kwargs)
    session = _FakeSession(page)
    monkeypatch.setattr(whatsapp_module, "get_browser_session", lambda: session)
    return page


class TestSendWhatsappMessageTool:
    def test_is_high_risk_always_confirms(self):
        assert SendWhatsappMessageTool().risk_level == RiskLevel.HIGH

    @pytest.mark.asyncio
    async def test_missing_args_is_rejected(self):
        result = await SendWhatsappMessageTool().execute(contact="", message="")
        assert not result.success
        assert result.error == "MISSING_ARGS"

    @pytest.mark.asyncio
    async def test_not_logged_in_is_honest_not_faked(self, monkeypatch):
        _install_session(monkeypatch, logged_in=False)
        result = await SendWhatsappMessageTool().execute(contact="Mayank", message="Aaj bank chala jaana.")
        assert not result.success
        assert result.error == "NOT_LOGGED_IN"

    @pytest.mark.asyncio
    async def test_contact_not_found_is_honest(self, monkeypatch):
        _install_session(monkeypatch, logged_in=True, known_contacts=set())
        result = await SendWhatsappMessageTool().execute(contact="Nobody", message="hi")
        assert not result.success
        assert result.error == "CONTACT_NOT_FOUND"

    @pytest.mark.asyncio
    async def test_ambiguous_contact_asks_for_clarification_instead_of_guessing(self, monkeypatch):
        """Two chats match 'Mayank' — must never blindly click the first one
        and risk messaging the wrong person."""
        page = _install_session(monkeypatch, logged_in=True, contact_counts={"Mayank": 2})
        result = await SendWhatsappMessageTool().execute(contact="Mayank", message="hi")

        assert not result.success
        assert result.error == "CONTACT_AMBIGUOUS"
        assert page.clicked_contact is None  # never clicked into any chat
        assert "hi" not in page.keyboard.typed  # and never typed/sent anything

    @pytest.mark.asyncio
    async def test_compose_box_missing_is_honest(self, monkeypatch):
        page = _install_session(monkeypatch, logged_in=True, known_contacts={"Mayank"}, compose_available=False)
        result = await SendWhatsappMessageTool().execute(contact="Mayank", message="Aaj bank chala jaana.")
        assert not result.success
        assert result.error == "SEND_FAILED"
        assert page.clicked_contact == "Mayank"  # got as far as opening the chat

    @pytest.mark.asyncio
    async def test_successful_send(self, monkeypatch):
        page = _install_session(monkeypatch, logged_in=True, known_contacts={"Mayank"}, compose_available=True)
        result = await SendWhatsappMessageTool().execute(contact="Mayank", message="Aaj bank chala jaana.")

        assert result.success
        assert result.data == {"contact": "Mayank", "message": "Aaj bank chala jaana."}
        assert page.clicked_contact == "Mayank"
        assert "Aaj bank chala jaana." in page.keyboard.typed
        assert "Enter" in page.keyboard.pressed

    @pytest.mark.asyncio
    async def test_never_navigates_away_if_already_on_whatsapp(self, monkeypatch):
        """Reuses an already-open WhatsApp Web tab instead of reloading it —
        a reload would risk losing an established session."""
        page = _install_session(monkeypatch, logged_in=True, known_contacts={"Mayank"})
        await SendWhatsappMessageTool().execute(contact="Mayank", message="hi")
        assert page.goto_calls == []


class TestSendWhatsappDesktopTool:
    @pytest.mark.asyncio
    async def test_missing_args_rejected(self):
        from app.tools.whatsapp.tools import SendWhatsappDesktopTool
        res = await SendWhatsappDesktopTool().execute(contact="", message="hello")
        assert not res.success
        assert res.error == "MISSING_ARGS"

    @pytest.mark.asyncio
    async def test_clicks_pinned_icon_types_real_keys_and_sends(self, monkeypatch):
        import app.tools.screen_control.tools as sc_mod
        from app.tools.whatsapp.tools import SendWhatsappDesktopTool

        events = []
        monkeypatch.setattr(sc_mod, "_find_taskbar_target", lambda kws: (420, 1170))
        monkeypatch.setattr("pyautogui.moveTo", lambda x, y, *a, **k: events.append(("move", x, y)))
        monkeypatch.setattr("pyautogui.click", lambda x, y, *a, **k: events.append(("click", x, y)))
        monkeypatch.setattr("pyautogui.hotkey", lambda *keys: events.append(("hotkey", keys)))
        monkeypatch.setattr("pyautogui.press", lambda key: events.append(("press", key)))
        monkeypatch.setattr(whatsapp_module, "_type_real_text", lambda text, delay=0: events.append(("type", text)))

        res = await SendWhatsappDesktopTool().execute(contact="Rahul", message="Hello bhai")
        assert res.success
        assert res.data["opened_via"] == "taskbar_pin"
        assert res.data["typing_mode"] == "real_keystrokes"
        assert ("move", 420, 1170) in events
        assert ("click", 420, 1170) in events
        assert ("hotkey", ("ctrl", "f")) in events
        assert ("type", "Rahul") in events
        assert ("type", "Hello bhai") in events
        assert events[-1] == ("press", "enter")

    def test_whatsapp_desktop_fast_path_matching(self):
        from app.core.conversation.engine import ConversationEngine
        eng = ConversationEngine.__new__(ConversationEngine)
        assert eng._match_whatsapp_send_intent("WhatsApp par Rahul ko message bhejo: Hello bhai") == ("Rahul", "Hello bhai")
        assert eng._match_whatsapp_send_intent("Send WhatsApp to Mayank: Meeting at 5") == ("Mayank", "Meeting at 5")
        assert eng._match_whatsapp_send_intent("Rahul ko WhatsApp par message karo Hi") == ("Rahul", "Hi")
        assert eng._match_whatsapp_send_intent("व्हाट्सएप पर राहुल को मैसेज भेजो: नमस्ते") == ("राहुल", "नमस्ते")
