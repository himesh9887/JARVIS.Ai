"""
ZARA — Main Application Server.

FastAPI backend with WebSocket for real-time communication.
"""

import asyncio
import base64
import json
import random
import time
import uuid
from contextlib import asynccontextmanager
from datetime import datetime
from pathlib import Path

from fastapi import FastAPI, WebSocket, WebSocketDisconnect, Request
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse
from fastapi.middleware.cors import CORSMiddleware

from app.core.config.settings import get_config
from app.core.brain.manager import BrainManager
from app.core.conversation.engine import ConversationEngine, is_stop_phrase
from app.memory.manager import MemoryManager
from app.tools.registry import create_tool_registry
from app.security.permissions import PermissionManager
from app.security.audit import AuditLogger
from app.tasks.manager import TaskManager
from app.tasks.models import TaskState, ReminderStatus
from app.tasks.reminders import get_reminder_store
from app.security.pairing import get_pairing_token, is_authorized, is_local_host
from app.utils.network import get_lan_ip
from app.utils.logger import setup_logging, get_logger

log = get_logger("main")

GREETINGS_MORNING = [
    "Good morning boss ☀️ Zara online hai. Kaise ho? Batao, aaj kya karna hai.",
    "Morning boss 😄 Zara ready hai. Aaj ka pehla kaam kya hai?",
    "Good morning Himesh ☀️ Zara online hai. Kya scene hai aaj?",
]
GREETINGS_AFTERNOON = [
    "Good afternoon boss 😄 Zara ready hai. Batao, aaj ka mission kya hai?",
    "Hey boss 😄 Zara online hai. Kya scene hai aaj?",
    "Hey Himesh 😄 I'm ready. Aaj kis mission pe chalein?",
]
GREETINGS_EVENING = [
    "Good evening boss 🌆 Zara online hai. Din kaisa gaya?",
    "Evening boss! Zara ready hai. Batao, aaj kya karna hai?",
]
GREETINGS_NIGHT = [
    "Good night boss 🌙 Agar koi last-minute kaam hai toh batao.",
    "Late night session boss? 🌙 Zara ready hai, batao kya karna hai.",
]


def _startup_greeting() -> str:
    """Pick a natural, time-aware, varied greeting."""
    hour = datetime.now().hour
    if 5 <= hour < 12:
        pool = GREETINGS_MORNING
    elif 12 <= hour < 17:
        pool = GREETINGS_AFTERNOON
    elif 17 <= hour < 21:
        pool = GREETINGS_EVENING
    else:
        pool = GREETINGS_NIGHT
    return random.choice(pool)


# Global components
brain: BrainManager | None = None
memory: MemoryManager | None = None
conversation: ConversationEngine | None = None
task_manager: TaskManager | None = None
edge_tts_ready: bool = False
tts_provider_instance = None  # EdgeTTSProvider singleton

# Reminder scheduling
_active_connections: set[WebSocket] = set()
_reminder_scheduler_task: asyncio.Task | None = None
REMINDER_POLL_SECONDS = 20


async def _broadcast_json(payload: dict) -> None:
    """Push a message to every currently-connected dashboard client."""
    dead = []
    for ws in _active_connections:
        try:
            await ws.send_json(payload)
        except Exception:
            dead.append(ws)
    for ws in dead:
        _active_connections.discard(ws)


def _reminder_due_message(title: str, description: str) -> str:
    text = f"Boss, reminder — {title}."
    if description:
        text += f" {description}"
    return text


