"""
ZARA Screen, Mouse & Cursor Control Tools.

Gives ZARA autonomous control over the laptop's mouse cursor, clicks,
scrolling, dragging, and keyboard navigation using PyAutoGUI.
Move the mouse to the top-left corner (0, 0) at any time to trigger
PyAutoGUI's built-in failsafe abort.
"""

from app.tools.base import BaseTool, ToolResult, RiskLevel


def _resolve_coords(x: float, y: float, percent: bool = False) -> tuple[int, int]:
    """Convert pixel or percentage (0-100) coordinates into clamped screen pixels."""
    import pyautogui
    width, height = pyautogui.size()
    if percent:
        px = int(max(2, min(98, x)) / 100.0 * max(1, width - 1))
        py = int(max(2, min(98, y)) / 100.0 * max(1, height - 1))
    else:
        px = int(max(10, min(width - 10, x)))
        py = int(max(10, min(height - 10, y)))
    return px, py


class GetScreenInfoTool(BaseTool):
    name = "get_screen_info"
    description = "Get the laptop screen resolution (width x height) and current mouse cursor position"
    parameters = {"type": "object", "properties": {}}
    risk_level = RiskLevel.SAFE

    async def execute(self, **kwargs) -> ToolResult:
        try:
            import pyautogui
            width, height = pyautogui.size()
            pos = pyautogui.position()
            return ToolResult(
                success=True,
                message=f"Screen {width}x{height}, cursor at ({pos.x}, {pos.y})",
                data={"width": width, "height": height, "cursor_x": pos.x, "cursor_y": pos.y},
            )
        except Exception as e:
            return ToolResult(success=False, message=f"Couldn't read screen info: {e}", error=str(e))


class MoveMouseTool(BaseTool):
    name = "move_mouse"
    description = (
        "Move the laptop mouse cursor smoothly to a target position. "
        "Use percent=true with x,y in 0-100 (e.g. 50,50 for center) or pixel coordinates."
    )
    parameters = {
        "type": "object",
        "properties": {
            "x": {"type": "number", "description": "Horizontal coordinate (pixels or 0-100 if percent=true)"},
            "y": {"type": "number", "description": "Vertical coordinate (pixels or 0-100 if percent=true)"},
            "percent": {"type": "boolean", "description": "Treat x,y as percentage of screen size (0-100)", "default": False},
            "duration": {"type": "number", "description": "Glide duration in seconds (0.1 to 1.5)", "default": 0.35},
        },
        "required": ["x", "y"],
    }
    risk_level = RiskLevel.SAFE

    async def execute(self, x: float, y: float, percent: bool = False, duration: float = 0.35, **kwargs) -> ToolResult:
        try:
            import pyautogui
            px, py = _resolve_coords(x, y, percent=percent)
            dur = max(0.05, min(1.5, float(duration)))
            pyautogui.moveTo(px, py, duration=dur)
            return ToolResult(success=True, message=f"Cursor moved to ({px}, {py})", data={"x": px, "y": py})
        except Exception as e:
            return ToolResult(success=False, message=f"Couldn't move cursor: {e}", error=str(e))


class ClickScreenTool(BaseTool):
    name = "click_screen"
    description = "Click the laptop mouse (left, right, or double click) at optional x,y coordinates or current cursor position"
    parameters = {
        "type": "object",
        "properties": {
            "x": {"type": "number", "description": "Optional target X coordinate"},
            "y": {"type": "number", "description": "Optional target Y coordinate"},
            "percent": {"type": "boolean", "description": "Treat x,y as 0-100% of screen", "default": False},
            "button": {"type": "string", "enum": ["left", "right", "middle"], "default": "left"},
            "clicks": {"type": "integer", "description": "Number of clicks (1 for single, 2 for double)", "default": 1},
        },
    }
    risk_level = RiskLevel.LOW

    async def execute(
        self,
        x: float | None = None,
        y: float | None = None,
        percent: bool = False,
        button: str = "left",
        clicks: int = 1,
        **kwargs,
    ) -> ToolResult:
        try:
            import pyautogui
            if button not in ("left", "right", "middle"):
                return ToolResult(success=False, message=f"Unsupported button: {button}")
            click_count = max(1, min(3, int(clicks)))
            if x is not None and y is not None:
                px, py = _resolve_coords(x, y, percent=percent)
                pyautogui.moveTo(px, py, duration=0.25)
                pyautogui.click(px, py, clicks=click_count, button=button)
                pos_desc = f"({px}, {py})"
            else:
                pos = pyautogui.position()
                pyautogui.click(clicks=click_count, button=button)
                pos_desc = f"({pos.x}, {pos.y})"

            label = "Double-clicked" if click_count == 2 else f"{button.capitalize()}-clicked"
            return ToolResult(success=True, message=f"{label} at {pos_desc}")
        except Exception as e:
            return ToolResult(success=False, message=f"Couldn't click screen: {e}", error=str(e))


