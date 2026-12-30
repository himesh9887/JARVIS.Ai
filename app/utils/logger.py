"""
ZARA Structured Logging System.

Provides consistent logging across all modules with sensitive data masking.
"""

import logging
import sys
import re
from pathlib import Path
from datetime import datetime


# Patterns to mask in logs
_SENSITIVE_PATTERNS = [
    (re.compile(r'(api[_-]?key|token|secret|password|authorization)\s*[=:]\s*\S+', re.IGNORECASE), r'\1=***REDACTED***'),
    (re.compile(r'(sk-[a-zA-Z0-9]{20,})'), '***API_KEY***'),
    (re.compile(r'(AIza[a-zA-Z0-9_-]{35})'), '***API_KEY***'),
]


class SensitiveFilter(logging.Filter):
    """Masks sensitive data from log records."""

    def filter(self, record: logging.LogRecord) -> bool:
        if isinstance(record.msg, str):
            for pattern, replacement in _SENSITIVE_PATTERNS:
                record.msg = pattern.sub(replacement, record.msg)
        if record.args:
            args = list(record.args) if isinstance(record.args, tuple) else [record.args]
            for i, arg in enumerate(args):
                if isinstance(arg, str):
                    for pattern, replacement in _SENSITIVE_PATTERNS:
                        args[i] = pattern.sub(replacement, args[i])
            record.args = tuple(args)
        return True


class ZaraFormatter(logging.Formatter):
    """Custom formatter with color support for console output."""

    COLORS = {
        'DEBUG': '\033[36m',     # Cyan
        'INFO': '\033[32m',      # Green
        'WARNING': '\033[33m',   # Yellow
        'ERROR': '\033[31m',     # Red
        'CRITICAL': '\033[41m',  # Red background
    }
    RESET = '\033[0m'
    BOLD = '\033[1m'

    def __init__(self, use_color: bool = True):
        super().__init__()
        self.use_color = use_color

    def format(self, record: logging.LogRecord) -> str:
        timestamp = datetime.fromtimestamp(record.created).strftime('%H:%M:%S')
        level = record.levelname
        name = record.name.replace('zara.', '')
        message = record.getMessage()

        if self.use_color:
            color = self.COLORS.get(level, '')
            return f"\033[90m{timestamp}\033[0m {color}{self.BOLD}[{level:>7}]{self.RESET} {color}{name}: {message}{self.RESET}"
        else:
            return f"{timestamp} [{level:>7}] {name}: {message}"


def setup_logging(level: str = "INFO", log_dir: str | None = None) -> None:
    """Initialize the ZARA logging system."""
    root_logger = logging.getLogger("zara")
    root_logger.setLevel(getattr(logging, level.upper(), logging.INFO))
    root_logger.handlers.clear()

    # Console handler
    console = logging.StreamHandler(sys.stdout)
    console.setFormatter(ZaraFormatter(use_color=True))
    console.addFilter(SensitiveFilter())
    root_logger.addHandler(console)

    # File handler (if log_dir provided)
    if log_dir:
        log_path = Path(log_dir)
        log_path.mkdir(parents=True, exist_ok=True)
        file_handler = logging.FileHandler(
            log_path / f"zara_{datetime.now().strftime('%Y%m%d')}.log",
            encoding="utf-8"
        )
        file_handler.setFormatter(ZaraFormatter(use_color=False))
        file_handler.addFilter(SensitiveFilter())
        root_logger.addHandler(file_handler)


def get_logger(name: str) -> logging.Logger:
    """Get a ZARA logger instance."""
    return logging.getLogger(f"zara.{name}")
