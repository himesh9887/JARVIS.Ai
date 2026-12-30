"""
ZARA File System Tools.

Safe file operations with risk-level controls.
"""

import os
import shutil
from pathlib import Path
from typing import Any

from app.tools.base import BaseTool, ToolResult, RiskLevel


class ListFilesTool(BaseTool):
    name = "list_files"
    description = "List files and directories at a given path"
    parameters = {
        "type": "object",
        "properties": {
            "path": {"type": "string", "description": "Directory path to list"},
            "recursive": {"type": "boolean", "description": "List recursively", "default": False},
        },
        "required": ["path"],
    }
    risk_level = RiskLevel.SAFE

    async def execute(self, path: str, recursive: bool = False, **kwargs) -> ToolResult:
        try:
            p = Path(path).expanduser().resolve()
            if not p.exists():
                return ToolResult(success=False, message=f"Path not found: {path}")
            if not p.is_dir():
                return ToolResult(success=False, message=f"Not a directory: {path}")

            items = []
            if recursive:
                for item in p.rglob("*"):
                    rel = item.relative_to(p)
                    items.append({
                        "name": str(rel),
                        "type": "dir" if item.is_dir() else "file",
                        "size": item.stat().st_size if item.is_file() else None,
                    })
            else:
                for item in sorted(p.iterdir()):
                    items.append({
                        "name": item.name,
                        "type": "dir" if item.is_dir() else "file",
                        "size": item.stat().st_size if item.is_file() else None,
                    })

            return ToolResult(
                success=True,
                message=f"Found {len(items)} items in {path}",
                data=items[:100],  # Limit output
            )
        except PermissionError:
            return ToolResult(success=False, message=f"Permission denied: {path}")
        except Exception as e:
            return ToolResult(success=False, message=str(e), error=str(e))


class ReadFileTool(BaseTool):
    name = "read_file"
    description = "Read the contents of a text file"
    parameters = {
        "type": "object",
        "properties": {
            "path": {"type": "string", "description": "File path to read"},
            "max_lines": {"type": "integer", "description": "Max lines to read", "default": 200},
        },
        "required": ["path"],
    }
    risk_level = RiskLevel.SAFE

    async def execute(self, path: str, max_lines: int = 200, **kwargs) -> ToolResult:
        try:
            p = Path(path).expanduser().resolve()
            if not p.exists():
                return ToolResult(success=False, message=f"File not found: {path}")
            if not p.is_file():
                return ToolResult(success=False, message=f"Not a file: {path}")

            content = p.read_text(encoding="utf-8", errors="replace")
            lines = content.splitlines()
            truncated = len(lines) > max_lines
            if truncated:
                lines = lines[:max_lines]

            return ToolResult(
                success=True,
                message=f"Read {len(lines)} lines from {p.name}" + (" (truncated)" if truncated else ""),
                data={"content": "\n".join(lines), "total_lines": len(content.splitlines())},
            )
        except Exception as e:
            return ToolResult(success=False, message=str(e), error=str(e))


class WriteFileTool(BaseTool):
    name = "write_file"
    description = "Write content to a file (creates parent directories if needed)"
    parameters = {
        "type": "object",
        "properties": {
            "path": {"type": "string", "description": "File path to write"},
            "content": {"type": "string", "description": "Content to write"},
        },
        "required": ["path", "content"],
    }
    risk_level = RiskLevel.LOW

    async def execute(self, path: str, content: str, **kwargs) -> ToolResult:
        try:
            p = Path(path).expanduser().resolve()
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_text(content, encoding="utf-8")
            return ToolResult(success=True, message=f"Written {len(content)} characters to {p.name}")
        except Exception as e:
            return ToolResult(success=False, message=str(e), error=str(e))


class SearchFilesTool(BaseTool):
    name = "search_files"
    description = "Search for files by name pattern"
    parameters = {
        "type": "object",
        "properties": {
            "directory": {"type": "string", "description": "Directory to search in"},
            "pattern": {"type": "string", "description": "Filename pattern (glob)"},
        },
        "required": ["directory", "pattern"],
    }
    risk_level = RiskLevel.SAFE

    async def execute(self, directory: str, pattern: str, **kwargs) -> ToolResult:
        try:
            p = Path(directory).expanduser().resolve()
            if not p.exists():
                return ToolResult(success=False, message=f"Directory not found: {directory}")

            matches = list(p.rglob(pattern))[:50]
            results = [{"path": str(m), "name": m.name, "type": "dir" if m.is_dir() else "file"} for m in matches]

            return ToolResult(
                success=True,
                message=f"Found {len(results)} files matching '{pattern}'",
                data=results,
            )
        except Exception as e:
            return ToolResult(success=False, message=str(e), error=str(e))