async def _reminder_scheduler_loop() -> None:
    """Polls for due reminders and broadcasts them to all connected clients.
    Runs an immediate check before the first sleep so a reminder that came due
    while the server was offline still fires on startup instead of being lost."""
    store = get_reminder_store()
    while True:
        try:
            due = await store.get_due_unnotified()
            for reminder in due:
                await store.mark_notified(reminder.id)
                from app.voice.emotion import classify_emotion
                text = _reminder_due_message(reminder.title, reminder.description)
                await _broadcast_json({
                    "type": "reminder_due",
                    "data": {
                        "text": text,
                        "reminder": reminder.to_dict(),
                        "emotion": classify_emotion(text),
                    },
                })
                log.info(f"Reminder fired: {reminder.id} — {reminder.title}")
        except Exception as e:
            log.error(f"Reminder scheduler error: {e}")
        await asyncio.sleep(REMINDER_POLL_SECONDS)


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Application startup and shutdown."""
    global brain, memory, conversation, task_manager

    config = get_config()

    # Setup logging
    setup_logging(
        level=config.server.log_level,
        log_dir=str(config.project_root / "data" / "logs"),
    )
    log.info("=" * 60)
    log.info("  ZARA — Personal AI Assistant")
    log.info("=" * 60)

    # Validate configuration
    validation = config.validate()
    for error in validation["errors"]:
        log.error(f"Config Error: {error}")
    for warning in validation["warnings"]:
        log.warning(f"Config Warning: {warning}")

    # Initialize Brain
    brain = BrainManager()
    brain_ready = brain.initialize()
    if brain_ready:
        log.info(f"AI Brain: READY ({brain.get_active_provider().name})")
    else:
        log.warning("AI Brain: NOT READY — No API key configured")

    # Initialize Memory
    memory = MemoryManager()
    await memory.initialize()
    log.info("Memory System: READY")

    # Initialize TTS provider with disk cache
    global edge_tts_ready, tts_provider_instance
    try:
        from app.voice.tts import load_saved_voice
        saved_voice = load_saved_voice()
        if saved_voice:
            config.voice.tts_voice = saved_voice
    except Exception:
        pass
    if config.voice.tts_provider == "edge":
        try:
            from app.voice.tts import EdgeTTSProvider
            cache_dir = config.project_root / "data" / "cache" / "tts"
            tts_provider_instance = EdgeTTSProvider(cache_dir=cache_dir)
            # Verify the Edge TTS voice is actually reachable (fast fail so startup stays snappy)
            await asyncio.wait_for(
                tts_provider_instance.synthesize("test", voice=config.voice.tts_voice),
                timeout=4,
            )
            edge_tts_ready = True
            log.info(f"Voice System: READY (edge neural voice: {config.voice.tts_voice})")
        except Exception as e:
            edge_tts_ready = False
            log.warning(f"Voice System: Edge TTS unavailable ({e!r}), falling back to browser voice for now")
    else:
        log.info("Voice System: READY (browser speechSynthesis)")

    # Initialize Tools
    tools = create_tool_registry()
    log.info(f"Tool System: READY ({tools.count} tools)")

    # Initialize Security
    permissions = PermissionManager()
    audit = AuditLogger()
    log.info("Security System: READY")

    # Initialize Task Manager
    task_manager = TaskManager()
    log.info("Task Manager: READY")

    # Initialize Reminder Store + background scheduler
    global _reminder_scheduler_task
    reminder_store = get_reminder_store()
    await reminder_store.initialize()
    _reminder_scheduler_task = asyncio.create_task(_reminder_scheduler_loop())
    log.info("Reminder Scheduler: READY")

    # Initialize Conversation Engine
    conversation = ConversationEngine(
        brain=brain,
        memory=memory,
        tools=tools,
        permissions=permissions,
        audit=audit,
        task_manager=task_manager,
    )
    log.info("Conversation Engine: READY")

    # Overall status
    status_lines = ["SYSTEM READY" if brain_ready else "SYSTEM READY WITH WARNINGS"]
    if not brain_ready:
        status_lines.append("Set an API key in .env to enable AI features")

    log.info("=" * 60)
    for line in status_lines:
        log.info(f"  {line}")
    log.info(f"  Desktop dashboard: http://127.0.0.1:{config.server.port}")

    lan_ip = get_lan_ip()
    if lan_ip and lan_ip != "127.0.0.1":
        pairing_url = f"http://{lan_ip}:{config.server.port}/?token={get_pairing_token()}"
        log.info(f"  Mobile pairing link (same WiFi): {pairing_url}")
    else:
        log.info("  Mobile pairing link: unavailable (no LAN network detected)")
    log.info("=" * 60)

    yield

    # Shutdown
    if _reminder_scheduler_task:
        _reminder_scheduler_task.cancel()

    from app.tools.browser.tools import get_browser_session
    browser_session = get_browser_session()
    if browser_session.is_active:
        await browser_session.close()

    log.info("ZARA shutting down...")


app = FastAPI(title="ZARA", lifespan=lifespan)

# CORS — set CORS_ORIGINS in Render env (comma-separated, e.g. https://your-zara.vercel.app)
import os as _os
_raw_origins = _os.getenv("CORS_ORIGINS", "*").strip()
_cors_origins = ["*"] if _raw_origins == "*" else [o.strip() for o in _raw_origins.split(",") if o.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def pairing_gate(request: Request, call_next):
    """The desktop itself (127.0.0.1/::1) is always trusted; any other
    origin (a phone over LAN) must present the pairing token — see
    app/security/pairing.py. Only gates the API — the static dashboard shell
    itself loads for anyone so the pairing page can render its instructions."""
    if request.url.path.startswith("/api"):
        client_host = request.client.host if request.client else None
        token = request.headers.get("X-Zara-Token") or request.query_params.get("token")
        if not is_authorized(client_host, token):
            return JSONResponse({"error": "pairing_required"}, status_code=401)
    return await call_next(request)


# Serve frontend static files
frontend_path = Path(__file__).parent.parent / "frontend" / "dist"
frontend_dev_path = Path(__file__).parent.parent / "frontend"


@app.get("/")
async def serve_index():
    """Serve the frontend."""
    # Try production build first
    if (frontend_path / "index.html").exists():
        return FileResponse(frontend_path / "index.html")
    # Fallback to dev
    if (frontend_dev_path / "index.html").exists():
        return FileResponse(frontend_dev_path / "index.html")
    return JSONResponse({"message": "ZARA API is running. Frontend not built yet."})


# Mount static files
if frontend_path.exists():
    app.mount("/assets", StaticFiles(directory=frontend_path / "assets"), name="assets")
elif (frontend_dev_path / "src").exists():
    app.mount("/src", StaticFiles(directory=frontend_dev_path / "src"), name="src")

if (frontend_dev_path / "icons").exists():
    app.mount("/icons", StaticFiles(directory=frontend_dev_path / "icons"), name="icons")


@app.get("/manifest.json")
async def serve_manifest():
    """PWA manifest — lets 'Add to Home Screen' install ZARA as a standalone app."""
    return FileResponse(frontend_dev_path / "manifest.json", media_type="application/manifest+json")


@app.get("/sw.js")
async def serve_service_worker():
    """PWA service worker — caches the static app shell only. AI/voice/tools
    still require the backend and internet, exactly as without the PWA."""
    return FileResponse(frontend_dev_path / "sw.js", media_type="application/javascript")


def _compute_health() -> dict:
    """Health percentage computed from actual component readiness — never a
    hard-coded number. Shared by the REST status endpoint and the WebSocket
    status handler so both report the same real state."""
    components = {
        "brain": bool(brain and brain.get_active_provider()),
        "memory": memory is not None,
        "tools": bool(conversation and conversation.tools.count > 0),
        "voice": True,  # browser speechSynthesis is always a valid fallback
        "task_manager": task_manager is not None,
    }
    percent = round(100 * sum(components.values()) / len(components))
    return {"percent": percent, "components": components}


@app.get("/health")
async def health_check():
    """Lightweight health check endpoint for Render / uptime monitors."""
    return {"status": "ok", "service": "zara-ai-backend"}


@app.get("/api/agents")
async def get_agents():
    """Return the HR / Chief Brain roster, live agent status, and recent delegations."""
    from app.core.agents.orchestrator import get_orchestrator
    return get_orchestrator().get_snapshot()


@app.get("/api/profile")
async def get_profile():
    """Return the owner's editable Human-Brain profile memory."""
    from app.memory.profile import load_profile
    return {"profile": load_profile()}


