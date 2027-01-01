from __future__ import annotations

import subprocess
import tempfile
import time
from pathlib import Path

import requests

from config import resolve_ffmpeg_bin, safe_project_dir

import os
BASE = f"http://127.0.0.1:{os.environ.get('VIDEO_ENGINE_PORT', '4720')}"


def run_e2e() -> None:
    ffmpeg = resolve_ffmpeg_bin("ffmpeg")
    assert ffmpeg, "ffmpeg must be available"

    # Health & Hardware
    h = requests.get(f"{BASE}/health", timeout=10)
    assert h.status_code == 200, h.text
    h_json = h.json()
    assert h_json["status"] == "ok", h_json
    print("PASS: /health & /hardware ->", h_json["hardware"]["processing_mode"])

    with tempfile.TemporaryDirectory() as tmp:
        sample_mp4 = Path(tmp) / "sample.mp4"
        cmd = [
            ffmpeg,
            "-y",
            "-f",
            "lavfi",
            "-i",
            "testsrc=duration=4:size=640x480:rate=24",
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=440:duration=4",
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            str(sample_mp4),
        ]
        subprocess.run(cmd, capture_output=True, text=True, check=True)
        assert sample_mp4.exists()

        # Test 1: Video Import
        with sample_mp4.open("rb") as fh:
            imp = requests.post(
                f"{BASE}/projects/import",
                data={"name": "E2E Test Reel"},
                files={"file": ("sample.mp4", fh, "video/mp4")},
                timeout=30,
            )
        assert imp.status_code == 200, imp.text
        proj = imp.json()["project"]
        pid = proj["project_id"]
        assert proj["media_info"]["has_video"] is True
        assert proj["media_info"]["has_audio"] is True
        assert proj.get("ai_suggestion") is not None
        assert len(proj["ai_suggestion"].get("timeline_steps") or []) >= 3
        assert (safe_project_dir(pid) / "thumbnails" / "cover.jpg").exists()
        print("PASS Test 1: Video Import + AI Director Suggestion ->", pid, proj["ai_suggestion"]["recommended_color_preset"])

        # Test 2: Reference Demo Reel Upload + B-Roll Overlay + 3D Realistic Cinematic Auto Edit (with benchmark)
        t_ref = time.time()
        with sample_mp4.open("rb") as fh:
            ref = requests.post(
                f"{BASE}/projects/{pid}/reference",
                files={"file": ("demo_ref.mp4", fh, "video/mp4")},
                timeout=120,
            )
        assert ref.status_code == 200, ref.text
        assert ref.json()["project"]["reference_style"] is not None
        print(f"PASS Test 1b: Reference Demo Reel analyzed in {round(time.time() - t_ref, 2)}s ->", ref.json()["project"]["reference_style"]["summary"])

        # Upload B-Roll clip
        with sample_mp4.open("rb") as fh:
            br = requests.post(f"{BASE}/projects/{pid}/broll", files={"file": ("broll_clip.mp4", fh, "video/mp4")}, timeout=30)
        assert br.status_code == 200, br.text
        assert len(br.json()["project"].get("broll_files") or []) == 1
        print("PASS Test 1c: B-Roll overlay uploaded")

        t_edit = time.time()
        ed = requests.post(
            f"{BASE}/projects/{pid}/edit",
            json={"prompt": "Create a realistic 3D cinematic 3-second Reel with Hindi captions", "style": "cinematic_3d", "platform": "instagram_reel", "duration_sec": 3, "color_preset": "teal_orange", "content_mode": "cinematic_reel"},
            timeout=15,
        )
        assert ed.status_code == 200, ed.text
        job_id = ed.json()["job"]["job_id"]
        j: dict = {}
        for _ in range(180):
            j = requests.get(f"{BASE}/jobs/{job_id}", timeout=10).json()["job"]
            if j["status"] in ("preview_ready", "failed", "cancelled"):
                break
            time.sleep(0.5)
        assert j.get("status") == "preview_ready", j
        p_after = requests.get(f"{BASE}/projects/{pid}", timeout=10).json()["project"]
        assert len(p_after["previews"]) == 1
        assert (safe_project_dir(pid) / "previews" / p_after["previews"][0]["file"]).exists()
        print(f"PASS Test 2: Auto Edit + B-Roll + Teal-Orange Preview v1 in {round(time.time() - t_edit, 2)}s ->", p_after["previews"][0]["verified"]["resolution"])

        # Test 3: Feedback + Undo/Redo
        fb = requests.post(
            f"{BASE}/projects/{pid}/feedback",
            json={"feedback": "Make captions bigger and reduce zoom"},
            timeout=15,
        )
        assert fb.status_code == 200, fb.text
        fb_job = fb.json()["job"]["job_id"]
        j2: dict = {}
        for _ in range(180):
            j2 = requests.get(f"{BASE}/jobs/{fb_job}", timeout=10).json()["job"]
            if j2["status"] in ("preview_ready", "failed", "cancelled"):
                break
            time.sleep(0.5)
        assert j2.get("status") == "preview_ready", j2
        u = requests.post(f"{BASE}/projects/{pid}/undo", timeout=10)
        assert u.status_code == 200 and u.json()["project"]["current_plan_version"] == 1
        r = requests.post(f"{BASE}/projects/{pid}/redo", timeout=10)
        assert r.status_code == 200 and r.json()["project"]["current_plan_version"] == 2
        print("PASS Test 3: Feedback Revision v2 & Undo/Redo")

        # Test 4: Approval & Final Export
        ex = requests.post(
            f"{BASE}/projects/{pid}/export",
            json={"resolution": "720p", "fps": 24, "bitrate_kbps": 2000},
            timeout=15,
        )
        assert ex.status_code == 200, ex.text
        ex_job = ex.json()["job"]["job_id"]
        j3: dict = {}
        for _ in range(180):
            j3 = requests.get(f"{BASE}/jobs/{ex_job}", timeout=10).json()["job"]
            if j3["status"] in ("completed", "failed", "cancelled"):
                break
            time.sleep(0.5)
        assert j3.get("status") == "completed", j3
        p_exp = requests.get(f"{BASE}/projects/{pid}", timeout=10).json()["project"]
        assert len(p_exp["exports"]) == 1
        exp_file = safe_project_dir(pid) / "exports" / p_exp["exports"][0]["file"]
        assert exp_file.exists() and exp_file.stat().st_size > 1000
        print("PASS Test 4: Verified Final Export ->", p_exp["exports"][0]["verified"]["resolution"], p_exp["exports"][0]["verified"]["encoder_used"])

        # Test 5: Invalid Media
        bad = requests.post(
            f"{BASE}/projects/import",
            data={"name": "Bad"},
            files={"file": ("corrupt.mp4", b"NOT_A_REAL_VIDEO_FILE_BYTES_" * 10, "video/mp4")},
            timeout=15,
        )
        assert bad.status_code == 400, bad.text
        print("PASS Test 5: Invalid/Corrupt Media rejected cleanly (400)")

        # Test 5b: Suggest 4 AI Song & Style Demos (with benchmark)
        t_demos = time.time()
        sd = requests.post(f"{BASE}/projects/{pid}/suggest-demos", json={"mute_original": True}, timeout=15)
        assert sd.status_code == 200, sd.text
        sd_job = sd.json()["job"]["job_id"]
        j4: dict = {}
        for _ in range(240):
            j4 = requests.get(f"{BASE}/jobs/{sd_job}", timeout=10).json()["job"]
            if j4["status"] in ("preview_ready", "failed", "cancelled"):
                break
            time.sleep(0.5)
        assert j4.get("status") == "preview_ready", j4
        p_demos = requests.get(f"{BASE}/projects/{pid}", timeout=10).json()["project"]
        assert len(p_demos.get("suggested_demos") or []) == 4
        print(f"PASS Test 5b: Generated 4 AI Style & Song Demos in {round(time.time() - t_demos, 2)}s")

        # Cleanup test project
        d = requests.delete(f"{BASE}/projects/{pid}", timeout=10)
        assert d.status_code == 200
        print("ALL E2E VIDEO STUDIO TESTS PASSED!")


if __name__ == "__main__":
    run_e2e()