class DeleteFileTool(BaseTool):
    name = "delete_file"
    description = "Delete a file or directory (including non-empty directories). Always requires user confirmation."
    parameters = {
        "type": "object",
        "properties": {
            "path": {"type": "string", "description": "Path to delete"},
        },
        "required": ["path"],
    }
    risk_level = RiskLevel.HIGH  # Requires confirmation — always, per PermissionManager

    async def execute(self, path: str, **kwargs) -> ToolResult:
        try:
            p = Path(path).expanduser().resolve()
            if not p.exists():
                return ToolResult(success=False, message=f"Path not found: {path}")

            if p.is_file():
                p.unlink()
                return ToolResult(success=True, message=f"Deleted file: {p.name}")
            elif p.is_dir():
                # The confirmation gate already happened upstream (delete_file is
                # always HIGH risk) — by the time we get here the user has approved
                # deleting everything under this path.
                shutil.rmtree(p)
                return ToolResult(success=True, message=f"Deleted directory: {p.name}")
        except Exception as e:
            return ToolResult(success=False, message=str(e), error=str(e))


class CreateFolderTool(BaseTool):
    name = "create_folder"
    description = "Create a new folder (and any missing parent folders)"
    parameters = {
        "type": "object",
        "properties": {
            "path": {"type": "string", "description": "Folder path to create"},
        },
        "required": ["path"],
    }
    risk_level = RiskLevel.SAFE

    async def execute(self, path: str, **kwargs) -> ToolResult:
        try:
            p = Path(path).expanduser().resolve()
            p.mkdir(parents=True, exist_ok=True)
            if not p.is_dir():
                return ToolResult(success=False, message=f"Folder could not be verified: {path}")
            return ToolResult(success=True, message=f"Created folder: {p}")
        except Exception as e:
            return ToolResult(success=False, message=str(e), error=str(e))


class CopyFileTool(BaseTool):
    name = "copy_file"
    description = "Copy a file or directory to a new location"
    parameters = {
        "type": "object",
        "properties": {
            "source": {"type": "string", "description": "Source path"},
            "destination": {"type": "string", "description": "Destination path"},
        },
        "required": ["source", "destination"],
    }
    risk_level = RiskLevel.LOW

    async def execute(self, source: str, destination: str, **kwargs) -> ToolResult:
        try:
            src = Path(source).expanduser().resolve()
            dst = Path(destination).expanduser().resolve()
            if not src.exists():
                return ToolResult(success=False, message=f"Source not found: {source}")

            dst.parent.mkdir(parents=True, exist_ok=True)
            if src.is_file():
                shutil.copy2(str(src), str(dst))
            else:
                shutil.copytree(str(src), str(dst))

            return ToolResult(success=True, message=f"Copied {src.name} to {dst}")
        except Exception as e:
            return ToolResult(success=False, message=str(e), error=str(e))


class MoveFileTool(BaseTool):
    name = "move_file"
    description = "Move/rename a file or directory"
    parameters = {
        "type": "object",
        "properties": {
            "source": {"type": "string", "description": "Source path"},
            "destination": {"type": "string", "description": "Destination path"},
        },
        "required": ["source", "destination"],
    }
    risk_level = RiskLevel.MEDIUM

    async def execute(self, source: str, destination: str, **kwargs) -> ToolResult:
        try:
            src = Path(source).expanduser().resolve()
            dst = Path(destination).expanduser().resolve()
            if not src.exists():
                return ToolResult(success=False, message=f"Source not found: {source}")

            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(str(src), str(dst))
            return ToolResult(success=True, message=f"Moved {src.name} to {dst}")
        except Exception as e:
            return ToolResult(success=False, message=str(e), error=str(e))


# All filesystem tools for registration
FILESYSTEM_TOOLS = [
    ListFilesTool(),
    ReadFileTool(),
    WriteFileTool(),
    SearchFilesTool(),
    DeleteFileTool(),
    CreateFolderTool(),
    CopyFileTool(),
    MoveFileTool(),
]