class ScrollScreenTool(BaseTool):
    name = "scroll_screen"
    description = "Scroll the active window up, down, left, or right"
    parameters = {
        "type": "object",
        "properties": {
            "direction": {"type": "string", "enum": ["down", "up", "left", "right"], "default": "down"},
            "amount": {"type": "integer", "description": "Scroll step intensity (1-15)", "default": 5},
        },
    }
    risk_level = RiskLevel.SAFE

    async def execute(self, direction: str = "down", amount: int = 5, **kwargs) -> ToolResult:
        try:
            import pyautogui
            steps = max(1, min(15, int(amount))) * 120
            if direction == "down":
                pyautogui.scroll(-steps)
            elif direction == "up":
                pyautogui.scroll(steps)
            elif direction == "left":
                pyautogui.hscroll(-steps)
            elif direction == "right":
                pyautogui.hscroll(steps)
            else:
                return ToolResult(success=False, message=f"Unknown direction: {direction}")
            return ToolResult(success=True, message=f"Scrolled {direction}")
        except Exception as e:
            return ToolResult(success=False, message=f"Couldn't scroll: {e}", error=str(e))


class DragMouseTool(BaseTool):
    name = "drag_mouse"
    description = "Drag the mouse cursor from (start_x, start_y) to (end_x, end_y)"
    parameters = {
        "type": "object",
        "properties": {
            "start_x": {"type": "number"},
            "start_y": {"type": "number"},
            "end_x": {"type": "number"},
            "end_y": {"type": "number"},
            "percent": {"type": "boolean", "default": False},
        },
        "required": ["start_x", "start_y", "end_x", "end_y"],
    }
    risk_level = RiskLevel.LOW

    async def execute(
        self,
        start_x: float,
        start_y: float,
        end_x: float,
        end_y: float,
        percent: bool = False,
        **kwargs,
    ) -> ToolResult:
        try:
            import pyautogui
            sx, sy = _resolve_coords(start_x, start_y, percent=percent)
            ex, ey = _resolve_coords(end_x, end_y, percent=percent)
            pyautogui.moveTo(sx, sy, duration=0.2)
            pyautogui.dragTo(ex, ey, duration=0.45, button="left")
            return ToolResult(success=True, message=f"Dragged from ({sx}, {sy}) to ({ex}, {ey})")
        except Exception as e:
            return ToolResult(success=False, message=f"Couldn't drag mouse: {e}", error=str(e))


_ALLOWED_KEYS = {
    "enter", "tab", "escape", "esc", "space", "backspace", "delete",
    "up", "down", "left", "right", "home", "end", "pageup", "pagedown",
}


class PressKeyTool(BaseTool):
    name = "press_key"
    description = "Press a single navigation or action key (enter, tab, esc, space, backspace, arrow keys, pageup/pagedown)"
    parameters = {
        "type": "object",
        "properties": {
            "key": {"type": "string", "description": "Key name to press"},
        },
        "required": ["key"],
    }
    risk_level = RiskLevel.SAFE

    async def execute(self, key: str, **kwargs) -> ToolResult:
        clean = (key or "").strip().lower()
        if clean not in _ALLOWED_KEYS:
            return ToolResult(
                success=False,
                message=f"Unsupported key '{key}'. Allowed: {', '.join(sorted(_ALLOWED_KEYS))}",
            )
        try:
            import pyautogui
            pyautogui.press(clean)
            return ToolResult(success=True, message=f"Pressed {clean}")
        except Exception as e:
            return ToolResult(success=False, message=f"Couldn't press {clean}: {e}", error=str(e))


_APP_SEARCH_NAMES = {
    "chrome": ("Google Chrome", ["chrome", "google chrome"]),
    "whatsapp": ("WhatsApp", ["whatsapp"]),
    "vscode": ("Visual Studio Code", ["visual studio code", "vs code", "code"]),
    "edge": ("Microsoft Edge", ["microsoft edge", "edge"]),
    "firefox": ("Firefox", ["firefox"]),
    "notepad": ("Notepad", ["notepad"]),
    "calculator": ("Calculator", ["calculator", "calc"]),
    "explorer": ("File Explorer", ["file explorer", "explorer"]),
    "terminal": ("Terminal", ["terminal", "windows terminal"]),
    "settings": ("Settings", ["settings"]),
    "paint": ("Paint", ["paint"]),
    "spotify": ("Spotify", ["spotify"]),
}


