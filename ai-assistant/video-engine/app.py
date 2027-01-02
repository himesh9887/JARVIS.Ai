from __future__ import annotations

import asyncio
import json
import os
import shutil
from pathlib import Path
from typing import Any

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from pydantic import BaseModel

from config import (
    ALLOWED_EXTS,
    detect_hardware,
    load_preferences,
    safe_project_dir,
    save_preferences,
)
from jobs import JobManager

app = FastAPI(title="JARVIS Local Video Processing Engine", version="1.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://127.0.0.1:5173", "http://localhost:5173", "http://127.0.0.1:4000"],
    allow_origin_regex=r"https://.*\.vercel\.app",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

manager = JobManager()


class AutoEditRequest(BaseModel):
    prompt: str
    style: str | None = None
    platform: str | None = None
    duration_sec: float | None = None
    mute_original: bool | None = None
    color_preset: str | None = None
    content_mode: str | None = None


class FeedbackRequest(BaseModel):
    feedback: str


class ExportRequest(BaseModel):
    resolution: str | None = None
    fps: int | None = None
    bitrate_kbps: int | None = None
    format: str | None = None
    video_codec: str | None = None


class PreferencesRequest(BaseModel):
    updates: dict[str, Any]
    category: str | None = None


class SubtitlesUpdateRequest(BaseModel):
    segments: list[dict[str, Any]]


@app.get("/health")
def health() -> dict[str, Any]:
    hw = detect_hardware()
    return {
        "status": "ok" if hw["ffmpeg_available"] and hw["ffprobe_available"] else "degraded",
        "service": "jarvis-video-engine",
        "hardware": hw,
    }


@app.get("/hardware")
def hardware() -> dict[str, Any]:
    return detect_hardware()


@app.get("/preferences")
def get_preferences() -> dict[str, Any]:
    return load_preferences()


@app.post("/preferences")
def update_preferences(req: PreferencesRequest) -> dict[str, Any]:
    return save_preferences(req.updates, req.category)


@app.get("/projects")
def list_projects() -> dict[str, Any]:
    return {"projects": manager.list_projects()}


@app.post("/projects/import")
async def import_project(name: str = Form(""), file: UploadFile = File(...)) -> dict[str, Any]:
    ext = Path(file.filename or "").suffix.lower()
    if ext not in ALLOWED_EXTS:
        raise HTTPException(status_code=400, detail=f"Unsupported file type '{ext}'. Allowed: {', '.join(sorted(ALLOWED_EXTS))}")
    data = await file.read()
    if len(data) < 64:
        raise HTTPException(status_code=400, detail="Uploaded file is empty or corrupt")
    try:
        project = await asyncio.to_thread(manager.create_project_from_upload, name, file.filename or f"media{ext}", data)
        return {"project": project}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/projects/{project_id}")
def get_project(project_id: str) -> dict[str, Any]:
    try:
        return {"project": manager.load_project(project_id)}
    except (FileNotFoundError, ValueError) as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.delete("/projects/{project_id}")
def delete_project(project_id: str) -> dict[str, Any]:
    try:
        pdir = safe_project_dir(project_id)
        if not pdir.exists():
            raise HTTPException(status_code=404, detail="Project not found")
        shutil.rmtree(pdir)
        return {"ok": True, "deleted": project_id}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/projects/{project_id}/reference")
