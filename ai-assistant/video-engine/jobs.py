from __future__ import annotations

import json
import threading
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from config import (
    detect_hardware,
    ensure_project_subdirs,
    ensure_projects_root,
    load_preferences,
    safe_project_dir,
)
from editing_plan import (
    EditingPlan,
    apply_feedback_to_plan,
    generate_editing_plan,
    save_plan_version,
)
from media_analyzer import (
    analyze_frames_opencv,
    detect_scenes,
    detect_silences,
    extract_thumbnail,
    probe_media,
    transcribe_local_whisper,
    write_subtitle_files,
)
from reference_agents import (
    build_4_edit_concepts,
    run_quality_verification_agent,
    run_reference_analysis_agent,
    run_source_analysis_agent,
    synthesize_royalty_free_track,
)
from video_director import detect_faces_and_composition, run_intelligent_director
from renderer import render_video_plan

IN_FLIGHT_STATES = {"validating", "analysing", "planning", "processing", "rendering_preview", "revising", "exporting"}


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


class JobManager:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._executor = ThreadPoolExecutor(max_workers=2)
        self._jobs: dict[str, dict[str, Any]] = {}
        self._cancelled_jobs: set[str] = set()
        self._recover_on_boot()

    def _project_json_path(self, project_id: str) -> Path:
        return safe_project_dir(project_id) / "project.json"

    def load_project(self, project_id: str) -> dict[str, Any]:
        p = self._project_json_path(project_id)
        if not p.exists():
            raise FileNotFoundError(f"Project '{project_id}' not found")
        return json.loads(p.read_text(encoding="utf-8"))

    def save_project(self, project_id: str, data: dict[str, Any]) -> None:
        data["updated_at"] = _now_iso()
        p = self._project_json_path(project_id)
        p.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")

    def list_projects(self) -> list[dict[str, Any]]:
        root = ensure_projects_root()
        items: list[dict[str, Any]] = []
        for d in root.iterdir():
            if not d.is_dir():
                continue
            pj = d / "project.json"
            if pj.exists():
                try:
                    items.append(json.loads(pj.read_text(encoding="utf-8")))
                except Exception:
                    pass
        items.sort(key=lambda x: x.get("updated_at", ""), reverse=True)
        return items

    def _recover_on_boot(self) -> None:
        for proj in self.list_projects():
            pid = proj.get("project_id")
            if not pid:
                continue
            changed = False
            if proj.get("status") in IN_FLIGHT_STATES:
                proj["status"] = "failed"
                proj["last_error"] = "Interrupted by local video service restart — previous metadata preserved; you can retry."
                changed = True
            for j in proj.get("jobs", []):
                if j.get("status") in IN_FLIGHT_STATES:
                    j["status"] = "failed"
                    j["error"] = "Interrupted by service restart"
                    changed = True
                self._jobs[j["job_id"]] = j
            if changed:
                self.save_project(pid, proj)

    def _append_log(self, project_id: str, job_id: str, msg: str, progress: int | None = None, status: str | None = None) -> None:
        line = f"[{_now_iso()}] {msg}"
        with self._lock:
            proj = self.load_project(project_id)
            if status:
                proj["status"] = status
            for j in proj.get("jobs", []):
                if j["job_id"] == job_id:
                    if status:
                        j["status"] = status
                    if progress is not None:
                        j["progress"] = progress
                    j.setdefault("logs", []).append(line)
                    self._jobs[job_id] = dict(j)
                    break
            self.save_project(project_id, proj)
        log_file = safe_project_dir(project_id) / "logs" / f"{job_id}.log"
        with log_file.open("a", encoding="utf-8") as fh:
            fh.write(line + "\n")

    def _check_cancelled(self, job_id: str) -> None:
        if job_id in self._cancelled_jobs:
            raise RuntimeError("Job cancelled by user")

    def create_project_from_upload(self, name: str, filename: str, file_bytes: bytes) -> dict[str, Any]:
        pid = f"proj_{uuid.uuid4().hex[:10]}"
        pdir = safe_project_dir(pid)
        subdirs = ensure_project_subdirs(pdir)

        safe_name = Path(filename).name
        src_path = subdirs["source"] / safe_name
        src_path.write_bytes(file_bytes)

        try:
            media_info = probe_media(src_path)
        except Exception as exc:
            # Clean corrupt upload so invalid media never pollutes projects
            import shutil

            shutil.rmtree(pdir, ignore_errors=True)
            raise ValueError(f"Unsupported or corrupt media file: {exc}") from exc

        thumb_name = None
        analysis = None
        ai_suggestion = None
        visual_extra = None
        if media_info.get("has_video"):
            thumb = extract_thumbnail(src_path, subdirs["thumbnails"] / "cover.jpg", 0.5)
            if thumb:
                thumb_name = "cover.jpg"
            frames = analyze_frames_opencv(src_path, sample_count=10)
            scenes = detect_scenes(src_path, subdirs["thumbnails"], float(media_info.get("duration_sec") or 0.0))
            visual_extra = detect_faces_and_composition(src_path, sample_count=8)
            analysis = {"frames": frames, "scenes": scenes, "silences": [], "visual_extra": visual_extra}
            ai_suggestion = run_intelligent_director(safe_name, media_info, analysis, visual_extra)

        project_data: dict[str, Any] = {
            "project_id": pid,
            "name": name.strip() or Path(safe_name).stem,
            "status": "uploaded",
            "created_at": _now_iso(),
            "updated_at": _now_iso(),
            "source_file": safe_name,
            "cover_thumbnail": thumb_name,
            "media_info": media_info,
            "analysis": analysis,
            "ai_suggestion": ai_suggestion,
            "transcript": None,
            "plans": [],
            "current_plan_version": 0,
            "redo_stack": [],
            "previews": [],
            "exports": [],
            "feedback_history": [],
            "jobs": [],
            "last_error": None,
        }
        self.save_project(pid, project_data)
        return project_data

    def attach_reference_demo(self, project_id: str, filename: str, file_bytes: bytes) -> dict[str, Any]:
        proj = self.load_project(project_id)
        pdir = safe_project_dir(project_id)
        subdirs = ensure_project_subdirs(pdir)
        safe_name = f"ref_{Path(filename).name}"
        ref_path = subdirs["assets"] / safe_name
        ref_path.write_bytes(file_bytes)
        try:
            ref_style = run_reference_analysis_agent(ref_path, subdirs["thumbnails"], subdirs["assets"])
        except Exception as exc:
            ref_path.unlink(missing_ok=True)
            raise ValueError(f"Unsupported or corrupt reference reel: {exc}") from exc
        proj["reference_demo"] = safe_name
        proj["reference_style"] = ref_style
        self.save_project(project_id, proj)
        return proj

    def attach_custom_audio(self, project_id: str, filename: str, file_bytes: bytes) -> dict[str, Any]:
        proj = self.load_project(project_id)
        pdir = safe_project_dir(project_id)
        subdirs = ensure_project_subdirs(pdir)
        safe_name = f"custom_song_{Path(filename).name}"
        audio_path = subdirs["assets"] / safe_name
        audio_path.write_bytes(file_bytes)
        try:
            info = probe_media(audio_path)
            if not info.get("has_audio"):
                raise ValueError("Uploaded file contains no audio stream")
        except Exception as exc:
            audio_path.unlink(missing_ok=True)
            raise ValueError(f"Invalid audio file: {exc}") from exc
        proj["custom_audio"] = safe_name
        self.save_project(project_id, proj)
        return proj

    def attach_broll(self, project_id: str, filename: str, file_bytes: bytes) -> dict[str, Any]:
        proj = self.load_project(project_id)
        pdir = safe_project_dir(project_id)
        subdirs = ensure_project_subdirs(pdir)
        safe_name = f"broll_{Path(filename).name}"
        b_path = subdirs["assets"] / safe_name
        b_path.write_bytes(file_bytes)
        try:
            probe_media(b_path)
        except Exception as exc:
            b_path.unlink(missing_ok=True)
            raise ValueError(f"Invalid B-Roll/image file: {exc}") from exc
        b_list = list(proj.get("broll_files") or [])
        if safe_name not in b_list:
            b_list.append(safe_name)
        proj["broll_files"] = b_list
        self.save_project(project_id, proj)
        return proj

    def update_director_settings(self, project_id: str, category_override: str | None = None, intensity: str = "balanced") -> dict[str, Any]:
        proj = self.load_project(project_id)
        analysis = proj.get("analysis") or {}
        visual_extra = analysis.get("visual_extra") or {"face_ratio": 0.0, "faces_detected": 0}
        int_val = intensity if intensity in ("minimal", "balanced", "dynamic") else "balanced"
        proj["ai_suggestion"] = run_intelligent_director(
            proj.get("source_file") or proj.get("name") or "video.mp4",
            proj.get("media_info") or {},
            analysis,
            visual_extra,
            proj.get("transcript"),
            category_override=category_override or None,
            intensity=int_val,  # type: ignore
        )
        self.save_project(project_id, proj)
        return proj

    def get_job(self, job_id: str) -> dict[str, Any] | None:
        with self._lock:
            if job_id in self._jobs:
                return dict(self._jobs[job_id])
        for proj in self.list_projects():
            for j in proj.get("jobs", []):
                if j["job_id"] == job_id:
                    return j
        return None

    def cancel_job(self, job_id: str) -> dict[str, Any]:
        self._cancelled_jobs.add(job_id)
        job = self.get_job(job_id)
        if not job:
            raise FileNotFoundError("Job not found")
        self._append_log(job["project_id"], job_id, "Cancellation requested by user.", status="cancelled")
        return self.get_job(job_id) or job

    def _resolve_bg_audio(self, proj: dict[str, Any], subdirs: dict[str, Path]) -> Path | None:
        custom_audio = proj.get("custom_audio")
        if custom_audio:
            cp = subdirs["assets"] / custom_audio
            if cp.exists():
                return cp
        ref_song = (proj.get("reference_style") or {}).get("extracted_audio")
        if ref_song:
            p = subdirs["assets"] / ref_song
            if p.exists():
                return p
        ref_demo = proj.get("reference_demo")
        if ref_demo:
            ref_path = subdirs["assets"] / ref_demo
            if ref_path.exists():
                ref_style = run_reference_analysis_agent(ref_path, subdirs["thumbnails"], subdirs["assets"])
                proj["reference_style"] = ref_style
                self.save_project(proj["project_id"], proj)
                if ref_style.get("extracted_audio"):
                    p = subdirs["assets"] / ref_style["extracted_audio"]
                    if p.exists():
                        return p
        return None

    def start_auto_edit(
        self,
        project_id: str,
        prompt: str,
        style: str | None = None,
        platform: str | None = None,
        duration_sec: float | None = None,
        mute_original: bool | None = None,
        color_preset: str | None = None,
        content_mode: str | None = None,
    ) -> dict[str, Any]:
        proj = self.load_project(project_id)
        job_id = f"job_{uuid.uuid4().hex[:10]}"
        job = {
            "job_id": job_id,
            "project_id": project_id,
            "kind": "auto_edit",
            "prompt": prompt,
            "status": "validating",
            "progress": 5,
            "logs": [],
            "error": None,
            "created_at": _now_iso(),
        }
        proj.setdefault("jobs", []).append(job)
        proj["status"] = "validating"
        proj["last_error"] = None
        self.save_project(project_id, proj)
        self._jobs[job_id] = job
        self._executor.submit(self._run_auto_edit, project_id, job_id, prompt, style, platform, duration_sec, mute_original, color_preset, content_mode)
        return job

    def _run_auto_edit(
        self,
        project_id: str,
        job_id: str,
        prompt: str,
        style: str | None,
        platform: str | None,
        duration_sec: float | None,
        mute_original: bool | None = None,
        color_preset: str | None = None,
        content_mode: str | None = None,
    ) -> None:
        try:
            proj = self.load_project(project_id)
            pdir = safe_project_dir(project_id)
            subdirs = ensure_project_subdirs(pdir)
            src_path = subdirs["source"] / proj["source_file"]
            media_info = proj["media_info"]
            hw = detect_hardware()
            prefs = load_preferences()

            self._check_cancelled(job_id)
            self._append_log(project_id, job_id, "Analysing video frames (OpenCV), scenes (PySceneDetect), and silences (FFmpeg)...", progress=18, status="analysing")

            analysis = proj.get("analysis")
            if not analysis:
                with ThreadPoolExecutor(max_workers=3) as pool:
                    fut_frames = pool.submit(analyze_frames_opencv, src_path) if media_info.get("has_video") else None
                    fut_scenes = pool.submit(detect_scenes, src_path, subdirs["thumbnails"], float(media_info.get("duration_sec") or 0.0)) if media_info.get("has_video") else None
                    fut_silences = pool.submit(detect_silences, src_path) if (media_info.get("has_audio") and not mute_original) else None
                    frames = fut_frames.result() if fut_frames else {}
                    scenes = fut_scenes.result() if fut_scenes else []
                    silences = fut_silences.result() if fut_silences else []
                analysis = {"frames": frames, "scenes": scenes, "silences": silences}
                proj = self.load_project(project_id)
                proj["analysis"] = analysis
                self.save_project(project_id, proj)

            self._check_cancelled(job_id)
            transcript = proj.get("transcript")
            skip_whisper = bool(mute_original) or ("no caption" in prompt.lower()) or ("without caption" in prompt.lower())
            if (not transcript or transcript.get("error")) and media_info.get("has_audio") and not skip_whisper:
                self._append_log(project_id, job_id, f"Transcribing speech locally with Whisper ({hw['recommended_whisper_model']})...", progress=40, status="analysing")
                lang_hint = "hi" if any(k in prompt.lower() for k in ("hindi", "hinglish", "हिंदी")) else ("en" if "english" in prompt.lower() else None)
                transcript = transcribe_local_whisper(
                    src_path,
                    subdirs["audio"],
                    subdirs["transcripts"],
                    language=lang_hint,
                    model_name=hw["recommended_whisper_model"],
                    on_log=lambda m: self._append_log(project_id, job_id, m),
                )
                proj = self.load_project(project_id)
                proj["transcript"] = transcript
                self.save_project(project_id, proj)

            self._check_cancelled(job_id)
            self._append_log(project_id, job_id, "Generating validated Editing Plan...", progress=60, status="planning")
            bg_audio_path = self._resolve_bg_audio(proj, subdirs)
            proj = self.load_project(project_id)
            plan = generate_editing_plan(
                prompt=prompt,
                media_info=media_info,
                analysis=analysis,
                prefs=prefs,
                hardware=hw,
                style_override=style,
                platform_override=platform,
                duration_override=duration_sec,
                reference_style=proj.get("reference_style"),
                has_custom_audio=bool(proj.get("custom_audio")),
                mute_original_override=mute_original,
                color_preset_override=color_preset,
                content_mode_override=content_mode,
                broll_files=proj.get("broll_files"),
            )
            prev_ver = int(proj.get("current_plan_version") or 0)
            plan.version = prev_ver + 1
            save_plan_version(subdirs["editing_plans"], plan)

            proj = self.load_project(project_id)
            proj.setdefault("plans", []).append(plan.model_dump())
            proj["current_plan_version"] = plan.version
            proj["redo_stack"] = []
            self.save_project(project_id, proj)

            self._check_cancelled(job_id)
            self._append_log(project_id, job_id, "Rendering preview with FFmpeg...", progress=78, status="rendering_preview")
            preview_name = f"preview_v{plan.version}.mp4"
            preview_path = subdirs["previews"] / preview_name
            segments = (transcript or {}).get("segments") or []
            verified = render_video_plan(
                source_path=src_path,
                media_info=media_info,
                plan=plan,
                transcript_segments=segments,
                work_dir=pdir,
                output_path=preview_path,
                is_preview=True,
                cuda_available=bool(hw.get("cuda_available")),
                bg_audio_path=bg_audio_path,
                assets_dir=subdirs["assets"],
                on_log=lambda m: self._append_log(project_id, job_id, m),
            )
            src_analysis = {
                "media_info": media_info,
                "frames": analysis.get("frames") or {},
                "scenes": analysis.get("scenes") or [],
                "silences": analysis.get("silences") or [],
                "audio_quality": {
                    "has_audio": bool(media_info.get("has_audio")),
                    "silences_count": len(analysis.get("silences") or []),
                    "speech_segments_count": len(segments),
                },
            }
            qa = run_quality_verification_agent(preview_path, expected_min_dur=0.4, effects_detected=plan.effect_presets)
            if not qa.get("passed"):
                raise RuntimeError(f"Quality Verification failed: {qa.get('error') or qa.get('checks')}")

            proj = self.load_project(project_id)
            proj["source_analysis"] = src_analysis
            proj["last_quality_report"] = qa
            proj.setdefault("previews", []).append({
                "version": plan.version,
                "file": preview_name,
                "verified": verified,
                "quality_report": qa,
                "created_at": _now_iso(),
            })
            proj["status"] = "preview_ready"
            self.save_project(project_id, proj)
            self._append_log(project_id, job_id, f"Preview v{plan.version} ready ({verified.get('resolution')}, {verified.get('duration_sec')}s).", progress=100, status="preview_ready")
        except Exception as exc:
            with self._lock:
                proj = self.load_project(project_id)
                st = "cancelled" if "cancelled" in str(exc).lower() else "failed"
                proj["status"] = st
                proj["last_error"] = str(exc)
                for j in proj.get("jobs", []):
                    if j["job_id"] == job_id:
                        j["status"] = st
                        j["error"] = str(exc)
                        self._jobs[job_id] = dict(j)
                        break
                self.save_project(project_id, proj)
            self._append_log(project_id, job_id, f"Error: {exc}")

    def start_revision(self, project_id: str, feedback: str) -> dict[str, Any]:
        proj = self.load_project(project_id)
        plans = proj.get("plans") or []
        if not plans:
            raise ValueError("No editing plan exists yet. Run AI Edit first.")
        job_id = f"job_{uuid.uuid4().hex[:10]}"
        job = {
            "job_id": job_id,
            "project_id": project_id,
            "kind": "revision",
            "prompt": feedback,
            "status": "revising",
            "progress": 10,
            "logs": [],
            "error": None,
            "created_at": _now_iso(),
        }
        proj.setdefault("jobs", []).append(job)
        proj["status"] = "revising"
        proj.setdefault("feedback_history", []).append({"feedback": feedback, "at": _now_iso()})
        self.save_project(project_id, proj)
        self._jobs[job_id] = job
        self._executor.submit(self._run_revision, project_id, job_id, feedback)
        return job

    def _run_revision(self, project_id: str, job_id: str, feedback: str) -> None:
        try:
            proj = self.load_project(project_id)
            pdir = safe_project_dir(project_id)
            subdirs = ensure_project_subdirs(pdir)
            src_path = subdirs["source"] / proj["source_file"]
            media_info = proj["media_info"]
            hw = detect_hardware()

            cur_ver = int(proj.get("current_plan_version") or 1)
            cur_dict = next((p for p in proj.get("plans", []) if p.get("version") == cur_ver), proj["plans"][-1])
            cur_plan = EditingPlan(**cur_dict)

            self._append_log(project_id, job_id, f"Applying feedback to Plan v{cur_plan.version}: {feedback}", progress=35, status="revising")
            updated_plan, changes = apply_feedback_to_plan(
                cur_plan,
                feedback,
                float(media_info.get("duration_sec") or 10.0),
                int(media_info.get("width") or 1080),
                int(media_info.get("height") or 1920),
            )
            max_ver = max((int(p.get("version", 0)) for p in proj.get("plans", [])), default=cur_plan.version)
            updated_plan.version = max_ver + 1
            save_plan_version(subdirs["editing_plans"], updated_plan)

            proj = self.load_project(project_id)
            proj["plans"].append(updated_plan.model_dump())
            proj["current_plan_version"] = updated_plan.version
            proj["redo_stack"] = []
            self.save_project(project_id, proj)

            self._append_log(project_id, job_id, f"Re-rendering preview v{updated_plan.version} ({'; '.join(changes)})...", progress=65, status="rendering_preview")
            preview_name = f"preview_v{updated_plan.version}.mp4"
            preview_path = subdirs["previews"] / preview_name
            segments = (proj.get("transcript") or {}).get("segments") or []
            bg_audio_path = self._resolve_bg_audio(proj, subdirs)
            verified = render_video_plan(
                source_path=src_path,
                media_info=media_info,
                plan=updated_plan,
                transcript_segments=segments,
                work_dir=pdir,
                output_path=preview_path,
                is_preview=True,
                cuda_available=bool(hw.get("cuda_available")),
                bg_audio_path=bg_audio_path,
                assets_dir=subdirs["assets"],
                on_log=lambda m: self._append_log(project_id, job_id, m),
            )

            proj = self.load_project(project_id)
            proj.setdefault("previews", []).append({
                "version": updated_plan.version,
                "file": preview_name,
                "verified": verified,
                "created_at": _now_iso(),
            })
            proj["status"] = "preview_ready"
            self.save_project(project_id, proj)
            self._append_log(project_id, job_id, f"Revised preview v{updated_plan.version} ready!", progress=100, status="preview_ready")
        except Exception as exc:
            with self._lock:
                proj = self.load_project(project_id)
                proj["status"] = "failed"
                proj["last_error"] = str(exc)
                for j in proj.get("jobs", []):
                    if j["job_id"] == job_id:
                        j["status"] = "failed"
                        j["error"] = str(exc)
                        self._jobs[job_id] = dict(j)
                        break
                self.save_project(project_id, proj)
            self._append_log(project_id, job_id, f"Revision error: {exc}")

    def undo_redo(self, project_id: str, action: str) -> dict[str, Any]:
        proj = self.load_project(project_id)
        plans = proj.get("plans") or []
        if not plans:
            raise ValueError("No editing plans to undo/redo")
        cur_ver = int(proj.get("current_plan_version") or 1)
        versions = [int(p["version"]) for p in plans]
        idx = versions.index(cur_ver) if cur_ver in versions else len(versions) - 1
        if action == "undo":
            if idx <= 0:
                raise ValueError("Already at the oldest editing plan version")
            proj["current_plan_version"] = versions[idx - 1]
        elif action == "redo":
            if idx >= len(versions) - 1:
                raise ValueError("Already at the latest editing plan version")
            proj["current_plan_version"] = versions[idx + 1]
        self.save_project(project_id, proj)
        return proj

    def update_subtitles(self, project_id: str, segments: list[dict[str, Any]]) -> dict[str, Any]:
        proj = self.load_project(project_id)
        pdir = safe_project_dir(project_id)
        subdirs = ensure_project_subdirs(pdir)
        transcript = proj.get("transcript") or {"language": "auto", "text": "", "segments": []}
        transcript["segments"] = segments
        transcript["text"] = " ".join(str(s.get("text") or "").strip() for s in segments).strip()
        write_subtitle_files(segments, subdirs["transcripts"] / "captions.srt", subdirs["transcripts"] / "captions.vtt")
        (subdirs["transcripts"] / "transcript.json").write_text(json.dumps(transcript, indent=2, ensure_ascii=False), encoding="utf-8")
        proj["transcript"] = transcript
        self.save_project(project_id, proj)
        return proj

    def start_export(self, project_id: str, resolution: str | None = None, fps: int | None = None, bitrate_kbps: int | None = None, fmt: str | None = None, video_codec: str | None = None) -> dict[str, Any]:
        proj = self.load_project(project_id)
        plans = proj.get("plans") or []
        if not plans:
            raise ValueError("Generate and preview an editing plan before exporting.")
        job_id = f"job_{uuid.uuid4().hex[:10]}"
        job = {
            "job_id": job_id,
            "project_id": project_id,
            "kind": "export",
            "status": "exporting",
            "progress": 10,
            "logs": [],
            "error": None,
            "created_at": _now_iso(),
        }
        proj.setdefault("jobs", []).append(job)
        proj["status"] = "exporting"
        self.save_project(project_id, proj)
        self._jobs[job_id] = job
        self._executor.submit(self._run_export, project_id, job_id, resolution, fps, bitrate_kbps, fmt, video_codec)
        return job

    def _run_export(self, project_id: str, job_id: str, resolution: str | None, fps: int | None, bitrate_kbps: int | None, fmt: str | None = None, video_codec: str | None = None) -> None:
        try:
            proj = self.load_project(project_id)
            pdir = safe_project_dir(project_id)
            subdirs = ensure_project_subdirs(pdir)
            src_path = subdirs["source"] / proj["source_file"]
            media_info = proj["media_info"]
            hw = detect_hardware()

            cur_ver = int(proj.get("current_plan_version") or 1)
            cur_dict = next((p for p in proj.get("plans", []) if p.get("version") == cur_ver), proj["plans"][-1])
            plan = EditingPlan(**cur_dict)
            if resolution in ("720p", "1080p", "1440p", "4k"):
                from editing_plan import compute_target_resolution

                plan.export.resolution = resolution  # type: ignore
                plan.target_resolution = compute_target_resolution(
                    plan.aspect_ratio,
                    resolution,
                    int(media_info.get("width") or 1080),
                    int(media_info.get("height") or 1920),
                )
            if fps and 15 <= fps <= 60:
                plan.export.fps = fps
            if bitrate_kbps and 800 <= bitrate_kbps <= 35000:
                plan.export.bitrate_kbps = bitrate_kbps
            if fmt in ("mp4", "mov"):
                plan.export.format = fmt  # type: ignore
            if video_codec in ("h264", "h265"):
                plan.export.video_codec = video_codec  # type: ignore

            export_name = f"export_v{plan.version}_{plan.export.resolution}_{uuid.uuid4().hex[:6]}.{plan.export.format}"
            export_path = subdirs["exports"] / export_name
            segments = (proj.get("transcript") or {}).get("segments") or []

            self._append_log(project_id, job_id, f"Starting verified final export ({plan.target_resolution} @ {plan.export.fps}fps)...", progress=45, status="exporting")
            bg_audio_path = self._resolve_bg_audio(proj, subdirs)
            verified = render_video_plan(
                source_path=src_path,
                media_info=media_info,
                plan=plan,
                transcript_segments=segments,
                work_dir=pdir,
                output_path=export_path,
                is_preview=False,
                cuda_available=bool(hw.get("cuda_available")),
                bg_audio_path=bg_audio_path,
                assets_dir=subdirs["assets"],
                on_log=lambda m: self._append_log(project_id, job_id, m),
            )
            qa = run_quality_verification_agent(export_path, expected_min_dur=0.4, effects_detected=plan.effect_presets)
            if not qa.get("passed"):
                raise RuntimeError(f"Export Quality Verification failed: {qa.get('error') or qa.get('checks')}")

            proj = self.load_project(project_id)
            proj["last_quality_report"] = qa
            proj.setdefault("exports", []).append({
                "version": plan.version,
                "file": export_name,
                "verified": verified,
                "quality_report": qa,
                "created_at": _now_iso(),
            })
            proj["status"] = "completed"
            self.save_project(project_id, proj)
            self._append_log(project_id, job_id, f"Export verified and saved: {export_path}", progress=100, status="completed")
        except Exception as exc:
            with self._lock:
                proj = self.load_project(project_id)
                proj["status"] = "failed"
                proj["last_error"] = str(exc)
                for j in proj.get("jobs", []):
                    if j["job_id"] == job_id:
                        j["status"] = "failed"
                        j["error"] = str(exc)
                        self._jobs[job_id] = dict(j)
                        break
                self.save_project(project_id, proj)
            self._append_log(project_id, job_id, f"Export error: {exc}")

    def start_suggest_demos(self, project_id: str, mute_original: bool = True) -> dict[str, Any]:
        proj = self.load_project(project_id)
        job_id = f"job_{uuid.uuid4().hex[:10]}"
        job = {
            "job_id": job_id,
            "project_id": project_id,
            "kind": "suggest_demos",
            "prompt": "Generate 4 AI style & song demo previews",
            "status": "analysing",
            "progress": 10,
            "logs": [],
            "error": None,
            "created_at": _now_iso(),
        }
        proj.setdefault("jobs", []).append(job)
        proj["status"] = "analysing"
        self.save_project(project_id, proj)
        self._jobs[job_id] = job
        self._executor.submit(self._run_suggest_demos, project_id, job_id, mute_original)
        return job

    def _run_suggest_demos(self, project_id: str, job_id: str, mute_original: bool) -> None:
        try:
            proj = self.load_project(project_id)
            pdir = safe_project_dir(project_id)
            subdirs = ensure_project_subdirs(pdir)
            src_path = subdirs["source"] / proj["source_file"]
            media_info = proj["media_info"]
            hw = detect_hardware()
            prefs = load_preferences()

            analysis = proj.get("analysis")
            if not analysis:
                frames = analyze_frames_opencv(src_path) if media_info.get("has_video") else {}
                scenes = detect_scenes(src_path, subdirs["thumbnails"], float(media_info.get("duration_sec") or 0.0)) if media_info.get("has_video") else []
                analysis = {"frames": frames, "scenes": scenes, "silences": []}
                proj["analysis"] = analysis
                self.save_project(project_id, proj)

            concepts = build_4_edit_concepts(media_info, analysis)
            src_dur = float(media_info.get("duration_sec") or 4.0)
            demo_dur = min(src_dur, 30.0)
            self._append_log(project_id, job_id, "Rendering all 4 full-length AI Style & Song Demos in parallel...", progress=30, status="rendering_preview")

            def render_one_demo(c: dict[str, Any]) -> dict[str, Any]:
                song_path = subdirs["assets"] / f"demo_song_{c['concept_id']}.wav"
                synthesize_royalty_free_track(song_path, bpm=float(c["bpm"]), mood=c["mood"], duration_sec=max(4.0, demo_dur + 1.0))

                plan = generate_editing_plan(
                    prompt=c["prompt"],
                    media_info=media_info,
                    analysis=analysis,
                    prefs=prefs,
                    hardware=hw,
                    style_override=c["style"],
                    platform_override="instagram_reel",
                    duration_override=demo_dur,
                    has_custom_audio=True,
                    mute_original_override=mute_original,
                )
                if plan.clips:
                    plan.clips = [plan.clips[0]]
                    plan.clips[0].end = round(min(src_dur, plan.clips[0].start + demo_dur), 2)
                plan.color.contrast = float(c["contrast"])
                plan.color.saturation = float(c["saturation"])
                plan.color.rs = float(c["rs"])
                plan.color.bs = float(c["bs"])
                plan.effects.zoom = c["zoom"]  # type: ignore

                out_name = f"demo_{c['concept_id']}.mp4"
                out_path = subdirs["previews"] / out_name
                verified = render_video_plan(
                    source_path=src_path,
                    media_info=media_info,
                    plan=plan,
                    transcript_segments=[],
                    work_dir=pdir,
                    output_path=out_path,
                    is_preview=True,
                    cuda_available=bool(hw.get("cuda_available")),
                    bg_audio_path=song_path,
                    fast_demo=True,
                )
                return {**c, "preview_file": out_name, "song_file": song_path.name, "verified": verified}

            with ThreadPoolExecutor(max_workers=4) as pool:
                rendered_demos = list(pool.map(render_one_demo, concepts))

            proj = self.load_project(project_id)
            proj["suggested_demos"] = rendered_demos
            proj["status"] = "preview_ready"
            self.save_project(project_id, proj)
            self._append_log(project_id, job_id, "All 4 AI Style & Song Demos ready! Choose your favorite.", progress=100, status="preview_ready")
        except Exception as exc:
            with self._lock:
                proj = self.load_project(project_id)
                proj["status"] = "failed"
                proj["last_error"] = str(exc)
                for j in proj.get("jobs", []):
                    if j["job_id"] == job_id:
                        j["status"] = "failed"
                        j["error"] = str(exc)
                        self._jobs[job_id] = dict(j)
                        break
                self.save_project(project_id, proj)
            self._append_log(project_id, job_id, f"Suggest demos error: {exc}")

    def apply_concept_and_edit(self, project_id: str, concept_id: str, mute_original: bool = True) -> dict[str, Any]:
        proj = self.load_project(project_id)
        demos = proj.get("suggested_demos") or []
        chosen = next((d for d in demos if d.get("concept_id") == concept_id), None)
        if not chosen:
            raise ValueError(f"Concept '{concept_id}' not found. Generate demos first.")
        if chosen.get("song_file") and not proj.get("custom_audio"):
            proj["custom_audio"] = chosen["song_file"]
            self.save_project(project_id, proj)
        return self.start_auto_edit(
            project_id=project_id,
            prompt=chosen["prompt"],
            style=chosen["style"],
            platform="instagram_reel",
            duration_sec=float(proj["media_info"].get("duration_sec") or 30.0),
            mute_original=mute_original,
        )
