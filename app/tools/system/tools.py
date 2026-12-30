"""
ZARA System Tools.

System information (incl. battery/WiFi), volume/lock/sleep/window control,
screenshots, and clipboard.
"""

import platform
import re
import subprocess
import psutil
from datetime import datetime
from typing import Any

from app.tools.base import BaseTool, ToolResult, RiskLevel


def _battery_info() -> dict:
    """Honest battery status — many desktops have none, and that's a normal
    answer, not an error."""
    try:
        battery = psutil.sensors_battery()
    except Exception:
        battery = None
    if battery is None:
        return {"battery_present": False, "battery_percent": None, "battery_plugged": None}
    return {"battery_present": True, "battery_percent": round(battery.percent, 1), "battery_plugged": battery.power_plugged}


def _wifi_info() -> dict:
    """Windows-only WiFi status via netsh — no extra dependency. Honest
    fallback if there's no WiFi adapter or the command isn't available."""
    try:
        result = subprocess.run(
            ["netsh", "wlan", "show", "interfaces"],
            capture_output=True, text=True, timeout=5,
        )
        output = result.stdout
        ssid_match = re.search(r"^\s*SSID\s*:\s*(.+)$", output, re.MULTILINE)
        state_match = re.search(r"^\s*State\s*:\s*(.+)$", output, re.MULTILINE)
        connected = bool(state_match and state_match.group(1).strip().lower() == "connected")
        return {"wifi_connected": connected, "wifi_ssid": ssid_match.group(1).strip() if (connected and ssid_match) else None}
    except Exception:
        return {"wifi_connected": False, "wifi_ssid": None}


class SystemInfoTool(BaseTool):
    name = "system_info"
    description = "Get system information (OS, CPU, memory, disk, battery, WiFi)"
    parameters = {"type": "object", "properties": {}}
    risk_level = RiskLevel.SAFE

    async def execute(self, **kwargs) -> ToolResult:
        try:
            mem = psutil.virtual_memory()
            disk = psutil.disk_usage("/")

            info = {
                "os": platform.system(),
                "os_version": platform.version(),
                "machine": platform.machine(),
                "processor": platform.processor(),
                "python_version": platform.python_version(),
                "cpu_count": psutil.cpu_count(),
                "cpu_percent": psutil.cpu_percent(interval=0.5),
                "memory_total_gb": round(mem.total / (1024**3), 2),
                "memory_used_gb": round(mem.used / (1024**3), 2),
                "memory_percent": mem.percent,
                "disk_total_gb": round(disk.total / (1024**3), 2),
                "disk_used_gb": round(disk.used / (1024**3), 2),
                "disk_percent": round(disk.percent, 1),
                "current_time": datetime.now().isoformat(),
                **_battery_info(),
                **_wifi_info(),
            }
            return ToolResult(success=True, message="System info retrieved", data=info)
        except Exception as e:
            return ToolResult(success=False, message=str(e), error=str(e))


class VolumeControlTool(BaseTool):
    name = "control_volume"
    description = "Adjust system volume: turn it up, down, or toggle mute"
    parameters = {
        "type": "object",
        "properties": {
            "action": {"type": "string", "enum": ["up", "down", "toggle_mute"], "description": "Volume action"},
        },
        "required": ["action"],
    }
    risk_level = RiskLevel.SAFE

    async def execute(self, action: str, **kwargs) -> ToolResult:
        key_map = {"up": "volumeup", "down": "volumedown", "toggle_mute": "volumemute"}
        ws_char_map = {"up": 175, "down": 174, "toggle_mute": 173}
        key = key_map.get(action)
        if not key:
            return ToolResult(success=False, message=f"Unknown volume action: {action}")
        label = {"up": "Volume increased", "down": "Volume decreased", "toggle_mute": "Mute toggled"}[action]
        try:
            import pyautogui
            pyautogui.press(key)
            return ToolResult(success=True, message=label)
        except Exception as e:
            # Windows native fallback via WScript.Shell SendKeys
            try:
                char_code = ws_char_map[action]
                ps = f"(New-Object -ComObject WScript.Shell).SendKeys([char]{char_code})"
                subprocess.run(["powershell", "-NoProfile", "-Command", ps], check=True, timeout=5, capture_output=True)
                return ToolResult(success=True, message=f"{label} (via Windows audio)")
            except Exception as e2:
                return ToolResult(success=False, message=f"Couldn't adjust volume: {e}", error=str(e2))


