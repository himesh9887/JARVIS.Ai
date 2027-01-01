from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any, Callable

import cv2
import numpy as np
from scenedetect import ContentDetector, detect

from config import resolve_ffmpeg_bin, run_cmd_checked


def probe_media(file_path: Path) -> dict[str, Any]:
    ffprobe = resolve_ffmpeg_bin("ffprobe")
    if not ffprobe:
        raise RuntimeError("ffprobe is not installed or not found on PATH")
    res = run_cmd_checked(
        [
            ffprobe,
            "-v",
            "quiet",
            "-print_format",
            "json",
            "-show_format",
            "-show_streams",
            str(file_path),
        ],
        timeout=30,
    )
    if res.returncode != 0 or not res.stdout.strip():
        raise RuntimeError(f"Invalid or corrupt media file: {res.stderr.strip() or 'ffprobe failed'}")

    data = json.loads(res.stdout)
    fmt = data.get("format", {})
    streams = data.get("streams", [])
    v_stream = next((s for s in streams if s.get("codec_type") == "video"), None)
    a_stream = next((s for s in streams if s.get("codec_type") == "audio"), None)

    duration = float(fmt.get("duration") or (v_stream or {}).get("duration") or (a_stream or {}).get("duration") or 0.0)
    width = int((v_stream or {}).get("width") or 0)
    height = int((v_stream or {}).get("height") or 0)
    fps_raw = str((v_stream or {}).get("r_frame_rate") or "30/1")
    fps = 30.0
    if "/" in fps_raw:
        num, den = fps_raw.split("/", 1)
        if float(den or 1) > 0:
            fps = round(float(num) / float(den), 2)
    else:
        try:
            fps = round(float(fps_raw), 2)
        except Exception:
            fps = 30.0

    size_bytes = int(fmt.get("size") or file_path.stat().st_size)
    return {
        "file_name": file_path.name,
        "file_size_bytes": size_bytes,
        "file_size_mb": round(size_bytes / (1024 * 1024), 2),
        "duration_sec": round(duration, 2),
        "width": width,
        "height": height,
        "resolution": f"{width}x{height}" if width and height else "audio_only",
        "fps": fps,
        "has_video": bool(v_stream),
        "has_audio": bool(a_stream),
        "video_codec": (v_stream or {}).get("codec_name") or "none",
        "audio_codec": (a_stream or {}).get("codec_name") or "none",
        "format_name": fmt.get("format_name") or "",
    }


def extract_thumbnail(video_path: Path, out_path: Path, time_sec: float = 0.5) -> str | None:
    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        return None
    try:
        fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
        total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        target_frame = min(max(0, int(time_sec * fps)), max(0, total_frames - 1))
        cap.set(cv2.CAP_PROP_POS_FRAMES, target_frame)
        ok, frame = cap.read()
        if not ok or frame is None:
            cap.set(cv2.CAP_PROP_POS_FRAMES, 0)
            ok, frame = cap.read()
        if ok and frame is not None:
            cv2.imwrite(str(out_path), frame)
            return str(out_path)
    finally:
        cap.release()
    return None


