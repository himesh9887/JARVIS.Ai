from __future__ import annotations

import re
from pathlib import Path
from typing import Any, Literal

import cv2
import numpy as np

EditingIntensity = Literal["minimal", "balanced", "dynamic"]

CATEGORY_WORKFLOWS: dict[str, dict[str, Any]] = {
    "talking_head": {
        "label": "Talking-Head / Creator",
        "style": "professional_reel",
        "color_preset": "corporate",
        "zoom": "subtle",
        "slow_mo": False,
        "preserve_voice": True,
        "captions": True,
        "remove_pauses": True,
    },
    "podcast": {
        "label": "Podcast Clip",
        "style": "professional_reel",
        "color_preset": "documentary",
        "zoom": "subtle",
        "slow_mo": False,
        "preserve_voice": True,
        "captions": True,
        "remove_pauses": True,
    },
    "educational": {
        "label": "Educational / Tutorial",
        "style": "minimal",
        "color_preset": "natural",
        "zoom": "subtle",
        "slow_mo": False,
        "preserve_voice": True,
        "captions": True,
        "remove_pauses": True,
    },
    "wedding": {
        "label": "Wedding / Celebration",
        "style": "cinematic",
        "color_preset": "warm",
        "zoom": "subtle",
        "slow_mo": True,
        "preserve_voice": False,
        "captions": False,
        "remove_pauses": False,
    },
    "birthday": {
        "label": "Birthday / Memories",
        "style": "cinematic",
        "color_preset": "warm",
        "zoom": "subtle",
        "slow_mo": True,
        "preserve_voice": True,
        "captions": True,
        "remove_pauses": False,
    },
    "travel_vlog": {
        "label": "Travel Vlog",
        "style": "cinematic_3d",
        "color_preset": "vibrant",
        "zoom": "dynamic",
        "slow_mo": True,
        "preserve_voice": False,
        "captions": True,
        "remove_pauses": True,
    },
    "gaming": {
        "label": "Gaming Footage",
        "style": "cinematic_3d",
        "color_preset": "vibrant",
        "zoom": "dynamic",
        "slow_mo": False,
        "preserve_voice": True,
        "captions": True,
        "remove_pauses": True,
    },
    "product_ad": {
        "label": "Product Advertisement",
        "style": "cinematic_3d",
        "color_preset": "teal_orange",
        "zoom": "dynamic",
        "slow_mo": True,
        "preserve_voice": True,
        "captions": True,
        "remove_pauses": True,
    },
    "cinematic": {
        "label": "Cinematic Footage",
        "style": "cinematic_3d",
        "color_preset": "teal_orange",
        "zoom": "dynamic",
        "slow_mo": True,
        "preserve_voice": False,
        "captions": False,
        "remove_pauses": False,
    },
}


