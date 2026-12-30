# AURA AI — Architecture

```
Browser (React + Vite + TS + Tailwind)
        │  REST JSON + SSE (/api/chat/stream)
        │  HttpOnly Session Cookie (aura_session)
        ▼
Express + TypeScript Backend (port 4000)
  ├── Middleware: Helmet, CORS, Rate Limiter, Session Auth, RBAC
  ├── Routes: /api/auth, /api/chat, /api/memory, /api/projects, /api/files, /api/tools, /api/agents, /api/admin
  ├── AI Orchestrator: OpenRouter → OpenAI → Gemini → Anthropic → Ollama (streaming + fallback)
  ├── Tools: Live Web Search (DuckDuckGo), CSV Data Analyst, Image Gen Adapter (OpenAI)
  └── Database: Built-in node:sqlite (local) / PostgreSQL 001_init_postgres.sql (production)
```
