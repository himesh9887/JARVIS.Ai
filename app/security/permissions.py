"""
ZARA Security — Permission System.

Manages risk assessment and permission checks for tool execution.
"""

from app.tools.base import RiskLevel
from app.core.config.settings import get_config
from app.utils.logger import get_logger

log = get_logger("security.permissions")


class PermissionManager:
    """Evaluates whether actions require confirmation based on risk level."""

    def __init__(self):
        config = get_config()
        self._require_high = config.security.require_confirmation_high
        self._require_medium = config.security.require_confirmation_medium
        self._blocked_commands = [cmd.lower().strip() for cmd in config.security.blocked_commands]
        self._allowed_dirs = config.security.allowed_directories

    def needs_confirmation(self, risk_level: RiskLevel) -> bool:
        """Check if an action at this risk level needs user confirmation."""
        if risk_level in (RiskLevel.HIGH, RiskLevel.CRITICAL):
            return self._require_high
        if risk_level == RiskLevel.MEDIUM:
            return self._require_medium
        return False

    @property
    def confirmation_policy(self) -> dict:
        return {"confirm_high": self._require_high, "confirm_medium": self._require_medium}

    def set_confirmation_policy(self, confirm_high: bool | None = None, confirm_medium: bool | None = None) -> None:
        """Update confirmation requirements at runtime (from the settings UI)."""
        if confirm_high is not None:
            self._require_high = bool(confirm_high)
        if confirm_medium is not None:
            self._require_medium = bool(confirm_medium)
        log.info(f"Confirmation policy updated: {self.confirmation_policy}")

    def is_command_blocked(self, command: str) -> bool:
        """Check if a terminal command is in the blocklist."""
        cmd_lower = command.lower().strip()
        for blocked in self._blocked_commands:
            if blocked in cmd_lower:
                log.warning(f"Blocked command detected: {command}")
                return True
        return False

    def is_path_allowed(self, path: str) -> bool:
        """Check if a file path is within allowed directories (if configured)."""
        if not self._allowed_dirs:
            return True  # No restrictions configured
        import os
        abs_path = os.path.abspath(path).lower()
        return any(abs_path.startswith(d.lower()) for d in self._allowed_dirs)

    def assess_risk(self, tool_name: str, params: dict, base_risk_level: RiskLevel | None = None) -> dict:
        """Assess the risk of a tool execution and return a risk report.

        `base_risk_level` seeds the result from the tool's own static risk
        level (HIGH/CRITICAL always confirm if configured to, MEDIUM confirms
        if configured to) — the per-tool branches below then layer dynamic,
        argument-dependent overrides on top (e.g. write_file only actually
        needs confirmation when it would overwrite an existing file, not on
        every call, so its static risk level alone can't express that)."""
        risk_info = {
            "tool": tool_name,
            "risk_level": base_risk_level.value if base_risk_level else RiskLevel.SAFE.value,
            "needs_confirmation": self.needs_confirmation(base_risk_level) if base_risk_level else False,
            "warnings": [],
            "blocked": False,
        }

        # Check for high-risk file operations
        if tool_name in ("delete_file", "delete_directory"):
            risk_info["risk_level"] = RiskLevel.HIGH.value
            risk_info["needs_confirmation"] = True
            risk_info["warnings"].append(self._describe_delete_target(params.get("path", "")))

        elif tool_name == "execute_command":
            command = params.get("command", "")
            if self.is_command_blocked(command):
                risk_info["blocked"] = True
                risk_info["warnings"].append(f"Command '{command}' is blocked for safety")
            else:
                risk_info["risk_level"] = RiskLevel.MEDIUM.value
                risk_info["needs_confirmation"] = self._require_medium

        elif tool_name == "desktop_hotkey":
            action = (params.get("action") or "").lower().strip()
            if action == "close_window":
                risk_info["risk_level"] = RiskLevel.MEDIUM.value
                risk_info["needs_confirmation"] = self._require_medium
                risk_info["warnings"].append("This will close the currently active window (unsaved work may be lost)")

        elif tool_name == "write_file":
            # Writing a brand-new file is safe and never needs confirmation.
            # Overwriting an existing one destroys its current contents, so
            # that case ALWAYS needs confirmation — regardless of the
            # confirm_medium/confirm_high settings — never silently.
            path = params.get("path", "")
            if path and self._path_exists(path):
                risk_info["risk_level"] = RiskLevel.MEDIUM.value
                risk_info["needs_confirmation"] = True
                risk_info["warnings"].append(f"'{path}' already exists — this will overwrite its current contents")
            else:
                risk_info["risk_level"] = RiskLevel.LOW.value
                risk_info["needs_confirmation"] = False

        return risk_info

    @staticmethod
    def _path_exists(path: str) -> bool:
        """Resolve a path the same way WriteFileTool does and check existence —
        used to distinguish a safe new-file write from a destructive overwrite."""
        try:
            from pathlib import Path
            return Path(path).expanduser().resolve().is_file()
        except OSError:
            return False

    def _describe_delete_target(self, path: str) -> str:
        """Describe what a delete will actually remove, with a real file count for directories."""
        import os

        if not path:
            return "This will permanently delete the target"
        try:
            if os.path.isdir(path):
                count = 0
                capped = False
                for _root, _dirs, files in os.walk(path):
                    count += len(files)
                    if count > 5000:
                        capped = True
                        break
                count_desc = "5000+" if capped else str(count)
                return f"This folder contains {count_desc} files. Deleting it will permanently remove all of them."
            return "This will permanently delete this file"
        except OSError:
            return "This will permanently delete the target"