@app.post("/api/profile")
async def update_profile(request: Request):
    """Update the owner's Human-Brain profile memory and saved contacts."""
    try:
        payload = await request.json()
    except Exception:
        return JSONResponse({"error": "invalid_json"}, status_code=400)
    from app.memory.profile import save_profile
    updated = save_profile(payload if isinstance(payload, dict) else {})
    return {"success": True, "profile": updated}


@app.get("/api/camera/latest")
async def get_latest_camera():
    """Serve the most recent webcam snapshot captured by LENS."""
    config = get_config()
    cam_dir = config.project_root / "data" / "camera"
    if not cam_dir.exists():
        return JSONResponse({"error": "no_camera_snapshot"}, status_code=404)
    files = sorted(cam_dir.glob("*.png"), key=lambda p: p.stat().st_mtime, reverse=True)
    if not files:
        return JSONResponse({"error": "no_camera_snapshot"}, status_code=404)
    return FileResponse(files[0], media_type="image/png", headers={"Cache-Control": "no-store"})


@app.get("/api/status")
async def get_status():
    """Get ZARA system status, including a health percentage computed from
    actual component readiness — never a hard-coded number."""
    config = get_config()
    return {
        "status": "ready" if brain and brain.get_active_provider() else "limited",
        "brain": brain.status if brain else {"active_provider": None},
        "task": task_manager.get_status() if task_manager else {},
        "memory": await memory.get_stats() if memory else {},
        "voice": {
            "provider": "edge" if edge_tts_ready else "browser",
            "voice": config.voice.tts_voice,
        },
        "health": _compute_health(),
    }


@app.post("/api/provider")
async def switch_provider(request: Request):
    """Switch the active AI provider at runtime from the dashboard."""
    if not brain:
        return JSONResponse({"error": "not_ready"}, status_code=503)
    try:
        payload = await request.json()
    except Exception:
        return JSONResponse({"error": "invalid_json"}, status_code=400)

    provider_name = (payload.get("provider") or "").strip().lower()
    if not provider_name:
        return JSONResponse({"error": "provider_required"}, status_code=400)

    ok = brain.set_active_provider(provider_name)
    if not ok:
        return JSONResponse(
            {"error": "provider_unavailable", "message": f"Provider '{provider_name}' is not configured or unavailable."},
            status_code=400,
        )
    return {"success": True, "brain": brain.status}


@app.get("/api/system/metrics")
async def get_system_metrics():
    """Live laptop telemetry for the Control Center dashboard."""
    import platform
    import psutil
    from app.tools.system.tools import _battery_info, _wifi_info

    try:
        mem = psutil.virtual_memory()
        disk = psutil.disk_usage("/")
        boot_ts = psutil.boot_time()
        uptime_s = max(0, int(time.time() - boot_ts))
        hours, rem = divmod(uptime_s, 3600)
        mins = rem // 60

        grouped: dict[str, dict] = {}
        for proc in psutil.process_iter(["name", "memory_info", "cpu_percent"]):
            try:
                name = (proc.info.get("name") or "").strip()
                if not name or name.lower() in ("system idle process", "system", "registry"):
                    continue
                m = proc.info.get("memory_info")
                mem_mb = round((m.rss if m else 0) / (1024 * 1024), 1)
                cpu = round(float(proc.info.get("cpu_percent") or 0.0), 1)
                if name in grouped:
                    grouped[name]["memory_mb"] = round(grouped[name]["memory_mb"] + mem_mb, 1)
                    grouped[name]["instances"] += 1
                else:
                    grouped[name] = {"name": name, "memory_mb": mem_mb, "cpu_percent": cpu, "instances": 1}
            except (psutil.NoSuchProcess, psutil.AccessDenied):
                continue

        top_apps = sorted(grouped.values(), key=lambda p: p["memory_mb"], reverse=True)[:10]

        brightness = None
        try:
            import screen_brightness_control as sbc
            b = sbc.get_brightness()
            brightness = int(b[0]) if isinstance(b, list) and b else int(b)
        except Exception:
            brightness = None

        return {
            "os": f"{platform.system()} {platform.release()}",
            "hostname": platform.node(),
            "cpu_percent": psutil.cpu_percent(interval=None),
            "cpu_count": psutil.cpu_count() or 1,
            "memory_percent": mem.percent,
            "memory_used_gb": round(mem.used / (1024 ** 3), 1),
            "memory_total_gb": round(mem.total / (1024 ** 3), 1),
            "disk_percent": round(disk.percent, 1),
            "disk_used_gb": round(disk.used / (1024 ** 3), 1),
            "disk_total_gb": round(disk.total / (1024 ** 3), 1),
            "uptime": f"{hours}h {mins}m",
            "brightness": brightness,
            **_battery_info(),
            **_wifi_info(),
            "top_apps": top_apps,
            "timestamp": datetime.now().isoformat(),
        }
    except Exception as e:
        log.error(f"System metrics error: {e}")
        return JSONResponse({"error": "metrics_failed", "detail": str(e)}, status_code=500)


