"""
ZARA Terminal Tool.

Controlled command execution with safety checks.
"""

import asyncio
import subprocess
import os
from typing import Any

from app.tools.base import BaseTool, ToolResult, RiskLevel


class ExecuteCommandTool(BaseTool):
    name = "execute_command"
    description = "Execute a shell command and return the output. Use for development commands, git, npm, etc."
    parameters = {
        "type": "object",
        "properties": {
            "command": {"type": "string", "description": "The command to execute"},
            "cwd": {"type": "string", "description": "Working directory (optional)"},
            "timeout": {"type": "integer", "description": "Timeout in seconds", "default": 30},
        },
        "required": ["command"],
    }
    risk_level = RiskLevel.MEDIUM

    async def execute(self, command: str, cwd: str | None = None, timeout: int = 30, **kwargs) -> ToolResult:
        try:
            # Use the working directory if provided
            work_dir = cwd if cwd and os.path.isdir(cwd) else os.getcwd()

            process = await asyncio.create_subprocess_shell(
                command,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
                cwd=work_dir,
                env={**os.environ},  # Inherit environment but don't expose in logs
            )

            try:
                stdout, stderr = await asyncio.wait_for(
                    process.communicate(),
                    timeout=timeout,
                )
            except asyncio.TimeoutError:
                process.kill()
                return ToolResult(
                    success=False,
                    message=f"Command timed out after {timeout}s",
                    error="TIMEOUT",
                )

            stdout_text = stdout.decode("utf-8", errors="replace").strip()
            stderr_text = stderr.decode("utf-8", errors="replace").strip()
            exit_code = process.returncode

            # Truncate very long output
            max_output = 5000
            if len(stdout_text) > max_output:
                stdout_text = stdout_text[:max_output] + "\n...(truncated)"
            if len(stderr_text) > max_output:
                stderr_text = stderr_text[:max_output] + "\n...(truncated)"

            if exit_code == 0:
                return ToolResult(
                    success=True,
                    message=f"Command completed (exit code: 0)",
                    data={
                        "stdout": stdout_text,
                        "stderr": stderr_text,
                        "exit_code": exit_code,
                    },
                )
            else:
                output = stderr_text or stdout_text
                return ToolResult(
                    success=False,
                    message=f"Command failed (exit code: {exit_code})",
                    data={
                        "stdout": stdout_text,
                        "stderr": stderr_text,
                        "exit_code": exit_code,
                    },
                    error=output[:500],
                )

        except Exception as e:
            return ToolResult(success=False, message=str(e), error=str(e))


TERMINAL_TOOLS = [ExecuteCommandTool()]
