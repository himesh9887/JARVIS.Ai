# JARVIS WhatsApp Integration

- **Phone Validation**: `validateAndFormatPhone` normalizes 10–15 digit numbers to E.164 (`+91...`).
- **AI Drafting & Translation**: `/api/jarvis/mobile/whatsapp-draft` drafts Personal, Professional, Birthday, or Translated messages in Hindi, Hinglish, or English.
- **Deep Linking**: Uses `https://wa.me/<digits>?text=...` on web/iOS and `com.whatsapp` / `com.whatsapp.w4b` `ACTION_VIEW` intents in `MainActivity.kt` (`openWhatsAppChat`).
- **Honest Delivery**: Opening WhatsApp never claims a message was sent; user taps Send in WhatsApp (or uses explicit Baileys bridge on desktop/connected sessions).