@app.get("/api/screenshots/latest")
async def get_latest_screenshot():
    """Return the most recent screenshot image captured by ZARA."""
    config = get_config()
    shots_dir = config.project_root / "data" / "screenshots"
    if not shots_dir.exists():
        return JSONResponse({"error": "no_screenshots"}, status_code=404)
    files = sorted(shots_dir.glob("*.png"), key=lambda p: p.stat().st_mtime, reverse=True)
    if not files:
        return JSONResponse({"error": "no_screenshots"}, status_code=404)
    return FileResponse(files[0], media_type="image/png", headers={"Cache-Control": "no-store"})


@app.get("/api/mobile/info")
async def get_mobile_info(request: Request):
    """Return mobile PWA install & LAN pairing information.
    Only exposes the pairing URL to the local desktop host itself."""
    config = get_config()
    lan_ip = get_lan_ip()
    client_host = request.client.host if request.client else None
    is_local = is_local_host(client_host)
    is_lan_enabled = config.server.host in ("0.0.0.0", "::")

    pairing_url = None
    if is_local and lan_ip and lan_ip != "127.0.0.1":
        pairing_url = f"http://{lan_ip}:{config.server.port}/?token={get_pairing_token()}"

    return {
        "lan_ip": lan_ip,
        "port": config.server.port,
        "host": config.server.host,
        "is_lan_enabled": is_lan_enabled,
        "is_local": is_local,
        "pairing_url": pairing_url,
        "local_url": f"http://127.0.0.1:{config.server.port}",
    }


@app.get("/api/tools")
async def get_tools():
    """List available tools."""
    if conversation:
        return {"tools": conversation.tools.list_tools()}
    return {"tools": []}


@app.get("/api/settings")
async def get_settings():
    """Get runtime-adjustable security settings (confirmation policy)."""
    if not conversation:
        return {"confirm_high": True, "confirm_medium": True}
    return conversation.permissions.confirmation_policy


@app.post("/api/settings")
async def update_settings(request: Request):
    """Update runtime-adjustable security settings — actually changes
    confirmation enforcement immediately, not just a display toggle."""
    if not conversation:
        return JSONResponse({"error": "not_ready"}, status_code=503)
    try:
        payload = await request.json()
    except Exception:
        return JSONResponse({"error": "invalid_json"}, status_code=400)

    conversation.permissions.set_confirmation_policy(
        confirm_high=payload.get("confirm_high"),
        confirm_medium=payload.get("confirm_medium"),
    )
    return conversation.permissions.confirmation_policy


@app.get("/api/memory")
async def get_memories():
    """Get stored memories."""
    if memory:
        memories = await memory.get_all_memories()
        return {"memories": [m.to_dict() for m in memories]}
    return {"memories": []}


@app.post("/api/memory")
async def add_memory(request: Request):
    """Add a memory entry directly from the dashboard's Memory panel."""
    if not memory:
        return JSONResponse({"error": "not_ready"}, status_code=503)
    try:
        payload = await request.json()
    except Exception:
        return JSONResponse({"error": "invalid_json"}, status_code=400)

    content = (payload.get("content") or "").strip()
    if not content:
        return JSONResponse({"error": "content_required"}, status_code=400)

    from app.memory.models import MemoryCategory, MemoryType
    memory_id = await memory.remember(
        content=content,
        category=MemoryCategory.PERSISTENT,
        memory_type=MemoryType.GENERAL,
    )
    return {"id": memory_id, "success": bool(memory_id)}


@app.delete("/api/memory/{memory_id}")
async def delete_memory(memory_id: str):
    """Delete a single memory by ID from the dashboard's Memory panel."""
    if not memory:
        return JSONResponse({"error": "not_ready"}, status_code=503)
    deleted = await memory.delete_by_id(memory_id)
    if not deleted:
        return JSONResponse({"error": "not_found"}, status_code=404)
    return {"success": True}


@app.get("/api/reminders")
async def get_reminders(filter: str = "all"):
    """Get reminders, optionally filtered (today/upcoming/completed/overdue/all),
    plus counts for each bucket so the dashboard can render tab badges."""
    store = get_reminder_store()
    reminders = await store.list_by_filter(filter) if filter != "all" else await store.get_all()
    counts = await store.get_counts()
    return {"reminders": [r.to_dict() for r in reminders], "counts": counts}