async def upload_reference_demo(project_id: str, file: UploadFile = File(...)) -> dict[str, Any]:
    ext = Path(file.filename or "").suffix.lower()
    if ext not in ALLOWED_EXTS:
        raise HTTPException(status_code=400, detail=f"Unsupported reference file type '{ext}'.")
    data = await file.read()
    if len(data) < 64:
        raise HTTPException(status_code=400, detail="Reference file is empty or corrupt")
    try:
        project = await asyncio.to_thread(manager.attach_reference_demo, project_id, file.filename or f"reference{ext}", data)
        return {"project": project}
    except (FileNotFoundError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/projects/{project_id}/audio")
async def upload_custom_audio(project_id: str, file: UploadFile = File(...)) -> dict[str, Any]:
    ext = Path(file.filename or "").suffix.lower()
    if ext not in (".mp3", ".wav", ".m4a", ".mp4"):
        raise HTTPException(status_code=400, detail=f"Unsupported audio file type '{ext}'.")
    data = await file.read()
    if len(data) < 64:
        raise HTTPException(status_code=400, detail="Audio file is empty or corrupt")
    try:
        project = await asyncio.to_thread(manager.attach_custom_audio, project_id, file.filename or f"song{ext}", data)
        return {"project": project}
    except (FileNotFoundError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


class SuggestDemosRequest(BaseModel):
    mute_original: bool = True


class ApplyConceptRequest(BaseModel):
    concept_id: str
    mute_original: bool = True


@app.post("/projects/{project_id}/broll")
async def upload_broll(project_id: str, file: UploadFile = File(...)) -> dict[str, Any]:
    ext = Path(file.filename or "").suffix.lower()
    if ext not in ALLOWED_EXTS:
        raise HTTPException(status_code=400, detail=f"Unsupported B-Roll file type '{ext}'.")
    data = await file.read()
    if len(data) < 64:
        raise HTTPException(status_code=400, detail="B-Roll file is empty or corrupt")
    try:
        project = await asyncio.to_thread(manager.attach_broll, project_id, file.filename or f"broll{ext}", data)
        return {"project": project}
    except (FileNotFoundError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


class DirectorSettingsRequest(BaseModel):
    category: str | None = None
    intensity: str = "balanced"


@app.post("/projects/{project_id}/director")
def update_director(project_id: str, req: DirectorSettingsRequest) -> dict[str, Any]:
    try:
        return {"project": manager.update_director_settings(project_id, req.category, req.intensity)}
    except (FileNotFoundError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/projects/{project_id}/suggest-demos")
def suggest_demos(project_id: str, req: SuggestDemosRequest) -> dict[str, Any]:
    try:
        job = manager.start_suggest_demos(project_id, req.mute_original)
        return {"job": job}
    except (FileNotFoundError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/projects/{project_id}/apply-concept")
def apply_concept(project_id: str, req: ApplyConceptRequest) -> dict[str, Any]:
    try:
        job = manager.apply_concept_and_edit(project_id, req.concept_id, req.mute_original)
        return {"job": job}
    except (FileNotFoundError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/projects/{project_id}/edit")
def start_edit(project_id: str, req: AutoEditRequest) -> dict[str, Any]:
    try:
        job = manager.start_auto_edit(
            project_id, req.prompt, req.style, req.platform, req.duration_sec,
            req.mute_original, req.color_preset, req.content_mode,
        )
        return {"job": job}
    except (FileNotFoundError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/projects/{project_id}/feedback")
def apply_feedback(project_id: str, req: FeedbackRequest) -> dict[str, Any]:
    try:
        job = manager.start_revision(project_id, req.feedback)
        return {"job": job}
    except (FileNotFoundError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/projects/{project_id}/undo")
def undo_plan(project_id: str) -> dict[str, Any]:
    try:
        return {"project": manager.undo_redo(project_id, "undo")}
    except (FileNotFoundError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/projects/{project_id}/redo")
def redo_plan(project_id: str) -> dict[str, Any]:
    try:
        return {"project": manager.undo_redo(project_id, "redo")}
    except (FileNotFoundError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/projects/{project_id}/subtitles")
def save_subtitles(project_id: str, req: SubtitlesUpdateRequest) -> dict[str, Any]:
    try:
        return {"project": manager.update_subtitles(project_id, req.segments)}
    except (FileNotFoundError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/projects/{project_id}/export")
def export_project(project_id: str, req: ExportRequest) -> dict[str, Any]:
    try:
        job = manager.start_export(project_id, req.resolution, req.fps, req.bitrate_kbps, req.format, req.video_codec)
        return {"job": job}
    except (FileNotFoundError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/jobs/{job_id}")
def get_job(job_id: str) -> dict[str, Any]:
    job = manager.get_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    return {"job": job}


@app.post("/jobs/{job_id}/cancel")
def cancel_job(job_id: str) -> dict[str, Any]:
    try:
        return {"job": manager.cancel_job(job_id)}
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.get("/jobs/{job_id}/events")
async def stream_job_events(job_id: str) -> StreamingResponse:
    async def event_gen():
        last_key = ""
        for _ in range(600):
            job = manager.get_job(job_id)
            if not job:
                yield f"data: {json.dumps({'error': 'Job not found'})}\n\n"
                break
            key = f"{job.get('status')}:{job.get('progress')}:{len(job.get('logs', []))}"
            if key != last_key:
                last_key = key
                yield f"data: {json.dumps({'job': job})}\n\n"
            if job.get("status") in ("preview_ready", "completed", "failed", "cancelled"):
                break
            await asyncio.sleep(0.5)

    return StreamingResponse(event_gen(), media_type="text/event-stream")


@app.get("/projects/{project_id}/media/{folder}/{filename}")
def serve_project_media(project_id: str, folder: str, filename: str) -> FileResponse:
    if folder not in ("source", "assets", "previews", "exports", "thumbnails", "transcripts"):
        raise HTTPException(status_code=400, detail="Invalid media folder")
    pdir = safe_project_dir(project_id)
    safe_file = Path(filename).name
    target = (pdir / folder / safe_file).resolve()
    if not str(target).startswith(str(pdir)) or not target.exists():
        raise HTTPException(status_code=404, detail="Media file not found")
    return FileResponse(target)


if __name__ == "__main__":
    import uvicorn

    port = int(os.environ.get("VIDEO_ENGINE_PORT", "4720"))
    uvicorn.run(app, host="127.0.0.1", port=port)
