# JARVIS AI Video Editing Studio — Architecture, Setup & API Guide

## 1. Architecture Overview (100% Local-First & Free)
- **Frontend (`ai-assistant/frontend/src/components/studio/VideoEditorStudio.tsx`)**:
  - Added under **Creative Studio · Video AI** in the JARVIS sidebar (`AppView = 'video_studio'`).
  - Sub-tabs: **AI Video Editor**, **My Projects**, **Recent Exports**, **Editing Preferences**, **Processing History**.
- **Backend Proxy (`ai-assistant/backend/src/routes/videoStudio.ts`)**:
  - Auth-protected Express router mounted at `/api/video-studio`, forwarding uploads, JSON, SSE progress streams, and HTTP Range video streams to `http://127.0.0.1:4720`.
- **Local Python Processing Engine (`ai-assistant/video-engine/`)**:
  - `app.py` (FastAPI + Uvicorn on `127.0.0.1:4720`)
  - `config.py` (Hardware detection, safe `VideoProjects/` path validation, preference memory)
  - `media_analyzer.py` (`ffprobe` metadata, OpenCV brightness/blur/motion & thumbnails, PySceneDetect scene boundaries, FFmpeg `silencedetect`, local Whisper speech transcription + SRT/VTT)
  - `editing_plan.py` (Pydantic-validated Editing Plan JSON schema, optional local Ollama + deterministic offline NL planner, versioned feedback revisions, Undo/Redo)
  - `renderer.py` (Allowlisted FFmpeg `shell=False` renderer for trim/cut/merge, smart aspect ratios `9:16`/`16:9`/`1:1`/`original`, zoom, fades, color `eq`, drawtext overlays, synchronized burned subtitles, CPU `libx264` fallback + optional `h264_nvenc`, and strict `ffprobe` output verification)
  - `jobs.py` (Background `ThreadPoolExecutor` queue, SSE progress, cancel, restart recovery)

## 2. Starting & Stopping
- **Setup (first time)**: `cd ai-assistant/video-engine; .\setup-video-engine.ps1`
- **Health Check**: `cd ai-assistant/video-engine; .\health-check.ps1`
- **Start Video Engine**: `cd ai-assistant/video-engine; .\start-video-engine.ps1` (stop with `Ctrl+C`)
- **Environment Variable**: Optional `VIDEO_ENGINE_URL=http://127.0.0.1:4720` and `JARVIS_VIDEO_PROJECTS_DIR`.

## 3. Hardware Requirements
- **Minimum**: 64-bit Windows/Linux/macOS, 4+ CPU cores, 8 GB RAM (uses Whisper `tiny` + `libx264` CPU fallback).
- **Recommended**: 8+ CPU cores, 16 GB RAM, optional NVIDIA CUDA GPU.

## 4. API Endpoints (`/api/video-studio/*` & `:4720/*`)
- `GET /health`, `GET /hardware`
- `GET /preferences`, `POST /preferences`
- `GET /projects`, `POST /projects/import`, `GET /projects/:id`, `DELETE /projects/:id`
- `POST /projects/:id/edit`, `POST /projects/:id/feedback`, `POST /projects/:id/undo`, `POST /projects/:id/redo`, `POST /projects/:id/subtitles`, `POST /projects/:id/export`
- `GET /jobs/:jobId`, `POST /jobs/:jobId/cancel`, `GET /jobs/:jobId/events` (SSE)
- `GET /projects/:id/media/:folder/:filename`