@app.post("/api/reminders")
async def create_reminder_endpoint(request: Request):
    """Manually create a reminder from the dashboard's Reminders panel —
    bypasses the AI entirely, same pattern as /api/memory."""
    try:
        payload = await request.json()
    except Exception:
        return JSONResponse({"error": "invalid_json"}, status_code=400)

    title = (payload.get("title") or "").strip()
    due_at = (payload.get("due_at") or "").strip()
    if not title or not due_at:
        return JSONResponse({"error": "title_and_due_at_required"}, status_code=400)

    from app.tools.reminders.tools import CreateReminderTool
    result = await CreateReminderTool().execute(
        title=title,
        due_at=due_at,
        recurrence=payload.get("recurrence", "none"),
        description=payload.get("description", ""),
    )
    if not result.success:
        return JSONResponse({"error": result.error or "create_failed", "message": result.message}, status_code=400)
    return {"success": True, "reminder": result.data}


@app.patch("/api/reminders/{reminder_id}")
async def update_reminder_endpoint(reminder_id: str, request: Request):
    """Mark a reminder completed/cancelled from the dashboard."""
    try:
        payload = await request.json()
    except Exception:
        return JSONResponse({"error": "invalid_json"}, status_code=400)

    status = payload.get("status")
    try:
        status_enum = ReminderStatus(status)
    except ValueError:
        return JSONResponse({"error": "invalid_status"}, status_code=400)

    store = get_reminder_store()
    updated = await store.update_status(reminder_id, status_enum)
    if not updated:
        return JSONResponse({"error": "not_found"}, status_code=404)
    return {"success": True}


@app.delete("/api/reminders/{reminder_id}")
async def delete_reminder_endpoint(reminder_id: str):
    """Delete a reminder from the dashboard's Reminders panel."""
    store = get_reminder_store()
    deleted = await store.delete(reminder_id)
    if not deleted:
        return JSONResponse({"error": "not_found"}, status_code=404)
    return {"success": True}


@app.post("/api/tools/execute")
async def execute_tool_direct(request: Request):
    """Directly execute a tool (used by dashboard Quick Actions) — bypasses
    the AI/LLM entirely so it's instant and doesn't spend AI provider quota,
    but still goes through the exact same permission/risk checks as an
    AI-initiated tool call. Never executes anything that needs confirmation."""
    if not conversation:
        return JSONResponse({"error": "not_ready"}, status_code=503)
    try:
        payload = await request.json()
    except Exception:
        return JSONResponse({"error": "invalid_json"}, status_code=400)

    tool_name = payload.get("tool")
    args = payload.get("args") or {}
    if not tool_name:
        return JSONResponse({"error": "tool_required"}, status_code=400)

    tool = conversation.tools.get(tool_name)
    if not tool:
        return JSONResponse({"error": "tool_not_found"}, status_code=404)

    # Dynamic, argument-aware assessment — not just the tool's static risk
    # level — so e.g. a Quick Action write_file call that would overwrite an
    # existing file is still caught, matching the chat/tool-call path.
    risk_info = conversation.permissions.assess_risk(tool_name, args, base_risk_level=tool.risk_level)
    if risk_info.get("blocked"):
        return JSONResponse(
            {"error": "blocked", "message": "This action is blocked for safety."},
            status_code=403,
        )
    if risk_info.get("needs_confirmation"):
        return JSONResponse(
            {"error": "confirmation_required", "message": "This action needs confirmation — use chat instead."},
            status_code=409,
        )

    result = await conversation.tools.execute(tool_name, **args)
    conversation.audit.log_tool_execution(tool_name, args, result.success, risk_level=tool.risk_level.value)
    return result.to_dict()


@app.post("/api/tts")
async def text_to_speech(request: Request):
    """Synthesize speech via Edge neural TTS. Frontend falls back to browser
    speechSynthesis on any non-200 response — this never pretends to succeed.

    Deliberately does NOT gate on the cached startup `edge_tts_ready` flag —
    that was a one-time probe and a single transient timeout there used to
    permanently downgrade the whole session to browser voice. Every call
    gets a real attempt, and updates that flag from its own actual outcome
    so /api/status reflects current reality, not a stale snapshot."""
    global edge_tts_ready
    try:
        payload = await request.json()
    except Exception:
        return JSONResponse({"error": "invalid_json"}, status_code=400)

    text = (payload.get("text") or "").strip()
    if not text:
        return JSONResponse({"error": "text_required"}, status_code=400)

    config = get_config()
    rate = float(payload.get("rate", 1.0))
    volume = float(payload.get("volume", 1.0))
    pitch_hz = float(payload.get("pitch_hz", 0.0))
    voice = payload.get("voice") or config.voice.tts_voice

    try:
        from app.voice.tts import synthesize
        audio = await asyncio.wait_for(
            synthesize(text[:2000], voice=voice, rate=rate, volume=volume, pitch_hz=pitch_hz),
            timeout=20,
        )
        edge_tts_ready = True
        return Response(content=audio, media_type="audio/mpeg")
    except Exception as e:
        edge_tts_ready = False
        log.error(f"TTS synthesis failed: {e!r}")
        return JSONResponse({"error": "synthesis_failed", "detail": repr(e)}, status_code=502)


