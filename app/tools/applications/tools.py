"""
ZARA Application Control Tools.

OS-aware application launching and management.
"""

import subprocess
import shutil
import platform
from typing import Any

import psutil

from app.tools.base import BaseTool, ToolResult, RiskLevel
from app.utils.logger import get_logger

log = get_logger("tools.applications")

# Windows application registry — dynamically expandable
WINDOWS_APPS = {
    "chrome": ["chrome", "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe"],
    "edge": ["msedge", "microsoft-edge:"],
    "firefox": ["firefox"],
    "vscode": ["code"],
    "notepad": ["notepad"],
    "notepad++": ["notepad++"],
    "terminal": ["wt", "cmd"],
    "powershell": ["powershell"],
    "explorer": ["explorer"],
    "calculator": ["calc"],
    "paint": ["mspaint"],
    "task manager": ["taskmgr"],
    "settings": ["ms-settings:"],
    "cmd": ["cmd"],
    "whatsapp": ["whatsapp:", "shell:AppsFolder\\5319275A.WhatsAppDesktop_cv1g1gvanyjgm!App"],
}


# Actual running-process names (as psutil/Task Manager report them) for
# CloseApplicationTool — kept separate from WINDOWS_APPS above because
# launching needs a command/executable to run, while closing needs to match
# the name of the process that's actually running, and these don't always
# coincide (e.g. "code" launches VS Code via a shim, but the real running
# process is "Code.exe").
WINDOWS_PROCESS_NAMES = {
    "chrome": ["chrome.exe"],
    "edge": ["msedge.exe"],
    "firefox": ["firefox.exe"],
    "vscode": ["Code.exe"],
    "notepad": ["notepad.exe"],
    "notepad++": ["notepad++.exe"],
    "terminal": ["WindowsTerminal.exe", "wt.exe"],
    "powershell": ["powershell.exe", "pwsh.exe"],
    "explorer": ["explorer.exe"],
    "calculator": ["CalculatorApp.exe", "Calculator.exe"],
    "paint": ["mspaint.exe"],
    "task manager": ["Taskmgr.exe"],
    "cmd": ["cmd.exe"],
    "whatsapp": ["WhatsApp.exe"],
    "spotify": ["Spotify.exe"],
}

# Common folder shorthand names Boss would actually say, mapped to the
# user's real folders.
_FOLDER_SHORTCUTS = ("downloads", "desktop", "documents", "pictures", "music", "videos")


def _is_uri_or_shell(candidate: str) -> bool:
    c = candidate.lower().strip()
    return (
        c.startswith("shell:")
        or (c.endswith(":") and len(c) > 2 and "\\" not in c and "/" not in c)
    )


def _find_executable(app_name: str) -> str | None:
    """Find the executable path, Windows URI scheme, or AppsFolder ID for an application."""
    app_lower = (app_name or "").lower().strip()

    # Check our registry
    if app_lower in WINDOWS_APPS:
        for candidate in WINDOWS_APPS[app_lower]:
            if _is_uri_or_shell(candidate):
                return candidate
            if shutil.which(candidate):
                return candidate
            import os
            if os.path.isfile(candidate):
                return candidate

    # Try directly (user might pass the exact executable name or URI)
    if _is_uri_or_shell(app_lower) or shutil.which(app_lower):
        return app_lower

    return None


class OpenApplicationTool(BaseTool):
    name = "open_application"
    description = "Open an application by name (e.g., Chrome, VS Code, Notepad, Terminal, WhatsApp)"
    parameters = {
        "type": "object",
        "properties": {
            "application": {"type": "string", "description": "Application name to open"},
            "arguments": {"type": "string", "description": "Optional arguments/URL to pass", "default": ""},
        },
        "required": ["application"],
    }
    risk_level = RiskLevel.SAFE

    async def execute(self, application: str = "", arguments: str = "", **kwargs) -> ToolResult:
        import os
        application = (application or kwargs.get("app") or kwargs.get("name") or "").strip()
        if not application:
            return ToolResult(success=False, message="Application name is required", error="MISSING_ARGS")

        app_lower = application.lower().strip()
        # Special Windows Desktop app path: try URI protocol first, then Microsoft Store AppX ID
        if app_lower == "whatsapp":
            errors: list[str] = []
            try:
                if hasattr(os, "startfile"):
                    os.startfile("whatsapp:")
                    return ToolResult(success=True, message="Opened WhatsApp Desktop app.", data={"method": "protocol_uri"})
            except Exception as e:
                errors.append(str(e))
            try:
                subprocess.Popen(["explorer.exe", "shell:AppsFolder\\5319275A.WhatsAppDesktop_cv1g1gvanyjgm!App"])
                return ToolResult(success=True, message="Opened WhatsApp Desktop app (Store package).", data={"method": "appsfolder"})
            except Exception as e:
                errors.append(str(e))
            return ToolResult(
                success=False,
                message=f"WhatsApp Desktop app could not be launched ({'; '.join(errors)}).",
                error="; ".join(errors),
            )

        try:
            exe = _find_executable(application)
            if not exe:
                available = ", ".join(WINDOWS_APPS.keys())
                return ToolResult(
                    success=False,
                    message=f"Couldn't find '{application}'. Known apps: {available}",
                )

            if _is_uri_or_shell(exe):
                if exe.lower().startswith("shell:"):
                    subprocess.Popen(["explorer.exe", exe])
                elif hasattr(os, "startfile"):
                    os.startfile(exe)
                else:
                    subprocess.Popen(["cmd", "/c", "start", "", exe], shell=False)
                return ToolResult(success=True, message=f"Opened {application}", data={"method": "uri_or_shell"})

            cmd = [exe]
            if arguments:
                cmd.append(arguments)

            subprocess.Popen(cmd, shell=True)
            return ToolResult(
                success=True,
                message=f"Opened {application}" + (f" with {arguments}" if arguments else ""),
            )
        except Exception as e:
            return ToolResult(success=False, message=str(e), error=str(e))


