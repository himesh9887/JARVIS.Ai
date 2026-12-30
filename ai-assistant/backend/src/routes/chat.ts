import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../database/db.js';
import { newId } from '../utils/crypto.js';
import { requireAuth } from '../middleware/auth.js';
import { generateWithFallback, listConfiguredModels, type ChatMessage } from '../providers/aiOrchestrator.js';
import { searchWeb } from '../tools/webSearch.js';
import { autoSaveMemoriesFromPrompt } from '../services/memoryExtractor.js';
import { AI_PERSONALITIES, getPersonality } from '../config/personalities.js';

export const chatRouter = Router();
export const sharedRouter = Router();

sharedRouter.get('/:token', (req, res) => {
  const token = String(req.params.token || '').trim();
  if (!token || token.length < 12) { res.status(404).json({ error: 'Shared conversation not found' }); return; }
  const db = getDb();
  const conv = db.prepare('SELECT id, title, personality_id, summary, created_at, updated_at FROM conversations WHERE share_token = ?')
    .get(token) as any;
  if (!conv) { res.status(404).json({ error: 'Shared conversation not found or revoked' }); return; }
  const messages = db.prepare('SELECT id, role, content, created_at FROM messages WHERE conversation_id = ? ORDER BY created_at ASC')
    .all(conv.id);
  res.json({ conversation: { title: conv.title, personality_id: conv.personality_id, summary: conv.summary, created_at: conv.created_at }, messages });
});

chatRouter.use(requireAuth);

chatRouter.get('/personalities', (_req, res) => {
  res.json({ personalities: AI_PERSONALITIES.map(({ id, name, description, icon }) => ({ id, name, description, icon })) });
});

chatRouter.get('/models', (_req, res) => {
  res.json({ models: listConfiguredModels() });
});

chatRouter.get('/conversations', (req, res) => {
  const q = String(req.query.q || '').trim().toLowerCase();
  const savedOnly = req.query.saved === 'true';
  const db = getDb();

  let sql = `SELECT id, title, project_id, is_saved, personality_id, share_token, summary, model_id, provider_id, created_at, updated_at
             FROM conversations WHERE user_id = ?`;
  const params: Array<string | number> = [req.user!.id];
  if (savedOnly) sql += ' AND is_saved = 1';
  if (q) { sql += ' AND LOWER(title) LIKE ?'; params.push(`%${q}%`); }
  sql += ' ORDER BY updated_at DESC LIMIT 100';

  const rows = db.prepare(sql).all(...params);
  res.json({ conversations: rows });
});

