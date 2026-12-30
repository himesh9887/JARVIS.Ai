"""
ZARA Git Tools.

Repository inspection and management tools.
"""

import asyncio
import os

from app.tools.base import BaseTool, ToolResult, RiskLevel


class GitStatusTool(BaseTool):
    name = "git_status"
    description = "Get the git status of a repository"
    parameters = {
        "type": "object",
        "properties": {
            "path": {"type": "string", "description": "Repository path (defaults to current directory)"},
        },
    }
    risk_level = RiskLevel.SAFE

    async def execute(self, path: str = ".", **kwargs) -> ToolResult:
        return await self._run_git(["git", "status", "--short"], path)

    async def _run_git(self, cmd: list[str], cwd: str) -> ToolResult:
        try:
            process = await asyncio.create_subprocess_exec(
                *cmd,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
                cwd=cwd,
            )
            stdout, stderr = await process.communicate()
            output = stdout.decode().strip()
            errors = stderr.decode().strip()

            if process.returncode == 0:
                return ToolResult(success=True, message=output or "Clean working tree", data={"output": output})
            else:
                return ToolResult(success=False, message=errors or "Git command failed", error=errors)
        except FileNotFoundError:
            return ToolResult(success=False, message="Git is not installed", error="GIT_NOT_FOUND")
        except Exception as e:
            return ToolResult(success=False, message=str(e), error=str(e))


class GitDiffTool(BaseTool):
    name = "git_diff"
    description = "Show git diff for changed files"
    parameters = {
        "type": "object",
        "properties": {
            "path": {"type": "string", "description": "Repository path"},
            "file": {"type": "string", "description": "Specific file to diff (optional)"},
        },
    }
    risk_level = RiskLevel.SAFE

    async def execute(self, path: str = ".", file: str = "", **kwargs) -> ToolResult:
        cmd = ["git", "diff"]
        if file:
            cmd.append(file)
        return await GitStatusTool._run_git(self, cmd, path)


class GitLogTool(BaseTool):
    name = "git_log"
    description = "Show recent git commit history"
    parameters = {
        "type": "object",
        "properties": {
            "path": {"type": "string", "description": "Repository path"},
            "count": {"type": "integer", "description": "Number of commits", "default": 10},
        },
    }
    risk_level = RiskLevel.SAFE

    async def execute(self, path: str = ".", count: int = 10, **kwargs) -> ToolResult:
        cmd = ["git", "log", f"--oneline", f"-{count}"]
        return await GitStatusTool._run_git(self, cmd, path)


class GitBranchTool(BaseTool):
    name = "git_branch"
    description = "List git branches"
    parameters = {
        "type": "object",
        "properties": {
            "path": {"type": "string", "description": "Repository path"},
        },
    }
    risk_level = RiskLevel.SAFE

    async def execute(self, path: str = ".", **kwargs) -> ToolResult:
        return await GitStatusTool._run_git(self, ["git", "branch", "-a"], path)


GIT_TOOLS = [GitStatusTool(), GitDiffTool(), GitLogTool(), GitBranchTool()]
