# JARVIS Mobile Architecture

```text
JARVIS AI BRAIN (ai-assistant/backend)
  |-- AI Conversation & Multi-Agent Orchestrator (orchestrator.ts)
  |-- Voice Engine (elevenlabs.ts, edgeTts.ts, voice.ts)
  |-- Memory & Sync (user_memory, deviceSync.ts)
  |-- Mobile Operator & Action Engine (mobileOperator.ts)
  |
  |-- Android Native Agent (android-companion/ MainActivity.kt + AuraAndroidBridge)
  |-- iOS / Mobile Web Agent (frontend/src/utils/nativeBridge.ts)
  |-- Desktop Agent (desktop-agent/server.mjs on 127.0.0.1:4717)
  |-- Smart Home Agent (smartHome.ts)
```
