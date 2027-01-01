from __future__ import annotations

import shutil
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any, Callable

from config import resolve_ffmpeg_bin, run_cmd_checked
from editing_plan import EditingPlan
from media_analyzer import probe_media, write_subtitle_files


def _remap_captions_for_clips(
    segments: list[dict[str, Any]],
    clips: list[Any],
) -> list[dict[str, Any]]:
    """Keep subtitles tightly synchronized after clip trimming/rearrangement."""
    remapped: list[dict[str, Any]] = []
    out_offset = 0.0
    for clip in clips:
        c_start = float(clip.start)
        c_end = float(clip.end)
        speed = float(clip.speed or 1.0)
        for seg in segments:
            s_st = float(seg.get("start") or 0.0)
            s_en = float(seg.get("end") or 0.0)
            ov_st = max(c_start, s_st)
            ov_en = min(c_end, s_en)
            if ov_en - ov_st >= 0.15:
                rel_st = out_offset + (ov_st - c_start) / speed
                rel_en = out_offset + (ov_en - c_start) / speed
                remapped.append({
                    "start": round(rel_st, 2),
                    "end": round(max(rel_st + 0.2, rel_en), 2),
                    "text": str(seg.get("text") or "").strip(),
                })
        out_offset += (c_end - c_start) / speed
    return remapped


def _fmt_ass_time(seconds: float) -> str:
    cs = max(0, int(round(seconds * 100)))
    h = cs // 360000
    cs %= 360000
    m = cs // 6000
    cs %= 6000
    s = cs // 100
    cs %= 100
    return f"{h}:{m:02d}:{s:02d}.{cs:02d}"


