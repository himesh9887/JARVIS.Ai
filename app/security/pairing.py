"""
ZARA Device Pairing.

Single-user, single-shared-secret trust model: the desktop itself
(127.0.0.1/::1) is always trusted with zero friction. Any other origin (a
phone on the same WiFi) must present a pairing token. This is deliberately
not a full multi-device login/registry — appropriately sized for a personal,
single-user assistant, not a multi-tenant product.
"""

import secrets
from pathlib import Path

from app.utils.logger import get_logger

log = get_logger("security.pairing")

_LOCAL_HOSTS = {"127.0.0.1", "::1", "localhost"}

_token_cache: str | None = None


def is_local_host(client_host: str | None) -> bool:
    """True if a request originates from the desktop itself."""
    return client_host in _LOCAL_HOSTS


def get_pairing_token() -> str:
    """Return the persistent pairing token, generating and saving one to
    .env on first use so it survives restarts."""
    global _token_cache
    if _token_cache:
        return _token_cache

    from app.core.config.settings import get_config
    config = get_config()
    env_path = config.project_root / ".env"

    existing = _read_token_from_env(env_path)
    if existing:
        _token_cache = existing
        return existing

    token = secrets.token_urlsafe(24)
    _append_token_to_env(env_path, token)
    _token_cache = token
    log.info("Generated a new pairing token (see .env: PAIRING_TOKEN)")
    return token


def is_authorized(client_host: str | None, provided_token: str | None) -> bool:
    """The single check both the HTTP middleware and the websocket endpoint
    use: local origin is always fine; anything else needs the right token."""
    if is_local_host(client_host):
        return True
    return bool(provided_token) and provided_token == get_pairing_token()


def _read_token_from_env(env_path: Path) -> str | None:
    if not env_path.exists():
        return None
    for line in env_path.read_text(encoding="utf-8").splitlines():
        if line.strip().startswith("PAIRING_TOKEN="):
            value = line.split("=", 1)[1].strip()
            return value or None
    return None


def _append_token_to_env(env_path: Path, token: str) -> None:
    line = f"PAIRING_TOKEN={token}\n"
    if env_path.exists():
        content = env_path.read_text(encoding="utf-8")
        if not content.endswith("\n"):
            content += "\n"
        env_path.write_text(content + line, encoding="utf-8")
    else:
        env_path.write_text(line, encoding="utf-8")
