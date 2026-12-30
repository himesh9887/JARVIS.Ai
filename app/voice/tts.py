"""
ZARA Text-to-Speech — Modular TTS provider system.

Architecture:
    TTSProvider (abstract)
    ├── EdgeTTSProvider   — Microsoft Edge neural voices (free, needs internet)
    └── SystemTTSProvider — Marker for browser speechSynthesis fallback

Browser speechSynthesis voices are inconsistent and often robotic depending
on what's installed on the user's machine. Microsoft Edge's neural voices
(via the free, keyless `edge-tts` package) are far more natural and don't
require a paid subscription. This module synthesizes audio server-side;
the frontend falls back to browser speechSynthesis if this fails for any
reason (e.g. no internet), rather than claiming a voice is available when
it isn't.
"""

from __future__ import annotations

import hashlib
import io
from abc import ABC, abstractmethod
from pathlib import Path
from typing import ClassVar

from app.utils.logger import get_logger

log = get_logger("voice.tts")

# en-IN-NeerjaNeural is an Indian-English female neural voice — the best
# practical fit for Hinglish (romanized Hindi mixed with English) since it's
# tuned for Indian English pronunciation patterns rather than US/UK English.
DEFAULT_FEMALE_VOICE = "en-IN-NeerjaNeural"
FALLBACK_FEMALE_VOICE = "hi-IN-SwaraNeural"
VOICE_PREFS_PATH = Path("data/voice_prefs.json")

# Curated natural Microsoft Edge neural voices (Hindi, Indian English, US & UK — Female + Male)
CURATED_VOICES: list[dict] = [
    {"name": "en-IN-NeerjaNeural", "label": "Neerja — Indian English / Hinglish", "locale": "en-IN", "gender": "Female"},
    {"name": "en-IN-PrabhatNeural", "label": "Prabhat — Indian English / Hinglish", "locale": "en-IN", "gender": "Male"},
    {"name": "hi-IN-SwaraNeural", "label": "Swara — Hindi (Natural)", "locale": "hi-IN", "gender": "Female"},
    {"name": "hi-IN-MadhurNeural", "label": "Madhur — Hindi (Natural)", "locale": "hi-IN", "gender": "Male"},
    {"name": "en-US-AriaNeural", "label": "Aria — US English (Warm)", "locale": "en-US", "gender": "Female"},
    {"name": "en-US-AvaNeural", "label": "Ava — US English (Expressive)", "locale": "en-US", "gender": "Female"},
    {"name": "en-US-GuyNeural", "label": "Guy — US English (Clear)", "locale": "en-US", "gender": "Male"},
    {"name": "en-US-ChristopherNeural", "label": "Christopher — US English (Calm)", "locale": "en-US", "gender": "Male"},
    {"name": "en-GB-SoniaNeural", "label": "Sonia — British English", "locale": "en-GB", "gender": "Female"},
    {"name": "en-GB-RyanNeural", "label": "Ryan — British English", "locale": "en-GB", "gender": "Male"},
]


def load_saved_voice() -> str | None:
    """Load the user's persisted TTS voice choice from data/voice_prefs.json."""
    import json
    try:
        if VOICE_PREFS_PATH.exists():
            data = json.loads(VOICE_PREFS_PATH.read_text(encoding="utf-8"))
            v = str(data.get("tts_voice") or "").strip()
            if v:
                return v
    except Exception as e:
        log.warning(f"Failed to load saved voice preference: {e}")
    return None


def save_voice_pref(voice_name: str) -> None:
    """Persist the user's chosen TTS voice across server restarts."""
    import json
    try:
        VOICE_PREFS_PATH.parent.mkdir(parents=True, exist_ok=True)
        VOICE_PREFS_PATH.write_text(
            json.dumps({"tts_voice": voice_name.strip()}, indent=2),
            encoding="utf-8",
        )
    except Exception as e:
        log.warning(f"Failed to save voice preference: {e}")

# Phrases safe to cache (greetings, acknowledgements, test phrases).
# Keys are normalized (lowercase stripped). Values are the exact text to
# synthesize so the cache key is deterministic.
_CACHEABLE_PREFIXES = [
    "good morning boss",
    "good afternoon boss",
    "good evening boss",
    "good night boss",
    "morning boss",
    "hey boss",
    "haan boss",
    "bilkul boss",
    "okay boss",
    "theek hai boss",
    "voice test",
    "main zara hoon",
]


# ──────────────────────────────────────────────────────────────────────
# Abstract base
# ──────────────────────────────────────────────────────────────────────