chatRouter.post('/conversations', (req, res) => {
  const schema = z.object({
    title: z.string().min(1).max(120).optional(),
    projectId: z.string().nullable().optional(),
    personalityId: z.string().max(40).optional(),
  });
  const parsed = schema.safeParse(req.body || {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid conversation payload' });
    return;
  }
  const db = getDb();
  const id = newId('cnv');
  db.prepare('INSERT INTO conversations (id, user_id, project_id, title, personality_id) VALUES (?, ?, ?, ?, ?)')
    .run(id, req.user!.id, parsed.data.projectId ?? null, parsed.data.title || 'New Chat', parsed.data.personalityId || 'general');
  const conv = db.prepare('SELECT * FROM conversations WHERE id = ?').get(id);
  res.status(201).json({ conversation: conv });
});

chatRouter.get('/conversations/:id', (req, res) => {
  const db = getDb();
  const conv = db.prepare('SELECT * FROM conversations WHERE id = ? AND user_id = ?').get(req.params.id, req.user!.id);
  if (!conv) {
    res.status(404).json({ error: 'Conversation not found' });
    return;
  }
  const messages = db.prepare(`
    SELECT id, role, content, metadata_json, provider_id, model_id, prompt_tokens, completion_tokens, created_at
    FROM messages WHERE conversation_id = ? AND user_id = ? ORDER BY created_at ASC
  `).all(req.params.id, req.user!.id) as any[];
  res.json({
    conversation: conv,
    messages: messages.map((m) => ({
      ...m,
      metadata: (() => { try { return JSON.parse(m.metadata_json || '{}'); } catch { return {}; } })(),
    })),
  });
});

chatRouter.patch('/conversations/:id', (req, res) => {
  const schema = z.object({
    title: z.string().min(1).max(120).optional(),
    is_saved: z.boolean().optional(),
    project_id: z.string().nullable().optional(),
    personality_id: z.string().max(40).optional(),
  });
  const parsed = schema.safeParse(req.body || {});
  if (!parsed.success) { res.status(400).json({ error: 'Invalid update' }); return; }
  const db = getDb();
  const exists = db.prepare('SELECT id FROM conversations WHERE id = ? AND user_id = ?').get(req.params.id, req.user!.id);
  if (!exists) { res.status(404).json({ error: 'Not found' }); return; }
  if (parsed.data.title !== undefined) db.prepare('UPDATE conversations SET title = ? WHERE id = ?').run(parsed.data.title, req.params.id);
  if (parsed.data.is_saved !== undefined) db.prepare('UPDATE conversations SET is_saved = ? WHERE id = ?').run(parsed.data.is_saved ? 1 : 0, req.params.id);
  if (parsed.data.project_id !== undefined) db.prepare('UPDATE conversations SET project_id = ? WHERE id = ?').run(parsed.data.project_id, req.params.id);
  if (parsed.data.personality_id !== undefined) db.prepare('UPDATE conversations SET personality_id = ? WHERE id = ?').run(parsed.data.personality_id, req.params.id);
  res.json({ conversation: db.prepare('SELECT * FROM conversations WHERE id = ?').get(req.params.id) });
});

chatRouter.delete('/conversations/:id', (req, res) => {
  const resDel = getDb().prepare('DELETE FROM conversations WHERE id = ? AND user_id = ?').run(req.params.id, req.user!.id);
  if (resDel.changes === 0) { res.status(404).json({ error: 'Not found' }); return; }
  res.json({ ok: true });
});

chatRouter.get('/conversations/:id/export', (req, res) => {
  const db = getDb();
  const conv = db.prepare('SELECT * FROM conversations WHERE id = ? AND user_id = ?').get(req.params.id, req.user!.id) as any;
  if (!conv) { res.status(404).json({ error: 'Not found' }); return; }
  const messages = db.prepare('SELECT role, content, created_at FROM messages WHERE conversation_id = ? AND user_id = ? ORDER BY created_at ASC')
    .all(req.params.id, req.user!.id) as any[];
  const md = [`# ${conv.title}`, ''].concat(
    messages.map((m) => `### ${m.role === 'user' ? 'You' : 'AURA AI'} (${m.created_at})\n\n${m.content}\n`)
  ).join('\n');
  res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="aura-chat-${conv.id.slice(0, 8)}.md"`);
  res.send(md);
});

chatRouter.post('/messages/:id/feedback', (req, res) => {
  const schema = z.object({ rating: z.enum(['like', 'dislike']), comment: z.string().max(400).optional() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Invalid feedback' }); return; }
  const db = getDb();
  const msg = db.prepare('SELECT id FROM messages WHERE id = ? AND user_id = ?').get(req.params.id, req.user!.id);
  if (!msg) { res.status(404).json({ error: 'Message not found' }); return; }
  db.prepare('INSERT INTO feedback (id, user_id, message_id, rating, comment) VALUES (?, ?, ?, ?, ?)')
    .run(newId('fb'), req.user!.id, req.params.id, parsed.data.rating, parsed.data.comment ?? '');
  res.json({ ok: true });
});

chatRouter.delete('/messages/:id', (req, res) => {
  const r = getDb().prepare('DELETE FROM messages WHERE id = ? AND user_id = ?').run(req.params.id, req.user!.id);
  if (r.changes === 0) { res.status(404).json({ error: 'Not found' }); return; }
  res.json({ ok: true });
});

chatRouter.patch('/messages/:id', (req, res) => {
  const schema = z.object({ content: z.string().min(1).max(20000), truncateAfter: z.boolean().optional() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Invalid message update' }); return; }
  const db = getDb();
  const msg = db.prepare('SELECT id, conversation_id, created_at, role FROM messages WHERE id = ? AND user_id = ?')
    .get(req.params.id, req.user!.id) as any;
  if (!msg) { res.status(404).json({ error: 'Message not found' }); return; }
  db.prepare('UPDATE messages SET content = ? WHERE id = ?').run(parsed.data.content, msg.id);
  if (parsed.data.truncateAfter) {
    db.prepare('DELETE FROM messages WHERE conversation_id = ? AND user_id = ? AND created_at > ?')
      .run(msg.conversation_id, req.user!.id, msg.created_at);
  }
  res.json({ ok: true, id: msg.id, content: parsed.data.content });
});

chatRouter.post('/conversations/:id/share', (req, res) => {
  const db = getDb();
  const conv = db.prepare('SELECT id, share_token FROM conversations WHERE id = ? AND user_id = ?')
    .get(req.params.id, req.user!.id) as any;
  if (!conv) { res.status(404).json({ error: 'Conversation not found' }); return; }
  const token = conv.share_token || newId('shr');
  db.prepare('UPDATE conversations SET share_token = ? WHERE id = ?').run(token, conv.id);
  res.json({ shareToken: token, sharePath: `/api/shared/${token}` });
});

chatRouter.delete('/conversations/:id/share', (req, res) => {
  const r = getDb().prepare('UPDATE conversations SET share_token = NULL WHERE id = ? AND user_id = ?')
    .run(req.params.id, req.user!.id);
  if (r.changes === 0) { res.status(404).json({ error: 'Conversation not found' }); return; }
  res.json({ ok: true });
});

chatRouter.post('/conversations/:id/summarize', async (req, res) => {
  const db = getDb();
  const conv = db.prepare('SELECT id, title FROM conversations WHERE id = ? AND user_id = ?')
    .get(req.params.id, req.user!.id) as any;
  if (!conv) { res.status(404).json({ error: 'Conversation not found' }); return; }
  const messages = db.prepare('SELECT role, content FROM messages WHERE conversation_id = ? AND user_id = ? ORDER BY created_at ASC LIMIT 40')
    .all(conv.id, req.user!.id) as Array<{ role: string; content: string }>;
  if (messages.length === 0) { res.status(400).json({ error: 'Nothing to summarize' }); return; }
  try {
    const transcript = messages.map((m) => `${m.role.toUpperCase()}: ${m.content.slice(0, 600)}`).join('\n');
    const aiRes = await generateWithFallback(
      req.user!.id,
      [
        { role: 'system', content: 'Summarize the conversation in 3-5 concise bullet points capturing decisions, facts, and open tasks.' },
        { role: 'user', content: transcript },
      ],
      undefined,
      undefined,
      { onToken: () => {} }
    );
    db.prepare('UPDATE conversations SET summary = ? WHERE id = ?').run(aiRes.content, conv.id);
    res.json({ summary: aiRes.content });
  } catch (err: any) {
    res.status(502).json({ error: err?.message || 'Summarization failed' });
  }
});

/**
 * SSE Streaming chat endpoint — supports web search citations, attachment context,
 * long-term memory consent, custom instructions, and multi-provider fallback.
 */
chatRouter.post('/stream', async (req, res) => {
  if (req.user?.chat_enabled === 0) {
    res.status(403).json({ error: 'Your chat/talk access has been paused by Super Admin.' });
    return;
  }
  const schema = z.object({
    conversationId: z.string().optional(),
    content: z.string().min(1).max(20000),
    providerId: z.string().optional(),
    modelName: z.string().optional(),
    personalityId: z.string().max(40).optional(),
    webSearch: z.boolean().optional(),
    attachmentIds: z.array(z.string()).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid chat request' });
    return;
  }

  const db = getDb();
  const userId = req.user!.id;

  // Check daily plan quota
  const limitRow = db.prepare('SELECT daily_messages FROM usage_limits WHERE plan = ?').get(req.user!.plan) as { daily_messages: number } | undefined;
  const dailyLimit = limitRow?.daily_messages ?? 50;
  const usedToday = (db.prepare(`
    SELECT COUNT(*) AS cnt FROM messages WHERE user_id = ? AND role = 'user' AND created_at >= date('now')
  `).get(userId) as { cnt: number }).cnt;
  if (usedToday >= dailyLimit) {
    res.status(429).json({ error: `Daily message limit (${dailyLimit}) reached for your ${req.user!.plan} plan.` });
    return;
  }

  // Ensure conversation exists (owned by user)
  let convId = parsed.data.conversationId;
  let activePersonalityId = parsed.data.personalityId || '';
  if (convId) {
    const owned = db.prepare('SELECT id, personality_id FROM conversations WHERE id = ? AND user_id = ?').get(convId, userId) as any;
    if (!owned) { res.status(404).json({ error: 'Conversation not found' }); return; }
    if (!activePersonalityId) activePersonalityId = owned.personality_id || 'general';
  } else {
    convId = newId('cnv');
    const title = parsed.data.content.slice(0, 48).replace(/\s+/g, ' ').trim();
    db.prepare('INSERT INTO conversations (id, user_id, title, personality_id) VALUES (?, ?, ?, ?)')
      .run(convId, userId, title || 'New Chat', activePersonalityId || 'general');
  }

  // Set up SSE headers
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const sendEvent = (event: string, data: unknown) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  const abortCtrl = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) abortCtrl.abort();
  });

  // Save user message immediately
  const userMsgId = newId('msg');
  db.prepare(`
    INSERT INTO messages (id, conversation_id, user_id, role, content, metadata_json)
    VALUES (?, ?, ?, 'user', ?, ?)
  `).run(userMsgId, convId, userId, parsed.data.content, JSON.stringify({ attachmentIds: parsed.data.attachmentIds || [] }));
  db.prepare("UPDATE conversations SET updated_at = datetime('now') WHERE id = ?").run(convId);

  sendEvent('meta', { conversationId: convId, userMessageId: userMsgId });

  try {
    // Optional Live Web Search
    let citations: Array<{ title: string; url: string; snippet: string }> = [];
    if (parsed.data.webSearch) {
      sendEvent('status', { label: 'Searching the web...' });
      citations = await searchWeb(parsed.data.content, 5);
      if (citations.length > 0) sendEvent('citations', { citations });
    }

    // Optional Attachment Context
    let attachContext = '';
    if (parsed.data.attachmentIds && parsed.data.attachmentIds.length > 0) {
      const chunks: string[] = [];
      for (const aid of parsed.data.attachmentIds.slice(0, 5)) {
        const row = db.prepare('SELECT original_name, extracted_text, analysis_json FROM attachments WHERE id = ? AND user_id = ?')
          .get(aid, userId) as any;
        if (row) {
          chunks.push(`[Attachment: ${row.original_name}]\n${String(row.extracted_text || '').slice(0, 6000)}\n${row.analysis_json && row.analysis_json !== '{}' ? `Analysis: ${row.analysis_json}` : ''}`);
        }
      }
      attachContext = chunks.join('\n\n');
    }

    // Auto-extract & persist memorable facts from user's message
    autoSaveMemoriesFromPrompt(userId, parsed.data.content);

    // Build context with user profile + personality + memory consent
    const profile = db.prepare('SELECT preferred_language, bio, custom_instructions, memory_consent, default_personality FROM user_profiles WHERE user_id = ?')
      .get(userId) as any;
    const personality = getPersonality(activePersonalityId || profile?.default_personality || 'general');
    let systemPrompt =
      `${personality.systemPrompt} ` +
      'Use clean Markdown formatting, syntax-highlighted fenced code blocks, tables, and structured explanations. ' +
      'Never fabricate search results, links, or numerical data.';
    if (profile?.bio) systemPrompt += `\n\nUser bio: ${profile.bio}`;
    if (profile?.custom_instructions) systemPrompt += `\n\nCustom instructions: ${profile.custom_instructions}`;
    if (profile?.memory_consent !== 0) {
      const mems = db.prepare('SELECT content FROM user_memory WHERE user_id = ? ORDER BY created_at DESC LIMIT 25')
        .all(userId) as Array<{ content: string }>;
      if (mems.length > 0) {
        systemPrompt += `\n\n[Persistent User Memory — remember & use accurately]\n${mems.map((m) => `- ${m.content}`).join('\n')}`;
      }
    }
    if (citations.length > 0) {
      systemPrompt += `\n\n[Live Web Search Sources — cite accurately with clickable Markdown links]\n${citations
        .map((c, i) => `[${i + 1}] ${c.title} (${c.url}) — ${c.snippet}`)
        .join('\n')}`;
    }
    if (attachContext) {
      systemPrompt += `\n\n[Attached Files Context]\n${attachContext}`;
    }

    // Load last 20 messages for context
    const history = db.prepare(`
      SELECT role, content FROM messages WHERE conversation_id = ? AND user_id = ?
      ORDER BY created_at ASC LIMIT 30
    `).all(convId, userId) as Array<{ role: 'user' | 'assistant'; content: string }>;

    const aiMessages: ChatMessage[] = [
      { role: 'system', content: systemPrompt },
      ...history.slice(-20),
    ];

    sendEvent('status', { label: 'Thinking...' });
    const result = await generateWithFallback(
      userId,
      aiMessages,
      parsed.data.providerId,
      parsed.data.modelName,
      {
        signal: abortCtrl.signal,
        onToken: (token) => sendEvent('token', { token }),
      }
    );

    const asstMsgId = newId('msg');
    const meta = { citations, provider: result.providerId, model: result.modelName, latencyMs: result.latencyMs };
    db.prepare(`
      INSERT INTO messages (id, conversation_id, user_id, role, content, metadata_json, prompt_tokens, completion_tokens, provider_id, model_id)
      VALUES (?, ?, ?, 'assistant', ?, ?, ?, ?, ?, ?)
    `).run(asstMsgId, convId, userId, result.content, JSON.stringify(meta), result.promptTokens, result.completionTokens, result.providerId, result.modelName);
    db.prepare("UPDATE conversations SET updated_at = datetime('now'), model_id = ?, provider_id = ? WHERE id = ?")
      .run(result.modelName, result.providerId, convId);

    sendEvent('done', {
      messageId: asstMsgId,
      conversationId: convId,
      provider: result.providerId,
      model: result.modelName,
      latencyMs: result.latencyMs,
      promptTokens: result.promptTokens,
      completionTokens: result.completionTokens,
      citations,
    });
  } catch (err: any) {
    if (!abortCtrl.signal.aborted) {
      sendEvent('error', { error: err?.message || 'AI request failed' });
    }
  } finally {
    res.end();
  }
});