def _write_ass_word_highlight(segments: list[dict[str, Any]], ass_path: Path, plan: EditingPlan, out_w: int, out_h: int) -> None:
    """Generate ASS subtitle file with word-by-word karaoke highlight & reference caption styling."""
    align = 2 if plan.captions.position == "bottom" else (5 if plan.captions.position == "center" else 8)
    margin_v = 90 if plan.captions.position == "bottom" else 40
    fs = max(18, int(plan.captions.font_size * (out_h / 1280.0)))
    header = (
        "[Script Info]\nScriptType: v4.00+\n"
        f"PlayResX: {out_w}\nPlayResY: {out_h}\nWrapStyle: 2\n\n"
        "[V4+ Styles]\n"
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n"
        f"Style: Default,{plan.captions.font_name},{fs},&H0000FFFF,&H00FFFFFF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,3,2,1,{align},30,30,{margin_v},1\n\n"
        "[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n"
    )
    lines = [header]
    for seg in segments:
        st = float(seg.get("start") or 0.0)
        en = max(st + 0.3, float(seg.get("end") or st + 1.0))
        words = str(seg.get("text") or "").strip().split()
        if not words:
            continue
        dur_cs = max(10, int(round((en - st) * 100)))
        per_w = max(5, dur_cs // len(words))
        k_text = " ".join(f"{{\\kf{per_w}}}{w}" for w in words)
        lines.append(f"Dialogue: 0,{_fmt_ass_time(st)},{_fmt_ass_time(en)},Default,,0,0,0,,{k_text}\n")
    ass_path.write_text("".join(lines), encoding="utf-8")


def _escape_ffmpeg_filter_path(path: Path) -> str:
    # FFmpeg filtergraph requires forward slashes and escaped ':' on Windows
    s = str(path.resolve()).replace("\\", "/")
    if len(s) >= 2 and s[1] == ":":
        s = s[0] + "\\:" + s[2:]
    return s.replace("'", "\\'")


def _escape_drawtext(text: str) -> str:
    return (
        text.replace("\\", "\\\\")
        .replace(":", "\\:")
        .replace("'", "")
        .replace('"', "")
        .strip()[:80]
    )


def _select_video_encoder(ffmpeg: str, cuda_available: bool, codec: str = "h264") -> str:
    try:
        res = run_cmd_checked([ffmpeg, "-hide_banner", "-encoders"], timeout=10)
        txt = res.stdout or ""
        if codec == "h265":
            if cuda_available and "hevc_nvenc" in txt:
                return "hevc_nvenc"
            if "libx265" in txt:
                return "libx265"
        if cuda_available and "h264_nvenc" in txt:
            return "h264_nvenc"
        if "h264_qsv" in txt:
            # Keep libx264 as guaranteed CPU fallback unless NVENC is verified
            pass
    except Exception:
        pass
    return "libx264"


def render_video_plan(
    source_path: Path,
    media_info: dict[str, Any],
    plan: EditingPlan,
    transcript_segments: list[dict[str, Any]],
    work_dir: Path,
    output_path: Path,
    is_preview: bool = True,
    cuda_available: bool = False,
    bg_audio_path: Path | None = None,
    fast_demo: bool = False,
    assets_dir: Path | None = None,
    on_log: Callable[[str], None] | None = None,
) -> dict[str, Any]:
    ffmpeg = resolve_ffmpeg_bin("ffmpeg")
    if not ffmpeg:
        raise RuntimeError("FFmpeg is not installed or unavailable on PATH")
    if not source_path.exists():
        raise FileNotFoundError(f"Source media not found: {source_path}")

    has_video = bool(media_info.get("has_video"))
    has_audio = bool(media_info.get("has_audio"))
    if not has_video:
        raise RuntimeError("Source file has no video stream to render")

    temp_dir = work_dir / (f"tmp_demo_{output_path.stem}" if fast_demo else ("tmp_preview" if is_preview else "tmp_export"))
    if temp_dir.exists():
        shutil.rmtree(temp_dir, ignore_errors=True)
    temp_dir.mkdir(parents=True, exist_ok=True)

    try:
        # Target dimensions (fast_demo: 360x640; preview: 480x854 for 3x faster CPU render; export: full resolution)
        w_str, h_str = plan.target_resolution.split("x", 1)
        out_w, out_h = int(w_str), int(h_str)
        max_dim = 640 if fast_demo else (854 if is_preview else 4096)
        if (is_preview or fast_demo) and max(out_w, out_h) > max_dim:
            scale_factor = float(max_dim) / max(out_w, out_h)
            out_w = max(2, int(round(out_w * scale_factor)) // 2 * 2)
            out_h = max(2, int(round(out_h * scale_factor)) // 2 * 2)

        encoder = _select_video_encoder(ffmpeg, cuda_available, "h264" if (is_preview or fast_demo) else plan.export.video_codec)
        preset = "ultrafast" if (is_preview or fast_demo) else ("fast" if encoder in ("libx264", "libx265") else "p4")
        crf = "28" if fast_demo else ("26" if is_preview else "20")

        # Step 1: Trim & process individual clips in parallel for maximum CPU speed
        def _render_clip(idx_clip: tuple[int, Any]) -> Path:
            idx, clip = idx_clip
            c_out = temp_dir / f"clip_{idx}.mp4"
            dur = max(0.25, round(clip.end - clip.start, 2))
            vf_parts: list[str] = [
                f"scale={out_w}:{out_h}:force_original_aspect_ratio=decrease",
                f"pad={out_w}:{out_h}:(ow-iw)/2:(oh-ih)/2:black",
                "setsar=1",
            ]

            # Fast multi-threaded Zoom-In / Zoom-Out / 3D Parallax (10x faster than single-threaded zoompan)
            if fast_demo:
                if getattr(plan.effects, "cinematic_3d", False) or plan.effects.zoom in ("subtle", "dynamic", "zoom_in", "zoom_out", "punch_zoom", "pan_left", "pan_right"):
                    vf_parts.append(
                        f"scale=iw*1.14:ih*1.14,crop={out_w}:{out_h}:(iw-{out_w})/2+sin(t*1.6)*12:(ih-{out_h})/2+cos(t*1.2)*8"
                    )
            elif getattr(plan.effects, "cinematic_3d", False) or plan.effects.zoom in ("subtle", "dynamic", "zoom_in", "zoom_out", "punch_zoom", "pan_left", "pan_right"):
                mode = (idx - 1) % 3
                zoom_dur = max(1.2, min(dur, 3.0))
                if mode == 0:
                    vf_parts.append(
                        f"scale=w='trunc(iw*(1+0.20*min(t/{zoom_dur},1))/2)*2':h='trunc(ih*(1+0.20*min(t/{zoom_dur},1))/2)*2':eval=frame,crop={out_w}:{out_h}:(iw-{out_w})/2:(ih-{out_h})/2"
                    )
                elif mode == 1:
                    vf_parts.append(
                        f"scale=w='trunc(iw*(1+0.20*max(0,1-t/{zoom_dur}))/2)*2':h='trunc(ih*(1+0.20*max(0,1-t/{zoom_dur}))/2)*2':eval=frame,crop={out_w}:{out_h}:(iw-{out_w})/2:(ih-{out_h})/2"
                    )
                else:
                    vf_parts.append(
                        f"scale=iw*1.16:ih*1.16,crop={out_w}:{out_h}:(iw-{out_w})/2+sin(t*2.0)*14:(ih-{out_h})/2+cos(t*1.5)*10"
                    )

            # Apply Slow-Motion / Speed Ramp AFTER zoompan so PTS timestamps are never reset!
            if clip.speed != 1.0:
                vf_parts.append(f"setpts={round(1.0 / clip.speed, 4)}*PTS")

            if not is_preview and not fast_demo and getattr(plan.effects, "realistic_enhance", False):
                vf_parts.append("unsharp=5:5:1.0:5:5:0.0")
            if not is_preview and getattr(plan.effects, "motion_blur", False) and idx % 2 == 0:
                vf_parts.append("tmix=frames=2:weights='1 1'")
            if not is_preview and not fast_demo and getattr(plan.effects, "film_grain", False):
                vf_parts.append("noise=alls=7:allf=t+u")
            if getattr(plan.effects, "soft_focus", False):
                vf_parts.append("gblur=sigma=0.8")
            if getattr(plan.effects, "vignette", False):
                vf_parts.append("vignette=PI/4.5")

            gamma = getattr(plan.color, "gamma", 0.96)
            rs = getattr(plan.color, "rs", 0.04)
            bs = getattr(plan.color, "bs", -0.02)
            vf_parts.append(
                f"eq=brightness={plan.color.brightness}:contrast={plan.color.contrast}:saturation={plan.color.saturation}:gamma={gamma}"
            )
            if abs(rs) > 0.005 or abs(bs) > 0.005:
                vf_parts.append(f"colorbalance=rs={rs}:bs={bs}")
            if len(plan.clips) > 1 and plan.effects.transitions in ("smooth", "fade", "flash") and idx > 1:
                vf_parts.append("fade=t=in:st=0:d=0.16:color=white")

            cmd = [
                ffmpeg, "-y", "-ss", str(clip.start), "-t", str(dur), "-i", str(source_path),
                "-vf", ",".join(vf_parts),
                "-r", str(24 if (fast_demo or is_preview) else plan.export.fps),
                "-c:v", encoder, "-preset", preset, "-pix_fmt", "yuv420p",
            ]
            if encoder in ("libx264", "libx265"):
                cmd.extend(["-crf", crf, "-threads", "0"])

            keep_src_audio = has_audio and bool(plan.audio.preserve_original_voice)
            if keep_src_audio:
                af_parts: list[str] = []
                if clip.speed != 1.0:
                    af_parts.append(f"atempo={clip.speed}")
                if plan.audio.voice_volume != 1.0:
                    af_parts.append(f"volume={plan.audio.voice_volume}")
                if not is_preview and plan.audio.normalize_audio:
                    af_parts.append("loudnorm=I=-16:TP=-1.5:LRA=11")
                if af_parts:
                    cmd.extend(["-af", ",".join(af_parts)])
                cmd.extend(["-c:a", "aac", "-b:a", "160k", "-ar", "48000", "-ac", "2"])
            else:
                cmd.append("-an")

            cmd.append(str(c_out))
            res = run_cmd_checked(cmd, timeout=300)
            if res.returncode != 0 or not c_out.exists():
                raise RuntimeError(f"FFmpeg clip trim failed: {res.stderr[-400:]}")
            return c_out

        if on_log:
            on_log(f"FFmpeg processing {len(plan.clips)} clip(s) in parallel...")
        with ThreadPoolExecutor(max_workers=min(4, max(1, len(plan.clips)))) as pool:
            clip_files = list(pool.map(_render_clip, list(enumerate(plan.clips, 1))))

        # Step 2: Concatenate clips
        joined_path = temp_dir / "joined.mp4"
        if len(clip_files) == 1:
            shutil.copy2(clip_files[0], joined_path)
        else:
            concat_txt = temp_dir / "concat.txt"
            concat_txt.write_text(
                "\n".join(f"file '{str(p.resolve()).replace(chr(92), '/')}'" for p in clip_files),
                encoding="utf-8",
            )
            if on_log:
                on_log(f"Merging {len(clip_files)} clips with FFmpeg concat...")
            res = run_cmd_checked(
                [ffmpeg, "-y", "-f", "concat", "-safe", "0", "-i", str(concat_txt), "-c", "copy", str(joined_path)],
                timeout=300,
            )
            if res.returncode != 0 or not joined_path.exists():
                raise RuntimeError(f"FFmpeg concat failed: {res.stderr[-400:]}")

        # Step 3: Apply Fades, Text Overlays, and Synchronized Burned Captions
        joined_probe = probe_media(joined_path)
        total_dur = max(0.5, float(joined_probe.get("duration_sec") or 1.0))

        post_vf: list[str] = []
        if plan.effects.transitions in ("smooth", "fade"):
            fi = min(plan.effects.fade_in_sec, total_dur * 0.25)
            fo = min(plan.effects.fade_out_sec, total_dur * 0.25)
            if fi > 0.05:
                post_vf.append(f"fade=t=in:st=0:d={round(fi, 2)}")
            if fo > 0.05:
                post_vf.append(f"fade=t=out:st={round(max(0.0, total_dur - fo), 2)}:d={round(fo, 2)}")

        for ov in plan.text_overlays:
            txt = _escape_drawtext(ov.text)
            if not txt:
                continue
            y_expr = "h*0.12" if ov.position == "top" else ("h*0.48" if ov.position == "center" else "h*0.82")
            post_vf.append(
                f"drawtext=text='{txt}':fontcolor=white:fontsize=38:box=1:boxcolor=black@0.55:boxborderw=10:x=(w-text_w)/2:y={y_expr}:enable='between(t,{ov.start},{ov.end})'"
            )

        remapped_srt = temp_dir / "synced.srt"
        remapped_vtt = temp_dir / "synced.vtt"
        remapped_ass = temp_dir / "synced.ass"
        if plan.captions.enabled and transcript_segments:
            synced_segs = _remap_captions_for_clips(transcript_segments, plan.clips)
            if synced_segs:
                write_subtitle_files(synced_segs, remapped_srt, remapped_vtt)
                _write_ass_word_highlight(synced_segs, remapped_ass, plan, out_w, out_h)
                post_vf.append(f"ass='{_escape_ffmpeg_filter_path(remapped_ass)}'")

        final_cmd = [ffmpeg, "-y", "-i", str(joined_path)]
        keep_src_audio = has_audio and bool(plan.audio.preserve_original_voice)
        has_bg_song = bool(plan.audio.background_music and bg_audio_path and bg_audio_path.exists())
        bg_input_idx = None
        next_in_idx = 1
        if has_bg_song:
            final_cmd.extend(["-stream_loop", "-1", "-t", str(total_dur), "-i", str(bg_audio_path)])
            bg_input_idx = next_in_idx
            next_in_idx += 1

        # Optional B-Roll / Image Overlay (PiP)
        active_broll: list[tuple[int, Any]] = []
        if not fast_demo and assets_dir and getattr(plan, "broll_overlays", None):
            for ov in plan.broll_overlays[:2]:
                ov_path = assets_dir / Path(ov.file).name
                if ov_path.exists():
                    is_img = ov_path.suffix.lower() in (".png", ".jpg", ".jpeg", ".webp")
                    if is_img:
                        final_cmd.extend(["-loop", "1", "-t", str(total_dur), "-i", str(ov_path)])
                    else:
                        final_cmd.extend(["-stream_loop", "-1", "-t", str(total_dur), "-i", str(ov_path)])
                    active_broll.append((next_in_idx, ov))
                    next_in_idx += 1

        if has_bg_song or active_broll:
            m_vol = max(0.1, min(1.5, float(plan.audio.music_volume or 0.85)))
            fc_parts: list[str] = []
            cur_v = "0:v"
            if post_vf:
                fc_parts.append(f"[0:v]{','.join(post_vf)}[vbase]")
                cur_v = "[vbase]"
            for b_i, (inp_idx, ov) in enumerate(active_broll):
                pip_w = max(64, int(out_w * (ov.scale_pct / 100.0)) // 2 * 2)
                fc_parts.append(f"[{inp_idx}:v]scale={pip_w}:-2,format=yuva420p,colorchannelmixer=aa={ov.opacity}[ov{b_i}]")
                nxt_v = f"[vov{b_i}]"
                fc_parts.append(f"{cur_v}[ov{b_i}]overlay=W-w-24:24:enable='between(t,{ov.start},{ov.end})'{nxt_v}")
                cur_v = nxt_v
            if cur_v != "0:v":
                fc_parts[-1] = fc_parts[-1].rsplit(cur_v, 1)[0] + "[vout]"

            if has_bg_song and bg_input_idx is not None:
                if keep_src_audio:
                    fc_parts.append(f"[0:a]volume=0.75[va];[{bg_input_idx}:a]volume={m_vol}[ma];[va][ma]amix=inputs=2:duration=first:dropout_transition=2[aout]")
                else:
                    fc_parts.append(f"[{bg_input_idx}:a]volume={m_vol}[aout]")
            if fc_parts:
                final_cmd.extend(["-filter_complex", ";".join(fc_parts)])
            final_cmd.extend(["-map", "[vout]" if cur_v != "0:v" else "0:v"])
            if cur_v != "0:v":
                final_cmd.extend(["-c:v", encoder, "-preset", preset, "-pix_fmt", "yuv420p"])
                if encoder in ("libx264", "libx265"):
                    final_cmd.extend(["-crf", crf, "-threads", "0"])
                if not is_preview:
                    final_cmd.extend(["-b:v", f"{plan.export.bitrate_kbps}k"])
            else:
                final_cmd.extend(["-c:v", "copy"])
            if has_bg_song:
                final_cmd.extend(["-map", "[aout]", "-c:a", "aac", "-b:a", "192k"])
            elif keep_src_audio:
                final_cmd.extend(["-map", "0:a?", "-c:a", "aac", "-b:a", "192k"])
            else:
                final_cmd.append("-an")
        else:
            if post_vf:
                final_cmd.extend(["-vf", ",".join(post_vf), "-c:v", encoder, "-preset", preset, "-pix_fmt", "yuv420p"])
                if encoder in ("libx264", "libx265"):
                    final_cmd.extend(["-crf", crf, "-threads", "0"])
                if not is_preview:
                    final_cmd.extend(["-b:v", f"{plan.export.bitrate_kbps}k"])
            else:
                final_cmd.extend(["-c:v", "copy"])

            if keep_src_audio:
                final_cmd.extend(["-c:a", "aac", "-b:a", "192k"])
            else:
                final_cmd.append("-an")
        final_cmd.extend(["-movflags", "+faststart", str(output_path)])

        if on_log:
            on_log(f"Rendering {'preview' if is_preview else 'final export'} with {encoder}...")
        res = run_cmd_checked(final_cmd, timeout=600)
        if res.returncode != 0 or not output_path.exists() or output_path.stat().st_size < 1000:
            raise RuntimeError(f"FFmpeg final render failed: {res.stderr[-500:]}")

        # Verify output strictly via FFprobe
        verified = probe_media(output_path)
        verified["encoder_used"] = encoder
        verified["output_path"] = str(output_path)
        return verified
    finally:
        shutil.rmtree(temp_dir, ignore_errors=True)