@app.post("/api/tts/chunked")
async def text_to_speech_chunked(request: Request):
    """Sentence-level chunked TTS: splits text into sentences and streams
    each synthesized chunk to the client as soon as it's ready (newline-
    delimited JSON), instead of waiting for every sentence to finish before
    responding. This is what lets the frontend start playing sentence 1
    while sentence 2+ are still being synthesized on the server, instead of
    waiting for the whole reply to render before any audio plays.

    Each streamed line has the same shape the old batched response's array
    elements had: {audio, text, emotion, pause_after_ms} — the frontend's
    chunk-consumption logic (play/pause) is otherwise unchanged."""
    try:
        payload = await request.json()
    except Exception:
        return JSONResponse({"error": "invalid_json"}, status_code=400)

    text = (payload.get("text") or "").strip()
    if not text:
        return JSONResponse({"error": "text_required"}, status_code=400)

    config = get_config()
    base_rate = float(payload.get("rate", 1.0))
    volume = float(payload.get("volume", 1.0))
    voice = payload.get("voice") or config.voice.tts_voice

    from app.voice.voice_queue import chunk_for_speech, strip_emoji_for_tts
    from app.voice.tts import synthesize

    chunks = chunk_for_speech(text[:2000])
    if not chunks:
        return JSONResponse({"error": "no_text"}, status_code=400)

    async def _stream():
        global edge_tts_ready
        any_success = False
        stream_t0 = time.perf_counter()
        first_chunk_logged = False

        for chunk in chunks:
            tts_text = strip_emoji_for_tts(chunk["text"])
            if not tts_text:
                continue

            emotion = chunk["emotion"]
            effective_rate = max(0.5, min(2.0, base_rate + emotion["rate_delta"]))
            pitch_hz = emotion["pitch_hz"]

            try:
                audio = await asyncio.wait_for(
                    synthesize(tts_text, voice=voice, rate=effective_rate, volume=volume, pitch_hz=pitch_hz),
                    timeout=15,
                )
                line = {
                    "audio": base64.b64encode(audio).decode("ascii"),
                    "text": chunk["text"],
                    "emotion": emotion,
                    "pause_after_ms": chunk["pause_after_ms"],
                }
                any_success = True
            except Exception as e:
                log.warning(f"Chunked TTS failed for sentence: {e!r}")
                # Include the text so frontend can use browser TTS for this chunk
                line = {
                    "audio": None,
                    "text": chunk["text"],
                    "emotion": emotion,
                    "pause_after_ms": chunk["pause_after_ms"],
                }

            # Time-to-first-chunk is the server-side half of TTS latency (the
            # other half — time-to-first-AUDIBLE-audio — is measured
            # client-side in voice.js, since it also depends on network
            # transfer + browser decode/playback start). Logged once per
            # request, debug-only — never spoken or shown to Boss.
            if not first_chunk_logged:
                first_chunk_logged = True
                log.debug(f"[TTS] time_to_first_chunk_ms={round((time.perf_counter() - stream_t0) * 1000, 1)}")

            yield json.dumps(line) + "\n"

        edge_tts_ready = any_success

    return StreamingResponse(_stream(), media_type="application/x-ndjson")


@app.get("/api/voices")
async def get_voices():
    """List curated Hindi/English Male & Female neural voices + current active voice."""
    config = get_config()
    try:
        from app.voice.tts import list_all_voices, CURATED_VOICES
        voices = await list_all_voices()
        return {"voices": voices, "curated": CURATED_VOICES, "current_voice": config.voice.tts_voice}
    except Exception as e:
        log.error(f"Failed to list voices: {e}")
        from app.voice.tts import CURATED_VOICES
        return {"voices": CURATED_VOICES, "curated": CURATED_VOICES, "current_voice": config.voice.tts_voice}


@app.post("/api/voice/select")
async def select_voice(request: Request):
    """Switch ZARA's active neural TTS voice immediately and persist it."""
    try:
        payload = await request.json()
    except Exception:
        return JSONResponse({"error": "invalid_json"}, status_code=400)

    voice = str(payload.get("voice") or "").strip()
    if not voice or len(voice) > 80:
        return JSONResponse({"error": "voice_required"}, status_code=400)

    config = get_config()
    config.voice.tts_voice = voice
    from app.voice.tts import save_voice_pref
    save_voice_pref(voice)
    log.info(f"Active TTS voice changed to: {voice}")
    return {"success": True, "voice": voice}


@app.post("/api/stt/listen")
async def stt_listen(request: Request):
    """Server-side microphone STT fallback (sounddevice + speech_recognition).
    Works in ANY browser or webview — even where Web Speech API throws
    'network' errors (Electron, Antigravity preview tabs, Brave, Firefox)."""
    try:
        payload = await request.json()
    except Exception:
        payload = {}

    config = get_config()
    language = (payload.get("language") if isinstance(payload, dict) else None) or config.voice.language or "en-IN"
    timeout = float((payload.get("timeout") if isinstance(payload, dict) else None) or 7.0)
    timeout = max(2.0, min(15.0, timeout))

    from app.voice.stt import listen_once
    result = await listen_once(language=language, listen_timeout=timeout)
    return result


@app.post("/api/stt/transcribe")
async def stt_transcribe_upload(request: Request):
    """Transcribe a PCM WAV audio clip recorded directly on a mobile phone browser.
    Accepts raw audio/wav body with optional ?language=hi-IN|en-IN query param."""
    config = get_config()
    language = request.query_params.get("language") or config.voice.language or "en-IN"
    wav_bytes = await request.body()
    if not wav_bytes:
        return JSONResponse({"success": False, "error": "audio_required", "status": "empty_audio"}, status_code=400)
    if len(wav_bytes) > 8 * 1024 * 1024:
        return JSONResponse({"success": False, "error": "audio_too_large", "status": "too_large"}, status_code=413)

    from app.voice.stt import transcribe_wav_bytes
    return await transcribe_wav_bytes(wav_bytes, language=language)