class OpenUrlTool(BaseTool):
    name = "open_url"
    description = "Open a URL in the default browser"
    parameters = {
        "type": "object",
        "properties": {
            "url": {"type": "string", "description": "URL to open"},
        },
        "required": ["url"],
    }
    risk_level = RiskLevel.SAFE

    async def execute(self, url: str, **kwargs) -> ToolResult:
        try:
            import webbrowser
            webbrowser.open(url)
            return ToolResult(success=True, message=f"Opened {url} in browser")
        except Exception as e:
            return ToolResult(success=False, message=str(e), error=str(e))


class CloseApplicationTool(BaseTool):
    name = "close_application"
    description = "Close a running application by name (e.g., Chrome, VS Code, Notepad). Terminates the process — does not save unsaved work first."
    parameters = {
        "type": "object",
        "properties": {
            "application": {"type": "string", "description": "Application name to close"},
        },
        "required": ["application"],
    }
    # Terminating a process can lose unsaved work — never silent. Matches
    # the MEDIUM-risk pattern already used for other potentially-lossy
    # actions (move_file, execute_command).
    risk_level = RiskLevel.MEDIUM

    async def execute(self, application: str, **kwargs) -> ToolResult:
        app_lower = application.lower().strip()
        candidates = WINDOWS_PROCESS_NAMES.get(app_lower)
        if not candidates:
            # Fall back to treating the input itself as a process name.
            candidates = [application if application.lower().endswith(".exe") else f"{application}.exe"]
        wanted = {c.lower() for c in candidates}

        try:
            closed = []
            for proc in psutil.process_iter(["name"]):
                try:
                    proc_name = proc.info.get("name")
                    if proc_name and proc_name.lower() in wanted:
                        proc.terminate()
                        closed.append(proc_name)
                except (psutil.NoSuchProcess, psutil.AccessDenied):
                    continue
        except Exception as e:
            return ToolResult(success=False, message=f"Couldn't close {application}: {e}", error=str(e))

        if not closed:
            return ToolResult(success=False, message=f"'{application}' doesn't seem to be running", error="NOT_RUNNING")
        return ToolResult(success=True, message=f"Closed {application}", data={"closed_processes": closed})


class OpenFolderTool(BaseTool):
    name = "open_folder"
    description = (
        "Open a folder in File Explorer — accepts a common shorthand "
        f"({', '.join(_FOLDER_SHORTCUTS)}) or any full path."
    )
    parameters = {
        "type": "object",
        "properties": {
            "path": {"type": "string", "description": "Folder shorthand (e.g. 'Downloads') or full path"},
        },
        "required": ["path"],
    }
    risk_level = RiskLevel.SAFE

    async def execute(self, path: str, **kwargs) -> ToolResult:
        from pathlib import Path
        key = path.strip().lower()
        folder = Path.home() / key.capitalize() if key in _FOLDER_SHORTCUTS else Path(path).expanduser()

        try:
            folder = folder.resolve()
            if not folder.is_dir():
                return ToolResult(success=False, message=f"Folder not found: {path}", error="NOT_FOUND")
            import os
            os.startfile(str(folder))
            # Speak/display just the folder's name, not the full filesystem
            # path — the full path is still in `data` for anything (a
            # written dashboard, debug view) that wants it.
            return ToolResult(success=True, message=f"Opened folder: {folder.name}", data={"path": str(folder)})
        except Exception as e:
            return ToolResult(success=False, message=str(e), error=str(e))


class ListApplicationsTool(BaseTool):
    name = "list_applications"
    description = "List known applications that ZARA can open"
    parameters = {"type": "object", "properties": {}}
    risk_level = RiskLevel.SAFE

    async def execute(self, **kwargs) -> ToolResult:
        apps = []
        for name in sorted(WINDOWS_APPS.keys()):
            exe = _find_executable(name)
            apps.append({
                "name": name,
                "available": exe is not None,
                "executable": exe,
            })
        return ToolResult(success=True, message=f"Found {len(apps)} known applications", data=apps)


APPLICATION_TOOLS = [
    OpenApplicationTool(), OpenUrlTool(), CloseApplicationTool(), OpenFolderTool(), ListApplicationsTool(),
]
