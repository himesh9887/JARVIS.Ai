# AURA AI — API Documentation

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/health` | Public | Health check |
| GET | `/api/shared/:token` | Public | Read-only shared conversation viewer |
| POST | `/api/auth/register` | Public | Register user (first user = admin) |
| POST | `/api/auth/login` | Public | Create HttpOnly session cookie |
| POST | `/api/auth/logout` | Session | Destroy session |
| GET | `/api/auth/me` | User | Get current user + profile |
| PATCH | `/api/auth/profile` | User | Update profile, theme, language, voice, auto-play, default personality |
| GET | `/api/chat/personalities` | User | List 9 AI personalities |
| GET | `/api/chat/models` | User | List enabled models + configured status |
| GET/POST | `/api/chat/conversations` | User | List/search or create conversation |
| GET/PATCH/DELETE | `/api/chat/conversations/:id` | User | Read, rename/save/personality, delete |
| POST/DELETE | `/api/chat/conversations/:id/share` | User | Create or revoke read-only share link |
| POST | `/api/chat/conversations/:id/summarize` | User | Generate & store conversation summary |
| GET | `/api/chat/conversations/:id/export` | User | Export chat as Markdown |
| POST | `/api/chat/stream` | User | SSE streaming chat (personality, web search, files, memory) |
| PATCH/DELETE | `/api/chat/messages/:id` | User | Edit user message (with optional truncate) or delete |
| POST | `/api/chat/messages/:id/feedback` | User | Like/dislike feedback |
| GET | `/api/voice/status` | User | Active TTS provider & ConvAI readiness |
| GET | `/api/voice/voices` | User | List ElevenLabs voices |
| POST | `/api/voice/tts` | User | Stream `audio/mpeg` via ElevenLabs |
| POST | `/api/voice/preview` | User | English / Hindi voice preview |
| GET | `/api/voice/convai/session` | User | ElevenLabs ConvAI signed URL helper |
| GET/POST/DELETE | `/api/memory` | User | Long-term memory CRUD |
| GET/POST/DELETE | `/api/projects` | User | Projects CRUD |
| GET/POST/DELETE | `/api/files`, `/api/files/upload`, `/api/files/:id` | User | Upload, list, delete user-owned files |
| GET | `/api/files/:id/content` | User | Inspect extracted file content & stats |
| POST | `/api/files/:id/clean` | User | Clean CSV dataset (dedupe + missing fill) |
| POST | `/api/files/compare` | User | Compare two user-owned documents |
| GET/POST | `/api/documents`, `/api/documents/generate` | User | Generate downloadable PDF/DOC/MD/CSV |
| GET | `/api/documents/:id/download` | User | Download user-owned generated document |
| POST | `/api/tools/search` | User | Live DuckDuckGo web search |
| POST | `/api/tools/fetch-page` | User | SSRF-safe webpage fetch & text extraction |
| GET/POST | `/api/images/history`, `/api/tools/image` | User | Real OpenAI image generation & history |
| GET/POST/DELETE | `/api/agents/tasks`, `/api/agents/tasks/:id` | User | Multi-step agent runner with safety gate |
| GET/POST/DELETE | `/api/agents/schedules` | User | Saved scheduled workflow templates |
| GET/POST/PATCH/DELETE | `/api/personal/tasks` | User | Personal tasks, reminders, meetings, habits |
| GET/PATCH | `/api/personal/notifications` | User | User notifications |
| GET | `/api/personal/integrations` | User | OAuth integration status (Calendar/Gmail) |
| GET/POST/PATCH/DELETE | `/api/education/progress` | User | Study topic mastery & quiz progress tracker |
| GET | `/api/admin/stats` | Admin | KPIs, 14-day chart, provider breakdown, feedback |
| GET/PATCH | `/api/admin/users` | Admin | Search users, per-user usage, plan, block/unblock |
| GET/PATCH/POST | `/api/admin/providers`, `/api/admin/models` | Admin | Manage providers & add/edit models |
| GET/PATCH | `/api/admin/plans`, `/api/admin/plans/:plan` | Admin | Configure Free/Pro/Enterprise limits |
| GET/PATCH | `/api/admin/tools` | Admin | Enable/disable tools |
| GET/POST/PATCH/DELETE | `/api/admin/knowledge` | Admin | Admin knowledge base CRUD |
| GET/DELETE | `/api/admin/sessions` | Admin | Active session management & revoke |
| GET/PATCH | `/api/admin/settings` | Admin | Branding + env configuration checklist (no secrets) |
| GET | `/api/admin/usage/export` | Admin | Download CSV usage report |
| GET | `/api/admin/audit-logs` | Admin | Security audit log |
