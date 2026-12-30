import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../database/db.js';
import { env } from '../config/env.js';
import { requireAdmin } from '../middleware/auth.js';
import { writeAudit } from '../utils/audit.js';
import { hashPassword, newId } from '../utils/crypto.js';
import { isProviderConfigured } from '../providers/aiOrchestrator.js';

export const adminRouter = Router();
adminRouter.use(requireAdmin);

adminRouter.get('/stats', (_req, res) => {
  const db = getDb();
  const totalUsers = (db.prepare('SELECT COUNT(*) AS c FROM users').get() as any).c;
  const usersWithPhone = (db.prepare("SELECT COUNT(*) AS c FROM users WHERE TRIM(COALESCE(phone, '')) != ''").get() as any).c;
  const activeUsers = (db.prepare("SELECT COUNT(DISTINCT user_id) AS c FROM user_sessions WHERE expires_at > datetime('now')").get() as any).c;
  const totalConversations = (db.prepare('SELECT COUNT(*) AS c FROM conversations').get() as any).c;
  const totalRequests = (db.prepare('SELECT COUNT(*) AS c FROM model_usage').get() as any).c;
  const dailyRequests = (db.prepare("SELECT COUNT(*) AS c FROM model_usage WHERE created_at >= date('now')").get() as any).c;
  const failedRequests = (db.prepare('SELECT COUNT(*) AS c FROM model_usage WHERE success = 0').get() as any).c;
  const tokens = db.prepare('SELECT COALESCE(SUM(prompt_tokens),0) AS p, COALESCE(SUM(completion_tokens),0) AS c FROM model_usage').get() as any;
  const byProvider = db.prepare(`
    SELECT provider_id, COUNT(*) AS requests, SUM(prompt_tokens + completion_tokens) AS tokens
    FROM model_usage GROUP BY provider_id
  `).all();
  const byDay = db.prepare(`
    SELECT date(created_at) AS day, COUNT(*) AS requests, SUM(prompt_tokens + completion_tokens) AS tokens
    FROM model_usage WHERE created_at >= date('now', '-14 days')
    GROUP BY date(created_at) ORDER BY day ASC
  `).all();
  const feedbackStats = db.prepare(`
    SELECT rating, COUNT(*) AS count FROM feedback GROUP BY rating
  `).all();
  const byPlan = db.prepare('SELECT plan, COUNT(*) AS count FROM users GROUP BY plan').all();

  res.json({
    stats: {
      totalUsers,
      usersWithPhone,
      activeUsers,
      totalConversations,
      totalRequests,
      dailyRequests,
      failedRequests,
      promptTokens: tokens.p,
      completionTokens: tokens.c,
      totalTokens: tokens.p + tokens.c,
      byProvider,
      byDay,
      feedbackStats,
      byPlan,
      systemHealth: failedRequests === 0 ? 'healthy' : 'degraded',
      paymentsStatus: env.stripeConfigured ? 'configured' : 'pending_provider_config',
    },
  });
});

adminRouter.get('/users', (req, res) => {
  const q = String(req.query.q || '').trim().toLowerCase();
  const db = getDb();
  const baseSql = `
    SELECT u.id, u.email, u.display_name, u.phone, u.role, u.plan, u.is_blocked, u.chat_enabled, u.access_json, u.created_at,
           (SELECT COUNT(*) FROM conversations c WHERE c.user_id = u.id) AS conversation_count,
           (SELECT COUNT(*) FROM model_usage m WHERE m.user_id = u.id) AS request_count,
           (SELECT COUNT(*) FROM jarvis_agent_runs jr WHERE jr.user_id = u.id) AS jarvis_runs,
           (SELECT MAX(created_at) FROM model_usage m WHERE m.user_id = u.id) AS last_active
    FROM users u
  `;
  const rows = q
    ? db.prepare(`${baseSql} WHERE LOWER(u.email) LIKE ? OR LOWER(u.display_name) LIKE ? ORDER BY u.created_at DESC LIMIT 100`)
        .all(`%${q}%`, `%${q}%`)
    : db.prepare(`${baseSql} ORDER BY u.created_at DESC LIMIT 100`).all();
  res.json({ users: rows });
});

