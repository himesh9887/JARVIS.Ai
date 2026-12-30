# JARVIS Mobile Integration Plan (Additive Phases)

## Phase 1: Protection & Audit
- Freeze all existing routes, schemas, `.env` files, ElevenLabs config, Desktop Agent, and desktop dashboard UI.
- Document audit findings (`JARVIS_EXISTING_PROJECT_AUDIT.md`) and protection rules (`JARVIS_EXISTING_FEATURE_PROTECTION.md`).

## Phase 2: Shared AI Brain & Structured Action Engine
- Extend `mobileOperator.ts` with structured statuses (`SUCCESS`, `FAILED`, `PERMISSION_REQUIRED`, `CONFIRMATION_REQUIRED`, `UNSUPPORTED`, `APP_NOT_INSTALLED`, `NETWORK_ERROR`).
- Add AI WhatsApp message drafting & translation (`/api/jarvis/mobile/whatsapp-draft`) and user-selected image analysis (`/api/jarvis/mobile/analyze-image`).
- Add cross-device registration & task handoff (`deviceSync.ts`, `jarvis_devices`).

## Phase 3: Native Android & iOS Integration Layer
- Enhance `MainActivity.kt` (`AuraAndroidBridge`) with a `PackageManager`-backed App Resolver (`resolveAndOpenApp`).
- Retain iOS-safe URL schemes (`https://wa.me/`, `tel:`, `sms:`, Maps, foreground geolocation) and document OS restrictions.

## Phase 4: Mobile Operator UI & Permission Center
- Extend `JarvisMobileOperatorPanel.tsx` additively with AI WhatsApp Drafter/Translator, Visual Camera/Gallery AI Analyzer, Connected Devices & Handoff, and Privacy Data Controls.

## Phase 5: Regression Testing & Delivery
- Run `tsc -b && vite build`, `tsc -p tsconfig.json`, and `node --import tsx --test tests/*.test.ts`.
- Report exact statuses (`IMPLEMENTED AND TESTED`, `IMPLEMENTED BUT NOT TESTED`, `BLOCKED BY OS RESTRICTION`, etc.).
