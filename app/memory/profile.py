"""
ZARA Personal Profile ("Human Brain" Pre-Defined Memory).

Stores editable owner details, preferences, goals, custom instructions,
and trusted contacts so every specialist agent automatically knows who
they are working for — without repeating yourself every session.
"""

import json
from pathlib import Path
from typing import Any

from app.core.config.settings import get_config
from app.utils.logger import get_logger

log = get_logger("memory.profile")

DEFAULT_PROFILE: dict[str, Any] = {
    "name": "Himesh Rajput",
    "preferred_address": "boss",
    "languages": "Hindi, Hinglish, English",
    "timezone": "Asia/Kolkata (IST)",
    "bio": "Creator of ZARA AI Assistant.",
    "goals": "Build a personal multi-agent AI assistant with full laptop control, live research, and mobile access.",
    "preferences": "Respectful warm tone ('aap' / 'boss'), concise voice-friendly answers, fast direct execution, honest tool results.",
    "custom_instructions": (
        "When speaking Hindi, use natural polite Hindi. For technical topics, keep standard English technical words "
        "(API, Python, Git, file, folder, browser). Always delegate specialized work to the right team agent."
    ),
    "contacts": {},
}


def _profile_path() -> Path:
    cfg = get_config()
    path = cfg.project_root / "data" / "profile.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    return path


def load_profile() -> dict[str, Any]:
    path = _profile_path()
    if not path.exists():
        save_profile(DEFAULT_PROFILE)
        return dict(DEFAULT_PROFILE)
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(data, dict):
            return dict(DEFAULT_PROFILE)
        merged = dict(DEFAULT_PROFILE)
        merged.update(data)
        if not isinstance(merged.get("contacts"), dict):
            merged["contacts"] = {}
        return merged
    except Exception as e:
        log.warning(f"Failed to read profile.json, using defaults: {e}")
        return dict(DEFAULT_PROFILE)


def save_profile(updates: dict[str, Any]) -> dict[str, Any]:
    path = _profile_path()
    existing = dict(DEFAULT_PROFILE)
    if path.exists():
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                existing.update(raw)
        except Exception:
            pass

    allowed_text_fields = (
        "name", "preferred_address", "languages", "timezone",
        "bio", "goals", "preferences", "custom_instructions",
    )
    for key in allowed_text_fields:
        if key in updates and updates[key] is not None:
            existing[key] = str(updates[key]).strip()[:1000]

    if "contacts" in updates and isinstance(updates["contacts"], dict):
        clean_contacts: dict[str, str] = {}
        for cname, cnum in updates["contacts"].items():
            k = str(cname).strip()
            v = str(cnum).strip()
            if k and v:
                clean_contacts[k[:40]] = v[:25]
        existing["contacts"] = clean_contacts

    path.write_text(json.dumps(existing, indent=2, ensure_ascii=False), encoding="utf-8")
    return existing


def lookup_contact_number(name: str) -> str | None:
    """Case-insensitive lookup inside saved profile contacts."""
    target = (name or "").strip().lower()
    if not target:
        return None
    contacts = load_profile().get("contacts") or {}
    for cname, cnum in contacts.items():
        if cname.strip().lower() == target:
            return str(cnum).strip()
    return None


def format_profile_context() -> str:
    """Compact human-memory block injected into every specialist turn."""
    p = load_profile()
    lines = ["[USER PROFILE — HUMAN MEMORY]"]
    if p.get("name"):
        lines.append(f"Owner: {p['name']} (address respectfully as '{p.get('preferred_address') or 'boss'}' / 'aap')")
    if p.get("languages"):
        lines.append(f"Languages: {p['languages']}")
    if p.get("bio"):
        lines.append(f"Bio: {p['bio']}")
    if p.get("goals"):
        lines.append(f"Current Goals: {p['goals']}")
    if p.get("preferences"):
        lines.append(f"Preferences: {p['preferences']}")
    if p.get("custom_instructions"):
        lines.append(f"Instructions: {p['custom_instructions']}")
    return "\n".join(lines)
