# JARVIS iOS Setup & Platform Boundaries

- Use the deployed HTTPS URL (`https://frontend-lpqy.vercel.app`) in Safari and tap **Share -> Add to Home Screen** for PWA installation.
- Supported on iOS: WhatsApp `wa.me` deep links, `tel:` dialer, `sms:` composer, Camera/Gallery file picker, Foreground Geolocation, Maps links, and gesture-unlocked ElevenLabs audio playback.
- Blocked by iOS OS restrictions: third-party notification reading, silent SMS/calling, direct Wi-Fi/Bluetooth toggling, and background microphone capture when suspended/killed.