class TTSProvider(ABC):
    """Abstract TTS provider interface."""

    name: ClassVar[str] = "base"

    @abstractmethod
    async def synthesize(
        self,
        text: str,
        voice: str | None = None,
        rate: float = 1.0,
        volume: float = 1.0,
        pitch_hz: float = 0.0,
    ) -> bytes:
        """Synthesize text to audio bytes. Raises on failure."""
        ...

    @abstractmethod
    async def list_female_voices(self) -> list[dict]:
        """List available female voices."""
        ...

    @abstractmethod
    async def validate_voice(self, voice_name: str) -> bool:
        """Check if a specific voice is available."""
        ...


# ──────────────────────────────────────────────────────────────────────
# Edge TTS Provider
# ──────────────────────────────────────────────────────────────────────

class EdgeTTSProvider(TTSProvider):
    """Microsoft Edge neural TTS — free, high-quality, keyless."""

    name: ClassVar[str] = "edge"

    def __init__(self, cache_dir: Path | None = None):
        self._voice_cache: list[dict] | None = None
        self._audio_cache: dict[str, bytes] = {}
        self._cache_dir = cache_dir
        if cache_dir:
            cache_dir.mkdir(parents=True, exist_ok=True)

    @staticmethod
    def _rate_to_percent(rate: float) -> str:
        pct = round((max(0.5, min(2.0, rate)) - 1.0) * 100)
        sign = "+" if pct >= 0 else ""
        return f"{sign}{pct}%"

    @staticmethod
    def _volume_to_percent(volume: float) -> str:
        pct = round((max(0.0, min(1.0, volume)) - 1.0) * 100)
        sign = "+" if pct >= 0 else ""
        return f"{sign}{pct}%"

    @staticmethod
    def _pitch_to_hz(pitch_hz: float) -> str:
        pct = round(max(-50, min(50, pitch_hz)))
        sign = "+" if pct >= 0 else ""
        return f"{sign}{pct}Hz"

    def _cache_key(self, text: str, voice: str, rate: float, pitch_hz: float) -> str:
        raw = f"{text}|{voice}|{rate:.2f}|{pitch_hz:.1f}"
        return hashlib.md5(raw.encode()).hexdigest()

    def _is_cacheable(self, text: str) -> bool:
        lowered = text.lower().strip()
        return any(lowered.startswith(prefix) for prefix in _CACHEABLE_PREFIXES)

    async def synthesize(
        self,
        text: str,
        voice: str | None = None,
        rate: float = 1.0,
        volume: float = 1.0,
        pitch_hz: float = 0.0,
    ) -> bytes:
        """Synthesize text to MP3 bytes using Edge neural TTS.

        Raises on failure — the caller (the /api/tts route) is responsible for
        turning that into a clean error response so the frontend can fall back
        to browser TTS instead of pretending audio was produced.
        """
        import edge_tts

        effective_voice = voice or DEFAULT_FEMALE_VOICE
        # Edge TTS English voices (e.g. en-IN-NeerjaNeural) fail with NoAudioReceived on
        # pure Devanagari Hindi text! Automatically switch to the matching-gender Hindi
        # Neural voice so ZARA never falls back to robotic browser speechSynthesis.
        import re as _re
        has_devanagari = bool(_re.search(r"[\u0900-\u097F]", text))
        is_male = bool(_re.search(r"prabhat|madhur|guy|christopher|ryan|andrew|brian|eric|roger|steffan", effective_voice, _re.I))
        if has_devanagari and not effective_voice.lower().startswith("hi-in"):
            effective_voice = "hi-IN-MadhurNeural" if is_male else "hi-IN-SwaraNeural"

        cache_key = self._cache_key(text, effective_voice, rate, pitch_hz)

        # Check in-memory cache
        if cache_key in self._audio_cache:
            log.debug(f"TTS cache hit (memory): {text[:40]}...")
            return self._audio_cache[cache_key]

        # Check disk cache
        if self._cache_dir:
            disk_path = self._cache_dir / f"{cache_key}.mp3"
            if disk_path.exists():
                data = disk_path.read_bytes()
                if data:
                    self._audio_cache[cache_key] = data
                    log.debug(f"TTS cache hit (disk): {text[:40]}...")
                    return data

        async def _stream_once(target_voice: str) -> bytes:
            comm = edge_tts.Communicate(
                text,
                voice=target_voice,
                rate=self._rate_to_percent(rate),
                volume=self._volume_to_percent(volume),
                pitch=self._pitch_to_hz(pitch_hz),
            )
            buf = io.BytesIO()
            async for chunk in comm.stream():
                if chunk["type"] == "audio":
                    buf.write(chunk["data"])
            return buf.getvalue()

        try:
            data = await _stream_once(effective_voice)
        except Exception as first_err:
            alt_voice = ("hi-IN-MadhurNeural" if is_male else "hi-IN-SwaraNeural") if not effective_voice.lower().startswith("hi-in") else ("en-IN-PrabhatNeural" if is_male else "en-IN-NeerjaNeural")
            log.warning(f"Edge TTS failed with {effective_voice} ({first_err!r}); retrying with {alt_voice}")
            data = await _stream_once(alt_voice)

        if not data:
            raise RuntimeError("Edge TTS returned no audio data")

        # Cache if safe to do so
        if self._is_cacheable(text):
            self._audio_cache[cache_key] = data
            if self._cache_dir:
                try:
                    (self._cache_dir / f"{cache_key}.mp3").write_bytes(data)
                except Exception as e:
                    log.warning(f"TTS disk cache write failed: {e}")

        return data

    async def list_female_voices(self) -> list[dict]:
        """List available female voices, English and Hindi locales first."""
        import edge_tts

        if self._voice_cache is not None:
            return self._voice_cache

        voices = await edge_tts.list_voices()
        female = [v for v in voices if v.get("Gender") == "Female"]
        priority_locales = ("en-IN", "hi-IN", "en-US", "en-GB")
        female.sort(
            key=lambda v: (
                priority_locales.index(v["Locale"])
                if v["Locale"] in priority_locales
                else 99,
                v["ShortName"],
            )
        )
        self._voice_cache = [
            {"name": v["ShortName"], "locale": v["Locale"]} for v in female
        ]
        return self._voice_cache

    async def validate_voice(self, voice_name: str) -> bool:
        """Check if a voice is actually available in Edge TTS."""
        voices = await self.list_female_voices()
        # Also check all voices, not just female
        import edge_tts

        all_voices = await edge_tts.list_voices()
        return any(v["ShortName"] == voice_name for v in all_voices)

    async def get_best_female_voice(self) -> str:
        """Get the best available female voice, with validation."""
        try:
            if await self.validate_voice(DEFAULT_FEMALE_VOICE):
                return DEFAULT_FEMALE_VOICE
        except Exception:
            pass

        try:
            if await self.validate_voice(FALLBACK_FEMALE_VOICE):
                return FALLBACK_FEMALE_VOICE
        except Exception:
            pass

        # Fall back to first available female voice
        try:
            voices = await self.list_female_voices()
            if voices:
                return voices[0]["name"]
        except Exception:
            pass

        return DEFAULT_FEMALE_VOICE


