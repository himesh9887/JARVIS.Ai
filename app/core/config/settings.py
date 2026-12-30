"""
ZARA Core Configuration System.

Centralizes all configuration from environment variables with sensible defaults.
"""

import os
from pathlib import Path
from dataclasses import dataclass, field
from dotenv import load_dotenv

# Load .env from project root
# settings.py is at app/core/config/settings.py — 4 levels below project root
_PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent.parent
load_dotenv(_PROJECT_ROOT / ".env")


def _env(key: str, default: str = "") -> str:
    return os.getenv(key, default)


def _env_bool(key: str, default: bool = False) -> bool:
    return _env(key, str(default)).lower() in ("true", "1", "yes")


def _env_int(key: str, default: int = 0) -> int:
    try:
        return int(_env(key, str(default)))
    except ValueError:
        return default


def _env_float(key: str, default: float = 0.0) -> float:
    try:
        return float(_env(key, str(default)))
    except ValueError:
        return default


def _env_list(key: str, default: str = "") -> list[str]:
    raw = _env(key, default)
    if not raw:
        return []
    return [item.strip() for item in raw.split(",") if item.strip()]


@dataclass
class AIConfig:
    provider: str = field(default_factory=lambda: _env("AI_PROVIDER", "gemini"))
    model: str = field(default_factory=lambda: _env("AI_MODEL", "gemini-3.6-flash"))
    openrouter_api_key: str = field(default_factory=lambda: _env("OPENROUTER_API_KEY"))
    openrouter_model: str = field(default_factory=lambda: _env("OPENROUTER_MODEL", "openrouter/free"))
    openai_api_key: str = field(default_factory=lambda: _env("OPENAI_API_KEY"))
    openai_model: str = field(default_factory=lambda: _env("OPENAI_MODEL", "gpt-4o"))
    gemini_api_key: str = field(default_factory=lambda: _env("GEMINI_API_KEY"))
    gemini_model: str = field(default_factory=lambda: _env("GEMINI_MODEL", "gemini-3.6-flash"))
    ollama_base_url: str = field(default_factory=lambda: _env("OLLAMA_BASE_URL", "http://localhost:11434"))
    ollama_model: str = field(default_factory=lambda: _env("OLLAMA_MODEL", "llama3"))


@dataclass
class VoiceConfig:
    enabled: bool = field(default_factory=lambda: _env_bool("VOICE_ENABLED", True))
    tts_provider: str = field(default_factory=lambda: _env("TTS_PROVIDER", "edge"))
    tts_voice: str = field(default_factory=lambda: _env("TTS_VOICE", "en-IN-NeerjaNeural"))
    stt_provider: str = field(default_factory=lambda: _env("STT_PROVIDER", "browser"))
    wake_word: str = field(default_factory=lambda: _env("WAKE_WORD", "zara"))
    speech_rate: float = field(default_factory=lambda: _env_float("SPEECH_RATE", 1.0))
    language: str = field(default_factory=lambda: _env("VOICE_LANGUAGE", "en-IN"))
    auto_speak: bool = field(default_factory=lambda: _env_bool("AUTO_SPEAK", True))


@dataclass
class ServerConfig:
    host: str = field(default_factory=lambda: _env("HOST", "0.0.0.0"))
    port: int = field(default_factory=lambda: _env_int("PORT", 5000))
    debug: bool = field(default_factory=lambda: _env_bool("DEBUG", False))
    log_level: str = field(default_factory=lambda: _env("LOG_LEVEL", "INFO"))


@dataclass
class MemoryConfig:
    db_path: str = field(default_factory=lambda: _env("MEMORY_DB_PATH", "data/memory/zara.db"))
    conversation_history_path: str = field(
        default_factory=lambda: _env("CONVERSATION_HISTORY_PATH", "data/conversations")
    )
    max_context_messages: int = field(default_factory=lambda: _env_int("MAX_CONTEXT_MESSAGES", 20))
    auto_save: bool = field(default_factory=lambda: _env_bool("MEMORY_AUTO_SAVE", True))


@dataclass
class SecurityConfig:
    require_confirmation_high: bool = field(
        default_factory=lambda: _env_bool("REQUIRE_CONFIRMATION_HIGH_RISK", True)
    )
    require_confirmation_medium: bool = field(
        default_factory=lambda: _env_bool("REQUIRE_CONFIRMATION_MEDIUM_RISK", True)
    )
    allowed_directories: list[str] = field(
        default_factory=lambda: _env_list("ALLOWED_DIRECTORIES")
    )
    blocked_commands: list[str] = field(
        default_factory=lambda: _env_list("BLOCKED_COMMANDS", "format,del /s,rm -rf /,shutdown,restart")
    )


@dataclass
class SearchConfig:
    provider: str = field(default_factory=lambda: _env("SEARCH_PROVIDER", "duckduckgo"))
    serpapi_key: str = field(default_factory=lambda: _env("SERPAPI_KEY"))


@dataclass
class UIConfig:
    theme: str = field(default_factory=lambda: _env("THEME", "dark"))
    language: str = field(default_factory=lambda: _env("UI_LANGUAGE", "en"))


@dataclass
class ZaraConfig:
    """Master configuration object for ZARA."""
    ai: AIConfig = field(default_factory=AIConfig)
    voice: VoiceConfig = field(default_factory=VoiceConfig)
    server: ServerConfig = field(default_factory=ServerConfig)
    memory: MemoryConfig = field(default_factory=MemoryConfig)
    security: SecurityConfig = field(default_factory=SecurityConfig)
    search: SearchConfig = field(default_factory=SearchConfig)
    ui: UIConfig = field(default_factory=UIConfig)
    project_root: Path = field(default_factory=lambda: _PROJECT_ROOT)

    def get_data_path(self, *parts: str) -> Path:
        """Get a path relative to the data directory, creating it if needed."""
        path = self.project_root / "data" / Path(*parts)
        path.parent.mkdir(parents=True, exist_ok=True)
        return path

    def validate(self) -> dict[str, list[str]]:
        """Validate configuration and return warnings/errors."""
        result = {"errors": [], "warnings": []}

        # Check AI provider configuration
        provider = self.ai.provider.lower()
        if provider == "openrouter" and not self.ai.openrouter_api_key:
            result["errors"].append("OPENROUTER_API_KEY is required when AI_PROVIDER=openrouter")
        elif provider == "openai" and not self.ai.openai_api_key:
            result["errors"].append("OPENAI_API_KEY is required when AI_PROVIDER=openai")
        elif provider == "gemini" and not self.ai.gemini_api_key:
            result["errors"].append("GEMINI_API_KEY is required when AI_PROVIDER=gemini")
        elif provider == "ollama":
            result["warnings"].append("Ollama provider selected — ensure Ollama is running locally")

        if not self.ai.openrouter_api_key and not self.ai.openai_api_key and not self.ai.gemini_api_key:
            if provider != "ollama":
                result["errors"].append(
                    "No AI API key configured. Set OPENROUTER_API_KEY, OPENAI_API_KEY or GEMINI_API_KEY in .env"
                )

        return result


# Singleton config instance
_config: ZaraConfig | None = None


def get_config() -> ZaraConfig:
    """Get the global ZARA configuration (lazy singleton)."""
    global _config
    if _config is None:
        _config = ZaraConfig()
    return _config


def reload_config() -> ZaraConfig:
    """Reload configuration from environment."""
    global _config
    load_dotenv(_PROJECT_ROOT / ".env", override=True)
    _config = ZaraConfig()
    return _config
