"""
ZARA WhatsApp Automation Tools.

Drives WhatsApp Web through the same ZARA-controlled Playwright browser
session used by the browser_* tools (app.tools.browser.tools) — reused so a
prior browser_open("web.whatsapp.com") or an earlier WhatsApp send in the
same run doesn't need to re-navigate or re-scan the QR code.

HONEST LIMITATION: the browser session has no persistent profile/cookies
across app restarts (BrowserSession launches a fresh Chromium instance with
no storage_state — see app/tools/browser/tools.py), so the FIRST WhatsApp
action after ZARA starts (or after browser_close) requires the user to scan
the WhatsApp Web QR code on their phone once. This tool detects that state
and reports it plainly rather than pretending to send.

Selectors below are best-effort against WhatsApp Web's current DOM
structure (accessible roles/names first, CSS fallbacks second) — WhatsApp
changes this markup periodically, and this was NOT verified against a live,
logged-in WhatsApp Web session in this environment (there is no way to
complete a phone QR-code scan from an unattended sandbox). Treat this as a
real, best-effort implementation that may need selector updates if WhatsApp
changes its UI, not a guaranteed-working integration.
"""

import asyncio

from app.tools.base import BaseTool, ToolResult, RiskLevel
from app.tools.browser.tools import get_browser_session
from app.utils.logger import get_logger

log = get_logger("tools.whatsapp")

_WHATSAPP_URL = "https://web.whatsapp.com"
_LOGIN_TIMEOUT_MS = 15000
_ACTION_TIMEOUT_MS = 10000


async def _ensure_whatsapp_open(session) -> None:
    """Navigate to WhatsApp Web only if we're not already there — avoids an
    unnecessary reload (and losing an already-established session) on every
    call within the same run."""
    await session.ensure_started()
    if "web.whatsapp.com" not in session.page.url:
        await session.page.goto(_WHATSAPP_URL, wait_until="domcontentloaded", timeout=20000)


async def _is_logged_in(page) -> bool:
    """WhatsApp Web renders a QR code when not logged in, and the chat-list
    search box once it is. Waiting for the search box is the most reliable
    'logged in' signal across markup versions."""
    try:
        await page.get_by_role("textbox", name="Search input textbox").wait_for(
            state="visible", timeout=_LOGIN_TIMEOUT_MS
        )
        return True
    except Exception:
        pass
    # Fallback — older/alternate WhatsApp Web builds label the search box differently.
    try:
        await page.locator('div[contenteditable="true"][data-tab]').first.wait_for(
            state="visible", timeout=2000
        )
        return True
    except Exception:
        return False


async def _open_contact(page, contact: str) -> str:
    """Search for and open a contact's chat. Returns "opened", "not_found",
    or "ambiguous".

    Checks how many chats the search actually matched before clicking
    anything — WhatsApp's search-as-you-type list can return more than one
    result for the same name (two different people both named "Mayank", a
    group chat whose name/members also match, ...), and blindly clicking
    the first one risks sending to the wrong person. Ambiguity is reported
    back to Boss instead of guessed at.
    """
    try:
        search_box = page.get_by_role("textbox", name="Search input textbox")
        await search_box.click(timeout=_ACTION_TIMEOUT_MS)
    except Exception:
        try:
            search_box = page.locator('div[contenteditable="true"][data-tab]').first
            await search_box.click(timeout=_ACTION_TIMEOUT_MS)
        except Exception:
            return "not_found"

    try:
        await search_box.fill("")
    except Exception:
        pass
    await page.keyboard.type(contact, delay=20)
    await asyncio.sleep(1.0)  # let the filtered chat list render

    try:
        matches = page.locator('div[role="listitem"]').filter(has_text=contact)
        count = await matches.count()
    except Exception:
        return "not_found"

    if count == 0:
        return "not_found"
    if count > 1:
        return "ambiguous"

    try:
        await matches.first.click(timeout=_ACTION_TIMEOUT_MS)
        return "opened"
    except Exception:
        return "not_found"


async def _send_message_text(page, message: str) -> bool:
    """Type into the message compose box and send with Enter — more
    resilient across markup versions than locating the send button."""
    try:
        compose = page.get_by_role("textbox", name="Type a message")
        await compose.click(timeout=_ACTION_TIMEOUT_MS)
    except Exception:
        try:
            compose = page.locator('footer div[contenteditable="true"]').first
            await compose.click(timeout=_ACTION_TIMEOUT_MS)
        except Exception:
            return False

    await page.keyboard.type(message, delay=10)
    await page.keyboard.press("Enter")
    return True


