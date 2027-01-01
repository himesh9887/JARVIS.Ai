from __future__ import annotations

import json
import re
import shutil
import urllib.request
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator


class ClipSegment(BaseModel):
    id: str
    start: float = Field(ge=0.0)
    end: float = Field(gt=0.0)
    speed: float = Field(default=1.0, ge=0.5, le=2.0)
    label: str = ""

    @field_validator("end")
    @classmethod
    def check_end(cls, v: float, info: Any) -> float:
        start = info.data.get("start", 0.0)
        if v <= start:
            raise ValueError("Clip end must be greater than start")
        return round(v, 2)


class CaptionConfig(BaseModel):
    enabled: bool = True
    language: Literal["hi", "en", "hinglish", "auto"] = "hi"
    style: Literal["bold", "clean", "minimal"] = "bold"
    font_name: str = "Arial"
    font_size: int = Field(default=22, ge=12, le=64)
    position: Literal["bottom", "center", "top"] = "bottom"
    background_box: bool = True


class AudioConfig(BaseModel):
    preserve_original_voice: bool = True
    normalize_audio: bool = True
    noise_reduction: bool = False
    voice_volume: float = Field(default=1.05, ge=0.0, le=3.0)
    background_music: bool = False
    music_volume: float = Field(default=0.65, ge=0.0, le=1.5)
    duck_music_during_speech: bool = True
    use_reference_song: bool = True
    custom_audio_file: str | None = None


class EffectsConfig(BaseModel):
    zoom: Literal["none", "subtle", "dynamic", "zoom_in", "zoom_out", "punch_zoom", "pan_left", "pan_right"] = "subtle"
    transitions: Literal["none", "cut", "smooth", "fade", "flash", "blur"] = "smooth"
    fade_in_sec: float = Field(default=0.35, ge=0.0, le=3.0)
    fade_out_sec: float = Field(default=0.45, ge=0.0, le=3.0)
    cinematic_3d: bool = False
    realistic_enhance: bool = True
    vignette: bool = False
    motion_blur: bool = False
    speed_ramp: bool = False
    cinematic_opening: bool = False
    cinematic_ending: bool = False
    film_grain: bool = False
    chromatic_aberration: bool = False
    soft_focus: bool = False


class ColorConfig(BaseModel):
    preset: Literal[
        "natural", "cinematic", "teal_orange", "moody", "warm", "cool",
        "vintage", "film_look", "bw", "documentary", "corporate", "vibrant"
    ] = "cinematic"
    brightness: float = Field(default=0.0, ge=-0.5, le=0.5)
    contrast: float = Field(default=1.16, ge=0.5, le=2.0)
    saturation: float = Field(default=1.22, ge=0.0, le=2.5)
    gamma: float = Field(default=0.96, ge=0.5, le=2.0)
    rs: float = Field(default=0.05, ge=-0.5, le=0.5)
    bs: float = Field(default=-0.03, ge=-0.5, le=0.5)


class OverlayItem(BaseModel):
    file: str
    start: float = Field(default=1.0, ge=0.0)
    end: float = Field(default=4.0, gt=0.0)
    position: Literal["top_right", "top_left", "bottom_right", "center", "fullscreen"] = "top_right"
    opacity: float = Field(default=0.9, ge=0.1, le=1.0)
    scale_pct: int = Field(default=32, ge=15, le=100)


class TextOverlay(BaseModel):
    text: str
    start: float = Field(default=0.0, ge=0.0)
    end: float = Field(default=3.0, gt=0.0)
    position: Literal["top", "center", "bottom"] = "top"


class ExportConfig(BaseModel):
    format: Literal["mp4", "mov"] = "mp4"
    video_codec: Literal["h264", "h265"] = "h264"
    audio_codec: Literal["aac"] = "aac"
    resolution: Literal["720p", "1080p", "1440p", "4k"] = "1080p"
    fps: int = Field(default=30, ge=15, le=60)
    bitrate_kbps: int = Field(default=4500, ge=800, le=35000)