class LockScreenTool(BaseTool):
    name = "lock_screen"
    description = "Lock the Windows screen (user stays logged in, just needs to unlock)"
    parameters = {"type": "object", "properties": {}}
    risk_level = RiskLevel.LOW

    async def execute(self, **kwargs) -> ToolResult:
        try:
            import ctypes
            ctypes.windll.user32.LockWorkStation()
            return ToolResult(success=True, message="Screen locked")
        except Exception as e:
            return ToolResult(success=False, message=f"Couldn't lock the screen: {e}", error=str(e))


class SleepSystemTool(BaseTool):
    name = "sleep_system"
    description = "Put the computer to sleep"
    parameters = {"type": "object", "properties": {}}
    risk_level = RiskLevel.MEDIUM

    async def execute(self, **kwargs) -> ToolResult:
        try:
            subprocess.run(["rundll32.exe", "powrprof.dll,SetSuspendState", "0,1,0"], check=True)
            return ToolResult(success=True, message="Putting the system to sleep")
        except Exception as e:
            return ToolResult(success=False, message=f"Couldn't put the system to sleep: {e}", error=str(e))


class MinimizeAllWindowsTool(BaseTool):
    name = "minimize_all_windows"
    description = "Minimize all open windows and show the desktop"
    parameters = {"type": "object", "properties": {}}
    risk_level = RiskLevel.SAFE

    async def execute(self, **kwargs) -> ToolResult:
        try:
            import pyautogui
            pyautogui.hotkey("win", "d")
            return ToolResult(success=True, message="Minimized all windows")
        except Exception as e:
            return ToolResult(success=False, message=f"Couldn't minimize windows: {e}", error=str(e))


class SwitchWindowTool(BaseTool):
    name = "switch_window"
    description = "Switch to the previously active window (Alt+Tab)"
    parameters = {"type": "object", "properties": {}}
    risk_level = RiskLevel.SAFE

    async def execute(self, **kwargs) -> ToolResult:
        try:
            import pyautogui
            pyautogui.hotkey("alt", "tab")
            return ToolResult(success=True, message="Switched window")
        except Exception as e:
            return ToolResult(success=False, message=f"Couldn't switch windows: {e}", error=str(e))


class ScreenshotTool(BaseTool):
    name = "take_screenshot"
    description = "Take a screenshot of the screen"
    parameters = {
        "type": "object",
        "properties": {
            "save_path": {"type": "string", "description": "Path to save screenshot (optional)"},
        },
    }
    risk_level = RiskLevel.SAFE

    async def execute(self, save_path: str = "", **kwargs) -> ToolResult:
        try:
            import pyautogui
            from pathlib import Path

            if not save_path:
                save_dir = Path("data/screenshots")
                save_dir.mkdir(parents=True, exist_ok=True)
                save_path = str(save_dir / f"screenshot_{datetime.now().strftime('%Y%m%d_%H%M%S')}.png")

            screenshot = pyautogui.screenshot()
            screenshot.save(save_path)
            return ToolResult(success=True, message=f"Screenshot saved to {save_path}", data={"path": save_path})
        except Exception as e:
            return ToolResult(success=False, message=f"Screenshot failed: {str(e)}", error=str(e))


class ClipboardTool(BaseTool):
    name = "clipboard"
    description = "Read or write to the system clipboard"
    parameters = {
        "type": "object",
        "properties": {
            "action": {"type": "string", "description": "'read' or 'write'", "enum": ["read", "write"]},
            "content": {"type": "string", "description": "Content to write (for write action)"},
        },
        "required": ["action"],
    }
    risk_level = RiskLevel.LOW

    async def execute(self, action: str, content: str = "", **kwargs) -> ToolResult:
        try:
            import pyperclip

            if action == "read":
                text = pyperclip.paste()
                return ToolResult(success=True, message="Clipboard content read", data={"content": text})
            elif action == "write":
                pyperclip.copy(content)
                return ToolResult(success=True, message="Content copied to clipboard")
            else:
                return ToolResult(success=False, message=f"Unknown action: {action}")
        except Exception as e:
            return ToolResult(success=False, message=str(e), error=str(e))


