"""
ZARA Security — Audit Logger.

Records all tool executions and security-relevant events.
"""

import json
from datetime import datetime
from pathlib import Path

from app.utils.logger import get_logger

log = get_logger("security.audit")


class AuditLogger:
    """Records all tool executions and security events for accountability."""

    def __init__(self, log_dir: str = "data/logs"):
        self._log_dir = Path(log_dir)
        self._log_dir.mkdir(parents=True, exist_ok=True)
        self._log_file = self._log_dir / f"audit_{datetime.now().strftime('%Y%m%d')}.jsonl"

    def log_tool_execution(
        self,
        tool_name: str,
        params: dict,
        result_success: bool,
        user_confirmed: bool = False,
        risk_level: str = "safe",
    ) -> None:
        """Log a tool execution event."""
        self._write_event({
            "type": "tool_execution",
            "tool": tool_name,
            "params": self._sanitize_params(params),
            "success": result_success,
            "user_confirmed": user_confirmed,
            "risk_level": risk_level,
        })

    def log_permission_check(
        self,
        tool_name: str,
        risk_level: str,
        action: str,
        result: str,
    ) -> None:
        """Log a permission check event."""
        self._write_event({
            "type": "permission_check",
            "tool": tool_name,
            "risk_level": risk_level,
            "action": action,
            "result": result,
        })

    def log_security_event(self, event_type: str, details: str) -> None:
        """Log a general security event."""
        self._write_event({
            "type": "security_event",
            "event": event_type,
            "details": details,
        })

    def _write_event(self, event: dict) -> None:
        """Write an event to the audit log."""
        event["timestamp"] = datetime.now().isoformat()
        try:
            with open(self._log_file, "a", encoding="utf-8") as f:
                f.write(json.dumps(event, default=str) + "\n")
        except Exception as e:
            log.error(f"Failed to write audit log: {e}")

    def _sanitize_params(self, params: dict) -> dict:
        """Remove sensitive values from params before logging."""
        sanitized = {}
        sensitive_keys = {"password", "token", "key", "secret", "credential"}
        for k, v in params.items():
            if any(s in k.lower() for s in sensitive_keys):
                sanitized[k] = "***REDACTED***"
            elif isinstance(v, str) and len(v) > 500:
                sanitized[k] = v[:200] + "...(truncated)"
            else:
                sanitized[k] = v
        return sanitized
