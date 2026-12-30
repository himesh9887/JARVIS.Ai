# AURA AI — Complete Full-Stack AI Assistant Platform

A modular, ChatGPT-inspired AI Assistant platform built cleanly inside `ai-assistant/` without modifying the existing root Python **ZARA** application.

- **Frontend**: React 18 + Vite + TypeScript + Tailwind CSS
- **Backend**: Node.js + Express + TypeScript (`node:sqlite` locally + PostgreSQL migration in `backend/migrations/001_init_postgres.sql`)

## Completed Modules (Implemented & Build/Test Verified)
1. **Smart AI Chat System**: SSE streaming (`res.on('close')` safe abort), Hindi/Hinglish/English support, **9 selectable AI personalities**, conversation CRUD/search/saved/rename/delete/export `.md`, edit user message & re-send, read-only share links (with revoke), AI conversation summary, copy/feedback/regenerate/read-aloud, long-term memory with consent toggle, syntax-styled code blocks with copy & download buttons.
2. **Advanced Voice Assistant**: Dedicated real-time voice mode (`VoiceAssistantView`) with animated orb, hands-free loop, barge-in interrupt, Web Speech STT, live transcript, ElevenLabs primary streaming TTS (`eleven_multilingual_v2`), EN/HI previews, `AudioPlayerBar` (play/pause/stop/scrubber/speed/volume), auto-play toggle, usage tracking, and ConvAI signed-URL helper.
3. **AI Coding Assistant**: Dedicated studio (`CodingView`) across 10 languages & 8 frameworks, 12 task modes, source file upload analysis, safe mode (never executes untrusted code on server).
4. **AI Image Studio**: Real OpenAI Images API adapter (`imageGen.ts`), style/size/aspect selection, prompt suggestions, reference image dimension inspector, DB-backed generation history, and honest `503` notice when `OPENAI_API_KEY` is missing (zero fake images).
5. **Document & File Assistant**: User-isolated uploads, delete, CSV/JSON/text/code profiling, **2-document comparison**, and real downloadable document generator (**PDF 1.4**, **Word-compatible `.doc`**, **Markdown**, **CSV**).
6. **Internet Research Lab**: Live DuckDuckGo search, clickable source cards, **SSRF-protected webpage text extraction** (`fetch-page`), date hint detection, and AI synthesis reports (zero fabricated links).
7. **AI Data Analyst**: Exact statistical profiling (min/max/mean/median/stdDev/sum/Q1/Q3/trendSlope/duplicates/missing/Pearson correlations), **dataset cleaning + cleaned CSV download**, **6 interactive SVG chart types** (Bar, Line, Area, Pie, Scatter, Histogram), and natural-language Q&A strictly grounded in real stats.
8. **Personal AI Assistant**: DB-backed tasks, reminders, meetings, daily plans, habits, recurrence, notifications, AI daily planner, email drafting, and OAuth integration status cards.
9. **Education Studio**: Hindi & English explanations, tutorials, notes, MCQs, practice tests, learning plans, and DB-backed mastery progress tracker.
10. **AI Agents & Automation**: Multi-step planner with tool selection (`web_search`, `document_reader`, `ai_orchestrator`), **safety confirmation gate** for sensitive actions, error recovery, task history delete, and saved scheduled workflow templates.
11. **Complete Admin Panel**: 8 tabs — `Overview` (14-day bar chart & provider pie chart), `Users` (search, usage counts, plan/block), `Models & API` (providers, add/toggle/default models), `Plans & Quotas` (editable Free/Pro/Enterprise limits), `Tools`, `Knowledge Base`, `Security & Audit` (active session revoke + audit logs, private chats never exposed), and `Settings` (branding + env key checklist with zero secret values exposed) + CSV usage export.
12. **J.A.R.V.I.S. Mode** (Integrated across `backend/`, `frontend/`, and `desktop-agent/`):
    - **Activation**: Dedicated JARVIS Mode sidebar & header buttons, voice activation, and opt-in configurable wake word (default `"Hey Jarvis"` — microphone always stays OFF until explicitly enabled).
    - **9-Specialist Multi-Agent Orchestrator**: `Core Assistant`, `Security Agent`, `Desktop Agent`, `Coding Agent`, `Research Agent`, `File Agent`, `Data Analyst Agent`, `Voice Agent`, and `Personal Assistant Agent` with live run logs and stop/emergency-stop controls.
    - **Secure Local Desktop Agent (`ai-assistant/desktop-agent/`)**: Loopback-only (`127.0.0.1:4717`), Bearer token authenticated, all permissions default to `false`, allowlisted apps/dev servers only (zero unrestricted shell execution), authorized-root file search/organize/delete (confirmed only), window listing/focus, URL opener, and consent-gated single-frame screenshot capture.
    - **Advanced Voice & Visualizer**: Arc-reactor reactive HUD visualizer using Web Audio API `AnalyserNode`, ElevenLabs streaming TTS (`eleven_multilingual_v2`), Hindi/Hinglish/English support, continuous voice mode, interruptible speech (barge-in), speed & voice controls.
    - **Screen Awareness**: Browser `getDisplayMedia` single-frame share, Desktop Agent consent capture, or image upload routed to OpenAI/Gemini Vision (honest `503` when no Vision key is configured).
    - **System Monitoring & Automation**: Real CPU/RAM/Disk/Battery/Network telemetry, website/dev-server uptime monitors, alert thresholds, voice-triggered & multi-step workflows (saves Markdown reports to Document Library).
    - **Smart Home Integration**: Home Assistant REST API & local HTTP webhook adapters (strictly requires explicit device authorization; never fakes device control).
    - **JARVIS Security & Audit**: Safety gates for file deletion, external messages, payments, and power actions; blocked unrestricted shell patterns; complete `audit_logs`; emergency stop resets all desktop permissions to OFF.

