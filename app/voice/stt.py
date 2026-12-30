"""
ZARA Server-Side Speech-to-Text (STT).

Fallback for browsers/webviews (like Electron, Antigravity preview tabs,
Brave, Firefox) where the Web Speech API returns 'network' errors.
Uses sounddevice + numpy with energy-based Voice Activity Detection (VAD)
and transcribes with speech_recognition (zero temp files, zero ffmpeg).
"""

import asyncio
import time
from typing import Any

from app.utils.logger import get_logger

log = get_logger("voice.stt")


def _record_and_transcribe_sync(
    language: str = "en-IN",
    listen_timeout: float = 6.0,
    max_phrase_seconds: float = 6.0,
    silence_seconds: float = 0.75,
    sample_rate: int = 16000,
) -> dict[str, Any]:
    """Capture one spoken utterance from the default laptop mic and transcribe it."""
    import numpy as np
    import sounddevice as sd
    import speech_recognition as sr

    block_duration = 0.08  # 80ms chunks
    block_size = int(sample_rate * block_duration)
    silence_blocks_needed = max(3, int(silence_seconds / block_duration))

    from collections import deque
    pre_roll: deque[np.ndarray] = deque(maxlen=6)  # ~480ms pre-roll keeps first word intact
    frames: list[np.ndarray] = []
    speech_started = False
    loud_streak = 0
    silent_blocks = 0
    noise_samples: list[float] = []
    threshold = 0.016  # updated dynamically after calibration

    start_time = time.monotonic()
    speech_start_time = 0.0

    with sd.InputStream(samplerate=sample_rate, channels=1, dtype="float32", blocksize=block_size) as stream:
        while True:
            elapsed = time.monotonic() - start_time
            if not speech_started and elapsed >= listen_timeout:
                return {"success": True, "text": "", "status": "no_speech"}
            if speech_started and (time.monotonic() - speech_start_time) >= max_phrase_seconds:
                break

            chunk, _ = stream.read(block_size)
            mono = chunk[:, 0].copy()
            rms = float(np.sqrt(np.mean(mono * mono)))

            # Dynamic ambient noise floor calibration over first 3 blocks (~240ms)
            if len(noise_samples) < 3:
                noise_samples.append(rms)
                pre_roll.append(mono)
                if len(noise_samples) == 3:
                    ambient = float(np.mean(noise_samples))
                    threshold = max(0.014, min(0.06, ambient * 2.5 + 0.005))
                continue

            if not speech_started:
                pre_roll.append(mono)
                if rms >= threshold:
                    loud_streak += 1
                    # Require 2 consecutive loud blocks to ignore clicks/fan bumps
                    if loud_streak >= 2:
                        speech_started = True
                        speech_start_time = time.monotonic()
                        frames.extend(pre_roll)
                        silent_blocks = 0
                else:
                    loud_streak = 0
            else:
                frames.append(mono)
                if rms < threshold * 0.85:
                    silent_blocks += 1
                    if silent_blocks >= silence_blocks_needed:
                        break
                else:
                    silent_blocks = 0

    if not frames:
        return {"success": True, "text": "", "status": "no_speech"}

    audio_f32 = np.concatenate(frames)
    pcm16 = (np.clip(audio_f32, -1.0, 1.0) * 32767.0).astype(np.int16).tobytes()

    recognizer = sr.Recognizer()
    audio_data = sr.AudioData(pcm16, sample_rate=sample_rate, sample_width=2)

    try:
        text = recognizer.recognize_google(audio_data, language=language or "en-IN").strip()
        log.info(f"[Server STT] Transcribed ({language}): {text!r}")
        return {"success": True, "text": text, "status": "ok"}
    except sr.UnknownValueError:
        return {"success": True, "text": "", "status": "unclear"}
    except sr.RequestError as e:
        log.warning(f"[Server STT] Google Speech request error: {e}")
        return {"success": False, "text": "", "status": "network_error", "error": str(e)}


async def listen_once(language: str = "en-IN", listen_timeout: float = 8.0) -> dict[str, Any]:
    """Async wrapper running blocking mic capture + transcription in a worker thread."""
    try:
        return await asyncio.to_thread(
            _record_and_transcribe_sync,
            language=language,
            listen_timeout=listen_timeout,
        )
    except Exception as e:
        log.error(f"[Server STT] Failed: {e}")
        return {"success": False, "text": "", "status": "error", "error": str(e)}


def _transcribe_wav_sync(wav_bytes: bytes, language: str = "en-IN") -> dict[str, Any]:
    """Transcribe an uploaded PCM WAV audio clip (recorded on mobile phone browser)."""
    import io
    import speech_recognition as sr

    if not wav_bytes or len(wav_bytes) < 44:
        return {"success": False, "text": "", "status": "empty_audio"}

    recognizer = sr.Recognizer()
    with sr.AudioFile(io.BytesIO(wav_bytes)) as source:
        audio_data = recognizer.record(source)

    try:
        text = recognizer.recognize_google(audio_data, language=language or "en-IN").strip()
        log.info(f"[Upload STT] Transcribed ({language}): {text!r}")
        return {"success": True, "text": text, "status": "ok"}
    except sr.UnknownValueError:
        return {"success": True, "text": "", "status": "unclear"}
    except sr.RequestError as e:
        log.warning(f"[Upload STT] Google Speech request error: {e}")
        return {"success": False, "text": "", "status": "network_error", "error": str(e)}


async def transcribe_wav_bytes(wav_bytes: bytes, language: str = "en-IN") -> dict[str, Any]:
    """Async wrapper to transcribe uploaded mobile WAV audio."""
    try:
        return await asyncio.to_thread(_transcribe_wav_sync, wav_bytes, language)
    except Exception as e:
        log.error(f"[Upload STT] Failed: {e}")
        return {"success": False, "text": "", "status": "error", "error": str(e)}
