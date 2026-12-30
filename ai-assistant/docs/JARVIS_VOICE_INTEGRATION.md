# JARVIS Voice Integration

- **Backend Only Keys**: `ELEVENLABS_API_KEY` stays strictly in backend `.env` / Render environment; never exposed to frontend or Android code.
- **Models**: `eleven_multilingual_v2` (High-Quality Hindi/Hinglish/English) and `eleven_flash_v2_5` (Low-Latency mode).
- **Female Hindi Identity**: `resolveVoiceId` prioritizes Indian/Hindi female voices; synced across devices via `jarvis_settings` (`voice_id`, `voice_model_id`, `voice_speed`, `voice_stability`, `voice_volume`).
- **Controls**: Pause, Resume, Interrupt, Stop, Devanagari-to-Hinglish speech transliteration (`hinglish.ts`), and mobile audio unlock (`unlockMobileAudio`).