class EditingPlan(BaseModel):
    version: int = 1
    project_type: Literal[
        "instagram_reel", "youtube_shorts", "youtube_landscape", "square_social", "portrait_4_5", "custom"
    ] = "instagram_reel"
    content_mode: str = "cinematic_reel"
    aspect_ratio: Literal["9:16", "16:9", "1:1", "4:5", "original"] = "9:16"
    target_resolution: str = "1080x1920"
    target_duration: float = Field(default=30.0, ge=2.0, le=3600.0)
    remove_pauses: bool = False
    clips: list[ClipSegment] = Field(default_factory=list)
    captions: CaptionConfig = Field(default_factory=CaptionConfig)
    audio: AudioConfig = Field(default_factory=AudioConfig)
    effects: EffectsConfig = Field(default_factory=EffectsConfig)
    color: ColorConfig = Field(default_factory=ColorConfig)
    text_overlays: list[TextOverlay] = Field(default_factory=list)
    broll_overlays: list[OverlayItem] = Field(default_factory=list)
    export: ExportConfig = Field(default_factory=ExportConfig)
    beat_markers: list[float] = Field(default_factory=list)
    effect_presets: list[dict[str, Any]] = Field(default_factory=list)
    approval_required: bool = True
    summary: str = ""
    planner_source: str = "deterministic_local"


RESOLUTION_MAP = {
    "9:16": {"720p": "720x1280", "1080p": "1080x1920", "1440p": "1440x2560", "4k": "2160x3840"},
    "16:9": {"720p": "1280x720", "1080p": "1920x1080", "1440p": "2560x1440", "4k": "3840x2160"},
    "1:1": {"720p": "720x720", "1080p": "1080x1080", "1440p": "1440x1440", "4k": "2160x2160"},
    "4:5": {"720p": "720x900", "1080p": "1080x1350", "1440p": "1440x1800", "4k": "2160x2700"},
}


COLOR_PRESETS: dict[str, dict[str, Any]] = {
    "natural": {"brightness": 0.0, "contrast": 1.04, "saturation": 1.06, "gamma": 1.0, "rs": 0.0, "bs": 0.0},
    "cinematic": {"brightness": -0.01, "contrast": 1.20, "saturation": 1.24, "gamma": 0.96, "rs": 0.05, "bs": -0.03},
    "teal_orange": {"brightness": -0.01, "contrast": 1.22, "saturation": 1.28, "gamma": 0.95, "rs": 0.09, "bs": 0.07},
    "moody": {"brightness": -0.05, "contrast": 1.26, "saturation": 0.88, "gamma": 0.90, "rs": -0.02, "bs": 0.06},
    "warm": {"brightness": 0.02, "contrast": 1.14, "saturation": 1.22, "gamma": 0.98, "rs": 0.10, "bs": -0.07},
    "cool": {"brightness": 0.0, "contrast": 1.16, "saturation": 1.10, "gamma": 0.97, "rs": -0.06, "bs": 0.09},
    "vintage": {"brightness": 0.02, "contrast": 1.10, "saturation": 0.82, "gamma": 1.04, "rs": 0.08, "bs": -0.05},
    "film_look": {"brightness": -0.01, "contrast": 1.18, "saturation": 1.08, "gamma": 0.95, "rs": 0.04, "bs": -0.02},
    "bw": {"brightness": 0.0, "contrast": 1.28, "saturation": 0.0, "gamma": 0.95, "rs": 0.0, "bs": 0.0},
    "documentary": {"brightness": 0.0, "contrast": 1.12, "saturation": 0.96, "gamma": 0.98, "rs": 0.0, "bs": 0.02},
    "corporate": {"brightness": 0.02, "contrast": 1.08, "saturation": 1.08, "gamma": 1.0, "rs": 0.01, "bs": 0.01},
    "vibrant": {"brightness": 0.02, "contrast": 1.22, "saturation": 1.38, "gamma": 0.97, "rs": 0.04, "bs": -0.02},
}


def compute_target_resolution(aspect_ratio: str, res_tier: str, src_w: int, src_h: int) -> str:
    if aspect_ratio == "original" and src_w > 0 and src_h > 0:
        w = src_w if src_w % 2 == 0 else src_w - 1
        h = src_h if src_h % 2 == 0 else src_h - 1
        return f"{max(2, w)}x{max(2, h)}"
    ar_map = RESOLUTION_MAP.get(aspect_ratio, RESOLUTION_MAP["9:16"])
    return ar_map.get(res_tier, ar_map["1080p"])


