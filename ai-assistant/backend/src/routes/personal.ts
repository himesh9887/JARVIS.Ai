import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../database/db.js';
import { newId } from '../utils/crypto.js';
import { requireAuth } from '../middleware/auth.js';

export const personalRouter = Router();
personalRouter.use(requireAuth);

// ---- Tasks, Reminders, Daily Plan ----
personalRouter.get('/personal/tasks', (req, res) => {
  const status = String(req.query.status || '').trim();
  const db = getDb();
  const rows = status
    ? db.prepare('SELECT * FROM personal_tasks WHERE user_id = ? AND status = ? ORDER BY created_at DESC LIMIT 200').all(req.user!.id, status)
    : db.prepare('SELECT * FROM personal_tasks WHERE user_id = ? ORDER BY CASE status WHEN \'pending\' THEN 0 WHEN \'in_progress\' THEN 1 ELSE 2 END, due_at ASC, created_at DESC LIMIT 200').all(req.user!.id);
  res.json({ tasks: rows });
});

personalRouter.post('/personal/tasks', (req, res) => {
  const schema = z.object({
    title: z.string().min(1).max(160),
    description: z.string().max(800).optional(),
    category: z.enum(['task', 'reminder', 'meeting', 'daily_plan', 'habit']).optional(),
    priority: z.enum(['low', 'medium', 'high']).optional(),
    due_at: z.string().max(64).nullable().optional(),
    recurrence: z.enum(['none', 'daily', 'weekly', 'monthly']).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Invalid task payload' }); return; }
  const db = getDb();
  const id = newId('ptk');
  const d = parsed.data;
  db.prepare(`
    INSERT INTO personal_tasks (id, user_id, title, description, category, priority, due_at, recurrence)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, req.user!.id, d.title.trim(), d.description ?? '', d.category ?? 'task', d.priority ?? 'medium', d.due_at ?? null, d.recurrence ?? 'none');
  if (d.category === 'reminder' || d.due_at) {
    db.prepare('INSERT INTO notifications (id, user_id, title, body) VALUES (?, ?, ?, ?)')
      .run(newId('ntf'), req.user!.id, `Reminder scheduled: ${d.title.trim()}`, d.due_at ? `Due: ${d.due_at}` : 'Added to your task list.');
  }
  res.status(201).json({ task: db.prepare('SELECT * FROM personal_tasks WHERE id = ?').get(id) });
});

personalRouter.patch('/personal/tasks/:id', (req, res) => {
  const schema = z.object({
    title: z.string().min(1).max(160).optional(),
    status: z.enum(['pending', 'in_progress', 'done']).optional(),
    priority: z.enum(['low', 'medium', 'high']).optional(),
    due_at: z.string().max(64).nullable().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Invalid task update' }); return; }
  const db = getDb();
  const existing = db.prepare('SELECT id FROM personal_tasks WHERE id = ? AND user_id = ?').get(req.params.id, req.user!.id);
  if (!existing) { res.status(404).json({ error: 'Task not found' }); return; }
  const d = parsed.data;
  if (d.title !== undefined) db.prepare("UPDATE personal_tasks SET title = ?, updated_at = datetime('now') WHERE id = ?").run(d.title, req.params.id);
  if (d.status !== undefined) db.prepare("UPDATE personal_tasks SET status = ?, updated_at = datetime('now') WHERE id = ?").run(d.status, req.params.id);
  if (d.priority !== undefined) db.prepare("UPDATE personal_tasks SET priority = ?, updated_at = datetime('now') WHERE id = ?").run(d.priority, req.params.id);
  if (d.due_at !== undefined) db.prepare("UPDATE personal_tasks SET due_at = ?, updated_at = datetime('now') WHERE id = ?").run(d.due_at, req.params.id);
  res.json({ task: db.prepare('SELECT * FROM personal_tasks WHERE id = ?').get(req.params.id) });
});

personalRouter.delete('/personal/tasks/:id', (req, res) => {
  const r = getDb().prepare('DELETE FROM personal_tasks WHERE id = ? AND user_id = ?').run(req.params.id, req.user!.id);
  if (r.changes === 0) { res.status(404).json({ error: 'Task not found' }); return; }
  res.json({ ok: true });
});

personalRouter.get('/personal/notifications', (req, res) => {
  const rows = getDb().prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 30').all(req.user!.id);
  res.json({ notifications: rows });
});

personalRouter.patch('/personal/notifications/:id/read', (req, res) => {
  getDb().prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?').run(req.params.id, req.user!.id);
  res.json({ ok: true });
});

personalRouter.get('/personal/integrations', (_req, res) => {
  res.json({
    integrations: [
      { id: 'google_calendar', name: 'Google Calendar', status: 'pending_oauth_config', description: 'Configure GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET for live calendar sync.' },
      { id: 'gmail', name: 'Gmail', status: 'pending_oauth_config', description: 'Configure Google OAuth credentials with gmail.compose scope for live email sending.' },
    ],
  });
});

// ---- Education Learning Progress ----
personalRouter.get('/education/progress', (req, res) => {
  const rows = getDb().prepare('SELECT * FROM study_progress WHERE user_id = ? ORDER BY updated_at DESC LIMIT 100').all(req.user!.id);
  res.json({ items: rows });
});

personalRouter.post('/education/progress', (req, res) => {
  const schema = z.object({
    subject: z.string().min(1).max(80),
    topic: z.string().min(1).max(160),
    language: z.enum(['en', 'hi']).optional(),
    mastery_pct: z.number().int().min(0).max(100).optional(),
    quiz_score: z.number().int().min(0).max(100).nullable().optional(),
    notes: z.string().max(1000).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Invalid progress payload' }); return; }
  const id = newId('edu');
  const d = parsed.data;
  getDb().prepare(`
    INSERT INTO study_progress (id, user_id, subject, topic, language, mastery_pct, quiz_score, notes)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, req.user!.id, d.subject.trim(), d.topic.trim(), d.language ?? 'en', d.mastery_pct ?? 20, d.quiz_score ?? null, d.notes ?? '');
  res.status(201).json({ item: getDb().prepare('SELECT * FROM study_progress WHERE id = ?').get(id) });
});

personalRouter.patch('/education/progress/:id', (req, res) => {
  const schema = z.object({
    mastery_pct: z.number().int().min(0).max(100).optional(),
    quiz_score: z.number().int().min(0).max(100).nullable().optional(),
    notes: z.string().max(1000).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Invalid update' }); return; }
  const db = getDb();
  const exists = db.prepare('SELECT id FROM study_progress WHERE id = ? AND user_id = ?').get(req.params.id, req.user!.id);
  if (!exists) { res.status(404).json({ error: 'Not found' }); return; }
  const d = parsed.data;
  if (d.mastery_pct !== undefined) db.prepare("UPDATE study_progress SET mastery_pct = ?, updated_at = datetime('now') WHERE id = ?").run(d.mastery_pct, req.params.id);
  if (d.quiz_score !== undefined) db.prepare("UPDATE study_progress SET quiz_score = ?, updated_at = datetime('now') WHERE id = ?").run(d.quiz_score, req.params.id);
  if (d.notes !== undefined) db.prepare("UPDATE study_progress SET notes = ?, updated_at = datetime('now') WHERE id = ?").run(d.notes, req.params.id);
  res.json({ item: db.prepare('SELECT * FROM study_progress WHERE id = ?').get(req.params.id) });
});

personalRouter.delete('/education/progress/:id', (req, res) => {
  const r = getDb().prepare('DELETE FROM study_progress WHERE id = ? AND user_id = ?').run(req.params.id, req.user!.id);
  if (r.changes === 0) { res.status(404).json({ error: 'Not found' }); return; }
  res.json({ ok: true });
});
