# Android Companion Setup Guide

The Kotlin Native Android Companion project lives in `ai-assistant/android-companion/`.

## Steps to Build & Run in Android Studio
1. Open **Android Studio** -> **Open** -> select `ai-assistant/android-companion/`.
2. Wait for Gradle sync (`compileSdk = 35`, `minSdk = 26`, Kotlin `2.0.21`).
3. If pointing to a custom backend/frontend URL, update `aura_web_url` in `app/src/main/res/values/strings.xml` (currently `https://frontend-lpqy.vercel.app`).
4. Connect a physical Android device (USB Debugging enabled) or launch an Android Emulator and click **Run**.

## Optional Notification Listener
`AuraNotificationListenerService` is disabled by default. To enable it:
1. Open the **Mobile** tab in JARVIS -> toggle **Android Notification Listener Consent**.
2. Grant access in Android **Settings -> Notification access -> AURA JARVIS**.