def _build_clips_from_analysis(
    duration: float,
    target_duration: float,
    silences: list[dict[str, float]],
    remove_pauses: bool,
    cut_pace_sec: float | None = None,
) -> list[ClipSegment]:
    if duration <= 0.2:
        return [ClipSegment(id="clip_1", start=0.0, end=1.0, label="Main")]

    raw_segments: list[tuple[float, float]] = []
    if remove_pauses and silences:
        cursor = 0.0
        for sil in silences:
            s_start = float(sil["start"])
            s_end = float(sil["end"])
            if s_start - cursor >= 0.45:
                raw_segments.append((round(cursor, 2), round(s_start + 0.12, 2)))
            cursor = max(cursor, s_end - 0.08)
        if duration - cursor >= 0.45:
            raw_segments.append((round(cursor, 2), round(duration, 2)))

    if not raw_segments:
        raw_segments = [(0.0, round(duration, 2))]

    # If single continuous shot & dynamic/reference pace requested, split into rhythmic Reel beats
    if len(raw_segments) == 1 and cut_pace_sec and cut_pace_sec >= 1.5 and (raw_segments[0][1] - raw_segments[0][0]) > cut_pace_sec * 1.4:
        st0, en0 = raw_segments[0]
        paced: list[tuple[float, float]] = []
        cur = st0
        while cur < en0 - 0.4:
            nxt = min(en0, round(cur + cut_pace_sec, 2))
            if en0 - nxt < 0.8:
                nxt = en0
            paced.append((round(cur, 2), round(nxt, 2)))
            cur = nxt
        if paced:
            raw_segments = paced

    selected: list[ClipSegment] = []
    acc = 0.0
    for idx, (st, en) in enumerate(raw_segments, 1):
        if acc >= target_duration:
            break
        seg_dur = en - st
        take = min(seg_dur, target_duration - acc)
        if take < 0.25:
            continue
        selected.append(ClipSegment(id=f"clip_{idx}", start=round(st, 2), end=round(st + take, 2), label=f"Segment {idx}"))
        acc += take

    if not selected:
        selected = [ClipSegment(id="clip_1", start=0.0, end=round(min(duration, target_duration), 2), label="Main")]
    return selected


def _try_ollama_plan_hint(prompt: str, hardware: dict[str, Any]) -> dict[str, Any] | None:
    if not hardware.get("ollama_available"):
        return None
    model = hardware.get("recommended_ollama_model", "qwen2.5:1.5b")
    payload = {
        "model": model,
        "prompt": (
            "Return ONLY valid JSON with optional keys: project_type (instagram_reel|youtube_shorts|youtube_landscape|square_social), "
            "target_duration (number seconds), captions_enabled (bool), captions_language (hi|en|hinglish), "
            "remove_pauses (bool), zoom (none|subtle|dynamic), transitions (none|cut|smooth|fade), cinematic (bool). "
            f"User request: {prompt}"
        ),
        "stream": False,
    }
    try:
        req = urllib.request.Request(
            "http://127.0.0.1:11434/api/generate",
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=8) as resp:
            body = json.loads(resp.read().decode("utf-8"))
            text = str(body.get("response") or "")
            m = re.search(r"\{.*\}", text, re.DOTALL)
            if m:
                return json.loads(m.group(0))
    except Exception:
        return None
    return None


