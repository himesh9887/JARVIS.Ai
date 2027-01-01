from __future__ import annotations

import json
import os
import platform
import shutil
import subprocess
from pathlib import Path
from typing import Any

import psutil

BASE_DIR = Path(__file__).resolve().parent
PROJECTS_ROOT = Path(os.environ.get("JARVIS_VIDEO_PROJECTS_DIR", BASE_DIR / "VideoProjects")).resolve()
PREFS_FILE = BASE_DIR / "preferences.json"

ALLOWED_VIDEO_EXTS = {".mp4", ".mov", ".mkv", ".webm", ".avi"}
ALLOWED_AUDIO_EXTS = {".mp3", ".wav", ".m4a"}
ALLOWED_IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp"}
ALLOWED_EXTS = ALLOWED_VIDEO_EXTS | ALLOWED_AUDIO_EXTS | ALLOWED_IMAGE_EXTS


def ensure_projects_root() -> Path:
    PROJECTS_ROOT.mkdir(parents=True, exist_ok=True)
    return PROJECTS_ROOT


def resolve_ffmpeg_bin(name: str) -> str | None:
    """Resolve ffmpeg/ffprobe even if PATH wasn't refreshed after winget install."""
    found = shutil.which(name)
    if found:
        return found
    if os.name == "nt":
        winget_links = Path.home() / "AppData" / "Local" / "Microsoft" / "WinGet" / "Links" / f"{name}.exe"
        if winget_links.exists():
            return str(winget_links)
        winget_pkgs = Path.home() / "AppData" / "Local" / "Microsoft" / "WinGet" / "Packages"
        if winget_pkgs.exists():
            for exe in winget_pkgs.glob(f"Gyan.FFmpeg*/**/bin/{name}.exe"):
                return str(exe)
    return None


def ensure_ffmpeg_in_path() -> None:
    """Ensure ffmpeg/ffprobe directory is in os.environ['PATH'] so Whisper & subprocesses find it."""
    ff = resolve_ffmpeg_bin("ffmpeg")
    if ff:
        ff_dir = str(Path(ff).resolve().parent)
        cur_path = os.environ.get("PATH", "")
        if ff_dir.lower() not in cur_path.lower():
            os.environ["PATH"] = ff_dir + os.pathsep + cur_path


ensure_ffmpeg_in_path()


def safe_project_dir(project_id: str) -> Path:
    clean = "".join(c for c in project_id if c.isalnum() or c in ("-", "_")).strip()
    if not clean or clean != project_id:
        raise ValueError("Invalid project_id")
    p = (ensure_projects_root() / clean).resolve()
    if not str(p).startswith(str(PROJECTS_ROOT)):
        raise ValueError("Directory traversal blocked")
    return p


def ensure_project_subdirs(project_dir: Path) -> dict[str, Path]:
    subdirs = {
        "root": project_dir,
        "source": project_dir / "source",
        "assets": project_dir / "assets",
        "audio": project_dir / "audio",
        "thumbnails": project_dir / "thumbnails",
        "transcripts": project_dir / "transcripts",
        "editing_plans": project_dir / "editing_plans",
        "previews": project_dir / "previews",
        "exports": project_dir / "exports",
        "logs": project_dir / "logs",
    }
    for d in subdirs.values():
        d.mkdir(parents=True, exist_ok=True)
    return subdirs


