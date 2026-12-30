# AURA AI — Database Schema

All **23 tables** exist in both local SQLite (`src/database/db.ts`) and production PostgreSQL (`backend/migrations/001_init_postgres.sql`):

`users`, `user_profiles`, `user_sessions`, `conversations`, `messages`, `attachments`, `projects`, `project_files`, `ai_providers`, `ai_models`, `model_usage`, `user_memory`, `agent_tasks`, `agent_steps`, `tool_integrations`, `subscriptions`, `payments`, `usage_limits`, `notifications`, `feedback`, `admin_users`, `audit_logs`, `system_settings`.

Every user-owned table scopes queries by `user_id` to enforce strict tenant isolation.
