"""
ZARA Browser Automation Tools.

Drives a separate, ZARA-controlled Chromium window via Playwright — distinct
from the user's regular default browser that open_url/play_youtube open.
Launched headed (visible), not headless, so the user can actually watch what
ZARA is doing, and reused across calls rather than relaunching per command.
"""

from app.tools.base import BaseTool, ToolResult, RiskLevel
from app.utils.logger import get_logger

log = get_logger("tools.browser")

_READ_PAGE_CHAR_LIMIT = 3000


class BrowserSession:
    """Lazily-launched, reused Playwright browser session."""

    def __init__(self):
        self._playwright = None
        self._browser = None
        self._page = None

    @property
    def is_active(self) -> bool:
        return self._page is not None

    async def ensure_started(self) -> None:
        if self._page is not None:
            return
        from playwright.async_api import async_playwright
        self._playwright = await async_playwright().start()
        self._browser = await self._playwright.chromium.launch(headless=False)
        self._page = await self._browser.new_page()

    async def goto(self, url: str) -> str:
        await self.ensure_started()
        if not url.startswith(("http://", "https://")):
            url = f"https://{url}"
        await self._page.goto(url, wait_until="domcontentloaded", timeout=20000)
        return await self._page.title()

    @property
    def page(self):
        return self._page

    async def close(self) -> None:
        if self._browser:
            await self._browser.close()
        if self._playwright:
            await self._playwright.stop()
        self._page = None
        self._browser = None
        self._playwright = None


_browser_session: BrowserSession | None = None


def get_browser_session() -> BrowserSession:
    """Lazy singleton, same pattern as app.tasks.reminders.get_reminder_store()."""
    global _browser_session
    if _browser_session is None:
        _browser_session = BrowserSession()
    return _browser_session


def _no_session_result() -> ToolResult:
    return ToolResult(
        success=False,
        message="Boss, pehle browser_open se ZARA ka browser kholo",
        error="NO_ACTIVE_SESSION",
    )


class BrowserOpenTool(BaseTool):
    name = "browser_open"
    description = (
        "Open a URL in a separate, ZARA-controlled browser window (not the user's regular default "
        "browser) so it can be read/clicked/typed into by the other browser_* tools."
    )
    parameters = {
        "type": "object",
        "properties": {"url": {"type": "string", "description": "URL to navigate to"}},
        "required": ["url"],
    }
    risk_level = RiskLevel.SAFE

    async def execute(self, url: str, **kwargs) -> ToolResult:
        try:
            title = await get_browser_session().goto(url)
        except Exception as e:
            log.error(f"browser_open failed: {e}")
            return ToolResult(success=False, message=f"Couldn't open that page in ZARA's browser: {e}", error=str(e))
        return ToolResult(success=True, message=f"Opened in ZARA's browser: {title or url}", data={"title": title, "url": url})


class BrowserClickTool(BaseTool):
    name = "browser_click"
    description = "Click an element by its visible text in ZARA's browser window"
    parameters = {
        "type": "object",
        "properties": {"text": {"type": "string", "description": "Visible text of the element to click"}},
        "required": ["text"],
    }
    risk_level = RiskLevel.LOW

    async def execute(self, text: str, **kwargs) -> ToolResult:
        session = get_browser_session()
        if not session.is_active:
            return _no_session_result()
        try:
            await session.page.get_by_text(text, exact=False).first.click(timeout=5000)
        except Exception as e:
            return ToolResult(success=False, message=f"Couldn't find/click '{text}' on the page", error=str(e))
        return ToolResult(success=True, message=f"Clicked '{text}'")


class BrowserTypeTool(BaseTool):
    name = "browser_type"
    description = "Type text into whatever's currently focused in ZARA's browser window (click the field first)"
    parameters = {
        "type": "object",
        "properties": {
            "text": {"type": "string", "description": "Text to type"},
            "submit": {"type": "boolean", "description": "Press Enter after typing", "default": False},
        },
        "required": ["text"],
    }
    risk_level = RiskLevel.LOW

    async def execute(self, text: str, submit: bool = False, **kwargs) -> ToolResult:
        session = get_browser_session()
        if not session.is_active:
            return _no_session_result()
        try:
            await session.page.keyboard.type(text)
            if submit:
                await session.page.keyboard.press("Enter")
        except Exception as e:
            return ToolResult(success=False, message=f"Couldn't type into the page: {e}", error=str(e))
        return ToolResult(success=True, message=f"Typed: {text}" + (" (submitted)" if submit else ""))


class BrowserScrollTool(BaseTool):
    name = "browser_scroll"
    description = "Scroll ZARA's browser window up or down"
    parameters = {
        "type": "object",
        "properties": {"direction": {"type": "string", "enum": ["up", "down"], "default": "down"}},
        "required": [],
    }
    risk_level = RiskLevel.SAFE

    async def execute(self, direction: str = "down", **kwargs) -> ToolResult:
        session = get_browser_session()
        if not session.is_active:
            return _no_session_result()
        try:
            delta = 800 if direction == "down" else -800
            await session.page.mouse.wheel(0, delta)
        except Exception as e:
            return ToolResult(success=False, message=f"Couldn't scroll: {e}", error=str(e))
        return ToolResult(success=True, message=f"Scrolled {direction}")


class BrowserReadPageTool(BaseTool):
    name = "browser_read_page"
    description = "Read the title and visible text of the current page in ZARA's browser window"
    parameters = {"type": "object", "properties": {}}
    risk_level = RiskLevel.SAFE

    async def execute(self, **kwargs) -> ToolResult:
        session = get_browser_session()
        if not session.is_active:
            return _no_session_result()
        try:
            title = await session.page.title()
            text = await session.page.inner_text("body")
        except Exception as e:
            return ToolResult(success=False, message=f"Couldn't read the page: {e}", error=str(e))
        truncated = text[:_READ_PAGE_CHAR_LIMIT]
        return ToolResult(success=True, message=f"Read page: {title}", data={"title": title, "text": truncated})


class BrowserCloseTool(BaseTool):
    name = "browser_close"
    description = "Close ZARA's browser window"
    parameters = {"type": "object", "properties": {}}
    risk_level = RiskLevel.SAFE

    async def execute(self, **kwargs) -> ToolResult:
        session = get_browser_session()
        if not session.is_active:
            return ToolResult(success=True, message="ZARA's browser wasn't open")
        try:
            await session.close()
        except Exception as e:
            return ToolResult(success=False, message=f"Couldn't close the browser cleanly: {e}", error=str(e))
        return ToolResult(success=True, message="Closed ZARA's browser")


BROWSER_TOOLS = [
    BrowserOpenTool(), BrowserClickTool(), BrowserTypeTool(),
    BrowserScrollTool(), BrowserReadPageTool(), BrowserCloseTool(),
]
