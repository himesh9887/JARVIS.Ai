# Mobile Permissions Reference

Every permission in `JarvisMobileOperatorPanel.tsx` & `nativeBridge.ts` reports its real OS/browser status (`Granted`, `Denied`, `Not Requested`, `Restricted`) and re-checks on app resume (`visibilitychange` / `MainActivity.onResume`).

| Permission | Android Manifest / Web API | Why Needed | Revocation / Fallback |
|---|---|---|---|
| Microphone | `RECORD_AUDIO` / `navigator.mediaDevices` | Hindi/Hinglish/English voice commands | Shows Denied + Open Settings |
| Camera | `CAMERA` / `capture="environment"` | Capture photos & scan documents | Shows Denied + Open Settings |
| Location | `ACCESS_FINE_LOCATION` / `geolocation` | Foreground location & Maps navigation | Foreground only; never tracked secretly |
| Contacts | `READ_CONTACTS` / `navigator.contacts.select` | Resolve contact numbers for Dialer/SMS/WhatsApp | Restricted in iOS Safari; direct number fallback |
| Notifications | `POST_NOTIFICATIONS` / `Notification` | Timers, reminders, urgent alerts | Optional `AuraNotificationListenerService` disabled by default |
| Photos & Media | `READ_MEDIA_IMAGES` / `<input type="file">` | Gallery selection for AI analysis | Per-file user selection |
| Bluetooth | `BLUETOOTH_CONNECT` / Web Bluetooth | Audio/device status & Bluetooth settings shortcut | Restricted in browsers without Web Bluetooth |
| Calendar | `READ_CALENDAR` | Read schedule & create events | Requires Kotlin Android Companion |
| Nearby Devices | `NEARBY_WIFI_DEVICES` | Android 13+ nearby accessory discovery | Requires Kotlin Android Companion |
| Files | Native file picker | Pick PDFs/docs for AI summary & translation | Per-file user selection |