def generate_editing_plan(
    prompt: str,
    media_info: dict[str, Any],
    analysis: dict[str, Any],
    prefs: dict[str, Any],
    hardware: dict[str, Any],
    style_override: str | None = None,
    platform_override: str | None = None,
    duration_override: float | None = None,
    reference_style: dict[str, Any] | None = None,
    has_custom_audio: bool = False,
    mute_original_override: bool | None = None,
    color_preset_override: str | None = None,
    content_mode_override: str | None = None,
    broll_files: list[str] | None = None,
) -> EditingPlan:
    lower = (prompt or "").lower()
    src_dur = float(media_info.get("duration_sec") or 10.0)
    src_w = int(media_info.get("width") or 1080)
    src_h = int(media_info.get("height") or 1920)
    silences = analysis.get("silences") or []
    frames = analysis.get("frames") or {}

    ollama_hint = _try_ollama_plan_hint(prompt, hardware)
    planner_source = "local_ollama" if ollama_hint else "deterministic_local"

    # Platform / aspect ratio
    project_type: Literal["instagram_reel", "youtube_shorts", "youtube_landscape", "square_social", "portrait_4_5", "custom"] = "instagram_reel"
    aspect_ratio: Literal["9:16", "16:9", "1:1", "4:5", "original"] = prefs.get("preferred_aspect_ratio", "9:16")
    if platform_override in ("instagram_reel", "youtube_shorts", "youtube_landscape", "square_social", "portrait_4_5", "custom"):
        project_type = platform_override  # type: ignore
    elif "4:5" in lower or "portrait" in lower:
        project_type = "portrait_4_5"
    elif "youtube short" in lower or "shorts" in lower:
        project_type = "youtube_shorts"
    elif "youtube" in lower or "landscape" in lower or "16:9" in lower:
        project_type = "youtube_landscape"
    elif "square" in lower or "1:1" in lower:
        project_type = "square_social"
    elif "reel" in lower or "instagram" in lower or "9:16" in lower:
        project_type = "instagram_reel"
    elif ollama_hint and ollama_hint.get("project_type") in ("instagram_reel", "youtube_shorts", "youtube_landscape", "square_social"):
        project_type = ollama_hint["project_type"]

    if project_type in ("instagram_reel", "youtube_shorts"):
        aspect_ratio = "9:16"
    elif project_type == "youtube_landscape":
        aspect_ratio = "16:9"
    elif project_type == "square_social":
        aspect_ratio = "1:1"
    elif project_type == "portrait_4_5":
        aspect_ratio = "4:5"

    # Target duration
    target_duration = min(src_dur, 30.0) if project_type in ("instagram_reel", "youtube_shorts") else src_dur
    if duration_override and duration_override > 1:
        target_duration = min(src_dur, float(duration_override))
    else:
        dur_match = re.search(r"(\d+(?:\.\d+)?)\s*(?:sec|second|seconds|s\b|सेकंड)", lower)
        min_match = re.search(r"(\d+(?:\.\d+)?)\s*(?:min|minute|minutes|मिनट)", lower)
        if dur_match:
            target_duration = min(src_dur, max(2.0, float(dur_match.group(1))))
        elif min_match:
            target_duration = min(src_dur, max(2.0, float(min_match.group(1)) * 60.0))

    # Captions
    cap_enabled = any(k in lower for k in ("caption", "subtitle", "subtitles", "hindi", "english", "hinglish", "कैप्शन", "सबटाइटल")) or True
    if "no caption" in lower or "without caption" in lower or "remove caption" in lower:
        cap_enabled = False
    cap_lang: Literal["hi", "en", "hinglish", "auto"] = prefs.get("preferred_caption_language", "hi")
    if "english" in lower:
        cap_lang = "en"
    elif "hinglish" in lower:
        cap_lang = "hinglish"
    elif "hindi" in lower or "हिंदी" in lower:
        cap_lang = "hi"

    # Pauses / silence removal
    remove_pauses = any(k in lower for k in ("pause", "pauses", "silence", "dead air", "trim", "cut", "fast", "reel", "short"))
    if "keep pause" in lower or "preserve pause" in lower:
        remove_pauses = False

    # Effects & Style (supports 3D, Realistic, Cinematic, and Reference Demo matching)
    minimal_fx = any(k in lower for k in ("do not overuse", "minimal", "clean", "natural", "simple")) or style_override == "minimal"
    cinematic = "cinematic" in lower or style_override == "cinematic" or style_override == "cinematic_3d"
    is_3d = any(k in lower for k in ("3d", "3-d", "depth", "parallax", "realistic", "रियलिस्टिक", "थ्रीडी")) or style_override == "cinematic_3d"
    ref_fx = (reference_style or {}).get("detected_style") or {}
    if reference_style and not minimal_fx:
        if reference_style.get("project_type") in ("instagram_reel", "youtube_shorts", "youtube_landscape", "square_social") and not platform_override:
            project_type = reference_style["project_type"]
            aspect_ratio = reference_style.get("aspect_ratio", aspect_ratio)
        if not duration_override and reference_style.get("duration_sec"):
            target_duration = min(src_dur, max(3.0, float(reference_style["duration_sec"])))

    zoom: Literal["none", "subtle", "dynamic"] = (
        "none" if minimal_fx else ref_fx.get("zoom", "dynamic" if is_3d else prefs.get("zoom_intensity", "subtle"))
    )
    transitions: Literal["none", "cut", "smooth", "fade"] = (
        "cut" if minimal_fx else ref_fx.get("transitions", prefs.get("transition_style", "smooth"))
    )
    if "smooth transition" in lower:
        transitions = "smooth"
    cinematic_3d = bool(not minimal_fx and (is_3d or cinematic or ref_fx.get("cinematic_3d")))
    realistic_enhance = bool(ref_fx.get("realistic_enhance", True))
    vignette = bool(not minimal_fx and (cinematic or is_3d or ref_fx.get("vignette")))

    # Audio & Reference/Custom Song + Original Voice Mute Control
    wants_song = any(k in lower for k in ("song", "music", "sound", "gaana", "सॉन्ग", "गाना", "म्यूजिक"))
    has_ref_song = bool((reference_style or {}).get("extracted_audio"))
    reduce_music = any(k in lower for k in ("reduce background music", "reduce music", "lower music"))
    bg_music_on = bool(has_custom_audio or has_ref_song or wants_song)
    music_vol = 0.25 if reduce_music else (0.90 if (has_custom_audio or has_ref_song) else float(prefs.get("preferred_music_volume", 0.5)))
    noise_red = "noise" in lower or "clear" in lower

    keep_orig_prompt = any(k in lower for k in ("keep original voice", "preserve original voice", "voice clear", "original voice rakho"))
    mute_orig_prompt = any(k in lower for k in ("mute", "band kar", "close", "hatado", "hata do", "no background voice", "only song"))
    if mute_original_override is not None:
        preserve_original_voice = not mute_original_override
    elif mute_orig_prompt:
        preserve_original_voice = False
    elif keep_orig_prompt:
        preserve_original_voice = True
    else:
        # When user gives a Demo Reel / Song without asking to keep original voice, mute original background noise cleanly
        preserve_original_voice = not (has_custom_audio or has_ref_song)

    # Color Grading Preset (supports 12 presets + reference matching)
    c_preset = color_preset_override if color_preset_override in COLOR_PRESETS else (
        "bw" if "black and white" in lower or "b&w" in lower else
        "teal_orange" if "teal" in lower else
        "moody" if "moody" in lower else
        "warm" if "warm" in lower or "golden" in lower else
        "cool" if "cool" in lower else
        "vintage" if "vintage" in lower or "retro" in lower else
        "film_look" if "film" in lower else
        "vibrant" if "vibrant" in lower else
        "natural" if minimal_fx else "cinematic"
    )
    p_vals = COLOR_PRESETS[c_preset]
    brightness = 0.03 if frames.get("needs_brightness_boost") else float(p_vals["brightness"])
    contrast = float(ref_fx.get("contrast", p_vals["contrast"]))
    saturation = float(ref_fx.get("saturation", p_vals["saturation"]))
    rs = float(ref_fx.get("rs", p_vals["rs"]))
    bs = float(ref_fx.get("bs", p_vals["bs"]))

    # B-Roll / Image Overlay placement when user uploaded B-Roll assets
    broll_overlays: list[OverlayItem] = []
    for b_idx, bf in enumerate((broll_files or [])[:3]):
        st = round(min(max(0.5, target_duration * 0.2 * (b_idx + 1)), max(0.5, target_duration - 1.5)), 2)
        en = round(min(target_duration, st + 2.5), 2)
        if en > st + 0.3:
            broll_overlays.append(OverlayItem(file=bf, start=st, end=en, position="top_right", opacity=0.92, scale_pct=34))

    # Intro overlay
    overlays: list[TextOverlay] = []
    if "intro" in lower or "title" in lower:
        overlays.append(TextOverlay(text="JARVIS STUDIO", start=0.2, end=min(3.0, target_duration), position="top"))

    res_tier = prefs.get("preferred_resolution", "1080p")
    target_res = compute_target_resolution(aspect_ratio, res_tier, src_w, src_h)
    # Beat-synchronized clip cutting with real Slow-Motion (0.55x) & Zoom pacing
    beat_markers = ((reference_style or {}).get("audio_beats") or {}).get("beat_timestamps") or []
    wants_slow_mo = any(k in lower for k in ("slow", "slow mo", "slow-mo", "slomo", "slowmotion", "स्लो")) or cinematic or is_3d or bool(reference_style)
    cut_pace = float(ref_fx.get("cut_pace_sec") or (2.2 if (wants_slow_mo or cinematic_3d or zoom != "none") else 0)) or None
    clips = _build_clips_from_analysis(src_dur, target_duration, silences, remove_pauses, cut_pace_sec=cut_pace)
    if len(clips) == 1 and wants_slow_mo and (clips[0].end - clips[0].start) >= 2.4:
        st0, en0 = clips[0].start, clips[0].end
        mid1 = round(st0 + (en0 - st0) * 0.35, 2)
        mid2 = round(st0 + (en0 - st0) * 0.72, 2)
        clips = [
            ClipSegment(id="clip_1", start=st0, end=mid1, speed=1.0, label="Segment 1"),
            ClipSegment(id="clip_2", start=mid1, end=mid2, speed=0.55, label="Slow-Mo Beat"),
            ClipSegment(id="clip_3", start=mid2, end=en0, speed=1.0, label="Segment 3"),
        ]
    elif len(clips) > 1:
        snapped: list[ClipSegment] = []
        prev_t = 0.0
        for idx, c in enumerate(clips):
            if idx == len(clips) - 1:
                en = round(min(src_dur, target_duration), 2)
            elif beat_markers:
                nearest = min(beat_markers, key=lambda b: abs(b - c.end))
                en = round(nearest if abs(nearest - c.end) <= 0.8 and nearest > prev_t + 0.6 else c.end, 2)
            else:
                en = c.end
            if en > prev_t + 0.35:
                # Apply clearly visible 0.55x slow-motion on alternating beat segments
                spd = 0.55 if (wants_slow_mo and idx % 2 == 1) else 1.0
                snapped.append(ClipSegment(id=c.id, start=prev_t, end=en, speed=spd, label=("Slow-Mo Beat" if spd < 1.0 else c.label)))
                prev_t = en
        if snapped:
            clips = snapped

    return EditingPlan(
        version=1,
        project_type=project_type,
        aspect_ratio=aspect_ratio,
        target_resolution=target_res,
        target_duration=round(sum(c.end - c.start for c in clips), 2),
        remove_pauses=remove_pauses,
        clips=clips,
        captions=CaptionConfig(
            enabled=cap_enabled,
            language=cap_lang,
            style=prefs.get("caption_style", "bold") if not minimal_fx else "clean",
            font_name=prefs.get("caption_font", "Arial"),
            font_size=int(prefs.get("caption_size", 22)),
            position=prefs.get("caption_position", "bottom"),
        ),
        audio=AudioConfig(
            preserve_original_voice=preserve_original_voice,
            normalize_audio=True,
            noise_reduction=noise_red,
            voice_volume=1.15 if "voice clear" in lower else 1.05,
            background_music=bg_music_on,
            music_volume=music_vol,
            use_reference_song=has_ref_song,
            custom_audio_file="custom" if has_custom_audio else None,
        ),
        effects=EffectsConfig(
            zoom=zoom,
            transitions=transitions,
            fade_in_sec=0.35,
            fade_out_sec=0.45,
            cinematic_3d=cinematic_3d,
            realistic_enhance=realistic_enhance,
            vignette=vignette,
            motion_blur=bool(is_3d or cinematic),
            speed_ramp=bool(is_3d or cinematic),
            cinematic_opening=bool(cinematic or is_3d or "opening" in lower),
            cinematic_ending=bool(cinematic or is_3d or "ending" in lower),
            film_grain=bool("grain" in lower or c_preset in ("film_look", "vintage")),
        ),
        color=ColorConfig(
            preset=c_preset,  # type: ignore
            brightness=brightness,
            contrast=contrast,
            saturation=saturation,
            gamma=float(p_vals["gamma"]),
            rs=rs,
            bs=bs,
        ),
        text_overlays=overlays,
        broll_overlays=broll_overlays,
        content_mode=content_mode_override or ("cinematic_reel" if cinematic else "instagram_reel"),
        export=ExportConfig(resolution=res_tier if res_tier in ("720p", "1080p", "1440p", "4k") else "1080p"),
        beat_markers=beat_markers[:32],
        effect_presets=(reference_style or {}).get("effects_detected") or [],
        approval_required=True,
        summary=(
            f"{project_type.replace('_', ' ').title()} ({aspect_ratio}, {target_res}), "
            f"{len(clips)} clip(s), captions={'ON (' + cap_lang + ')' if cap_enabled else 'OFF'}, "
            f"zoom={zoom}, transitions={transitions}, remove_pauses={remove_pauses}"
        ),
        planner_source=planner_source,
    )


