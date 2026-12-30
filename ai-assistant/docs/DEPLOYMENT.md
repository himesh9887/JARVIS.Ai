# AURA AI — AI Integration, Security & Deployment Notes

## AI Provider Keys (`backend/.env`)
- `OPENROUTER_API_KEY` — OpenRouter streaming models
- `OPENAI_API_KEY` — GPT models + real `gpt-image-1` image generation
- `GEMINI_API_KEY` — Google Gemini models
- `ANTHROPIC_API_KEY` — Anthropic Claude models
- `OLLAMA_BASE_URL` — Local Ollama server

Keys are read exclusively on the backend and **never** sent to the browser.

## Security Checklist
- Password hashing: `crypto.scryptSync` with per-user 16-byte random salt + `timingSafeEqual`.
- Sessions: 256-bit random token stored as SHA-256 hash, served via `HttpOnly` `SameSite=Lax` cookie (`Secure` in HTTPS prod).
- Rate limiting on `/api/auth` and `/api/`.
- Security headers via `helmet`.
- Strict extension whitelist and size cap on `multer` file uploads.
- RBAC (`requireAdmin`) on all `/api/admin/*` endpoints.
- Strict `user_id` isolation on conversations, messages, memories, projects, attachments, and agent tasks.
- Audit logging for auth and admin mutations.

## Deployment
- **Backend (Render / Railway / VPS)**: Run `npm run build && npm start` with `COOKIE_SECURE=true`, `CORS_ORIGIN=https://your-frontend.vercel.app`, and `DATABASE_URL` pointing to PostgreSQL (apply `backend/migrations/001_init_postgres.sql`).
- **Frontend (Vercel)**: Deploy `ai-assistant/frontend/` (`npm run build` → `dist/`). Configure proxy/rewrite for `/api/*` to your backend URL.
