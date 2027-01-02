import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { env } from '../config/env.js';
import { hashPassword, newId } from '../utils/crypto.js';

let _db: DatabaseSync | null = null;

export function getDb(): DatabaseSync {
  if (_db) return _db;
  fs.mkdirSync(path.dirname(env.sqlitePath), { recursive: true });
  fs.mkdirSync(env.uploadDir, { recursive: true });

  const db = new DatabaseSync(env.sqlitePath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  initSchema(db);
  seedDefaults(db);
  _db = db;
  return db;
}

function initSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      display_name TEXT NOT NULL,
      phone TEXT DEFAULT '',
      role TEXT NOT NULL DEFAULT 'user',
      plan TEXT NOT NULL DEFAULT 'free',
      is_blocked INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS user_profiles (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      preferred_language TEXT NOT NULL DEFAULT 'en',
      bio TEXT DEFAULT '',
      theme TEXT NOT NULL DEFAULT 'dark',
      voice_enabled INTEGER NOT NULL DEFAULT 1,
      voice_auto_play INTEGER NOT NULL DEFAULT 0,
      voice_name TEXT DEFAULT '',
      default_personality TEXT NOT NULL DEFAULT 'general',
      memory_consent INTEGER NOT NULL DEFAULT 1,
      custom_instructions TEXT DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS user_sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      ip_address TEXT,
      user_agent TEXT,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON user_sessions(user_id);

    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      description TEXT DEFAULT '',
      instructions TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
      title TEXT NOT NULL DEFAULT 'New Chat',
      is_saved INTEGER NOT NULL DEFAULT 0,
      personality_id TEXT NOT NULL DEFAULT 'general',
      share_token TEXT,
      summary TEXT DEFAULT '',
      model_id TEXT,
      provider_id TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_conversations_user ON conversations(user_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      metadata_json TEXT DEFAULT '{}',
      prompt_tokens INTEGER DEFAULT 0,
      completion_tokens INTEGER DEFAULT 0,
      provider_id TEXT,
      model_id TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id, created_at ASC);

    CREATE TABLE IF NOT EXISTS attachments (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      conversation_id TEXT REFERENCES conversations(id) ON DELETE SET NULL,
      original_name TEXT NOT NULL,
      stored_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      extracted_text TEXT DEFAULT '',
      analysis_json TEXT DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS project_files (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      attachment_id TEXT NOT NULL REFERENCES attachments(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS ai_providers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      base_url TEXT DEFAULT '',
      api_key_env TEXT NOT NULL,
      priority INTEGER NOT NULL DEFAULT 10,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS ai_models (
      id TEXT PRIMARY KEY,
      provider_id TEXT NOT NULL REFERENCES ai_providers(id) ON DELETE CASCADE,
      model_name TEXT NOT NULL,
      display_name TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      is_default INTEGER NOT NULL DEFAULT 0,
      max_tokens INTEGER DEFAULT 4096,
      supports_vision INTEGER DEFAULT 0,
      supports_tools INTEGER DEFAULT 0,
      tier TEXT NOT NULL DEFAULT 'free'
    );
    CREATE TABLE IF NOT EXISTS model_usage (
      id TEXT PRIMARY KEY,
      user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      provider_id TEXT NOT NULL,
      model_id TEXT NOT NULL,
      prompt_tokens INTEGER NOT NULL DEFAULT 0,
      completion_tokens INTEGER NOT NULL DEFAULT 0,
      latency_ms INTEGER NOT NULL DEFAULT 0,
      success INTEGER NOT NULL DEFAULT 1,
      error_message TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS user_memory (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      content TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'preference',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS agent_tasks (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      conversation_id TEXT REFERENCES conversations(id) ON DELETE SET NULL,
      goal TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      result TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS agent_steps (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL REFERENCES agent_tasks(id) ON DELETE CASCADE,
      step_index INTEGER NOT NULL,
      title TEXT NOT NULL,
      tool_name TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      output TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS tool_integrations (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      requires_confirmation INTEGER NOT NULL DEFAULT 0,
      config_status TEXT NOT NULL DEFAULT 'ready'
    );
    CREATE TABLE IF NOT EXISTS subscriptions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      plan TEXT NOT NULL DEFAULT 'free',
      status TEXT NOT NULL DEFAULT 'active',
      started_at TEXT NOT NULL DEFAULT (datetime('now')),
      ends_at TEXT
    );
    CREATE TABLE IF NOT EXISTS payments (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      subscription_id TEXT REFERENCES subscriptions(id) ON DELETE SET NULL,
      provider TEXT NOT NULL DEFAULT 'pending',
      external_ref TEXT,
      amount_cents INTEGER NOT NULL DEFAULT 0,
      currency TEXT NOT NULL DEFAULT 'USD',
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS usage_limits (
      plan TEXT PRIMARY KEY,
      daily_messages INTEGER NOT NULL,
      max_upload_mb INTEGER NOT NULL,
      image_gen_enabled INTEGER NOT NULL DEFAULT 0,
      advanced_models_enabled INTEGER NOT NULL DEFAULT 0,
      data_analysis_enabled INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS feedback (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      rating TEXT NOT NULL,
      comment TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS admin_users (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      permissions_json TEXT NOT NULL DEFAULT '["*"]',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      action TEXT NOT NULL,
      resource TEXT,
      ip_address TEXT,
      details_json TEXT DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS system_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS generated_images (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      prompt TEXT NOT NULL,
      size TEXT NOT NULL DEFAULT '1024x1024',
      style TEXT DEFAULT 'general',
      image_url TEXT,
      provider TEXT NOT NULL DEFAULT 'openai',
      revised_prompt TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS personal_tasks (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      description TEXT DEFAULT '',
      category TEXT NOT NULL DEFAULT 'task',
      priority TEXT NOT NULL DEFAULT 'medium',
      status TEXT NOT NULL DEFAULT 'pending',
      due_at TEXT,
      recurrence TEXT DEFAULT 'none',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS study_progress (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      subject TEXT NOT NULL,
      topic TEXT NOT NULL,
      language TEXT NOT NULL DEFAULT 'en',
      mastery_pct INTEGER NOT NULL DEFAULT 0,
      quiz_score INTEGER,
      notes TEXT DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS knowledge_base (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'general',
      content TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      indexing_status TEXT NOT NULL DEFAULT 'indexed',
      uploaded_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS agent_schedules (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      goal TEXT NOT NULL,
      cadence TEXT NOT NULL DEFAULT 'daily',
      enabled INTEGER NOT NULL DEFAULT 1,
      last_run_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS generated_documents (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      doc_type TEXT NOT NULL,
      format TEXT NOT NULL,
      stored_name TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS jarvis_settings (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      wake_word TEXT NOT NULL DEFAULT 'Hey Jarvis',
      wake_word_enabled INTEGER NOT NULL DEFAULT 0,
      continuous_voice INTEGER NOT NULL DEFAULT 0,
      response_style TEXT NOT NULL DEFAULT 'balanced',
      language TEXT NOT NULL DEFAULT 'en',
      voice_id TEXT DEFAULT '',
      voice_speed REAL NOT NULL DEFAULT 1.0,
      voice_stability REAL NOT NULL DEFAULT 0.5,
      agent_url TEXT NOT NULL DEFAULT 'http://127.0.0.1:4717',
      agent_enabled INTEGER NOT NULL DEFAULT 0,
      cpu_alert_pct INTEGER NOT NULL DEFAULT 85,
      ram_alert_pct INTEGER NOT NULL DEFAULT 85,
      disk_alert_pct INTEGER NOT NULL DEFAULT 90,
      battery_alert_pct INTEGER NOT NULL DEFAULT 20,
      desktop_permissions_json TEXT NOT NULL DEFAULT '{"openApps":false,"fileRead":false,"fileWrite":false,"screenCapture":false,"windowManagement":false,"openUrls":false,"devTasks":false}',
      whatsapp_auto_reply INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS jarvis_whatsapp_inbox (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      wa_msg_id TEXT,
      sender_jid TEXT NOT NULL,
      sender_name TEXT NOT NULL DEFAULT '',
      sender_phone TEXT NOT NULL DEFAULT '',
      incoming_text TEXT NOT NULL,
      suggested_reply TEXT NOT NULL DEFAULT '',
      final_reply TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending_approval',
      error TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      replied_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_wa_inbox_user_time ON jarvis_whatsapp_inbox(user_id, created_at DESC);
    CREATE TABLE IF NOT EXISTS jarvis_whatsapp_protected_chats (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      jid TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'archived',
      label TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (user_id, jid)
    );
    CREATE TABLE IF NOT EXISTS jarvis_whatsapp_contacts (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      jid TEXT NOT NULL,
      name TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (user_id, jid)
    );
    CREATE TABLE IF NOT EXISTS jarvis_wa_auth_store (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      creds_json TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS whatsapp_contact_preferences (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      contact_name TEXT NOT NULL,
      masked_phone TEXT NOT NULL DEFAULT '',
      phone_digits TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT 'general',
      is_favorite INTEGER NOT NULL DEFAULT 0,
      private_notes TEXT NOT NULL DEFAULT '',
      preferred_language TEXT NOT NULL DEFAULT 'hinglish',
      preferred_tone TEXT NOT NULL DEFAULT 'friendly',
      default_style TEXT NOT NULL DEFAULT 'short',
      smart_assist_enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS whatsapp_message_drafts (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      contact_pref_id TEXT,
      recipient_name TEXT NOT NULL,
      masked_phone TEXT NOT NULL DEFAULT '',
      phone_digits TEXT NOT NULL DEFAULT '',
      draft_text TEXT NOT NULL,
      language TEXT NOT NULL DEFAULT 'hinglish',
      tone TEXT NOT NULL DEFAULT 'friendly',
      category TEXT NOT NULL DEFAULT 'custom',
      destination_app TEXT NOT NULL DEFAULT 'whatsapp',
      mode TEXT NOT NULL DEFAULT 'approval',
      status TEXT NOT NULL DEFAULT 'pending_confirmation',
      confirmed_at TEXT,
      opened_at TEXT,
      expires_at TEXT,
      reminder_id TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS whatsapp_message_templates (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'custom',
      language TEXT NOT NULL DEFAULT 'hinglish',
      tone TEXT NOT NULL DEFAULT 'friendly',
      body TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS whatsapp_smart_rules (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      rule_name TEXT NOT NULL,
      contact_category TEXT NOT NULL DEFAULT 'all',
      contact_pref_id TEXT,
      target_language TEXT NOT NULL DEFAULT 'hinglish',
      target_tone TEXT NOT NULL DEFAULT 'friendly',
      target_length TEXT NOT NULL DEFAULT 'short',
      followup_hours INTEGER NOT NULL DEFAULT 0,
      quiet_hours_start TEXT NOT NULL DEFAULT '23:00',
      quiet_hours_end TEXT NOT NULL DEFAULT '07:00',
      draft_expiry_hours INTEGER NOT NULL DEFAULT 24,
      notify_ready INTEGER NOT NULL DEFAULT 1,
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS whatsapp_followup_tasks (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      contact_name TEXT NOT NULL,
      masked_phone TEXT NOT NULL DEFAULT '',
      task_text TEXT NOT NULL,
      due_at TEXT NOT NULL,
      reminder_id TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS whatsapp_action_audit (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      action_type TEXT NOT NULL,
      summary TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'ok',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS whatsapp_permission_settings (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      contacts_enabled INTEGER NOT NULL DEFAULT 0,
      mic_enabled INTEGER NOT NULL DEFAULT 0,
      notifications_enabled INTEGER NOT NULL DEFAULT 0,
      files_enabled INTEGER NOT NULL DEFAULT 0,
      calendar_enabled INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS jarvis_urgent_alerts (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      sender_name TEXT NOT NULL DEFAULT '',
      sender_phone TEXT NOT NULL DEFAULT '',
      message TEXT NOT NULL,
      acknowledged INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS jarvis_reminders (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      message TEXT NOT NULL,
      contact_name TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      due_at_ms INTEGER NOT NULL,
      delay_seconds INTEGER NOT NULL DEFAULT 300,
      acknowledged INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS jarvis_scheduled_whatsapp (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      recipient TEXT NOT NULL,
      message TEXT NOT NULL,
      send_at_ms INTEGER NOT NULL,
      send_at_label TEXT NOT NULL,
      recurring_daily INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'pending',
      last_error TEXT NOT NULL DEFAULT '',
      sent_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_jarvis_scheduled_wa_due ON jarvis_scheduled_whatsapp(status, send_at_ms);

    -- Phase 2 & 3: Personal AI Companion (Contacts, Relationships, 3-Layer Memory, Visitor Sessions, WA Jobs, Audit)
    CREATE TABLE IF NOT EXISTS jarvis_contacts (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      full_name TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      wa_jid TEXT NOT NULL DEFAULT '',
      relationship TEXT NOT NULL DEFAULT 'Other',
      relationship_details TEXT NOT NULL DEFAULT '',
      profession_or_studies TEXT NOT NULL DEFAULT '',
      preferences TEXT NOT NULL DEFAULT '',
      important_dates_json TEXT NOT NULL DEFAULT '[]',
      notes TEXT NOT NULL DEFAULT '',
      is_deleted INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_jarvis_contacts_user_name ON jarvis_contacts(user_id, full_name);

    CREATE TABLE IF NOT EXISTS jarvis_permanent_memories (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      contact_id TEXT NOT NULL DEFAULT '',
      topic TEXT NOT NULL DEFAULT 'general',
      project_name TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'fact',
      confidence REAL NOT NULL DEFAULT 1.0,
      is_deleted INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_jarvis_perm_mem_user ON jarvis_permanent_memories(user_id, is_deleted);

    CREATE TABLE IF NOT EXISTS jarvis_temporary_memories (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      contact_id TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL,
      expires_at_ms INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_jarvis_temp_mem_due ON jarvis_temporary_memories(user_id, status, expires_at_ms);

    CREATE TABLE IF NOT EXISTS jarvis_conversation_memories (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      session_id TEXT NOT NULL,
      speaker_type TEXT NOT NULL DEFAULT 'owner',
      speaker_name TEXT NOT NULL DEFAULT '',
      active_topic TEXT NOT NULL DEFAULT '',
      summary TEXT NOT NULL DEFAULT '',
      context_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(user_id, session_id)
    );

    CREATE TABLE IF NOT EXISTS jarvis_visitor_sessions (
      id TEXT PRIMARY KEY,
      owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      visitor_name TEXT NOT NULL DEFAULT '',
      relationship_claimed TEXT NOT NULL DEFAULT '',
      interests TEXT NOT NULL DEFAULT '',
      profession TEXT NOT NULL DEFAULT '',
      consent_to_save INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS jarvis_whatsapp_jobs (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      contact_id TEXT NOT NULL DEFAULT '',
      recipient_label TEXT NOT NULL,
      target_jid TEXT NOT NULL DEFAULT '',
      message_text TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      error_message TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      sent_at TEXT
    );

    CREATE TABLE IF NOT EXISTS jarvis_memory_audit_logs (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      action TEXT NOT NULL,
      details_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS jarvis_device_locations (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      device_id TEXT NOT NULL,
      device_name TEXT NOT NULL DEFAULT 'Mobile Device',
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      accuracy REAL NOT NULL DEFAULT 0,
      battery_pct INTEGER NOT NULL DEFAULT -1,
      charging INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (user_id, device_id)
    );
    CREATE TABLE IF NOT EXISTS jarvis_connections (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      provider TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'disconnected',
      account_label TEXT NOT NULL DEFAULT '',
      credentials_json TEXT NOT NULL DEFAULT '{}',
      auto_reply INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(user_id, provider)
    );
    CREATE TABLE IF NOT EXISTS jarvis_social_inbox (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      platform TEXT NOT NULL,
      external_id TEXT NOT NULL DEFAULT '',
      thread_id TEXT NOT NULL DEFAULT '',
      sender_name TEXT NOT NULL DEFAULT '',
      sender_handle TEXT NOT NULL DEFAULT '',
      subject TEXT NOT NULL DEFAULT '',
      incoming_text TEXT NOT NULL,
      detected_language TEXT NOT NULL DEFAULT 'en',
      suggested_reply TEXT NOT NULL DEFAULT '',
      final_reply TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending_approval',
      error TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      replied_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_social_inbox_user ON jarvis_social_inbox(user_id, created_at DESC);
    CREATE TABLE IF NOT EXISTS jarvis_agent_runs (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      prompt TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'running',
      selected_agents_json TEXT NOT NULL DEFAULT '[]',
      confirmation_type TEXT,
      confirmation_payload_json TEXT DEFAULT '{}',
      result TEXT DEFAULT '',
      started_at TEXT NOT NULL DEFAULT (datetime('now')),
      ended_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_jarvis_runs_user ON jarvis_agent_runs(user_id, started_at DESC);
    CREATE TABLE IF NOT EXISTS jarvis_agent_logs (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL REFERENCES jarvis_agent_runs(id) ON DELETE CASCADE,
      agent_id TEXT NOT NULL,
      agent_name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      summary TEXT DEFAULT '',
      output TEXT DEFAULT '',
      latency_ms INTEGER DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_jarvis_logs_run ON jarvis_agent_logs(run_id, created_at ASC);
    CREATE TABLE IF NOT EXISTS jarvis_monitors (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      target_url TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'website',
      enabled INTEGER NOT NULL DEFAULT 1,
      last_status TEXT DEFAULT 'unknown',
      last_http_code INTEGER,
      last_latency_ms INTEGER,
      last_error TEXT DEFAULT '',
      last_checked_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS jarvis_alerts (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      severity TEXT NOT NULL DEFAULT 'warning',
      category TEXT NOT NULL,
      message TEXT NOT NULL,
      acknowledged INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS jarvis_mobile_actions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      action_type TEXT NOT NULL,
      label TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      detail TEXT DEFAULT '',
      platform TEXT NOT NULL DEFAULT 'web',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_jarvis_mobile_actions_user ON jarvis_mobile_actions(user_id, created_at DESC);
    CREATE TABLE IF NOT EXISTS jarvis_devices (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      device_name TEXT NOT NULL,
      platform TEXT NOT NULL,
      capabilities_json TEXT NOT NULL DEFAULT '[]',
      last_seen_at TEXT NOT NULL DEFAULT (datetime('now')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_jarvis_devices_user ON jarvis_devices(user_id, last_seen_at DESC);
    CREATE TABLE IF NOT EXISTS jarvis_workflows (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      description TEXT DEFAULT '',
      trigger_type TEXT NOT NULL DEFAULT 'manual',
      trigger_phrase TEXT DEFAULT '',
      cadence TEXT DEFAULT 'daily',
      steps_json TEXT NOT NULL DEFAULT '[]',
      enabled INTEGER NOT NULL DEFAULT 1,
      last_run_at TEXT,
      last_status TEXT DEFAULT 'idle',
      last_output TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS jarvis_smart_devices (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      device_type TEXT NOT NULL DEFAULT 'light',
      room TEXT DEFAULT 'General',
      provider TEXT NOT NULL DEFAULT 'home_assistant',
      entity_id TEXT DEFAULT '',
      endpoint_url TEXT DEFAULT '',
      authorized INTEGER NOT NULL DEFAULT 0,
      state_json TEXT NOT NULL DEFAULT '{"power":"unknown"}',
      last_synced_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  // Safe additive migrations for existing local SQLite databases
  const safeAlters = [
    'ALTER TABLE user_profiles ADD COLUMN voice_auto_play INTEGER NOT NULL DEFAULT 0;',
    "ALTER TABLE user_profiles ADD COLUMN default_personality TEXT NOT NULL DEFAULT 'general';",
    "ALTER TABLE conversations ADD COLUMN personality_id TEXT NOT NULL DEFAULT 'general';",
    'ALTER TABLE conversations ADD COLUMN share_token TEXT;',
    "ALTER TABLE conversations ADD COLUMN summary TEXT DEFAULT '';",
    'ALTER TABLE jarvis_settings ADD COLUMN whatsapp_auto_reply INTEGER NOT NULL DEFAULT 0;',
    "ALTER TABLE jarvis_settings ADD COLUMN voice_model_id TEXT NOT NULL DEFAULT 'eleven_multilingual_v2';",
    'ALTER TABLE jarvis_settings ADD COLUMN voice_volume REAL NOT NULL DEFAULT 1.0;',
    "ALTER TABLE users ADD COLUMN phone TEXT DEFAULT '';",
    'ALTER TABLE users ADD COLUMN chat_enabled INTEGER NOT NULL DEFAULT 1;',
    'ALTER TABLE users ADD COLUMN access_json TEXT NOT NULL DEFAULT \'{"jarvis":true,"voice":true,"whatsapp":true,"mobile":true,"coding":true,"research":true}\';',
    'ALTER TABLE jarvis_settings ADD COLUMN busy_mode INTEGER NOT NULL DEFAULT 0;',
    "ALTER TABLE jarvis_settings ADD COLUMN busy_note TEXT NOT NULL DEFAULT '';",
    'ALTER TABLE jarvis_settings ADD COLUMN lost_mode INTEGER NOT NULL DEFAULT 0;',
    'ALTER TABLE jarvis_whatsapp_inbox ADD COLUMN briefed_at TEXT;',
    "ALTER TABLE jarvis_settings ADD COLUMN last_briefed_sender TEXT NOT NULL DEFAULT '';",
    "ALTER TABLE jarvis_settings ADD COLUMN last_briefed_jid TEXT NOT NULL DEFAULT '';",
  ];
  for (const sql of safeAlters) {
    try { db.exec(sql); } catch { /* already exists */ }
  }
  // One-time cleanup of hallucinated Rahul/Priya memories & stale pre-reset WhatsApp inbox rows + enable auto-reply
  try {
    db.exec(`
      UPDATE jarvis_settings SET whatsapp_auto_reply = 1 WHERE whatsapp_auto_reply = 0;
      DELETE FROM user_memory WHERE (content LIKE '%Rahul%' AND content LIKE '%party%') OR (content LIKE '%Priya%' AND content LIKE '%meeting%') OR (content LIKE '%Priya%' AND content LIKE '%New Year%');
      DELETE FROM jarvis_agent_runs WHERE result LIKE '%Rahul%' AND result LIKE '%Priya%';
      DELETE FROM jarvis_whatsapp_inbox WHERE created_at < '2026-12-31 09:05:00';
      DELETE FROM jarvis_urgent_alerts WHERE created_at < '2026-12-31 09:05:00';
    `);
  } catch { /* ignore cleanup error */ }
}

function seedDefaults(db: DatabaseSync): void {
  const insProvider = db.prepare(`
    INSERT OR IGNORE INTO ai_providers (id, name, enabled, base_url, api_key_env, priority)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  insProvider.run('gemini', 'Google Gemini', 1, 'https://generativelanguage.googleapis.com', 'GEMINI_API_KEY', 1);
  insProvider.run('openrouter', 'OpenRouter', 1, 'https://openrouter.ai/api/v1', 'OPENROUTER_API_KEY', 2);
  insProvider.run('openai', 'OpenAI', 1, 'https://api.openai.com/v1', 'OPENAI_API_KEY', 3);
  insProvider.run('anthropic', 'Anthropic Claude', 1, 'https://api.anthropic.com/v1', 'ANTHROPIC_API_KEY', 4);
  insProvider.run('ollama', 'Ollama (Local)', 1, env.ollamaBaseUrl, 'OLLAMA_BASE_URL', 5);
  insProvider.run('elevenlabs', 'ElevenLabs Voice', 1, 'https://api.elevenlabs.io/v1', 'ELEVENLABS_API_KEY', 6);
  // Ensure Google Gemini is priority #1 on existing DBs when configured
  db.prepare('UPDATE ai_providers SET priority = 1 WHERE id = ?').run('gemini');
  db.prepare('UPDATE ai_providers SET priority = 2 WHERE id = ?').run('openrouter');

  const insModel = db.prepare(`
    INSERT OR IGNORE INTO ai_models (id, provider_id, model_name, display_name, enabled, is_default, max_tokens, supports_vision, supports_tools, tier)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insModel.run('gemini-flash', 'gemini', 'gemini-3.1-flash-lite', 'Gemini 3.1 Flash Lite (Fast)', 1, 1, 8192, 1, 1, 'free');
  insModel.run('gemini-3-flash', 'gemini', 'gemini-3-flash-preview', 'Gemini 3 Flash Preview', 1, 0, 8192, 1, 1, 'free');
  insModel.run('gemini-4-hydrogen', 'gemini', 'gemini-4-hydrogen', 'Gemini 4 Hydrogen', 1, 0, 8192, 1, 1, 'free');
  insModel.run('or-free', 'openrouter', env.openrouterModel, 'OpenRouter Free', 1, 0, 4096, 0, 1, 'free');
  insModel.run('openai-mini', 'openai', env.openaiModel, 'GPT-4o Mini', 1, 0, 4096, 1, 1, 'free');
  insModel.run('claude-sonnet', 'anthropic', env.anthropicModel, 'Claude Sonnet', 1, 0, 4096, 1, 1, 'pro');
  insModel.run('ollama-local', 'ollama', env.ollamaModel, 'Ollama Local', 1, 0, 2048, 0, 0, 'free');
  // Keep default seeded model names synced with verified live models
  db.prepare('UPDATE ai_models SET model_name = ?, display_name = ?, is_default = 1, tier = ? WHERE id = ?')
    .run('gemini-3.1-flash-lite', 'Gemini 3.1 Flash Lite (Fast)', 'free', 'gemini-flash');
  db.prepare('UPDATE ai_models SET is_default = 0 WHERE id != ?').run('gemini-flash');
  db.prepare('UPDATE ai_models SET model_name = ? WHERE id = ?').run(env.openrouterModel, 'or-free');

  const insTool = db.prepare(`
    INSERT OR IGNORE INTO tool_integrations (id, name, description, enabled, requires_confirmation, config_status)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  insTool.run('web_search', 'Live Web Search', 'Real-time DuckDuckGo internet search with clickable citations.', 1, 0, 'ready');
  insTool.run('data_analyst', 'CSV Data Analyst', 'Statistical profiling (rows, columns, min/max/mean, missing values) on uploaded CSV/JSON files.', 1, 0, 'ready');
  insTool.run('document_reader', 'Document Reader', 'Extract and analyze uploaded TXT, MD, JSON, CSV, and code files.', 1, 0, 'ready');
  insTool.run('agent_planner', 'Multi-Step Agent', 'Break complex goals into tracked steps with tool execution.', 1, 0, 'ready');
  insTool.run('image_generation', 'Image Generation', 'Real image generation via OpenAI Images API (requires OPENAI_API_KEY).', 1, 0, env.openaiApiKey ? 'ready' : 'pending_api_key');
  insTool.run('elevenlabs_tts', 'ElevenLabs Voice (TTS)', 'Natural multilingual Hindi & English voice streaming via ElevenLabs API.', 1, 0, env.elevenlabsApiKey ? 'ready' : 'pending_api_key');
  insTool.run('coding_assistant', 'Coding Assistant', 'Dedicated code generation, debugging, review, schema, and security assistant.', 1, 0, 'ready');
  insTool.run('education_assistant', 'Education Assistant', 'Tutorials, MCQs, study notes, quizzes, and learning progress tracker.', 1, 0, 'ready');
  insTool.run('personal_assistant', 'Personal Assistant', 'Tasks, reminders, daily planner, and email drafting.', 1, 0, 'ready');
  insTool.run('document_generator', 'Document Generator', 'Generate downloadable PDF, CSV, Markdown, and Word-compatible reports & resumes.', 1, 0, 'ready');
  insTool.run('google_workspace', 'Google Calendar & Gmail', 'OAuth connector for Gmail & Calendar (requires Google OAuth credentials).', 0, 1, 'pending_oauth_config');
  insTool.run('jarvis_desktop_agent', 'JARVIS Local Desktop Agent', 'Restricted local loopback agent for apps, authorized files, windows, dev servers, and consented screen capture.', 1, 1, env.jarvisAgentToken ? 'configured' : 'pending_local_agent');
  insTool.run('jarvis_screen_awareness', 'JARVIS Screen Awareness', 'Consent-gated screenshot analysis via OpenAI or Gemini Vision API.', 1, 1, (env.openaiApiKey || env.geminiApiKey) ? 'ready' : 'pending_api_key');
  insTool.run('jarvis_smart_home', 'JARVIS Smart Home', 'Authorized Home Assistant / local webhook control for lights, fans, AC, plugs, and sensors.', 1, 1, env.homeAssistantUrl ? 'ready' : 'pending_device_config');
  // Keep dynamic config_status accurate across restarts when keys are added/removed
  db.prepare('UPDATE tool_integrations SET config_status = ? WHERE id = ?')
    .run(env.elevenlabsApiKey ? 'ready' : 'pending_api_key', 'elevenlabs_tts');
  db.prepare('UPDATE tool_integrations SET config_status = ? WHERE id = ?')
    .run(env.openaiApiKey ? 'ready' : 'pending_api_key', 'image_generation');
  db.prepare('UPDATE tool_integrations SET config_status = ? WHERE id = ?')
    .run(env.jarvisAgentToken ? 'configured' : 'pending_local_agent', 'jarvis_desktop_agent');
  db.prepare('UPDATE tool_integrations SET config_status = ? WHERE id = ?')
    .run((env.openaiApiKey || env.geminiApiKey) ? 'ready' : 'pending_api_key', 'jarvis_screen_awareness');
  db.prepare('UPDATE tool_integrations SET config_status = ? WHERE id = ?')
    .run(env.homeAssistantUrl ? 'ready' : 'pending_device_config', 'jarvis_smart_home');

  const insLimit = db.prepare(`
    INSERT OR IGNORE INTO usage_limits (plan, daily_messages, max_upload_mb, image_gen_enabled, advanced_models_enabled, data_analysis_enabled)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  insLimit.run('free', 50, 5, 0, 0, 1);
  insLimit.run('pro', 500, 25, 1, 1, 1);
  insLimit.run('enterprise', 5000, 100, 1, 1, 1);

  db.prepare(`INSERT OR IGNORE INTO system_settings (key, value) VALUES (?, ?)`).run('brand_name', 'AURA AI');
  db.prepare(`INSERT OR IGNORE INTO system_settings (key, value) VALUES (?, ?)`).run('payments_status', env.stripeConfigured ? 'configured' : 'pending_provider_config');

  // Optional admin bootstrap via .env (never hardcoded password)
  if (env.adminEmail && env.adminPassword) {
    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(env.adminEmail) as { id: string } | undefined;
    if (!existing) {
      const uid = newId('usr');
      db.prepare('INSERT INTO users (id, email, password_hash, display_name, role, plan) VALUES (?, ?, ?, ?, ?, ?)')
        .run(uid, env.adminEmail, hashPassword(env.adminPassword), 'Admin', 'admin', 'enterprise');
      db.prepare('INSERT INTO user_profiles (user_id) VALUES (?)').run(uid);
      db.prepare('INSERT INTO admin_users (user_id) VALUES (?)').run(uid);
    }
  }
}