class BrightnessControlTool(BaseTool):
    name = "control_brightness"
    description = "Adjust laptop screen brightness: turn it up, down, or set to a percentage (0-100)"
    parameters = {
        "type": "object",
        "properties": {
            "action": {"type": "string", "enum": ["up", "down", "set"], "description": "Brightness action"},
            "level": {"type": "integer", "description": "Brightness percentage (0-100) when action is 'set'", "default": 50},
        },
        "required": ["action"],
    }
    risk_level = RiskLevel.SAFE

    async def execute(self, action: str, level: int = 50, **kwargs) -> ToolResult:
        try:
            import screen_brightness_control as sbc
            current_list = sbc.get_brightness()
            current = current_list[0] if isinstance(current_list, list) and current_list else int(current_list)
            if action == "up":
                target = min(100, int(current) + 15)
            elif action == "down":
                target = max(5, int(current) - 15)
            elif action == "set":
                target = max(0, min(100, int(level)))
            else:
                return ToolResult(success=False, message=f"Unknown brightness action: {action}")

            sbc.set_brightness(target)
            return ToolResult(
                success=True,
                message=f"Brightness set to {target}%",
                data={"brightness": target, "previous": current},
            )
        except Exception as e:
            return ToolResult(success=False, message=f"Couldn't adjust brightness: {e}", error=str(e))


class MediaControlTool(BaseTool):
    name = "media_control"
    description = "Control media playback (play/pause, next track, previous track, stop)"
    parameters = {
        "type": "object",
        "properties": {
            "action": {
                "type": "string",
                "enum": ["play_pause", "next", "previous", "stop"],
                "description": "Media playback action",
            },
        },
        "required": ["action"],
    }
    risk_level = RiskLevel.SAFE

    async def execute(self, action: str, **kwargs) -> ToolResult:
        key_map = {
            "play_pause": "playpause",
            "next": "nexttrack",
            "previous": "prevtrack",
            "stop": "stop",
        }
        key = key_map.get(action)
        if not key:
            return ToolResult(success=False, message=f"Unknown media action: {action}")
        try:
            import pyautogui
            pyautogui.press(key)
            labels = {
                "play_pause": "Media play/pause toggled",
                "next": "Skipped to next track",
                "previous": "Returned to previous track",
                "stop": "Media playback stopped",
            }
            return ToolResult(success=True, message=labels[action])
        except Exception as e:
            return ToolResult(success=False, message=f"Couldn't control media: {e}", error=str(e))


_SAFE_HOTKEYS: dict[str, tuple[str, ...]] = {
    "copy": ("ctrl", "c"),
    "paste": ("ctrl", "v"),
    "save": ("ctrl", "s"),
    "undo": ("ctrl", "z"),
    "new_tab": ("ctrl", "t"),
    "close_tab": ("ctrl", "w"),
    "select_all": ("ctrl", "a"),
    "snap_left": ("win", "left"),
    "snap_right": ("win", "right"),
    "maximize": ("win", "up"),
    "file_explorer": ("win", "e"),
    "settings": ("win", "i"),
    "task_manager": ("ctrl", "shift", "esc"),
    "snip": ("win", "shift", "s"),
    "close_window": ("alt", "f4"),
    "virtual_desktops": ("win", "tab"),
}


