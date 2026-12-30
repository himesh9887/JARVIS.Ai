# JARVIS Android Setup Guide

1. Open `ai-assistant/android-companion/` in **Android Studio**.
2. Sync Gradle (`compileSdk = 35`, `minSdk = 26`).
3. Verify `aura_web_url` in `app/src/main/res/values/strings.xml` points to your deployed frontend URL (or LAN IP for local testing).
4. Run on a physical Android phone (USB Debugging enabled) or Android Emulator.
5. `AuraAndroidBridge` provides `resolveAndOpenApp`, `openWhatsAppChat`, `openDialer`, `prepareSms`, `openCamera`, `setTimer`, `getBatteryInfo`, `getStorageInfo`, and runtime permission checks.
6. `AuraNotificationListenerService` remains disabled unless explicitly enabled by the user in Android Settings.
