import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { getDb } from '../database/db.js';
import {
  deletePermanentMemory,
  deleteTemporaryMemory,
  listConversationMemories,
  listPermanentMemories,
  listTemporaryMemories,
  rehydratePermanentMemoriesFromPinecone,
  savePermanentMemory,
  saveTemporaryMemory,
  searchCompanionMemories,
  updatePermanentMemory,
  updateTemporaryMemoryStatus,
} from '../services/jarvis/companionMemory.js';
import {
  deleteContact,
  listContacts,
  STANDARD_RELATIONSHIPS,
  upsertContact,
} from '../services/jarvis/relationshipManager.js';
import {
  deleteVisitorSession,
  listVisitorSessions,
  runVisitorConversation,
} from '../services/jarvis/visitorCompanion.js';

export const companionRouter = Router();
companionRouter.use(requireAuth);

// ---- Three-Layer Memory ----

companionRouter.get('/memories', async (req, res) => {
  const uid = req.user!.id;
  const q = String(req.query.q || '');
  await rehydratePermanentMemoriesFromPinecone(uid).catch(() => 0);
  res.json({
    permanent: listPermanentMemories(uid, q),
    temporary: listTemporaryMemories(uid, false),
    conversation: listConversationMemories(uid),
  });
});

companionRouter.get('/memories/search', (req, res) => {
  const q = String(req.query.q || '');
  res.json(searchCompanionMemories(req.user!.id, q));
});

companionRouter.post('/memories/permanent', (req, res) => {
  const schema = z.object({
    content: z.string().min(2).max(1000),
    category: z.string().max(40).optional(),
    topic: z.string().max(100).optional(),
    projectName: z.string().max(100).optional(),
    contactId: z.string().max(80).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Invalid permanent memory payload' }); return; }
  res.status(201).json(savePermanentMemory(req.user!.id, parsed.data));
});

companionRouter.patch('/memories/permanent/:id', (req, res) => {
  const schema = z.object({
    content: z.string().min(2).max(1000).optional(),
    category: z.string().max(40).optional(),
    topic: z.string().max(100).optional(),
    projectName: z.string().max(100).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Invalid update payload' }); return; }
  const updated = updatePermanentMemory(req.user!.id, req.params.id, parsed.data);
  if (!updated) { res.status(404).json({ error: 'Memory not found' }); return; }
  res.json({ memory: updated });
});

companionRouter.delete('/memories/permanent/:id', (req, res) => {
  res.json({ ok: deletePermanentMemory(req.user!.id, req.params.id) });
});

companionRouter.post('/memories/temporary', (req, res) => {
  const schema = z.object({
    content: z.string().min(2).max(1000),
    contactId: z.string().max(80).optional(),
    ttlHours: z.number().min(0.1).max(720).optional(),
    expiresAtMs: z.number().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Invalid temporary memory payload' }); return; }
  res.status(201).json({ memory: saveTemporaryMemory(req.user!.id, parsed.data) });
});

companionRouter.patch('/memories/temporary/:id', (req, res) => {
  const schema = z.object({
    status: z.enum(['active', 'completed', 'expired']),
    extendHours: z.number().min(1).max(720).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Invalid status payload' }); return; }
  const updated = updateTemporaryMemoryStatus(req.user!.id, req.params.id, parsed.data.status, parsed.data.extendHours);
  if (!updated) { res.status(404).json({ error: 'Temporary memory not found' }); return; }
  res.json({ memory: updated });
});

companionRouter.delete('/memories/temporary/:id', (req, res) => {
  res.json({ ok: deleteTemporaryMemory(req.user!.id, req.params.id) });
});

// ---- Contacts & Relationship Manager ----

companionRouter.get('/contacts', (req, res) => {
  const q = String(req.query.q || '');
  res.json({
    contacts: listContacts(req.user!.id, q),
    relationships: STANDARD_RELATIONSHIPS,
  });
});

companionRouter.post('/contacts', (req, res) => {
  const schema = z.object({
    id: z.string().optional(),
    fullName: z.string().min(1).max(120),
    phone: z.string().max(30).optional(),
    waJid: z.string().max(80).optional(),
    relationship: z.string().max(60).optional(),
    relationshipDetails: z.string().max(240).optional(),
    professionOrStudies: z.string().max(160).optional(),
    preferences: z.string().max(300).optional(),
    importantDates: z.array(z.any()).optional(),
    notes: z.string().max(600).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Invalid contact payload' }); return; }
  res.json(upsertContact(req.user!.id, parsed.data));
});

companionRouter.delete('/contacts/:id', (req, res) => {
  res.json({ ok: deleteContact(req.user!.id, req.params.id) });
});

// ---- Visitor Mode (Strictly Privacy-Isolated) ----

companionRouter.post('/visitor/chat', async (req, res) => {
  const schema = z.object({
    visitorSessionId: z.string().min(3).max(80).optional(),
    message: z.string().min(1).max(1500),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Invalid visitor chat payload' }); return; }
  const sid = parsed.data.visitorSessionId || `vis_${Date.now()}`;
  const out = await runVisitorConversation(req.user!.id, sid, parsed.data.message);
  res.json(out);
});

companionRouter.get('/visitor/sessions', (req, res) => {
  res.json({ sessions: listVisitorSessions(req.user!.id) });
});

companionRouter.delete('/visitor/sessions/:id', (req, res) => {
  res.json({ ok: deleteVisitorSession(req.user!.id, req.params.id) });
});

// ---- WhatsApp Jobs & Audit Logs ----

companionRouter.get('/whatsapp-jobs', (req, res) => {
  const rows = getDb()
    .prepare('SELECT * FROM jarvis_whatsapp_jobs WHERE user_id = ? ORDER BY created_at DESC LIMIT 50')
    .all(req.user!.id);
  res.json({ jobs: rows });
});

companionRouter.get('/audit', (req, res) => {
  const rows = getDb()
    .prepare('SELECT * FROM jarvis_memory_audit_logs WHERE user_id = ? ORDER BY created_at DESC LIMIT 60')
    .all(req.user!.id);
  res.json({ logs: rows });
});
