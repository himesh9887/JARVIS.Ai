# Mobile Integration Map

| Layer | Location | Responsibility |
|---|---|---|
| Shared AI Brain & Intent Parser | `ai-assistant/backend/src/services/jarvis/orchestrator.ts` & `mobileOperator.ts` | Parses natural Hindi/Hinglish/English commands into structured `MobileStructuredAction` items (`OPEN_WHATSAPP`, `PREPARE_SMS`, `OPEN_DIALER`, `GET_LOCATION`, `OPEN_MAPS`, `SET_TIMER`, etc.), validates phone numbers, and logs results in `jarvis_mobile_actions`. |
| Mobile API Routes | `ai-assistant/backend/src/routes/jarvis.ts` | Exposes `/api/jarvis/mobile/parse`, `/api/jarvis/mobile/whatsapp-link`, `/api/jarvis/mobile/action-result`, `/api/jarvis/mobile/history`. |
| Unified Bridge Layer | `ai-assistant/frontend/src/utils/nativeBridge.ts` | Detects `android-native` (`window.AuraAndroidBridge`), `android-web`, `ios-web`, or `desktop-web`; performs real permission queries and dispatches native or deep-link actions. |
| Mobile Operator UI | `ai-assistant/frontend/src/components/jarvis/JarvisMobileOperatorPanel.tsx` | Mobile dashboard, 10-permission center, WhatsApp/Dialer/SMS/Camera/Gallery/Maps launchers, Automation Studio, and recent action logs. |
| Kotlin Android Companion | `ai-assistant/android-companion/` | Native Android WebView shell (`MainActivity.kt`) exposing `AuraAndroidBridge` (`@JavascriptInterface`) and opt-in `AuraNotificationListenerService.kt`. |
| Desktop Agent (Independent) | `ai-assistant/desktop-agent/server.mjs` | Remains strictly isolated for Windows PC control (`http://127.0.0.1:4717`). |