adminRouter.post('/users', (req, res) => {
  const schema = z.object({
    display_name: z.string().min(1).max(80),
    email: z.string().email(),
    password: z.string().min(8).max(128),
    role: z.enum(['user', 'admin']).default('user'),
    plan: z.enum(['free', 'pro', 'enterprise']).default('free'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Name, valid email, and password (min 8 chars) are required.' }); return; }
  const db = getDb();
  const email = parsed.data.email.trim().toLowerCase();
  if (db.prepare('SELECT id FROM users WHERE email = ?').get(email)) {
    res.status(409).json({ error: 'User with this email already exists.' });
    return;
  }
  const userId = newId('usr');
  const cleanName = parsed.data.display_name.trim();
  db.prepare('INSERT INTO users (id, email, password_hash, display_name, phone, role, plan) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(userId, email, hashPassword(parsed.data.password), cleanName, '', parsed.data.role, parsed.data.plan);
  db.prepare('INSERT INTO user_profiles (user_id) VALUES (?)').run(userId);
  db.prepare('INSERT INTO subscriptions (id, user_id, plan, status) VALUES (?, ?, ?, ?)').run(newId('sub'), userId, parsed.data.plan, 'active');
  writeAudit('admin.user_created', { userId: req.user!.id, resource: userId, details: { email, role: parsed.data.role } });
  res.status(201).json({
    user: db.prepare('SELECT id, email, display_name, role, plan, is_blocked, created_at FROM users WHERE id = ?').get(userId),
  });
});

adminRouter.patch('/users/:id', (req, res) => {
  const schema = z.object({
    plan: z.enum(['free', 'pro', 'enterprise']).optional(),
    is_blocked: z.boolean().optional(),
    chat_enabled: z.boolean().optional(),
    role: z.enum(['user', 'admin']).optional(),
    password: z.string().min(8).max(128).optional(),
    access: z.record(z.boolean()).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Invalid update' }); return; }
  const db = getDb();
  if (parsed.data.plan) db.prepare('UPDATE users SET plan = ? WHERE id = ?').run(parsed.data.plan, req.params.id);
  if (parsed.data.is_blocked !== undefined) db.prepare('UPDATE users SET is_blocked = ? WHERE id = ?').run(parsed.data.is_blocked ? 1 : 0, req.params.id);
  if (parsed.data.chat_enabled !== undefined) db.prepare('UPDATE users SET chat_enabled = ? WHERE id = ?').run(parsed.data.chat_enabled ? 1 : 0, req.params.id);
  if (parsed.data.role) db.prepare('UPDATE users SET role = ? WHERE id = ?').run(parsed.data.role, req.params.id);
  if (parsed.data.password) db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(parsed.data.password), req.params.id);
  if (parsed.data.access) db.prepare('UPDATE users SET access_json = ? WHERE id = ?').run(JSON.stringify(parsed.data.access), req.params.id);
  writeAudit('admin.user_updated', { userId: req.user!.id, resource: req.params.id, details: { ...parsed.data, password: parsed.data.password ? '[REDACTED]' : undefined } });
  res.json({ user: db.prepare('SELECT id, email, display_name, phone, role, plan, is_blocked, chat_enabled, access_json FROM users WHERE id = ?').get(req.params.id) });
});

adminRouter.delete('/users/:id', (req, res) => {
  if (req.params.id === req.user!.id) {
    res.status(400).json({ error: 'Cannot delete your own active Super Admin account.' });
    return;
  }
  const db = getDb();
  db.prepare('DELETE FROM users WHERE id = ?').run(req.params.id);
  writeAudit('admin.user_deleted', { userId: req.user!.id, resource: req.params.id });
  res.json({ ok: true });
});

adminRouter.get('/providers', (_req, res) => {
  const db = getDb();
  const providers = (db.prepare('SELECT * FROM ai_providers ORDER BY priority ASC').all() as any[]).map((p) => ({
    id: p.id,
    name: p.name,
    enabled: p.enabled,
    base_url: p.base_url,
    api_key_env: p.api_key_env,
    priority: p.priority,
    configured: isProviderConfigured(p.id),
  }));
  const models = db.prepare('SELECT * FROM ai_models ORDER BY is_default DESC, display_name ASC').all();
  res.json({ providers, models });
});

adminRouter.patch('/providers/:id', (req, res) => {
  const schema = z.object({ enabled: z.boolean().optional(), priority: z.number().int().min(1).max(100).optional() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Invalid provider update' }); return; }
  const db = getDb();
  if (parsed.data.enabled !== undefined) db.prepare('UPDATE ai_providers SET enabled = ? WHERE id = ?').run(parsed.data.enabled ? 1 : 0, req.params.id);
  if (parsed.data.priority !== undefined) db.prepare('UPDATE ai_providers SET priority = ? WHERE id = ?').run(parsed.data.priority, req.params.id);
  writeAudit('admin.provider_updated', { userId: req.user!.id, resource: req.params.id, details: parsed.data });
  res.json({ ok: true });
});

adminRouter.post('/models', (req, res) => {
  const schema = z.object({
    provider_id: z.string().min(1),
    model_name: z.string().min(1).max(120),
    display_name: z.string().min(1).max(80),
    tier: z.enum(['free', 'pro', 'enterprise']).optional(),
    max_tokens: z.number().int().min(256).max(128000).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Invalid model configuration' }); return; }
  const id = newId('mdl');
  const d = parsed.data;
  getDb().prepare(`
    INSERT INTO ai_models (id, provider_id, model_name, display_name, enabled, is_default, max_tokens, tier)
    VALUES (?, ?, ?, ?, 1, 0, ?, ?)
  `).run(id, d.provider_id, d.model_name.trim(), d.display_name.trim(), d.max_tokens ?? 4096, d.tier ?? 'free');
  writeAudit('admin.model_created', { userId: req.user!.id, resource: id, details: { model: d.model_name } });
  res.status(201).json({ model: getDb().prepare('SELECT * FROM ai_models WHERE id = ?').get(id) });
});

adminRouter.patch('/models/:id', (req, res) => {
  const schema = z.object({ enabled: z.boolean().optional(), is_default: z.boolean().optional(), tier: z.enum(['free', 'pro', 'enterprise']).optional() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Invalid model update' }); return; }
  const db = getDb();
  if (parsed.data.is_default) db.prepare('UPDATE ai_models SET is_default = 0').run();
  if (parsed.data.enabled !== undefined) db.prepare('UPDATE ai_models SET enabled = ? WHERE id = ?').run(parsed.data.enabled ? 1 : 0, req.params.id);
  if (parsed.data.is_default !== undefined) db.prepare('UPDATE ai_models SET is_default = ? WHERE id = ?').run(parsed.data.is_default ? 1 : 0, req.params.id);
  if (parsed.data.tier) db.prepare('UPDATE ai_models SET tier = ? WHERE id = ?').run(parsed.data.tier, req.params.id);
  writeAudit('admin.model_updated', { userId: req.user!.id, resource: req.params.id, details: parsed.data });
  res.json({ ok: true });
});

adminRouter.get('/tools', (_req, res) => {
  res.json({ tools: getDb().prepare('SELECT * FROM tool_integrations').all() });
});

adminRouter.patch('/tools/:id', (req, res) => {
  const enabled = Boolean(req.body?.enabled);
  getDb().prepare('UPDATE tool_integrations SET enabled = ? WHERE id = ?').run(enabled ? 1 : 0, req.params.id);
  writeAudit('admin.tool_toggled', { userId: req.user!.id, resource: req.params.id, details: { enabled } });
  res.json({ ok: true });
});

adminRouter.get('/plans', (_req, res) => {
  res.json({ plans: getDb().prepare('SELECT * FROM usage_limits').all() });
});

adminRouter.patch('/plans/:plan', (req, res) => {
  const schema = z.object({
    daily_messages: z.number().int().min(1).max(100000).optional(),
    max_upload_mb: z.number().int().min(1).max(500).optional(),
    image_gen_enabled: z.boolean().optional(),
    advanced_models_enabled: z.boolean().optional(),
    data_analysis_enabled: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Invalid plan limits' }); return; }
  const db = getDb();
  const d = parsed.data;
  if (d.daily_messages !== undefined) db.prepare('UPDATE usage_limits SET daily_messages = ? WHERE plan = ?').run(d.daily_messages, req.params.plan);
  if (d.max_upload_mb !== undefined) db.prepare('UPDATE usage_limits SET max_upload_mb = ? WHERE plan = ?').run(d.max_upload_mb, req.params.plan);
  if (d.image_gen_enabled !== undefined) db.prepare('UPDATE usage_limits SET image_gen_enabled = ? WHERE plan = ?').run(d.image_gen_enabled ? 1 : 0, req.params.plan);
  if (d.advanced_models_enabled !== undefined) db.prepare('UPDATE usage_limits SET advanced_models_enabled = ? WHERE plan = ?').run(d.advanced_models_enabled ? 1 : 0, req.params.plan);
  if (d.data_analysis_enabled !== undefined) db.prepare('UPDATE usage_limits SET data_analysis_enabled = ? WHERE plan = ?').run(d.data_analysis_enabled ? 1 : 0, req.params.plan);
  writeAudit('admin.plan_updated', { userId: req.user!.id, resource: req.params.plan, details: d });
  res.json({ plan: db.prepare('SELECT * FROM usage_limits WHERE plan = ?').get(req.params.plan) });
});

adminRouter.get('/knowledge', (_req, res) => {
  res.json({ items: getDb().prepare('SELECT id, title, category, enabled, indexing_status, created_at FROM knowledge_base ORDER BY created_at DESC LIMIT 100').all() });
});

adminRouter.post('/knowledge', (req, res) => {
  const schema = z.object({ title: z.string().min(1).max(160), category: z.string().max(40).optional(), content: z.string().min(1).max(20000) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Title and content required' }); return; }
  const id = newId('kb');
  getDb().prepare('INSERT INTO knowledge_base (id, title, category, content, uploaded_by) VALUES (?, ?, ?, ?, ?)')
    .run(id, parsed.data.title.trim(), parsed.data.category ?? 'general', parsed.data.content, req.user!.id);
  writeAudit('admin.knowledge_added', { userId: req.user!.id, resource: id });
  res.status(201).json({ item: getDb().prepare('SELECT id, title, category, enabled, indexing_status, created_at FROM knowledge_base WHERE id = ?').get(id) });
});

adminRouter.patch('/knowledge/:id', (req, res) => {
  getDb().prepare('UPDATE knowledge_base SET enabled = ? WHERE id = ?').run(req.body?.enabled ? 1 : 0, req.params.id);
  res.json({ ok: true });
});

adminRouter.delete('/knowledge/:id', (req, res) => {
  getDb().prepare('DELETE FROM knowledge_base WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

adminRouter.get('/sessions', (_req, res) => {
  const rows = getDb().prepare(`
    SELECT s.id, s.user_id, u.email, s.ip_address, s.user_agent, s.expires_at, s.created_at
    FROM user_sessions s JOIN users u ON u.id = s.user_id
    WHERE s.expires_at > datetime('now')
    ORDER BY s.created_at DESC LIMIT 100
  `).all();
  res.json({ sessions: rows });
});

adminRouter.delete('/sessions/:id', (req, res) => {
  getDb().prepare('DELETE FROM user_sessions WHERE id = ?').run(req.params.id);
  writeAudit('admin.session_revoked', { userId: req.user!.id, resource: req.params.id });
  res.json({ ok: true });
});

adminRouter.get('/settings', (_req, res) => {
  const rows = getDb().prepare('SELECT key, value, updated_at FROM system_settings').all();
  // Status checklist only — never expose raw secrets
  const envStatus = [
    { key: 'OPENROUTER_API_KEY', configured: Boolean(env.openrouterApiKey) },
    { key: 'OPENAI_API_KEY', configured: Boolean(env.openaiApiKey) },
    { key: 'GEMINI_API_KEY', configured: Boolean(env.geminiApiKey) },
    { key: 'ANTHROPIC_API_KEY', configured: Boolean(env.anthropicApiKey) },
    { key: 'ELEVENLABS_API_KEY', configured: Boolean(env.elevenlabsApiKey) },
    { key: 'ELEVENLABS_CONVAI_AGENT_ID', configured: Boolean(env.elevenlabsConvaiAgentId) },
    { key: 'JARVIS_AGENT_TOKEN', configured: Boolean(env.jarvisAgentToken) },
    { key: 'HOME_ASSISTANT_URL', configured: Boolean(env.homeAssistantUrl) },
    { key: 'STRIPE_SECRET_KEY', configured: env.stripeConfigured },
    { key: 'DATABASE_URL', configured: Boolean(env.databaseUrl) },
  ];
  res.json({ settings: rows, envStatus });
});

adminRouter.patch('/settings', (req, res) => {
  const schema = z.object({ key: z.string().min(1).max(60), value: z.string().max(400) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Invalid setting' }); return; }
  getDb().prepare("INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')")
    .run(parsed.data.key, parsed.data.value);
  writeAudit('admin.setting_updated', { userId: req.user!.id, resource: parsed.data.key });
  res.json({ ok: true });
});

adminRouter.get('/usage/export', (_req, res) => {
  const rows = getDb().prepare('SELECT id, user_id, provider_id, model_id, prompt_tokens, completion_tokens, latency_ms, success, created_at FROM model_usage ORDER BY created_at DESC LIMIT 1000')
    .all() as any[];
  const csv = [
    'id,user_id,provider_id,model_id,prompt_tokens,completion_tokens,latency_ms,success,created_at',
    ...rows.map((r) => `${r.id},${r.user_id || ''},${r.provider_id},${r.model_id},${r.prompt_tokens},${r.completion_tokens},${r.latency_ms},${r.success},${r.created_at}`),
  ].join('\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="aura-usage-report.csv"');
  res.send(csv);
});

adminRouter.get('/audit-logs', (_req, res) => {
  res.json({ logs: getDb().prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 150').all() });
});