@app.post("/api/voice/test")
async def test_voice(request: Request):
    """Synthesize a test phrase and return the audio. The frontend verifies
    actual playback before reporting success — never claims 'Voice Ready'
    unless audio was actually generated and played."""
    try:
        payload = await request.json()
    except Exception:
        payload = {}

    config = get_config()
    voice = (payload.get("voice") if payload else None) or config.voice.tts_voice
    if str(voice).lower().startswith("hi-in"):
        test_text = (
            "नमस्ते बॉस! मैं ज़ारा हूँ। "
            "यह नई आवाज़ कैसी लग रही है? बताइए, आज क्या काम करना है?"
        )
    else:
        test_text = (
            "Hello boss! Main Zara hoon. "
            "Voice test successful hai. Ye nayi awaaz kaisi lag rahi hai? "
            "Batao, aaj kya karna hai."
        )

    try:
        from app.voice.tts import synthesize
        audio = await asyncio.wait_for(
            synthesize(test_text, voice=voice),
            timeout=20,
        )
        return Response(content=audio, media_type="audio/mpeg")
    except Exception as e:
        log.error(f"Voice test failed: {e!r}")
        return JSONResponse({"error": "voice_test_failed", "detail": repr(e)}, status_code=502)


@app.websocket("/ws")
async def websocket_endpoint(ws: WebSocket):
    """Main WebSocket endpoint for real-time communication."""
    client_host = ws.client.host if ws.client else None
    token = ws.query_params.get("token")
    if not is_authorized(client_host, token):
        await ws.close(code=4401, reason="pairing_required")
        return

    await ws.accept()
    _active_connections.add(ws)
    log.info("Client connected via WebSocket")
    config = get_config()

    # Send initial status with a natural, varied greeting
    brain_ready = brain is not None and brain.get_active_provider() is not None
    await ws.send_json({
        "type": "status",
        "data": {
            "state": "idle",
            "brain_ready": brain_ready,
            "brain": brain.status if brain else {},
            "message": _startup_greeting() if brain_ready else "Zara chal rahi hai, but AI provider ke liye .env mein API key set karo.",
            "speak": brain_ready,
            "tts_provider": "edge" if edge_tts_ready else "browser",
            "tts_voice": get_config().voice.tts_voice,
            "auto_speak": get_config().voice.auto_speak,
            "health": _compute_health(),
            "task": task_manager.get_status() if task_manager else {},
        },
    })

    # Tracks the in-flight chat-processing task for this connection, so a
    # "cancel" message can actually interrupt it instead of the receive loop
    # being blocked until the AI call finishes.
    active_chat_task: asyncio.Task | None = None

    AI_CALL_TIMEOUT_SECONDS = 35
    AI_CALL_PROGRESS_PING_SECONDS = 6

    async def _safe_send(payload: dict) -> None:
        try:
            await ws.send_json(payload)
        except Exception:
            pass  # connection already closed — nothing to notify

    def _log_command(request_id: str, path: str, timings: dict, state: str) -> None:
        """One structured line per command — request_id ties it to the
        response the frontend received, timings break down where the time
        actually went (fast-path commands never touch ai_ms/tool_ms)."""
        parts = [f"request={request_id}", f"path={path}", f"state={state}"]
        for key in ("total_ms", "ai_ms", "tool_ms"):
            if key in timings:
                parts.append(f"{key}={timings[key]}")
        log.info(f"[COMMAND] {' '.join(parts)}")

    async def run_chat(user_text: str, request_id: str) -> None:
        nonlocal active_chat_task
        wall_t0 = time.perf_counter()
        work = asyncio.ensure_future(conversation.process_message(user_text))
        try:
            try:
                result = await asyncio.wait_for(asyncio.shield(work), timeout=AI_CALL_PROGRESS_PING_SECONDS)
            except asyncio.TimeoutError:
                await _safe_send({
                    "type": "response",
                    "data": {
                        "text": "Boss, ye thoda time lega. Main kaam kar rahi hoon...",
                        "state": "thinking",
                        "interim": True,
                        "request_id": request_id,
                    },
                })
                remaining = AI_CALL_TIMEOUT_SECONDS - AI_CALL_PROGRESS_PING_SECONDS
                result = await asyncio.wait_for(work, timeout=remaining)

            if result.get("tool_calls"):
                await _safe_send({"type": "tool_activity", "data": result["tool_calls"], "request_id": request_id})

            from app.voice.emotion import classify_emotion
            emotion = classify_emotion(result["response"]) if not result.get("needs_confirmation") else None

            await _safe_send({
                "type": "response",
                "data": {
                    "text": result["response"],
                    "state": result["state"],
                    "needs_confirmation": result.get("needs_confirmation", False),
                    "needs_question": result.get("needs_question", False),
                    "question_data": result.get("question_data"),
                    "client_action": result.get("client_action"),
                    "guest_mode": result.get("guest_mode"),
                    "auto_listen": result.get("auto_listen", False),
                    "agent": result.get("agent"),
                    "emotion": emotion,
                    "request_id": request_id,
                },
            })
            _log_command(request_id, result.get("path", "unknown"), result.get("timings", {}), result["state"])

        except asyncio.CancelledError:
            if not work.done():
                work.cancel()
            task_manager.cancel_task()
            await _safe_send({
                "type": "response",
                "data": {"text": "Okay boss, is kaam ko rok diya.", "state": "cancelled", "request_id": request_id},
            })
            _log_command(request_id, "cancelled", {"total_ms": round((time.perf_counter() - wall_t0) * 1000, 1)}, "cancelled")

        except asyncio.TimeoutError:
            if not work.done():
                work.cancel()
            task_manager.fail_task("AI response timed out")
            log.error(f"AI chat timed out after {AI_CALL_TIMEOUT_SECONDS}s")
            await _safe_send({
                "type": "response",
                "data": {
                    "text": "Boss, isme kaafi time lag raha hai aur response nahi aaya. Try again karein?",
                    "state": "failed",
                    "request_id": request_id,
                },
            })
            _log_command(request_id, "timeout", {"total_ms": round((time.perf_counter() - wall_t0) * 1000, 1)}, "failed")

        except Exception as e:
            task_manager.fail_task(str(e))
            log.error(f"Message processing error: {e}")
            await _safe_send({
                "type": "response",
                "data": {
                    "text": "Kuch gadbad ho gayi mere is taraf se. Maine logs mein detail daal di hai — thodi der mein phir try karein.",
                    "state": "failed",
                    "request_id": request_id,
                },
            })
            _log_command(request_id, "error", {"total_ms": round((time.perf_counter() - wall_t0) * 1000, 1)}, "failed")
        finally:
            active_chat_task = None

    try:
        while True:
            data = await ws.receive_text()
            message = json.loads(data)
            msg_type = message.get("type", "")

            if msg_type == "chat":
                user_text = message.get("text", "").strip()
                if not user_text:
                    continue
                # The frontend generates one per send so it can recognize (and
                # discard/not-speak) a stale response that arrives after a
                # newer request has already superseded it. Fall back to a
                # server-generated id for any client that doesn't send one.
                request_id = str(message.get("request_id") or uuid.uuid4().hex[:8])

                # A stop/cancel word typed as chat (e.g. via voice) must be able to
                # interrupt an in-flight task, not be queued behind the busy-guard below.
                if is_stop_phrase(user_text, wake_word=config.voice.wake_word):
                    if active_chat_task and not active_chat_task.done():
                        active_chat_task.cancel()
                    else:
                        task_manager.cancel_task()
                        await ws.send_json({
                            "type": "response",
                            "data": {"text": "Okay boss, kuch chal hi nahi raha tha abhi.", "state": "idle", "request_id": request_id},
                        })
                    continue

                if active_chat_task and not active_chat_task.done():
                    await ws.send_json({
                        "type": "response",
                        "data": {
                            "text": "Boss, ek kaam already chal raha hai — pehle 'stop' bolo ya wait karo.",
                            "state": "thinking",
                            "request_id": request_id,
                        },
                    })
                    continue

                # Send thinking state
                await ws.send_json({"type": "state", "data": {"state": "thinking"}})

                if not conversation or not brain or not brain.get_active_provider():
                    await ws.send_json({
                        "type": "response",
                        "data": {
                            "text": "Zara abhi fully configured nahi hai. .env file mein AI API key add karke restart karein.",
                            "state": "idle",
                            "request_id": request_id,
                        },
                    })
                    continue

                active_chat_task = asyncio.create_task(run_chat(user_text, request_id))

            elif msg_type == "status":
                status = {
                    "state": task_manager.state.value if task_manager else "idle",
                    "brain": brain.status if brain else {},
                    "memory": await memory.get_stats() if memory else {},
                    "task": task_manager.get_status() if task_manager else {},
                    "health": _compute_health(),
                    "tts_provider": "edge" if edge_tts_ready else "browser",
                    "tts_voice": get_config().voice.tts_voice,
                }
                await ws.send_json({"type": "status", "data": status})

            elif msg_type == "ping":
                await ws.send_json({"type": "pong", "ts": time.time()})

            elif msg_type == "guest_mode":
                if conversation:
                    enabled = bool(message.get("enabled", False))
                    conversation.guest_mode = enabled
                    await ws.send_json({
                        "type": "response",
                        "data": {
                            "text": (
                                "Namaste! Main Zara hoon, Himesh ki AI assistant. Boliye, main aapse kya baat karoon?"
                                if enabled
                                else "Welcome back boss! Guest mode off kar diya."
                            ),
                            "state": "idle",
                            "guest_mode": enabled,
                            "auto_listen": enabled,
                        },
                    })

            elif msg_type == "cancel":
                if active_chat_task and not active_chat_task.done():
                    active_chat_task.cancel()
                else:
                    if task_manager:
                        task_manager.cancel_task()
                    await ws.send_json({"type": "state", "data": {"state": "idle"}})

    except WebSocketDisconnect:
        log.info("Client disconnected")
    except Exception as e:
        log.error(f"WebSocket error: {e}")
    finally:
        _active_connections.discard(ws)


def start():
    """Start the ZARA server."""
    import uvicorn
    config = get_config()
    uvicorn.run(
        "app.main:app",
        host=config.server.host,
        port=config.server.port,
        reload=config.server.debug,
        log_level=config.server.log_level.lower(),
    )


if __name__ == "__main__":
    start()
