import { Router } from 'express';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { getDb } from '../database/db.js';
import { env } from '../config/env.js';
import { newId } from '../utils/crypto.js';
import { requireAuth } from '../middleware/auth.js';
import { analyzeCsv, analyzeJsonDataset, cleanCsvDataset } from '../tools/dataAnalyst.js';
import { searchWeb, fetchWebPage } from '../tools/webSearch.js';
import { generateImage } from '../tools/imageGen.js';
import { runAgentTask, getAgentTask } from '../agents/runner.js';
import { buildCsvReportBuffer, buildMarkdownBuffer, buildPdfBuffer, buildWordDocBuffer } from '../utils/docGenerator.js';

export const workspaceRouter = Router();
workspaceRouter.use(requireAuth);

const ALLOWED_EXT = new Set([
  '.txt', '.md', '.csv', '.json', '.js', '.ts', '.tsx', '.jsx', '.py', '.html', '.css', '.sql', '.xml', '.yml', '.yaml',
  '.pdf', '.docx', '.xlsx', '.pptx', '.png', '.jpg', '.jpeg', '.webp',
]);

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    fs.mkdirSync(env.uploadDir, { recursive: true });
    cb(null, env.uploadDir);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `${newId('fil')}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: env.maxUploadMb * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_EXT.has(ext)) {
      cb(new Error(`File type '${ext}' is not supported`));
      return;
    }
    cb(null, true);
  },
});

// ---- Memory CRUD ----
workspaceRouter.get('/memory', (req, res) => {
  const rows = getDb().prepare('SELECT * FROM user_memory WHERE user_id = ? ORDER BY created_at DESC').all(req.user!.id);
  res.json({ memories: rows });
});

workspaceRouter.post('/memory', (req, res) => {
  const schema = z.object({ content: z.string().min(1).max(1000), category: z.string().max(40).optional() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Invalid memory' }); return; }
  const id = newId('mem');
  getDb().prepare('INSERT INTO user_memory (id, user_id, content, category) VALUES (?, ?, ?, ?)')
    .run(id, req.user!.id, parsed.data.content.trim(), parsed.data.category || 'preference');
  res.status(201).json({ memory: getDb().prepare('SELECT * FROM user_memory WHERE id = ?').get(id) });
});

workspaceRouter.delete('/memory/:id', (req, res) => {
  const r = getDb().prepare('DELETE FROM user_memory WHERE id = ? AND user_id = ?').run(req.params.id, req.user!.id);
  if (r.changes === 0) { res.status(404).json({ error: 'Not found' }); return; }
  res.json({ ok: true });
});

// ---- Projects CRUD ----
workspaceRouter.get('/projects', (req, res) => {
  const rows = getDb().prepare('SELECT * FROM projects WHERE user_id = ? ORDER BY updated_at DESC').all(req.user!.id);
  res.json({ projects: rows });
});

workspaceRouter.post('/projects', (req, res) => {
  const schema = z.object({
    name: z.string().min(1).max(100),
    description: z.string().max(400).optional(),
    instructions: z.string().max(1500).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Invalid project' }); return; }
  const id = newId('prj');
  getDb().prepare('INSERT INTO projects (id, user_id, name, description, instructions) VALUES (?, ?, ?, ?, ?)')
    .run(id, req.user!.id, parsed.data.name, parsed.data.description ?? '', parsed.data.instructions ?? '');
  res.status(201).json({ project: getDb().prepare('SELECT * FROM projects WHERE id = ?').get(id) });
});

workspaceRouter.delete('/projects/:id', (req, res) => {
  const r = getDb().prepare('DELETE FROM projects WHERE id = ? AND user_id = ?').run(req.params.id, req.user!.id);
  if (r.changes === 0) { res.status(404).json({ error: 'Not found' }); return; }
  res.json({ ok: true });
});

// ---- File Upload + CSV/Text Analysis ----
workspaceRouter.get('/files', (req, res) => {
  const rows = getDb().prepare('SELECT id, original_name, mime_type, size_bytes, analysis_json, created_at FROM attachments WHERE user_id = ? ORDER BY created_at DESC LIMIT 50')
    .all(req.user!.id) as any[];
  res.json({
    files: rows.map((r) => ({
      ...r,
      analysis: (() => { try { return JSON.parse(r.analysis_json || '{}'); } catch { return {}; } })(),
    })),
  });
});

workspaceRouter.post('/files/upload', upload.single('file'), (req, res) => {
  const file = req.file;
  if (!file) { res.status(400).json({ error: 'File is required' }); return; }

  const ext = path.extname(file.originalname).toLowerCase();
  let extractedText = '';
  let analysis: Record<string, unknown> = {};

  if (['.txt', '.md', '.json', '.csv', '.js', '.ts', '.tsx', '.jsx', '.py', '.html', '.css', '.sql', '.xml', '.yml', '.yaml'].includes(ext)) {
    const raw = fs.readFileSync(file.path, 'utf-8');
    extractedText = raw.slice(0, 60000);
    if (ext === '.csv') {
      analysis = analyzeCsv(raw) as unknown as Record<string, unknown>;
    } else if (ext === '.json') {
      const ds = analyzeJsonDataset(raw);
      if (ds) {
        analysis = ds as unknown as Record<string, unknown>;
      } else {
        try {
          const parsed = JSON.parse(raw);
          analysis = { kind: Array.isArray(parsed) ? 'array' : typeof parsed, length: Array.isArray(parsed) ? parsed.length : Object.keys(parsed || {}).length };
        } catch {
          analysis = { kind: 'invalid_json' };
        }
      }
    } else {
      analysis = { lines: raw.split(/\r?\n/).length, chars: raw.length, words: raw.split(/\s+/).filter(Boolean).length };
    }
  } else {
    analysis = { note: `Stored ${ext.toUpperCase()} file safely. Binary text extraction (PDF/DOCX/XLSX/OCR) requires optional parser packages.` };
  }

  const id = newId('att');
  getDb().prepare(`
    INSERT INTO attachments (id, user_id, original_name, stored_name, mime_type, size_bytes, extracted_text, analysis_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, req.user!.id, file.originalname, file.filename, file.mimetype, file.size, extractedText, JSON.stringify(analysis));

  res.status(201).json({
    file: { id, original_name: file.originalname, mime_type: file.mimetype, size_bytes: file.size, analysis },
  });
});