class SystemTTSProvider(TTSProvider):
    """Marker for browser-side speechSynthesis. No server-side synthesis."""

    name: ClassVar[str] = "browser"

    async def synthesize(self, text: str, **kwargs) -> bytes:
        raise NotImplementedError("SystemTTSProvider uses browser speechSynthesis")

    async def list_female_voices(self) -> list[dict]:
        return []

    async def validate_voice(self, voice_name: str) -> bool:
        return False


# ──────────────────────────────────────────────────────────────────────
# Module-level convenience functions (backward-compatible API)
# ──────────────────────────────────────────────────────────────────────

_default_provider: EdgeTTSProvider | None = None


def get_provider(cache_dir: Path | None = None) -> EdgeTTSProvider:
    """Get or create the default EdgeTTSProvider singleton."""
    global _default_provider
    if _default_provider is None:
        _default_provider = EdgeTTSProvider(cache_dir=cache_dir)
    return _default_provider


async def synthesize(
    text: str,
    voice: str | None = None,
    rate: float = 1.0,
    volume: float = 1.0,
    pitch_hz: float = 0.0,
) -> bytes:
    """Backward-compatible convenience wrapper."""
    provider = get_provider()
    return await provider.synthesize(text, voice=voice, rate=rate, volume=volume, pitch_hz=pitch_hz)


async def list_female_voices() -> list[dict]:
    """Backward-compatible convenience wrapper."""
    provider = get_provider()
    return await provider.list_female_voices()


async def list_all_voices() -> list[dict]:
    """Return curated Hindi/English Female & Male neural voices plus any extra live Edge voices."""
    import edge_tts
    seen = {v["name"] for v in CURATED_VOICES}
    out = list(CURATED_VOICES)
    try:
        raw = await edge_tts.list_voices()
        priority_locales = ("en-IN", "hi-IN", "en-US", "en-GB")
        extras = [v for v in raw if v.get("Locale") in priority_locales and v.get("ShortName") not in seen]
        extras.sort(key=lambda v: (priority_locales.index(v["Locale"]), v.get("Gender", ""), v["ShortName"]))
        for v in extras:
            out.append({
                "name": v["ShortName"],
                "label": f"{v['ShortName'].split('-')[-1].replace('Neural', '')} — {v['Locale']}",
                "locale": v["Locale"],
                "gender": v.get("Gender", ""),
            })
    except Exception as e:
        log.debug(f"Live edge voice list unavailable, using curated list: {e}")
    return out
