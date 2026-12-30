"""Tests for ZARA's browser automation tools. Uses a fake Playwright session
so this never launches a real browser."""

import pytest

import app.tools.browser.tools as browser_module
from app.tools.browser.tools import (
    BrowserOpenTool, BrowserClickTool, BrowserTypeTool, BrowserScrollTool,
    BrowserReadPageTool, BrowserCloseTool, BrowserSession,
)


class _FakeLocator:
    def __init__(self, found=True):
        self.found = found
        self.clicked = False

    @property
    def first(self):
        return self

    async def click(self, timeout=None):
        if not self.found:
            raise Exception("element not found")
        self.clicked = True


class _FakeKeyboard:
    def __init__(self):
        self.typed = []
        self.pressed = []

    async def type(self, text):
        self.typed.append(text)

    async def press(self, key):
        self.pressed.append(key)


class _FakeMouse:
    def __init__(self):
        self.wheel_calls = []

    async def wheel(self, dx, dy):
        self.wheel_calls.append((dx, dy))


class _FakePage:
    def __init__(self):
        self.keyboard = _FakeKeyboard()
        self.mouse = _FakeMouse()
        self._title = "Fake Page Title"
        self._body_text = "Some visible page text"
        self.goto_calls = []

    async def goto(self, url, wait_until=None, timeout=None):
        self.goto_calls.append(url)

    async def title(self):
        return self._title

    async def inner_text(self, selector):
        return self._body_text

    def get_by_text(self, text, exact=False):
        return _FakeLocator(found=(text != "missing"))


class _FakeBrowserSession(BrowserSession):
    """A BrowserSession whose ensure_started() sets up fakes instead of a
    real Playwright browser."""

    async def ensure_started(self):
        if self._page is not None:
            return
        self._page = _FakePage()
        self._browser = "fake-browser"
        self._playwright = "fake-playwright"

    async def close(self):
        self._page = None
        self._browser = None
        self._playwright = None


@pytest.fixture
def fake_session(monkeypatch):
    session = _FakeBrowserSession()
    monkeypatch.setattr(browser_module, "_browser_session", session)
    return session


class TestBrowserOpen:
    @pytest.mark.asyncio
    async def test_opens_and_navigates(self, fake_session):
        result = await BrowserOpenTool().execute(url="example.com")
        assert result.success
        assert fake_session.page.goto_calls == ["https://example.com"]
        assert result.data["title"] == "Fake Page Title"

    @pytest.mark.asyncio
    async def test_preserves_existing_scheme(self, fake_session):
        await BrowserOpenTool().execute(url="http://example.com")
        assert fake_session.page.goto_calls == ["http://example.com"]


class TestBrowserToolsRequireSession:
    @pytest.mark.asyncio
    async def test_click_without_session_is_honest(self, fake_session):
        result = await BrowserClickTool().execute(text="Login")
        assert not result.success
        assert result.error == "NO_ACTIVE_SESSION"

    @pytest.mark.asyncio
    async def test_read_page_without_session_is_honest(self, fake_session):
        result = await BrowserReadPageTool().execute()
        assert not result.success
        assert result.error == "NO_ACTIVE_SESSION"


class TestBrowserInteractions:
    @pytest.mark.asyncio
    async def test_click_found_element(self, fake_session):
        await BrowserOpenTool().execute(url="example.com")
        result = await BrowserClickTool().execute(text="Login")
        assert result.success

    @pytest.mark.asyncio
    async def test_click_missing_element_is_honest(self, fake_session):
        await BrowserOpenTool().execute(url="example.com")
        result = await BrowserClickTool().execute(text="missing")
        assert not result.success

    @pytest.mark.asyncio
    async def test_type_and_submit(self, fake_session):
        await BrowserOpenTool().execute(url="example.com")
        result = await BrowserTypeTool().execute(text="hello world", submit=True)
        assert result.success
        assert fake_session.page.keyboard.typed == ["hello world"]
        assert fake_session.page.keyboard.pressed == ["Enter"]

    @pytest.mark.asyncio
    async def test_scroll_down(self, fake_session):
        await BrowserOpenTool().execute(url="example.com")
        result = await BrowserScrollTool().execute(direction="down")
        assert result.success
        assert fake_session.page.mouse.wheel_calls == [(0, 800)]

    @pytest.mark.asyncio
    async def test_read_page_returns_text(self, fake_session):
        await BrowserOpenTool().execute(url="example.com")
        result = await BrowserReadPageTool().execute()
        assert result.success
        assert result.data["text"] == "Some visible page text"

    @pytest.mark.asyncio
    async def test_close(self, fake_session):
        await BrowserOpenTool().execute(url="example.com")
        assert fake_session.is_active
        result = await BrowserCloseTool().execute()
        assert result.success
        assert not fake_session.is_active

    @pytest.mark.asyncio
    async def test_close_when_not_open_is_still_success(self, fake_session):
        result = await BrowserCloseTool().execute()
        assert result.success