def analyze_frames_opencv(video_path: Path, sample_count: int = 12) -> dict[str, Any]:
    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        return {"avg_brightness": 0.0, "blur_score": 0.0, "motion_score": 0.0, "frames_sampled": 0}
    try:
        total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        if total <= 0:
            return {"avg_brightness": 0.0, "blur_score": 0.0, "motion_score": 0.0, "frames_sampled": 0}
        step = max(1, total // sample_count)
        brightness_vals: list[float] = []
        blur_vals: list[float] = []
        motion_vals: list[float] = []
        prev_gray = None
        for idx in range(0, total, step):
            if len(brightness_vals) >= sample_count:
                break
            cap.set(cv2.CAP_PROP_POS_FRAMES, idx)
            ok, frame = cap.read()
            if not ok or frame is None:
                continue
            gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
            brightness_vals.append(float(np.mean(gray)))
            blur_vals.append(float(cv2.Laplacian(gray, cv2.CV_64F).var()))
            if prev_gray is not None and prev_gray.shape == gray.shape:
                diff = cv2.absdiff(prev_gray, gray)
                motion_vals.append(float(np.mean(diff)))
            prev_gray = gray

        return {
            "avg_brightness": round(float(np.mean(brightness_vals)) if brightness_vals else 0.0, 2),
            "blur_score": round(float(np.mean(blur_vals)) if blur_vals else 0.0, 2),
            "motion_score": round(float(np.mean(motion_vals)) if motion_vals else 0.0, 2),
            "frames_sampled": len(brightness_vals),
            "needs_brightness_boost": bool(brightness_vals and float(np.mean(brightness_vals)) < 75.0),
        }
    finally:
        cap.release()


def detect_scenes(video_path: Path, thumbnails_dir: Path, duration_sec: float) -> list[dict[str, Any]]:
    scenes_out: list[dict[str, Any]] = []
    try:
        scene_list = detect(str(video_path), ContentDetector(threshold=27.0))
        for i, (start, end) in enumerate(scene_list):
            s_sec = round(start.get_seconds(), 2)
            e_sec = round(end.get_seconds(), 2)
            if e_sec - s_sec < 0.25:
                continue
            thumb_file = thumbnails_dir / f"scene_{i+1}.jpg"
            mid = s_sec + (e_sec - s_sec) * 0.25
            thumb = extract_thumbnail(video_path, thumb_file, mid)
            scenes_out.append({
                "index": i + 1,
                "start": s_sec,
                "end": e_sec,
                "duration": round(e_sec - s_sec, 2),
                "thumbnail": thumb_file.name if thumb else None,
            })
    except Exception:
        scenes_out = []

    if not scenes_out and duration_sec > 0:
        thumb_file = thumbnails_dir / "scene_1.jpg"
        thumb = extract_thumbnail(video_path, thumb_file, min(0.5, duration_sec * 0.2))
        scenes_out.append({
            "index": 1,
            "start": 0.0,
            "end": round(duration_sec, 2),
            "duration": round(duration_sec, 2),
            "thumbnail": thumb_file.name if thumb else None,
        })
    return scenes_out


def detect_silences(media_path: Path, noise_db: str = "-35dB", min_silence_dur: float = 0.8) -> list[dict[str, float]]:
    ffmpeg = resolve_ffmpeg_bin("ffmpeg")
    if not ffmpeg:
        return []
    res = run_cmd_checked(
        [
            ffmpeg,
            "-i",
            str(media_path),
            "-af",
            f"silencedetect=noise={noise_db}:d={min_silence_dur}",
            "-f",
            "null",
            "-",
        ],
        timeout=120,
    )
    stderr = res.stderr or ""
    starts = [float(x) for x in re.findall(r"silence_start:\s*([0-9.]+)", stderr)]
    ends = [float(x) for x in re.findall(r"silence_end:\s*([0-9.]+)", stderr)]
    silences: list[dict[str, float]] = []
    for idx, st in enumerate(starts):
        en = ends[idx] if idx < len(ends) else st + min_silence_dur
        if en > st:
            silences.append({"start": round(st, 2), "end": round(en, 2), "duration": round(en - st, 2)})
    return silences


def _fmt_srt_time(seconds: float) -> str:
    ms = max(0, int(round(seconds * 1000)))
    h = ms // 3600000
    ms %= 3600000
    m = ms // 60000
    ms %= 60000
    s = ms // 1000
    ms %= 1000
    return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"


def _fmt_vtt_time(seconds: float) -> str:
    return _fmt_srt_time(seconds).replace(",", ".")


def write_subtitle_files(segments: list[dict[str, Any]], srt_path: Path, vtt_path: Path) -> None:
    srt_lines: list[str] = []
    vtt_lines: list[str] = ["WEBVTT", ""]
    for idx, seg in enumerate(segments, 1):
        text = str(seg.get("text") or "").strip()
        if not text:
            continue
        start = float(seg.get("start") or 0.0)
        end = max(start + 0.2, float(seg.get("end") or start + 1.0))
        srt_lines.append(f"{idx}\n{_fmt_srt_time(start)} --> {_fmt_srt_time(end)}\n{text}\n")
        vtt_lines.append(f"{_fmt_vtt_time(start)} --> {_fmt_vtt_time(end)}\n{text}\n")
    srt_path.write_text("\n".join(srt_lines), encoding="utf-8")
    vtt_path.write_text("\n".join(vtt_lines), encoding="utf-8")


_WHISPER_CACHE: dict[str, Any] = {}


def transcribe_local_whisper(
    media_path: Path,
    audio_dir: Path,
    transcripts_dir: Path,
    language: str | None = None,
    model_name: str = "tiny",
    on_log: Callable[[str], None] | None = None,
) -> dict[str, Any]:
    ffmpeg = resolve_ffmpeg_bin("ffmpeg")
    wav_path = audio_dir / "extracted_speech.wav"
    if ffmpeg:
        if on_log:
            on_log("Extracting mono 16kHz audio for local Whisper transcription...")
        run_cmd_checked(
            [
                ffmpeg,
                "-y",
                "-i",
                str(media_path),
                "-vn",
                "-acodec",
                "pcm_s16le",
                "-ar",
                "16000",
                "-ac",
                "1",
                str(wav_path),
            ],
            timeout=120,
        )

    target_audio = wav_path if wav_path.exists() and wav_path.stat().st_size > 1000 else media_path
    try:
        import whisper  # type: ignore

        model = _WHISPER_CACHE.get(model_name)
        if model is None:
            if on_log:
                on_log(f"Loading local Whisper model '{model_name}' (cached for fast future runs)...")
            model = whisper.load_model(model_name)
            _WHISPER_CACHE[model_name] = model
        kwargs: dict[str, Any] = {"fp16": False}
        if language and language in ("hi", "en"):
            kwargs["language"] = language
        result = model.transcribe(str(target_audio), **kwargs)
        segments = []
        for i, seg in enumerate(result.get("segments") or []):
            txt = str(seg.get("text", "")).strip()
            no_speech = float(seg.get("no_speech_prob", 0.0) or 0.0)
            avg_lp = float(seg.get("avg_logprob", 0.0) or 0.0)
            # Filter out Whisper hallucinations on music/outdoor noise (e.g. random CJK or low-confidence text)
            if not txt or no_speech > 0.65 or avg_lp < -1.15:
                continue
            if re.search(r"[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]", txt):
                continue
            segments.append({
                "id": len(segments) + 1,
                "start": round(float(seg.get("start", 0.0)), 2),
                "end": round(float(seg.get("end", 0.0)), 2),
                "text": txt,
            })
        srt_path = transcripts_dir / "captions.srt"
        vtt_path = transcripts_dir / "captions.vtt"
        write_subtitle_files(segments, srt_path, vtt_path)
        transcript_json = {
            "language": result.get("language") or language or "auto",
            "text": str(result.get("text") or "").strip(),
            "segments": segments,
            "srt_file": srt_path.name,
            "vtt_file": vtt_path.name,
            "model": model_name,
        }
        (transcripts_dir / "transcript.json").write_text(
            json.dumps(transcript_json, indent=2, ensure_ascii=False), encoding="utf-8"
        )
        return transcript_json
    except Exception as exc:
        if on_log:
            on_log(f"Whisper skipped/unavailable: {exc}")
        return {
            "language": language or "unknown",
            "text": "",
            "segments": [],
            "error": str(exc),
        }


def analyze_reference_demo(ref_path: Path, thumbnails_dir: Path, assets_dir: Path | None = None) -> dict[str, Any]:
    """Analyze a user-provided reference/demo reel to extract pacing, motion, color grading, and song/audio."""
    info = probe_media(ref_path)
    dur = max(0.5, float(info.get("duration_sec") or 5.0))
    frames = analyze_frames_opencv(ref_path, sample_count=16) if info.get("has_video") else {}
    scenes = detect_scenes(ref_path, thumbnails_dir, dur) if info.get("has_video") else []
    silences = detect_silences(ref_path) if info.get("has_audio") else []

    w = int(info.get("width") or 1080)
    h = int(info.get("height") or 1920)
    if h > w * 1.15:
        aspect_ratio = "9:16"
        project_type = "instagram_reel"
    elif w > h * 1.15:
        aspect_ratio = "16:9"
        project_type = "youtube_landscape"
    else:
        aspect_ratio = "1:1"
        project_type = "square_social"

    scene_count = max(1, len(scenes))
    avg_cut_sec = round(dur / scene_count, 2)
    motion = float(frames.get("motion_score") or 0.0)
    brightness = float(frames.get("avg_brightness") or 110.0)

    # Analyze color mood from reference frames (warm vs cool vs vivid)
    warm_shift = 0.04
    cool_shift = -0.02
    sat_est = 1.24
    contrast_est = 1.18
    cap = cv2.VideoCapture(str(ref_path))
    if cap.isOpened():
        try:
            total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
            b_vals, g_vals, r_vals, s_vals = [], [], [], []
            for idx in range(0, max(1, total), max(1, total // 8)):
                cap.set(cv2.CAP_PROP_POS_FRAMES, idx)
                ok, fr = cap.read()
                if not ok or fr is None:
                    continue
                b_vals.append(float(np.mean(fr[:, :, 0])))
                g_vals.append(float(np.mean(fr[:, :, 1])))
                r_vals.append(float(np.mean(fr[:, :, 2])))
                hsv = cv2.cvtColor(fr, cv2.COLOR_BGR2HSV)
                s_vals.append(float(np.mean(hsv[:, :, 1])))
            if r_vals and b_vals:
                r_mean, b_mean = float(np.mean(r_vals)), float(np.mean(b_vals))
                if r_mean > b_mean + 10:
                    warm_shift, cool_shift = 0.08, -0.05
                elif b_mean > r_mean + 10:
                    warm_shift, cool_shift = -0.05, 0.08
                if s_vals and float(np.mean(s_vals)) > 90:
                    sat_est = 1.30
        finally:
            cap.release()

    zoom = "dynamic" if motion >= 10.0 or avg_cut_sec <= 4.0 else ("subtle" if motion >= 3.0 else "none")
    transitions = "smooth" if scene_count >= 2 else "fade"
    cinematic_3d = True

    # Extract reference audio/song so it can be mixed into the edited reel
    extracted_audio = None
    mean_vol_db = -18.0
    ffmpeg = resolve_ffmpeg_bin("ffmpeg")
    if ffmpeg and info.get("has_audio"):
        v_res = run_cmd_checked(
            [ffmpeg, "-i", str(ref_path), "-af", "volumedetect", "-f", "null", "-"],
            timeout=60,
        )
        m = re.search(r"mean_volume:\s*([-\d.]+)\s*dB", v_res.stderr or "")
        if m:
            try:
                mean_vol_db = float(m.group(1))
            except Exception:
                pass
        if assets_dir is not None:
            song_out = assets_dir / "ref_song.wav"
            a_res = run_cmd_checked(
                [ffmpeg, "-y", "-i", str(ref_path), "-vn", "-acodec", "pcm_s16le", "-ar", "44100", "-ac", "2", str(song_out)],
                timeout=90,
            )
            if a_res.returncode == 0 and song_out.exists() and song_out.stat().st_size > 1000:
                extracted_audio = song_out.name

    return {
        "file_name": ref_path.name,
        "duration_sec": round(dur, 2),
        "aspect_ratio": aspect_ratio,
        "project_type": project_type,
        "scene_count": scene_count,
        "avg_cut_sec": avg_cut_sec,
        "motion_score": motion,
        "avg_brightness": brightness,
        "mean_volume_db": mean_vol_db,
        "has_audio": bool(info.get("has_audio")),
        "extracted_audio": extracted_audio,
        "silences_count": len(silences),
        "detected_style": {
            "zoom": zoom,
            "transitions": transitions,
            "cinematic_3d": cinematic_3d,
            "realistic_enhance": True,
            "vignette": True,
            "contrast": contrast_est,
            "saturation": sat_est,
            "rs": warm_shift,
            "bs": cool_shift,
            "cut_pace_sec": max(1.8, min(3.5, avg_cut_sec)),
        },
        "summary": (
            f"Reference '{ref_path.name}': {aspect_ratio}, {round(dur, 1)}s, {scene_count} scene(s) "
            f"(~{avg_cut_sec}s pace), motion={motion}, zoom={zoom}, 3D/Color=ON"
            + (f", Song Extracted ({extracted_audio})" if extracted_audio else "")
        ),
    }