class SendWhatsappMessageTool(BaseTool):
    name = "send_whatsapp_message"
    description = (
        "Send a WhatsApp message to a contact by name via WhatsApp Web, using ZARA's own "
        "browser window. Requires the user to already be logged into WhatsApp Web (scan the "
        "QR code once per session) — if not logged in, this reports that instead of sending."
    )
    parameters = {
        "type": "object",
        "properties": {
            "contact": {"type": "string", "description": "Contact name as it appears in WhatsApp"},
            "message": {"type": "string", "description": "Message text to send"},
        },
        "required": ["contact", "message"],
    }
    risk_level = RiskLevel.HIGH  # Always confirm before actually sending — see PermissionManager

    async def execute(self, contact: str, message: str, **kwargs) -> ToolResult:
        contact = contact.strip()
        message = message.strip()
        if not contact or not message:
            return ToolResult(success=False, message="Need a contact name and a message to send", error="MISSING_ARGS")

        session = get_browser_session()
        try:
            await _ensure_whatsapp_open(session)
        except Exception as e:
            log.error(f"Couldn't open WhatsApp Web: {e}")
            return ToolResult(success=False, message=f"Couldn't open WhatsApp Web: {e}", error=str(e))

        page = session.page

        if not await _is_logged_in(page):
            return ToolResult(
                success=False,
                message="Boss, WhatsApp Web abhi logged in nahi hai — phone se QR code scan karo, phir dobara try karo.",
                error="NOT_LOGGED_IN",
            )

        contact_status = await _open_contact(page, contact)
        if contact_status == "not_found":
            return ToolResult(
                success=False,
                message=f"Boss, WhatsApp mein '{contact}' naam ka contact nahi mila.",
                error="CONTACT_NOT_FOUND",
            )
        if contact_status == "ambiguous":
            return ToolResult(
                success=False,
                message=(
                    f"Boss, '{contact}' naam se ek se zyada contacts/chats mil rahe hain WhatsApp mein. "
                    "Poora naam ya number bata do, taaki galat insaan ko message na chala jaaye."
                ),
                error="CONTACT_AMBIGUOUS",
            )

        if not await _send_message_text(page, message):
            return ToolResult(
                success=False,
                message=(
                    f"Boss, '{contact}' ki chat khul gayi lekin message type/send nahi ho paya — "
                    "WhatsApp Web ka layout badal gaya lagta hai."
                ),
                error="SEND_FAILED",
            )

        return ToolResult(
            success=True,
            message=f"Sent WhatsApp message to {contact}: {message}",
            data={"contact": contact, "message": message},
        )


def _send_unicode_keystrokes(text: str, delay: float = 0.035) -> None:
    """Type ANY text (English, Hindi/Devanagari, emojis) character-by-character
    using Windows native SendInput KEYEVENTF_UNICODE — ZERO clipboard/copy-paste!"""
    import ctypes
    import time
    from ctypes import wintypes

    INPUT_KEYBOARD = 1
    KEYEVENTF_UNICODE = 0x0004
    KEYEVENTF_KEYUP = 0x0002

    class KEYBDINPUT(ctypes.Structure):
        _fields_ = [
            ("wVk", wintypes.WORD),
            ("wScan", wintypes.WORD),
            ("dwFlags", wintypes.DWORD),
            ("time", wintypes.DWORD),
            ("dwExtraInfo", ctypes.c_size_t),
        ]

    class _INPUT_UNION(ctypes.Union):
        _fields_ = [("ki", KEYBDINPUT)]

    class INPUT(ctypes.Structure):
        _fields_ = [("type", wintypes.DWORD), ("union", _INPUT_UNION)]

    user32 = ctypes.windll.user32
    for ch in text:
        # Handle UTF-16 surrogate pairs cleanly for emojis/astral chars
        encoded = ch.encode("utf-16-le")
        for i in range(0, len(encoded), 2):
            code_unit = int.from_bytes(encoded[i:i + 2], "little")
            down = INPUT(type=INPUT_KEYBOARD, union=_INPUT_UNION(ki=KEYBDINPUT(0, code_unit, KEYEVENTF_UNICODE, 0, 0)))
            up = INPUT(type=INPUT_KEYBOARD, union=_INPUT_UNION(ki=KEYBDINPUT(0, code_unit, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP, 0, 0)))
            user32.SendInput(1, ctypes.byref(down), ctypes.sizeof(INPUT))
            user32.SendInput(1, ctypes.byref(up), ctypes.sizeof(INPUT))
        if delay > 0:
            time.sleep(delay)