def _find_taskbar_target(keywords: list[str]) -> tuple[int, int] | None:
    """Find a matching icon on the Windows taskbar via UI Automation."""
    import subprocess
    kw_expr = ",".join(f"'{k.lower()}'" for k in keywords)
    ps_script = (
        "Add-Type -AssemblyName UIAutomationClient; "
        "Add-Type -AssemblyName UIAutomationTypes; "
        "$kws = @(" + kw_expr + "); "
        "$root = [System.Windows.Automation.AutomationElement]::RootElement; "
        "$trayClasses = @('Shell_TrayWnd', 'Shell_SecondaryTrayWnd'); "
        "foreach ($tc in $trayClasses) { "
        "$tb = $root.FindFirst([System.Windows.Automation.TreeScope]::Children, "
        "(New-Object System.Windows.Automation.PropertyCondition("
        "[System.Windows.Automation.AutomationElement]::ClassNameProperty, $tc))); "
        "if ($tb) { "
        "$btns = $tb.FindAll([System.Windows.Automation.TreeScope]::Descendants, "
        "(New-Object System.Windows.Automation.PropertyCondition("
        "[System.Windows.Automation.AutomationElement]::ControlTypeProperty, "
        "[System.Windows.Automation.ControlType]::Button))); "
        "foreach ($b in $btns) { "
        "$n = $b.Current.Name; $r = $b.Current.BoundingRectangle; "
        "if ($n -and $r.Width -gt 0 -and $r.Height -gt 0) { "
        "$nl = $n.ToLower(); "
        "foreach ($k in $kws) { if ($nl.Contains($k)) { "
        "$cx = [int][math]::Round($r.Left + ($r.Width / 2)); "
        "$cy = [int][math]::Round($r.Top + ($r.Height / 2)); "
        "Write-Output ($cx.ToString() + ',' + $cy.ToString()); "
        "exit 0 } } } } } }"
    )
    try:
        proc = subprocess.run(
            ["powershell", "-NoProfile", "-Command", ps_script],
            capture_output=True, text=True, timeout=6,
        )
        out = (proc.stdout or "").strip()
        if out and "," in out:
            first = out.splitlines()[0].strip()
            xs, ys = first.split(",", 1)
            return int(float(xs)), int(float(ys))
    except Exception:
        pass
    return None


def _find_start_button() -> tuple[int, int]:
    """Locate the Windows Start button via UIA, falling back to bottom taskbar."""
    pos = _find_taskbar_target(["start"])
    if pos:
        return pos
    import pyautogui
    w, h = pyautogui.size()
    return int(w * 0.35), int(h - 24)


