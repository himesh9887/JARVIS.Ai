"""
ZARA Project Tools.

Locate a project directory by (fuzzy) name under common dev roots, and open it
in an editor. This intentionally does not guess or invent a path — if nothing
matches, it says so instead of pretending a project was found.
"""

from pathlib import Path
from typing import Any

from app.tools.base import BaseTool, ToolResult, RiskLevel
from app.tools.applications.tools import _find_executable
from app.utils.logger import get_logger

log = get_logger("tools.project")

# Markers used to guess what kind of project a directory is, in priority order.
FRAMEWORK_MARKERS = [
    ("package.json", "Node.js / JavaScript"),
    ("pyproject.toml", "Python"),
    ("requirements.txt", "Python"),
    ("Cargo.toml", "Rust"),
    ("go.mod", "Go"),
    ("pom.xml", "Java (Maven)"),
    ("build.gradle", "Java/Kotlin (Gradle)"),
    (".csproj", "C#/.NET"),
]

# Directories to never descend into while searching — keeps search fast and safe.
SKIP_DIR_NAMES = {
    "node_modules", ".git", "__pycache__", ".venv", "venv", "dist", "build",
    ".next", ".cache", "AppData", "$Recycle.Bin", "System Volume Information",
}


def _search_roots() -> list[Path]:
    home = Path.home()
    roots = [
        home / "Desktop",
        home / "Documents",
        home / "OneDrive" / "Desktop",
        home / "OneDrive" / "Documents",
        home,
    ]
    return [r for r in roots if r.exists()]


def _detect_framework(project_dir: Path) -> str | None:
    try:
        names = {p.name for p in project_dir.iterdir()}
    except OSError:
        return None
    for marker, label in FRAMEWORK_MARKERS:
        if marker in names or any(n.endswith(marker) for n in names):
            return label
    return None


def _find_project_dirs(name: str, max_results: int = 5, max_depth: int = 3) -> list[dict[str, Any]]:
    """Fuzzy-search known dev roots for a directory whose name contains `name`.

    Uses os.walk with in-place pruning (skip dirs, depth cap) so traversal
    actually stops early instead of Path.rglob's behavior of walking the full
    subtree before results can be filtered — that made this take 30s+ scanning
    things like AppData under the home directory.
    """
    import os

    name_lower = name.lower().strip()
    matches: list[dict[str, Any]] = []
    seen: set[str] = set()

    for root in _search_roots():
        start_depth = len(root.parts)
        try:
            for dirpath, dirnames, _filenames in os.walk(root):
                depth = len(Path(dirpath).parts) - start_depth
                if depth >= max_depth:
                    dirnames[:] = []  # don't descend further
                else:
                    dirnames[:] = [d for d in dirnames if d not in SKIP_DIR_NAMES]

                for d in dirnames:
                    if name_lower in d.lower():
                        full = Path(dirpath) / d
                        key = str(full.resolve())
                        if key in seen:
                            continue
                        seen.add(key)
                        matches.append({
                            "path": key,
                            "name": d,
                            "framework": _detect_framework(full),
                        })
                        if len(matches) >= max_results:
                            return matches
        except (PermissionError, OSError):
            continue

    return matches


class FindProjectTool(BaseTool):
    name = "find_project"
    description = "Search common dev folders (Desktop, Documents, home) for a project directory matching a name"
    parameters = {
        "type": "object",
        "properties": {
            "project_name": {"type": "string", "description": "Project name or partial name to search for"},
        },
        "required": ["project_name"],
    }
    risk_level = RiskLevel.SAFE

    async def execute(self, project_name: str, **kwargs) -> ToolResult:
        matches = _find_project_dirs(project_name)
        if not matches:
            return ToolResult(
                success=True,
                message=f"No project folder matching '{project_name}' found under Desktop/Documents/home.",
                data=[],
            )
        return ToolResult(
            success=True,
            message=f"Found {len(matches)} matching folder(s) for '{project_name}'",
            data=matches,
        )


class OpenProjectTool(BaseTool):
    name = "open_project"
    description = "Find a project by name and open it in VS Code (or report if it can't be found/opened)"
    parameters = {
        "type": "object",
        "properties": {
            "project_name": {"type": "string", "description": "Project name or partial name to open"},
        },
        "required": ["project_name"],
    }
    risk_level = RiskLevel.SAFE

    async def execute(self, project_name: str, **kwargs) -> ToolResult:
        matches = _find_project_dirs(project_name, max_results=1)
        if not matches:
            return ToolResult(
                success=False,
                message=f"Couldn't find a project folder matching '{project_name}' under Desktop/Documents/home.",
            )

        target = matches[0]
        path = Path(target["path"])
        if not path.exists():
            return ToolResult(success=False, message=f"Path no longer exists: {path}")

        code_exe = _find_executable("vscode")
        if not code_exe:
            return ToolResult(
                success=False,
                message=(
                    f"Found the project at {path}, but VS Code's 'code' command isn't on PATH, "
                    "so I can't actually open it. You can open it manually, or add VS Code to PATH."
                ),
                data=target,
            )

        try:
            import subprocess
            subprocess.Popen([code_exe, str(path)], shell=True)
        except Exception as e:
            return ToolResult(success=False, message=f"Found {path} but failed to launch VS Code: {e}", error=str(e))

        framework_note = f" ({target['framework']})" if target.get("framework") else ""
        return ToolResult(
            success=True,
            message=f"Opened {target['name']}{framework_note} in VS Code: {path}",
            data=target,
        )


PROJECT_TOOLS = [FindProjectTool(), OpenProjectTool()]
