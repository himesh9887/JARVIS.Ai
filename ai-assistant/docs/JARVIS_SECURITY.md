# JARVIS Security & Privacy

- **API Keys**: Stored exclusively in backend environment variables (`backend/.env` ignored in `.gitignore`).
- **Auth & Sessions**: `HttpOnly` cookies + `x-session-token` header with 10-year configurable TTL (`SESSION_TTL_HOURS=87600`) and rate limiting.
- **No Hidden Activity**: No background mic recording without consent, no silent SMS, no hidden screen capture, no scraping of private WhatsApp chats, and 1-tap `Clear History` in Mobile Operator + `Emergency Stop` in Security Center.