class DesktopHotkeyTool(BaseTool):
    name = "desktop_hotkey"
    description = (
        "Trigger a safe Windows shortcut/action on the laptop: "
        + ", ".join(sorted(_SAFE_HOTKEYS.keys()))
    )
    parameters = {
        "type": "object",
        "properties": {
            "action": {
                "type": "string",
                "enum": sorted(_SAFE_HOTKEYS.keys()),
                "description": "Named desktop hotkey action to trigger",
            },
        },
        "required": ["action"],
    }
    risk_level = RiskLevel.LOW

    async def execute(self, action: str, **kwargs) -> ToolResult:
        keys = _SAFE_HOTKEYS.get(action)
        if not keys:
            return ToolResult(success=False, message=f"Unknown hotkey action: {action}")
        try:
            import pyautogui
            pyautogui.hotkey(*keys)
            return ToolResult(success=True, message=f"Triggered {action.replace('_', ' ')}", data={"keys": list(keys)})
        except Exception as e:
            return ToolResult(success=False, message=f"Couldn't trigger {action}: {e}", error=str(e))


class TypeTextTool(BaseTool):
    name = "type_text"
    description = "Type text into the currently focused window on the laptop (uses clipboard paste for Unicode/Hindi safety)"
    parameters = {
        "type": "object",
        "properties": {
            "text": {"type": "string", "description": "Text to type"},
            "press_enter": {"type": "boolean", "description": "Press Enter after typing", "default": False},
        },
        "required": ["text"],
    }
    risk_level = RiskLevel.MEDIUM

    async def execute(self, text: str, press_enter: bool = False, **kwargs) -> ToolResult:
        try:
            import pyautogui
            import pyperclip
            if not text:
                return ToolResult(success=False, message="No text provided to type")

            if text.isascii():
                pyautogui.write(text, interval=0.01)
            else:
                prev = ""
                try:
                    prev = pyperclip.paste()
                except Exception:
                    pass
                pyperclip.copy(text)
                pyautogui.hotkey("ctrl", "v")
                try:
                    pyperclip.copy(prev)
                except Exception:
                    pass

            if press_enter:
                pyautogui.press("enter")
            return ToolResult(success=True, message=f"Typed {len(text)} characters" + (" and pressed Enter" if press_enter else ""))
        except Exception as e:
            return ToolResult(success=False, message=f"Couldn't type text: {e}", error=str(e))


class ListRunningAppsTool(BaseTool):
    name = "list_running_apps"
    description = "List top running apps/processes on the laptop with CPU and RAM usage"
    parameters = {
        "type": "object",
        "properties": {
            "limit": {"type": "integer", "description": "Maximum number of processes to return", "default": 12},
        },
    }
    risk_level = RiskLevel.SAFE

    async def execute(self, limit: int = 12, **kwargs) -> ToolResult:
        try:
            limit = max(1, min(30, int(limit)))
            grouped: dict[str, dict[str, Any]] = {}
            for proc in psutil.process_iter(["name", "memory_info", "cpu_percent"]):
                try:
                    name = (proc.info.get("name") or "").strip()
                    if not name or name.lower() in ("system idle process", "system", "registry"):
                        continue
                    mem = proc.info.get("memory_info")
                    mem_mb = round((mem.rss if mem else 0) / (1024 * 1024), 1)
                    cpu = round(float(proc.info.get("cpu_percent") or 0.0), 1)
                    entry = grouped.get(name)
                    if entry:
                        entry["memory_mb"] = round(entry["memory_mb"] + mem_mb, 1)
                        entry["cpu_percent"] = round(entry["cpu_percent"] + cpu, 1)
                        entry["instances"] += 1
                    else:
                        grouped[name] = {
                            "name": name,
                            "memory_mb": mem_mb,
                            "cpu_percent": cpu,
                            "instances": 1,
                        }
                except (psutil.NoSuchProcess, psutil.AccessDenied):
                    continue

            apps = sorted(grouped.values(), key=lambda p: p["memory_mb"], reverse=True)[:limit]
            return ToolResult(success=True, message=f"Found {len(apps)} active processes", data={"apps": apps})
        except Exception as e:
            return ToolResult(success=False, message=f"Couldn't list running apps: {e}", error=str(e))


SYSTEM_TOOLS = [
    SystemInfoTool(), ScreenshotTool(), ClipboardTool(),
    VolumeControlTool(), BrightnessControlTool(), MediaControlTool(),
    DesktopHotkeyTool(), TypeTextTool(), ListRunningAppsTool(),
    LockScreenTool(), SleepSystemTool(),
    MinimizeAllWindowsTool(), SwitchWindowTool(),
]
