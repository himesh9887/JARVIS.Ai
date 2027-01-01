import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import {
  analyzeAuthorizedContent,
  cancelDraft,
  composeWhatsAppDraftWithAI,
  confirmAndPrepareOpenDraft,
  createFollowupTask,
  createTemplate,
  deleteAllPersonalWaData,
  deleteContactPreference,
  deleteSmartRule,
  deleteTemplate,
  getPermissionSettings,
  listContactPreferences,
  listDrafts,
  listFollowupTasks,
  listPersonalWaAudit,
  listSmartRules,
  listTemplates,
  updatePermissionSettings,
  upsertContactPreference,
  upsertSmartRule,
} from '../services/jarvis/personalWhatsAppAssistant.js';

export const personalWhatsAppRouter = Router();
personalWhatsAppRouter.use(requireAuth);
personalWhatsAppRouter.use(rateLimit({ windowMs: 60 * 1000, max: 90, standardHeaders: true, legacyHeaders: false }));

personalWhatsAppRouter.get('/overview', (req, res) => {
  const uid = req.user!.id;
  res.json({
    contacts: listContactPreferences(uid),
    drafts: listDrafts(uid),
    templates: listTemplates(uid),
    rules: listSmartRules(uid),
    followups: listFollowupTasks(uid),
    permissions: getPermissionSettings(uid),
    audit: listPersonalWaAudit(uid),
  });
});

personalWhatsAppRouter.get('/contacts', (req, res) => {
  res.json({ contacts: listContactPreferences(req.user!.id, String(req.query.q || '')) });
});

personalWhatsAppRouter.post('/contacts', (req, res) => {
  const schema = z.object({
    id: z.string().optional(),
    contactName: z.string().min(1).max(120),
    phone: z.string().max(30).optional(),
    category: z.string().max(40).optional(),
    isFavorite: z.boolean().optional(),
    privateNotes: z.string().max(500).optional(),
    preferredLanguage: z.enum(['hi', 'en', 'hinglish']).optional(),
    preferredTone: z.enum(['professional', 'friendly', 'formal', 'short', 'detailed']).optional(),
    defaultStyle: z.string().max(40).optional(),
    smartAssistEnabled: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Invalid contact payload' }); return; }
  res.json({ contact: upsertContactPreference(req.user!.id, parsed.data) });
});

personalWhatsAppRouter.delete('/contacts/:id', (req, res) => {
  res.json({ ok: deleteContactPreference(req.user!.id, req.params.id) });
});

personalWhatsAppRouter.post('/compose', async (req, res) => {
  const schema = z.object({
    recipientName: z.string().min(1).max(120),
    phone: z.string().max(30).optional(),
    topic: z.string().max(1200).default(''),
    language: z.enum(['hi', 'en', 'hinglish']).default('hinglish'),
    tone: z.enum(['professional', 'friendly', 'formal', 'short', 'detailed']).default('friendly'),
    category: z.enum(['birthday', 'meeting', 'followup', 'apology', 'thankyou', 'business', 'project_update', 'custom']).default('custom'),
    destinationApp: z.enum(['whatsapp', 'whatsapp_business']).optional(),
    mode: z.enum(['approval', 'smart_assist']).optional(),
    translateFromText: z.string().max(2000).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Invalid compose payload' }); return; }
  try {
    const result = await composeWhatsAppDraftWithAI(req.user!.id, parsed.data);
    res.json(result);
  } catch (e: any) {
    res.status(502).json({ error: e?.message || 'Failed to generate draft.' });
  }
});

personalWhatsAppRouter.post('/drafts/:id/confirm', (req, res) => {
  const editedText = req.body?.editedText !== undefined ? String(req.body.editedText) : undefined;
  try {
    res.json(confirmAndPrepareOpenDraft(req.user!.id, req.params.id, editedText));
  } catch (e: any) {
    res.status(400).json({ error: e?.message || 'Could not confirm draft.' });
  }
});

personalWhatsAppRouter.post('/drafts/:id/cancel', (req, res) => {
  res.json({ ok: cancelDraft(req.user!.id, req.params.id) });
});

personalWhatsAppRouter.post('/analyze', async (req, res) => {
  const content = String(req.body?.content || '').trim();
  const sourceLabel = String(req.body?.sourceLabel || 'Pasted Message').slice(0, 80);
  if (!content) { res.status(400).json({ error: 'Content is required.' }); return; }
  try {
    res.json(await analyzeAuthorizedContent(req.user!.id, content, sourceLabel));
  } catch (e: any) {
    res.status(502).json({ error: e?.message || 'Analysis failed.' });
  }
});

personalWhatsAppRouter.post('/templates', (req, res) => {
  const schema = z.object({
    title: z.string().min(1).max(80),
    category: z.string().max(40).default('custom'),
    language: z.enum(['hi', 'en', 'hinglish']).default('hinglish'),
    tone: z.enum(['professional', 'friendly', 'formal', 'short', 'detailed']).default('friendly'),
    body: z.string().min(1).max(1500),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Invalid template' }); return; }
  res.json({ template: createTemplate(req.user!.id, parsed.data) });
});

personalWhatsAppRouter.delete('/templates/:id', (req, res) => {
  res.json({ ok: deleteTemplate(req.user!.id, req.params.id) });
});

personalWhatsAppRouter.post('/rules', (req, res) => {
  const schema = z.object({
    id: z.string().optional(),
    ruleName: z.string().min(1).max(100),
    contactCategory: z.string().max(40).optional(),
    contactPrefId: z.string().optional(),
    targetLanguage: z.enum(['hi', 'en', 'hinglish']).optional(),
    targetTone: z.enum(['professional', 'friendly', 'formal', 'short', 'detailed']).optional(),
    targetLength: z.enum(['short', 'detailed']).optional(),
    followupHours: z.number().min(0).max(720).optional(),
    quietHoursStart: z.string().max(10).optional(),
    quietHoursEnd: z.string().max(10).optional(),
    draftExpiryHours: z.number().min(1).max(720).optional(),
    notifyReady: z.boolean().optional(),
    enabled: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Invalid smart rule' }); return; }
  res.json({ rule: upsertSmartRule(req.user!.id, parsed.data) });
});

personalWhatsAppRouter.delete('/rules/:id', (req, res) => {
  res.json({ ok: deleteSmartRule(req.user!.id, req.params.id) });
});

personalWhatsAppRouter.post('/followups', (req, res) => {
  const schema = z.object({
    contactName: z.string().min(1).max(120),
    phone: z.string().max(30).optional(),
    taskText: z.string().min(1).max(400),
    delayMinutes: z.number().min(1).max(43200).optional(),
    dueAt: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Invalid follow-up reminder' }); return; }
  res.json({ followup: createFollowupTask(req.user!.id, parsed.data) });
});

personalWhatsAppRouter.patch('/permissions', (req, res) => {
  res.json({ permissions: updatePermissionSettings(req.user!.id, req.body || {}) });
});

personalWhatsAppRouter.delete('/data', (req, res) => {
  deleteAllPersonalWaData(req.user!.id);
  res.json({ ok: true });
});
