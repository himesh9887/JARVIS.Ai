# JARVIS Testing Report

- **Frontend Build**: `cd ai-assistant/frontend && npm.cmd run build` (`tsc -b && vite build`).
- **Backend Build & Unit/Integration Suite**: `cd ai-assistant/backend && npm.cmd run build && npm.cmd test` (12 automated tests covering auth, memory, smart router, safety classifier, WhatsApp relationship rules, Mobile Operator E.164/deep links/intents, Order Assistant, and JARVIS API endpoints).
- **Physical Device Matrix**: Android physical/emulator, iOS Safari, and Desktop browsers require manual on-device execution for hardware/native intents (Camera, GPS, Dialer, SMS, WhatsApp package detection, Notification Listener).