def detect_hardware() -> dict[str, Any]:
    vm = psutil.virtual_memory()
    disk = shutil.disk_usage(ensure_projects_root())
    ffmpeg_path = resolve_ffmpeg_bin("ffmpeg")
    ffprobe_path = resolve_ffmpeg_bin("ffprobe")
    ollama_path = shutil.which("ollama")

    cuda_available = False
    gpu_name = None
    try:
        import torch  # type: ignore

        cuda_available = bool(torch.cuda.is_available())
        if cuda_available:
            gpu_name = torch.cuda.get_device_name(0)
    except Exception:
        pass

    ram_gb = round(vm.total / (1024 ** 3), 2)
    recommended_whisper = "base" if cuda_available else "tiny"
    recommended_ollama = "qwen2.5:3b" if ram_gb >= 8 else "qwen2.5:1.5b"

    hw_encoders: list[str] = ["libx264"]
    if ffmpeg_path:
        try:
            enc_res = run_cmd_checked([ffmpeg_path, "-hide_banner", "-encoders"], timeout=8)
            enc_txt = enc_res.stdout or ""
            for cand in ("h264_nvenc", "h264_qsv", "h264_amf", "libx265", "hevc_nvenc"):
                if cand in enc_txt:
                    hw_encoders.append(cand)
        except Exception:
            pass

    return {
        "os": platform.platform(),
        "machine": platform.machine(),
        "python_version": platform.python_version(),
        "cpu_model": platform.processor() or "Unknown CPU",
        "cpu_cores_physical": psutil.cpu_count(logical=False) or os.cpu_count() or 1,
        "cpu_cores_logical": psutil.cpu_count(logical=True) or os.cpu_count() or 1,
        "ram_total_gb": ram_gb,
        "ram_available_gb": round(vm.available / (1024 ** 3), 2),
        "disk_free_gb": round(disk.free / (1024 ** 3), 2),
        "cuda_available": cuda_available,
        "gpu_name": gpu_name,
        "ffmpeg_available": bool(ffmpeg_path),
        "ffmpeg_path": ffmpeg_path,
        "ffprobe_available": bool(ffprobe_path),
        "ffprobe_path": ffprobe_path,
        "available_encoders": hw_encoders,
        "ollama_available": bool(ollama_path),
        "recommended_whisper_model": recommended_whisper,
        "recommended_ollama_model": recommended_ollama,
        "processing_mode": "gpu_cuda" if cuda_available else "cpu_fallback",
    }


DEFAULT_PREFERENCES: dict[str, Any] = {
    "preferred_caption_language": "hi",
    "caption_font": "Arial",
    "caption_size": 22,
    "caption_position": "bottom",
    "transition_style": "smooth",
    "zoom_intensity": "subtle",
    "preferred_aspect_ratio": "9:16",
    "preferred_resolution": "1080p",
    "preferred_music_volume": 0.18,
    "preferred_editing_style": "professional_reel",
    "category_overrides": {},
}


def load_preferences() -> dict[str, Any]:
    if not PREFS_FILE.exists():
        return dict(DEFAULT_PREFERENCES)
    try:
        data = json.loads(PREFS_FILE.read_text(encoding="utf-8"))
        merged = dict(DEFAULT_PREFERENCES)
        merged.update(data)
        return merged
    except Exception:
        return dict(DEFAULT_PREFERENCES)


def save_preferences(updates: dict[str, Any], category: str | None = None) -> dict[str, Any]:
    prefs = load_preferences()
    allowed_keys = {
        "preferred_caption_language",
        "caption_font",
        "caption_size",
        "caption_position",
        "transition_style",
        "zoom_intensity",
        "preferred_aspect_ratio",
        "preferred_resolution",
        "preferred_music_volume",
        "preferred_editing_style",
    }
    clean_updates = {k: v for k, v in updates.items() if k in allowed_keys}
    if category:
        overrides = dict(prefs.get("category_overrides") or {})
        cat_dict = dict(overrides.get(category) or {})
        cat_dict.update(clean_updates)
        overrides[category] = cat_dict
        prefs["category_overrides"] = overrides
    else:
        prefs.update(clean_updates)
    PREFS_FILE.write_text(json.dumps(prefs, indent=2, ensure_ascii=False), encoding="utf-8")
    return prefs


def run_cmd_checked(cmd: list[str], timeout: int = 300) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        cmd,
        shell=False,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=timeout,
    )