workspaceRouter.get('/files/:id/content', (req, res) => {
  const row = getDb().prepare('SELECT id, original_name, mime_type, size_bytes, extracted_text, analysis_json FROM attachments WHERE id = ? AND user_id = ?')
    .get(req.params.id, req.user!.id) as any;
  if (!row) { res.status(404).json({ error: 'File not found' }); return; }
  res.json({
    file: {
      ...row,
      analysis: (() => { try { return JSON.parse(row.analysis_json || '{}'); } catch { return {}; } })(),
    },
  });
});

workspaceRouter.delete('/files/:id', (req, res) => {
  const db = getDb();
  const row = db.prepare('SELECT id, stored_name FROM attachments WHERE id = ? AND user_id = ?').get(req.params.id, req.user!.id) as any;
  if (!row) { res.status(404).json({ error: 'File not found' }); return; }
  db.prepare('DELETE FROM attachments WHERE id = ? AND user_id = ?').run(req.params.id, req.user!.id);
  try {
    const filePath = path.join(env.uploadDir, path.basename(row.stored_name));
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch { /* ignore cleanup error */ }
  res.json({ ok: true });
});

workspaceRouter.post('/files/:id/clean', (req, res) => {
  const row = getDb().prepare('SELECT id, original_name, stored_name, extracted_text FROM attachments WHERE id = ? AND user_id = ?')
    .get(req.params.id, req.user!.id) as any;
  if (!row) { res.status(404).json({ error: 'File not found' }); return; }
  const ext = path.extname(row.original_name).toLowerCase();
  if (ext !== '.csv') { res.status(400).json({ error: 'Cleaning is currently supported for CSV datasets.' }); return; }

  const rawPath = path.join(env.uploadDir, path.basename(row.stored_name));
  const raw = fs.existsSync(rawPath) ? fs.readFileSync(rawPath, 'utf-8') : String(row.extracted_text || '');
  const dropDuplicates = req.body?.dropDuplicates !== false;
  const fillMissing = ['none', 'median_or_mode', 'drop_rows'].includes(req.body?.fillMissing) ? req.body.fillMissing : 'median_or_mode';
  const cleaned = cleanCsvDataset(raw, { dropDuplicates, fillMissing });
  const analysis = analyzeCsv(cleaned.cleanedCsv);

  res.json({ ...cleaned, analysis, filename: `cleaned-${row.original_name}` });
});

workspaceRouter.post('/files/compare', (req, res) => {
  const schema = z.object({ fileIdA: z.string(), fileIdB: z.string() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Two file IDs required' }); return; }
  const db = getDb();
  const a = db.prepare('SELECT id, original_name, size_bytes, extracted_text FROM attachments WHERE id = ? AND user_id = ?').get(parsed.data.fileIdA, req.user!.id) as any;
  const b = db.prepare('SELECT id, original_name, size_bytes, extracted_text FROM attachments WHERE id = ? AND user_id = ?').get(parsed.data.fileIdB, req.user!.id) as any;
  if (!a || !b) { res.status(404).json({ error: 'One or both files not found' }); return; }

  const linesA = String(a.extracted_text || '').split(/\r?\n/);
  const linesB = String(b.extracted_text || '').split(/\r?\n/);
  const setA = new Set(linesA.map((l) => l.trim()).filter(Boolean));
  const setB = new Set(linesB.map((l) => l.trim()).filter(Boolean));
  const onlyInA = [...setA].filter((l) => !setB.has(l)).slice(0, 20);
  const onlyInB = [...setB].filter((l) => !setA.has(l)).slice(0, 20);
  const common = [...setA].filter((l) => setB.has(l)).length;
  const wordsA = String(a.extracted_text || '').split(/\s+/).filter(Boolean).length;
  const wordsB = String(b.extracted_text || '').split(/\s+/).filter(Boolean).length;

  res.json({
    fileA: { id: a.id, name: a.original_name, size: a.size_bytes, lines: linesA.length, words: wordsA },
    fileB: { id: b.id, name: b.original_name, size: b.size_bytes, lines: linesB.length, words: wordsB },
    commonUniqueLines: common,
    onlyInA,
    onlyInB,
    similarityPct: setA.size + setB.size === 0 ? 100 : Math.round((2 * common / (setA.size + setB.size)) * 100),
  });
});

// ---- Document Generator (PDF, Word-compatible .doc, Markdown, CSV) ----
workspaceRouter.get('/documents', (req, res) => {
  const rows = getDb().prepare('SELECT id, title, doc_type, format, size_bytes, created_at FROM generated_documents WHERE user_id = ? ORDER BY created_at DESC LIMIT 50')
    .all(req.user!.id);
  res.json({ documents: rows });
});

workspaceRouter.post('/documents/generate', (req, res) => {
  const schema = z.object({
    title: z.string().min(1).max(160),
    content: z.string().min(1).max(50000),
    docType: z.enum(['report', 'resume', 'notes', 'summary', 'export']).optional(),
    format: z.enum(['pdf', 'doc', 'md', 'csv']),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Title, content, and format are required' }); return; }

  const { title, content, format } = parsed.data;
  const docType = parsed.data.docType || 'report';
  const buf =
    format === 'pdf'
      ? buildPdfBuffer(title, content)
      : format === 'doc'
        ? buildWordDocBuffer(title, content)
        : format === 'csv'
          ? buildCsvReportBuffer(title, content)
          : buildMarkdownBuffer(title, content);

  fs.mkdirSync(env.uploadDir, { recursive: true });
  const id = newId('doc');
  const storedName = `${id}.${format}`;
  fs.writeFileSync(path.join(env.uploadDir, storedName), buf);

  getDb().prepare(`
    INSERT INTO generated_documents (id, user_id, title, doc_type, format, stored_name, size_bytes)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(id, req.user!.id, title.trim(), docType, format, storedName, buf.length);

  res.status(201).json({
    document: { id, title: title.trim(), doc_type: docType, format, size_bytes: buf.length, downloadUrl: `/api/documents/${id}/download` },
  });
});

workspaceRouter.get('/documents/:id/download', (req, res) => {
  const doc = getDb().prepare('SELECT title, format, stored_name FROM generated_documents WHERE id = ? AND user_id = ?')
    .get(req.params.id, req.user!.id) as any;
  if (!doc) { res.status(404).json({ error: 'Document not found' }); return; }
  const fullPath = path.join(env.uploadDir, path.basename(doc.stored_name));
  if (!fs.existsSync(fullPath)) { res.status(404).json({ error: 'File missing on disk' }); return; }
  const mimeMap: Record<string, string> = {
    pdf: 'application/pdf',
    doc: 'application/msword',
    md: 'text/markdown; charset=utf-8',
    csv: 'text/csv; charset=utf-8',
  };
  const safeName = doc.title.replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 50) || 'aura-document';
  res.setHeader('Content-Type', mimeMap[doc.format] || 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename="${safeName}.${doc.format}"`);
  res.send(fs.readFileSync(fullPath));
});

// ---- Tools: Live Search, Image Gen, Multi-Step Agent ----
workspaceRouter.post('/tools/search', async (req, res) => {
  const schema = z.object({ query: z.string().min(1).max(300), limit: z.number().int().min(1).max(10).optional() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Search query required' }); return; }
  const citations = await searchWeb(parsed.data.query, parsed.data.limit ?? 6);
  res.json({ query: parsed.data.query, citations });
});

workspaceRouter.post('/tools/fetch-page', async (req, res) => {
  const schema = z.object({ url: z.string().url().max(1000) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Valid URL required' }); return; }
  const page = await fetchWebPage(parsed.data.url);
  if (page.error) { res.status(page.status >= 400 ? page.status : 502).json(page); return; }
  res.json(page);
});

workspaceRouter.get('/images/history', (req, res) => {
  const rows = getDb().prepare('SELECT id, prompt, size, style, image_url, provider, revised_prompt, created_at FROM generated_images WHERE user_id = ? ORDER BY created_at DESC LIMIT 30')
    .all(req.user!.id);
  res.json({ images: rows });
});

workspaceRouter.post('/tools/image', async (req, res) => {
  const schema = z.object({
    prompt: z.string().min(3).max(1000),
    size: z.enum(['1024x1024', '1536x1024', '1024x1536']).optional(),
    style: z.string().max(60).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Prompt required' }); return; }
  const result = await generateImage(parsed.data.prompt, parsed.data.size);
  if (!result.success) {
    res.status(result.configured ? 502 : 503).json(result);
    return;
  }
  const imgId = newId('img');
  getDb().prepare(`
    INSERT INTO generated_images (id, user_id, prompt, size, style, image_url, provider, revised_prompt)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(imgId, req.user!.id, parsed.data.prompt, parsed.data.size ?? '1024x1024', parsed.data.style ?? 'general', result.imageUrl ?? null, result.provider || 'ai', result.revisedPrompt ?? '');
  res.json({ ...result, id: imgId });
});

workspaceRouter.get('/agents/tasks', (req, res) => {
  const rows = getDb().prepare('SELECT id, goal, status, result, created_at FROM agent_tasks WHERE user_id = ? ORDER BY created_at DESC LIMIT 20')
    .all(req.user!.id);
  res.json({ tasks: rows });
});

workspaceRouter.post('/agents/tasks', async (req, res) => {
  const schema = z.object({
    goal: z.string().min(3).max(1000),
    conversationId: z.string().optional(),
    attachmentIds: z.array(z.string()).optional(),
    confirmed: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Goal required' }); return; }
  const task = await runAgentTask(req.user!.id, parsed.data.goal, parsed.data.conversationId, {
    attachmentIds: parsed.data.attachmentIds,
    confirmed: parsed.data.confirmed,
  });
  res.status(201).json({ task });
});

workspaceRouter.get('/agents/tasks/:id', (req, res) => {
  const task = getAgentTask(req.user!.id, req.params.id);
  if (!task) { res.status(404).json({ error: 'Task not found' }); return; }
  res.json({ task });
});

workspaceRouter.delete('/agents/tasks/:id', (req, res) => {
  const r = getDb().prepare('DELETE FROM agent_tasks WHERE id = ? AND user_id = ?').run(req.params.id, req.user!.id);
  if (r.changes === 0) { res.status(404).json({ error: 'Task not found' }); return; }
  res.json({ ok: true });
});

workspaceRouter.get('/agents/schedules', (req, res) => {
  const rows = getDb().prepare('SELECT * FROM agent_schedules WHERE user_id = ? ORDER BY created_at DESC').all(req.user!.id);
  res.json({ schedules: rows });
});

workspaceRouter.post('/agents/schedules', (req, res) => {
  const schema = z.object({
    name: z.string().min(1).max(100),
    goal: z.string().min(3).max(1000),
    cadence: z.enum(['daily', 'weekly', 'monthly']),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Invalid schedule' }); return; }
  const id = newId('sch');
  getDb().prepare('INSERT INTO agent_schedules (id, user_id, name, goal, cadence) VALUES (?, ?, ?, ?, ?)')
    .run(id, req.user!.id, parsed.data.name, parsed.data.goal, parsed.data.cadence);
  res.status(201).json({ schedule: getDb().prepare('SELECT * FROM agent_schedules WHERE id = ?').get(id) });
});

workspaceRouter.delete('/agents/schedules/:id', (req, res) => {
  const r = getDb().prepare('DELETE FROM agent_schedules WHERE id = ? AND user_id = ?').run(req.params.id, req.user!.id);
  if (r.changes === 0) { res.status(404).json({ error: 'Not found' }); return; }
  res.json({ ok: true });
});