def detect_faces_and_composition(video_path: Path, sample_count: int = 8) -> dict[str, Any]:
    """Lightweight OpenCV face & subject-position sampling with safe fallback if CascadeClassifier is absent."""
    face_cascade = None
    try:
        cascade_cls = getattr(cv2, "CascadeClassifier", None)
        cv_data = getattr(cv2, "data", None)
        cascade_dir = getattr(cv_data, "haarcascades", "") if cv_data is not None else ""
        if cascade_cls and cascade_dir:
            cand = cascade_cls(cascade_dir + "haarcascade_frontalface_default.xml")
            if not cand.empty():
                face_cascade = cand
    except Exception:
        face_cascade = None
    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        return {"face_ratio": 0.0, "faces_detected": 0, "avg_saturation": 0.0}
    try:
        total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        if total <= 0:
            return {"face_ratio": 0.0, "faces_detected": 0, "avg_saturation": 0.0}
        step = max(1, total // sample_count)
        frames_with_face = 0
        sampled = 0
        sat_vals: list[float] = []
        for idx in range(0, total, step):
            if sampled >= sample_count:
                break
            cap.set(cv2.CAP_PROP_POS_FRAMES, idx)
            ok, fr = cap.read()
            if not ok or fr is None:
                continue
            sampled += 1
            hsv = cv2.cvtColor(fr, cv2.COLOR_BGR2HSV)
            sat_vals.append(float(np.mean(hsv[:, :, 1])))
            if face_cascade is not None and not face_cascade.empty():
                gray = cv2.cvtColor(fr, cv2.COLOR_BGR2GRAY)
                faces = face_cascade.detectMultiScale(gray, scaleFactor=1.2, minNeighbors=4, minSize=(36, 36))
                if len(faces) > 0:
                    frames_with_face += 1
        ratio = round(frames_with_face / max(1, sampled), 2)
        return {
            "face_ratio": ratio,
            "faces_detected": frames_with_face,
            "avg_saturation": round(float(np.mean(sat_vals)) if sat_vals else 0.0, 2),
        }
    finally:
        cap.release()


def classify_video_category(
    filename: str,
    media_info: dict[str, Any],
    analysis: dict[str, Any],
    visual_extra: dict[str, Any],
    transcript: dict[str, Any] | None = None,
    manual_override: str | None = None,
) -> tuple[str, float, str]:
    if manual_override and manual_override in CATEGORY_WORKFLOWS:
        return manual_override, 1.0, f"Manually selected category '{manual_override}'"

    name_l = re.sub(r"[_.-]+", " ", filename.lower())
    txt_l = str((transcript or {}).get("text") or "").lower()
    combined = f"{name_l} {txt_l}"

    keyword_map = [
        ("wedding", ("wedding", "shaadi", "bride", "groom", "baraat", "haldi", "mehndi")),
        ("birthday", ("birthday", "bday", "cake", "party", "anniversary")),
        ("podcast", ("podcast", "episode", "mic", "interview", "host")),
        ("gaming", ("gaming", "gameplay", "fps", "kill", "clutch", "valorant", "bgmi", "pubg")),
        ("product_ad", ("product", "ad", "promo", "offer", "discount", "buy", "brand", "launch")),
        ("educational", ("tutorial", "learn", "lesson", "class", "course", "explain", "how to", "step")),
        ("travel_vlog", ("travel", "trip", "vlog", "mountain", "beach", "tour", "journey")),
    ]
    for cat, kws in keyword_map:
        if any(re.search(r"\b" + re.escape(k) + r"\b", combined) for k in kws):
            return cat, 0.88, f"Detected '{cat}' from title/speech context"

    face_ratio = float(visual_extra.get("face_ratio") or 0.0)
    motion = float((analysis.get("frames") or {}).get("motion_score") or 0.0)
    speech_segs = len((transcript or {}).get("segments") or [])

    if face_ratio >= 0.4 or speech_segs >= 2:
        return "talking_head", 0.82, f"Face ratio={face_ratio}, speech segments={speech_segs} -> talking_head"
    if motion >= 22.0:
        return "cinematic", 0.80, f"High action motion ({motion}) with outdoor/scenic framing -> cinematic"
    if float((analysis.get("frames") or {}).get("avg_brightness") or 110.0) < 85.0:
        return "cinematic", 0.72, "Moody/low-light visual tone -> cinematic"
    return "travel_vlog", 0.65, "General dynamic visual footage -> travel_vlog"


def run_intelligent_director(
    filename: str,
    media_info: dict[str, Any],
    analysis: dict[str, Any],
    visual_extra: dict[str, Any],
    transcript: dict[str, Any] | None = None,
    category_override: str | None = None,
    intensity: EditingIntensity = "balanced",
) -> dict[str, Any]:
    """Intelligent Video Director Agent: produces explainable, confidence-scored editing decisions."""
    category, cat_conf, cat_reason = classify_video_category(
        filename, media_info, analysis, visual_extra, transcript, category_override
    )
    wf = CATEGORY_WORKFLOWS.get(category, CATEGORY_WORKFLOWS["cinematic"])

    dur = max(1.0, float(media_info.get("duration_sec") or 8.0))
    w = int(media_info.get("width") or 1080)
    h = int(media_info.get("height") or 1920)
    fps = float(media_info.get("fps") or 30.0)
    frames = analysis.get("frames") or {}
    scenes = analysis.get("scenes") or []
    motion = float(frames.get("motion_score") or 0.0)
    brightness = float(frames.get("avg_brightness") or 110.0)
    blur = float(frames.get("blur_score") or 0.0)

    # Intensity overrides
    effective_zoom = "none" if intensity == "minimal" else ("dynamic" if intensity == "dynamic" else wf["zoom"])
    effective_slow_mo = False if intensity == "minimal" else bool(wf["slow_mo"] or (intensity == "dynamic" and motion >= 15.0))
    color_preset = "warm" if brightness < 75.0 else wf["color_preset"]

    t1 = round(dur * 0.33, 2)
    t2 = round(dur * 0.72, 2)

    decisions: list[dict[str, Any]] = [
        {
            "operation_id": "op_color_1",
            "start": 0.0,
            "end": round(dur, 2),
            "operation_type": "color_grading",
            "parameters": {"preset": color_preset, "brightness_boost": brightness < 75.0},
            "intensity": intensity,
            "confidence": 0.90,
            "review_required": False,
            "reason": f"Selected '{color_preset}' color grade for {category} (avg brightness={brightness}).",
        },
        {
            "operation_id": "op_hook_zoom",
            "start": 0.0,
            "end": t1,
            "operation_type": "camera_zoom_in" if effective_zoom != "none" else "clean_cut",
            "parameters": {"zoom": effective_zoom, "speed": 1.0},
            "intensity": intensity,
            "confidence": 0.86,
            "review_required": False,
            "reason": "Opening hook segment uses clean 1.0x speed + gentle zoom-in to retain viewer attention.",
        },
        {
            "operation_id": "op_highlight_mid",
            "start": t1,
            "end": t2,
            "operation_type": "slow_motion_3d" if effective_slow_mo else "steady_focus",
            "parameters": {"speed": 0.55 if effective_slow_mo else 1.0, "cinematic_3d": effective_slow_mo},
            "intensity": intensity,
            "confidence": 0.84 if effective_slow_mo else 0.78,
            "review_required": False,
            "reason": (
                f"Applied 0.55x slow-motion + 3D parallax on peak segment (motion={motion})."
                if effective_slow_mo
                else "Preserved 1.0x natural speech speed so dialogue stays clear."
            ),
        },
        {
            "operation_id": "op_outro",
            "start": t2,
            "end": round(dur, 2),
            "operation_type": "zoom_out_fade",
            "parameters": {"speed": 1.0, "fade_out_sec": 0.45},
            "intensity": intensity,
            "confidence": 0.85,
            "review_required": False,
            "reason": "Closing segment pulls back with smooth fade-out ending.",
        },
    ]

    if wf["remove_pauses"] and (analysis.get("silences") or []):
        decisions.append({
            "operation_id": "op_silence_trim",
            "start": 0.0,
            "end": round(dur, 2),
            "operation_type": "silence_trim",
            "parameters": {"silences_found": len(analysis.get("silences") or [])},
            "intensity": intensity,
            "confidence": 0.68,
            "review_required": True,
            "reason": "Medium-confidence pause trimming queued for preview review (never cuts mid-speech blindly).",
        })

    timeline_steps = [
        {
            "range": f"0.0s → {t1}s",
            "speed": "1.0x (Normal)",
            "effect": f"{'Zoom-In (1.0x → 1.26x)' if effective_zoom != 'none' else 'Clean Frame'} — Opening Hook",
        },
        {
            "range": f"{t1}s → {t2}s",
            "speed": "0.55x (Slow-Motion)" if effective_slow_mo else "1.0x (Speech Clear)",
            "effect": "3D Camera Parallax + Color Grade" if effective_slow_mo else "Steady Dialogue Focus",
        },
        {
            "range": f"{t2}s → {round(dur, 2)}s",
            "speed": "1.0x (Normal)",
            "effect": "Zoom-Out + Fade-Out Ending",
        },
    ]

    recommended_prompt = (
        f"Edit this {wf['label']} with {color_preset.replace('_', ' ')} color grading, "
        + (f"0.55x slow motion from {t1}s to {t2}s, 3D zoom, " if effective_slow_mo else "clean natural pacing, ")
        + ("bold Hindi/Hinglish captions" if wf["captions"] else "clean visual focus without clutter")
    )

    return {
        "detected_category": category,
        "category_label": wf["label"],
        "category_confidence": cat_conf,
        "category_reason": cat_reason,
        "editing_intensity": intensity,
        "visual_extra": visual_extra,
        "video_assessment": (
            f"{round(dur, 2)}s ({w}x{h} @ {fps}fps), {len(scenes)} scene(s) · "
            f"Category: {wf['label']} ({int(cat_conf * 100)}%) · Motion={motion} · Brightness={brightness} · Sharpness={blur}"
        ),
        "recommended_style": wf["style"],
        "recommended_color_preset": color_preset,
        "color_grading_plan": f"{color_preset.replace('_', ' ').title()} Preset (Intensity: {intensity})",
        "audio_plan": (
            "Preserve clear original speech + optional subtle background music"
            if wf["preserve_voice"]
            else "Mute noisy background voice + use Reference Demo Song or Custom Song"
        ),
        "captions_plan": (
            "Whisper Auto-Captions (Hindi / Hinglish word-by-word highlight)"
            if wf["captions"]
            else "Captions optional (off by default for pure cinematic/wedding visuals)"
        ),
        "timeline_steps": timeline_steps,
        "decisions": decisions,
        "recommended_prompt": recommended_prompt,
        "reel_title": f"{wf['label']} ✨🎬 | AI Director Edit",
        "reel_caption": "Edited by JARVIS Intelligent Video Director ✨ Comment your favorite moment!",
        "hashtags": f"#{category.replace('_', '')} #cinematicreels #aiorderediting #reelsinstagram #trendingreels #viral",
    }