def apply_feedback_to_plan(
    current: EditingPlan,
    feedback: str,
    src_duration: float,
    src_w: int,
    src_h: int,
) -> tuple[EditingPlan, list[str]]:
    lower = feedback.lower()
    data = current.model_dump()
    changes: list[str] = []

    if any(k in lower for k in ("caption", "subtitle", "text")) and any(k in lower for k in ("bigger", "larger", "increase", "bada", "badha")):
        data["captions"]["font_size"] = min(64, int(data["captions"]["font_size"]) + 6)
        changes.append(f"Increased caption size to {data['captions']['font_size']}px")

    if any(k in lower for k in ("caption", "subtitle", "text")) and any(k in lower for k in ("smaller", "chhota", "decrease", "kam")):
        data["captions"]["font_size"] = max(12, int(data["captions"]["font_size"]) - 4)
        changes.append(f"Decreased caption size to {data['captions']['font_size']}px")

    if "remove caption" in lower or "disable caption" in lower or "no caption" in lower:
        data["captions"]["enabled"] = False
        changes.append("Disabled captions")
    elif "enable caption" in lower or "add caption" in lower:
        data["captions"]["enabled"] = True
        changes.append("Enabled captions")

    if "reduce zoom" in lower or "less zoom" in lower or "remove zoom" in lower or "no zoom" in lower:
        data["effects"]["zoom"] = "none" if "remove" in lower or "no zoom" in lower else "subtle"
        changes.append(f"Set zoom effect to '{data['effects']['zoom']}'")
    elif "more zoom" in lower or "dynamic zoom" in lower:
        data["effects"]["zoom"] = "dynamic"
        changes.append("Set zoom effect to 'dynamic'")

    if "remove transition" in lower or "no transition" in lower:
        data["effects"]["transitions"] = "cut"
        changes.append("Removed transitions (clean cut)")
    elif "smooth transition" in lower:
        data["effects"]["transitions"] = "smooth"
        changes.append("Enabled smooth transitions")

    if "music" in lower and any(k in lower for k in ("high", "loud", "reduce", "lower", "kam")):
        data["audio"]["music_volume"] = max(0.05, round(float(data["audio"]["music_volume"]) * 0.5, 2))
        changes.append(f"Reduced music volume to {data['audio']['music_volume']}")

    for preset_name, p_vals in COLOR_PRESETS.items():
        if preset_name.replace("_", " ") in lower or (preset_name == "bw" and ("black and white" in lower or "b&w" in lower)):
            data["color"] = {"preset": preset_name, **p_vals}
            changes.append(f"Applied '{preset_name}' color grading preset")
            break

    if "grain" in lower:
        data["effects"]["film_grain"] = True
        changes.append("Enabled film grain effect")

    if "3d" in lower or "realistic" in lower or "cinematic" in lower:
        data["effects"]["cinematic_3d"] = True
        data["effects"]["realistic_enhance"] = True
        data["effects"]["vignette"] = True
        data["effects"]["zoom"] = "dynamic"
        data["color"]["contrast"] = max(1.12, float(data["color"]["contrast"]))
        data["color"]["saturation"] = max(1.14, float(data["color"]["saturation"]))
        changes.append("Enabled 3D depth parallax, realistic sharpening, and cinematic color grading")

    if "faster" in lower or "fast cut" in lower:
        clips = data.get("clips") or []
        if clips:
            total_st = float(clips[0]["start"])
            total_en = float(clips[-1]["end"])
            step = max(1.2, round((total_en - total_st) / max(3, len(clips) + 2), 2))
            new_clips = []
            cur = total_st
            i = 1
            while cur < total_en - 0.5:
                nxt = min(total_en, round(cur + step, 2))
                new_clips.append({"id": f"clip_{i}", "start": cur, "end": nxt, "speed": 1.0, "label": f"Fast Beat {i}"})
                cur = nxt
                i += 1
            if new_clips:
                data["clips"] = new_clips
                changes.append(f"Increased cut speed ({len(new_clips)} faster beat cuts)")

    if "opening" in lower:
        data["effects"]["cinematic_opening"] = True
        data["effects"]["fade_in_sec"] = 0.65
        if not data.get("text_overlays"):
            data["text_overlays"] = [{"text": "WATCH THIS", "start": 0.1, "end": 2.8, "position": "top"}]
        changes.append("Strengthened cinematic opening with fade-in & hook title")

    if "ending" in lower:
        data["effects"]["cinematic_ending"] = True
        data["effects"]["fade_out_sec"] = 0.8
        changes.append("Strengthened cinematic ending with smooth fade-out")

    if "reduce visual effect" in lower or "less effect" in lower:
        data["effects"]["cinematic_3d"] = False
        data["effects"]["motion_blur"] = False
        data["effects"]["vignette"] = False
        data["effects"]["zoom"] = "subtle"
        changes.append("Reduced visual effects for a cleaner look")

    if "match" in lower and "reference" in lower:
        data["effects"]["cinematic_3d"] = True
        data["effects"]["transitions"] = "smooth"
        data["color"]["contrast"] = max(1.2, float(data["color"]["contrast"]))
        data["color"]["saturation"] = max(1.26, float(data["color"]["saturation"]))
        changes.append("Matched reference style intensity more closely")

    if "engaging" in lower or "hook" in lower or "first 5" in lower:
        data["effects"]["zoom"] = "dynamic"
        data["color"]["contrast"] = min(1.25, round(float(data["color"]["contrast"]) + 0.08, 2))
        if not data["text_overlays"]:
            data["text_overlays"].append({"text": "WATCH THIS", "start": 0.0, "end": 3.0, "position": "top"})
        changes.append("Enhanced opening hook with dynamic zoom, contrast boost, and opening title")

    if "1080p" in lower or "720p" in lower or "1440p" in lower or "4k" in lower:
        for tier in ("4k", "1440p", "1080p", "720p"):
            if tier in lower:
                data["export"]["resolution"] = tier
                data["target_resolution"] = compute_target_resolution(data["aspect_ratio"], tier, src_w, src_h)
                changes.append(f"Set resolution to {tier} ({data['target_resolution']})")
                break

    dur_match = re.search(r"(\d+(?:\.\d+)?)\s*(?:sec|second|seconds|s\b)", lower)
    if dur_match and ("make" in lower or "duration" in lower or "trim" in lower):
        new_dur = min(src_duration, max(2.0, float(dur_match.group(1))))
        data["target_duration"] = new_dur
        if data["clips"]:
            data["clips"] = [{"id": "clip_1", "start": data["clips"][0]["start"], "end": round(min(src_duration, data["clips"][0]["start"] + new_dur), 2), "speed": 1.0, "label": "Adjusted"}]
        changes.append(f"Adjusted target duration to {new_dur}s")

    if not changes:
        changes.append(f"Applied custom revision note: {feedback.strip()[:120]}")

    data["version"] = int(current.version) + 1
    updated = EditingPlan(**data)
    updated.summary = f"v{updated.version}: " + "; ".join(changes)
    return updated, changes


def save_plan_version(plans_dir: Path, plan: EditingPlan) -> Path:
    path = plans_dir / f"plan_v{plan.version}.json"
    path.write_text(plan.model_dump_json(indent=2), encoding="utf-8")
    return path
