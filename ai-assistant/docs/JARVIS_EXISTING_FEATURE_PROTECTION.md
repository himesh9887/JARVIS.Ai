# JARVIS Existing Feature Protection Policy

The following existing components are strictly preserved without breaking changes:

1. **Existing UI & Branding**: `App.tsx`, `AuthView.tsx`, `AdminView.tsx`, `JarvisDashboard.tsx` desktop layout, colors, visualizer, and chat engine remain intact.
2. **Existing AI & Memory**: `aiOrchestrator.ts`, `memoryExtractor.ts`, `user_memory`, and `conversations` routes are untouched.
3. **Existing Voice & ElevenLabs**: `elevenlabs.ts`, `edgeTts.ts`, `voice.ts`, and `.env` credentials remain intact; keys are never exposed to frontend or Android source code.
4. **Existing Desktop Agent**: `ai-assistant/desktop-agent/server.mjs` and Windows PowerShell scripts remain independent on `127.0.0.1:4717`.
5. **Existing WhatsApp Baileys Bridge**: `whatsappBridge.ts` (including Archived/Locked chat protection, family respect rules, urgent ring alerts, and auto-reconnect) remains intact.
6. **Additive Database Migrations**: Only new tables (`jarvis_devices`) or `ALTER TABLE` safe migrations are used; no existing tables or rows are dropped.