## Pending External Configuration (Never Faked)
- **Chat LLM Key**: Add `OPENROUTER_API_KEY`, `GEMINI_API_KEY`, `OPENAI_API_KEY`, or `ANTHROPIC_API_KEY` to `ai-assistant/backend/.env` (none are currently set in `backend/.env`; existing `.env` was preserved untouched).
- **ElevenLabs Key Permissions**: Your key in `backend/.env` is valid but needs `text_to_speech` and `voices_read` permissions enabled in the ElevenLabs dashboard (and rotate it since it was pasted in chat).
- **ElevenLabs ConvAI (Optional)**: Set `ELEVENLABS_CONVAI_AGENT_ID` for duplex WebSocket voice.
- **Image Generation**: Set `OPENAI_API_KEY` for real OpenAI image generation / editing.
- **Google Calendar & Gmail OAuth**: Configure Google OAuth credentials for live sync.
- **Payments**: Set `STRIPE_SECRET_KEY` for real billing.
- **Binary Office/PDF Text Parsing & OCR**: Install optional parser packages (`pdf-parse`, `mammoth`, `xlsx`, Tesseract/Vision API) to extract text from uploaded binary PDFs/DOCX/XLSX/images.
- **PostgreSQL / S3**: Apply `backend/migrations/001_init_postgres.sql` and wire `DATABASE_URL` / S3 storage for multi-instance production deployment.
- **JARVIS Vision Analysis**: Add `OPENAI_API_KEY` or `GEMINI_API_KEY` in `backend/.env` for live screen reading and error explanations.
- **JARVIS Local Desktop Agent**: Start `cd ai-assistant/desktop-agent && npm start` and configure `permissions.json` (`authorizedRoots` + opt-in permissions).
- **JARVIS Smart Home**: Set `HOME_ASSISTANT_URL` and `HOME_ASSISTANT_TOKEN` in `backend/.env` (or register local webhook devices) for live device control.

## Quick Start
```bash
# Backend (http://127.0.0.1:4000)
cd ai-assistant/backend
npm run dev

# Frontend (http://localhost:5173)
cd ai-assistant/frontend
npm run dev

# Build & Test
npm run build && npm test   # inside backend
npm run build               # inside frontend
```

## Documentation
- [API Documentation](docs/API_DOCUMENTATION.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Database Schema](docs/DATABASE.md)
- [Deployment](docs/DEPLOYMENT.md)
