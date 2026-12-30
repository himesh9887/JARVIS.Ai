# JARVIS Existing Project Audit

## 1. Repository & Stack Overview
- **Frontend**: React 18 + TypeScript + Vite (`ai-assistant/frontend/`), Tailwind CSS, PWA (`manifest.webmanifest`, `sw.js`).
- **Backend**: Node.js 22+ + Express + TypeScript (`ai-assistant/backend/`), built-in `node:sqlite` (`data/aura.db`), Zod validation, Helmet, CORS, rate limiting.
- **Desktop Agent**: Standalone local Windows Node server (`ai-assistant/desktop-agent/server.mjs`, `127.0.0.1:4717`) with pairing token and PowerShell helpers.
- **Android Companion**: Kotlin WebView + `AuraAndroidBridge` (`ai-assistant/android-companion/`).

## 2. Core Subsystems Audited
- **AI Providers (`providers/aiOrchestrator.ts`)**: Gemini, OpenRouter, OpenAI, Anthropic, Ollama with fallback routing.
- **Voice & ElevenLabs (`services/elevenlabs.ts`, `services/edgeTts.ts`, `routes/voice.ts`)**:
  - Preserves ElevenLabs `eleven_multilingual_v2` and `eleven_flash_v2_5` streaming on backend (API key never exposed to frontend).
  - Edge Neural fallback (`hi-IN-SwaraNeural`) and client `hi-IN` browser fallback (`browserVoice.ts`) + Devanagari-to-Hinglish transliteration (`hinglish.ts`).
- **Database & Auth (`database/db.ts`, `middleware/auth.ts`, `routes/auth.ts`)**:
  - `users`, `user_sessions`, `user_profiles`, `user_memory`, `conversations`, `messages`, `jarvis_settings`, `jarvis_agent_runs`, `jarvis_whatsapp_*`, `jarvis_mobile_actions`, `audit_logs`.
  - Session auth via `HttpOnly` cookie (`aura_session`) and `x-session-token` header.
- **WhatsApp & Mobile Gaps Identified**:
  - Browser PWAs cannot inspect Android `PackageManager` or native OS permissions (`READ_CALENDAR`, `NEARBY_WIFI_DEVICES`, `NotificationListenerService`).
  - Render Free Plan uses ephemeral disk, wiping SQLite/WhatsApp auth across restarts unless a Persistent Disk is attached.
  - Added `AuraAndroidBridge` + `mobileOperator.ts` + `JarvisMobileOperatorPanel.tsx` so native Android capabilities and web deep links stay cleanly separated from the shared AI brain.