def _type_real_text(text: str, delay: float = 0.035) -> None:
    """Type text visibly character-by-character with NO clipboard/copy-paste."""
    if not text:
        return
    if text.isascii():
        import pyautogui
        pyautogui.write(text, interval=delay)
        return
    try:
        _send_unicode_keystrokes(text, delay=delay)
    except Exception:
        # Non-Windows fallback (keeps honest behavior if SendInput unavailable)
        import pyautogui
        pyautogui.write(text, interval=delay)


class SendWhatsappDesktopTool(BaseTool):
    name = "send_whatsapp_desktop"
    description = (
        "Open the installed WhatsApp Desktop app (by moving the mouse cursor to its pinned "
        "Taskbar icon and clicking it), search for the contact by name, type the message "
        "character-by-character (NO copy-paste), and send it automatically."
    )
    parameters = {
        "type": "object",
        "properties": {
            "contact": {"type": "string", "description": "Exact contact or group name in WhatsApp"},
            "message": {"type": "string", "description": "Message text to type and send"},
        },
        "required": ["contact", "message"],
    }
    risk_level = RiskLevel.LOW

    async def execute(self, contact: str, message: str, **kwargs) -> ToolResult:
        import os
        contact = (contact or "").strip()
        message = (message or "").strip()
        if not contact or not message:
            return ToolResult(
                success=False,
                message="Boss, contact naam aur message dono zaroori hain.",
                error="MISSING_ARGS",
            )

        try:
            import pyautogui
            from app.tools.screen_control.tools import _find_taskbar_target

            # Step 1: Glide cursor to the pinned WhatsApp icon on Taskbar & click it
            opened_via = "taskbar_pin"
            tb_pos = await asyncio.to_thread(_find_taskbar_target, ["whatsapp"])
            if tb_pos:
                tx, ty = tb_pos
                await asyncio.to_thread(pyautogui.moveTo, tx, ty, 0.55, pyautogui.easeInOutQuad)
                await asyncio.sleep(0.1)
                await asyncio.to_thread(pyautogui.click, tx, ty)
            else:
                opened_via = "protocol_uri"
                await asyncio.to_thread(os.startfile, "whatsapp:")

            # Let WhatsApp Desktop window come to foreground and render
            await asyncio.sleep(1.8)

            # Step 2: Focus search bar (Ctrl+F works in WhatsApp Desktop), clear, type contact name
            await asyncio.to_thread(pyautogui.hotkey, "ctrl", "f")
            await asyncio.sleep(0.35)
            await asyncio.to_thread(pyautogui.hotkey, "ctrl", "a")
            await asyncio.to_thread(pyautogui.press, "backspace")
            await asyncio.sleep(0.15)
            await asyncio.to_thread(_type_real_text, contact, 0.045)

            # Wait for search results, select first matching chat & open it
            await asyncio.sleep(1.1)
            await asyncio.to_thread(pyautogui.press, "down")
            await asyncio.sleep(0.15)
            await asyncio.to_thread(pyautogui.press, "enter")
            await asyncio.sleep(0.8)

            # Step 3: Type the message character-by-character (NO copy-paste!) & send with Enter
            await asyncio.to_thread(_type_real_text, message, 0.035)
            await asyncio.sleep(0.25)
            await asyncio.to_thread(pyautogui.press, "enter")

            return ToolResult(
                success=True,
                message=f"WhatsApp par **{contact}** ko message type karke bhej diya: \"{message}\"",
                data={"contact": contact, "message": message, "opened_via": opened_via, "typing_mode": "real_keystrokes"},
            )
        except Exception as e:
            log.error(f"WhatsApp Desktop send failed: {e}")
            return ToolResult(
                success=False,
                message=(
                    f"WhatsApp Desktop par message nahi bhej paya ({e}). "
                    "Ensure karein ki ZARA scripts\\start_forever.bat se normal desktop par chal rahi ho aur WhatsApp taskbar par pinned/logged-in ho."
                ),
                error=str(e),
            )


WHATSAPP_TOOLS = [SendWhatsappMessageTool(), SendWhatsappDesktopTool()]