class OpenAppWithCursorTool(BaseTool):
    name = "open_app_with_cursor"
    description = (
        "Visually move the real mouse cursor to an app icon (on the Taskbar or via Start Menu) "
        "and click to open it (e.g., Chrome, WhatsApp, VS Code, Notepad, Calculator, Explorer)."
    )
    parameters = {
        "type": "object",
        "properties": {
            "application": {
                "type": "string",
                "description": "App name to open visually with the cursor (e.g., 'whatsapp', 'chrome', 'vscode')",
            },
        },
        "required": ["application"],
    }
    risk_level = RiskLevel.SAFE

    async def execute(self, application: str = "", **kwargs) -> ToolResult:
        import asyncio
        import pyautogui
        import pyperclip

        raw_app = application or kwargs.get("app") or kwargs.get("name") or kwargs.get("target") or ""
        key = str(raw_app).strip().lower()
        if not key:
            return ToolResult(
                success=False,
                message="Boss, kaunsa app open karna hai? (e.g. 'whatsapp', 'chrome', 'vscode')",
                error="MISSING_ARGS",
            )
        # Normalize common Hindi/English aliases
        if "whatsapp" in key or "व्हाट्स" in key or "वॉट्स" in key:
            key = "whatsapp"
        elif "chrome" in key or "क्रोम" in key or "browser" in key or "ब्राउज़र" in key:
            key = "chrome"

        display_name, keywords = _APP_SEARCH_NAMES.get(key, (str(raw_app).strip(), [key]))
        if not display_name:
            return ToolResult(success=False, message="Application name is required", error="MISSING_ARGS")

        try:
            # Step 1: Try gliding cursor straight to the pinned Taskbar icon and clicking it
            tb_pos = await asyncio.to_thread(_find_taskbar_target, keywords)
            if tb_pos:
                tx, ty = tb_pos
                await asyncio.to_thread(pyautogui.moveTo, tx, ty, 0.55, pyautogui.easeInOutQuad)
                await asyncio.sleep(0.1)
                await asyncio.to_thread(pyautogui.click, tx, ty)
                return ToolResult(
                    success=True,
                    message=f"Cursor pinned {display_name} icon par le jaakar click kar diya hai boss.",
                    data={"method": "taskbar_click", "x": tx, "y": ty, "app": display_name},
                )

            # Step 2: For installed desktop apps like WhatsApp, try native desktop launch directly
            # before Start Menu search so we NEVER accidentally open a web browser tab.
            if key == "whatsapp":
                from app.tools.applications.tools import OpenApplicationTool
                native_res = await OpenApplicationTool().execute(application="whatsapp")
                if native_res.success:
                    return ToolResult(
                        success=True,
                        message="WhatsApp Desktop app open kar diya hai boss (web browser nahi).",
                        data={"method": native_res.data.get("method", "native_desktop"), "app": display_name},
                    )

            # Step 3: Glide cursor to Start Menu button, click, search app, and launch
            sx, sy = await asyncio.to_thread(_find_start_button)
            await asyncio.to_thread(pyautogui.moveTo, sx, sy, 0.45, pyautogui.easeInOutQuad)
            await asyncio.sleep(0.08)
            await asyncio.to_thread(pyautogui.click, sx, sy)
            await asyncio.sleep(0.45)

            if display_name.isascii():
                await asyncio.to_thread(pyautogui.write, display_name, 0.03)
            else:
                pyperclip.copy(display_name)
                await asyncio.to_thread(pyautogui.hotkey, "ctrl", "v")
            await asyncio.sleep(0.65)

            w, h = pyautogui.size()
            rx = int(w * 0.42)
            ry = int(h * 0.40)
            await asyncio.to_thread(pyautogui.moveTo, rx, ry, 0.4, pyautogui.easeInOutQuad)
            await asyncio.sleep(0.08)
            await asyncio.to_thread(pyautogui.press, "enter")
            return ToolResult(
                success=True,
                message=f"Cursor Start Menu par le jaakar {display_name} open kar diya hai.",
                data={"method": "start_menu_cursor", "app": display_name},
            )
        except Exception as e:
            # Fall back to native desktop app launch ONLY — never hijack pinned/desktop WhatsApp into a browser tab!
            try:
                from app.tools.applications.tools import OpenApplicationTool
                fallback_res = await OpenApplicationTool().execute(application=key)
                if fallback_res.success:
                    return ToolResult(
                        success=True,
                        message=(
                            f"{display_name} Desktop app open kar diya hai boss. "
                            "(Taskbar cursor click ke liye ZARA ko scripts\\start_forever.bat se apne normal desktop par run karein.)"
                        ),
                        data={"method": "direct_launch_fallback", "app": display_name, "cursor_error": str(e)},
                    )
            except Exception:
                pass
            return ToolResult(
                success=False,
                message=(
                    f"Pinned {display_name} app open nahi ho paya ({e}). "
                    "Web browser mein open nahi kiya. Please scripts\\start_forever.bat se ZARA ko normal desktop par run karein."
                ),
                error=str(e),
            )


class CameraSnapshotTool(BaseTool):
    name = "camera_snapshot"
    description = "Capture a live photo snapshot from the laptop webcam and save it under data/camera/."
    parameters = {"type": "object", "properties": {}}
    risk_level = RiskLevel.LOW

    async def execute(self, **kwargs) -> ToolResult:
        import asyncio
        from datetime import datetime
        from pathlib import Path

        def _capture() -> tuple[bool, str, str]:
            try:
                import cv2
            except ImportError:
                return False, "", "OpenCV (cv2) is not installed on this server."

            cap = cv2.VideoCapture(0)
            if not cap or not cap.isOpened():
                return False, "", "Webcam is unavailable, busy, or running on a headless cloud server."
            try:
                # Warm up camera sensor briefly for proper exposure
                for _ in range(4):
                    cap.read()
                ok, frame = cap.read()
                if not ok or frame is None:
                    return False, "", "Could not read a frame from the webcam."
                out_dir = Path("data/camera")
                out_dir.mkdir(parents=True, exist_ok=True)
                out_path = out_dir / f"cam_{datetime.now().strftime('%Y%m%d_%H%M%S')}.png"
                cv2.imwrite(str(out_path), frame)
                return True, str(out_path), ""
            finally:
                cap.release()

        ok, path_str, err = await asyncio.to_thread(_capture)
        if not ok:
            return ToolResult(success=False, message=err, error=err)
        return ToolResult(
            success=True,
            message="Camera snapshot captured and saved.",
            data={"path": path_str, "preview_url": "/api/camera/latest"},
        )


SCREEN_CONTROL_TOOLS = [
    GetScreenInfoTool(),
    MoveMouseTool(),
    ClickScreenTool(),
    ScrollScreenTool(),
    DragMouseTool(),
    PressKeyTool(),
    OpenAppWithCursorTool(),
    CameraSnapshotTool(),
]
