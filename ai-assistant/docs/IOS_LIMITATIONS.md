# iOS Limitations & Supported Integrations

iOS / iPadOS enforces strict OS sandboxing for both Safari PWAs and native apps:

## Supported on iOS
- `https://wa.me/<phone>?text=...` WhatsApp deep links (user taps Send in WhatsApp).
- `tel:<phone>` system dialer shortcut.
- `sms:<phone>&body=...` native Messages composer (user taps Send).
- Camera & Photo Library via `<input type="file" capture>` and `getUserMedia`.
- Foreground Geolocation (`navigator.geolocation`) and Google/Apple Maps links.
- Audio playback (unlocked on user gesture via `unlockMobileAudio()`).

## Blocked by iOS OS Restrictions
- Reading third-party app notifications (iOS provides no Notification Listener API).
- Silent/background SMS sending or direct background phone calling without user tap.
- Toggling system Wi-Fi, Bluetooth, or Hotspot directly from a web app.
- Background continuous microphone capture when Safari/PWA is suspended or killed.
- `navigator.contacts.select` (Contact Picker API is not enabled by default in iOS Safari).
