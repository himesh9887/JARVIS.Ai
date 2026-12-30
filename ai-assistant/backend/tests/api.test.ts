import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

// Use isolated temp DB per test run (set BEFORE dynamically importing app/env modules)
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aura-test-'));
process.env.SQLITE_PATH = path.join(tmpDir, 'test.db');
process.env.UPLOAD_DIR = path.join(tmpDir, 'uploads');

const { createApp } = await import('../src/index.js');
const { hashPassword, verifyPassword } = await import('../src/utils/crypto.js');
const { analyzeCsv, cleanCsvDataset } = await import('../src/tools/dataAnalyst.js');
const { cleanTextForSpeech } = await import('../src/services/elevenlabs.js');
const { buildPdfBuffer, buildWordDocBuffer } = await import('../src/utils/docGenerator.js');
const { fetchWebPage } = await import('../src/tools/webSearch.js');

test('scrypt password hashing verifies correctly and rejects wrong passwords', () => {
  const hash = hashPassword('StrongPass!2026');
  assert.equal(verifyPassword('StrongPass!2026', hash), true);
  assert.equal(verifyPassword('wrong', hash), false);
});

test('CSV data analyst computes row counts, numeric stats, and missing values', () => {
  const csv = 'name,score,city\nA,90,Delhi\nB,80,Mumbai\nC,,Delhi\n';
  const res = analyzeCsv(csv);
  assert.equal(res.rowCount, 3);
  assert.equal(res.columnCount, 3);
  const score = res.columns.find((c) => c.name === 'score');
  assert.equal(score?.type, 'numeric');
  assert.equal(score?.missing, 1);
  assert.equal(score?.mean, 85);
});

test('Auth, conversations, memory, user isolation, and admin RBAC work end-to-end', async () => {
  const app = createApp();
  const server = app.listen(0);
  const port = (server.address() as any).port;
  const base = `http://127.0.0.1:${port}`;

  try {
    // Health check
    const health = await fetch(`${base}/health`);
    assert.equal(health.status, 200);

    // Register first user -> auto admin
    const r1 = await fetch(`${base}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@test.local', password: 'Password123!', displayName: 'Boss' }),
    });
    assert.equal(r1.status, 201);
    const cookie1 = r1.headers.get('set-cookie')!.split(';')[0];
    const u1 = await r1.json() as any;
    assert.equal(u1.user.role, 'superadmin');

    // Login by display name works too
    const nameLogin = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'Boss', password: 'Password123!' }),
    });
    assert.equal(nameLogin.status, 200);

    // Register second user -> standard user
    const r2 = await fetch(`${base}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'user@test.local', password: 'Password123!', displayName: 'Guest' }),
    });
    assert.equal(r2.status, 201);
    const cookie2 = r2.headers.get('set-cookie')!.split(';')[0];
    const u2 = await r2.json() as any;
    assert.equal(u2.user.role, 'user');

    // Admin creates conversation; user2 MUST NOT access it (data isolation)
    const cRes = await fetch(`${base}/api/chat/conversations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie1 },
      body: JSON.stringify({ title: 'Private Boss Chat' }),
    });
    assert.equal(cRes.status, 201);
    const convId = ((await cRes.json()) as any).conversation.id;

    const isoCheck = await fetch(`${base}/api/chat/conversations/${convId}`, {
      headers: { Cookie: cookie2 },
    });
    assert.equal(isoCheck.status, 404);

    // Standard user blocked from Admin panel (RBAC)
    const denied = await fetch(`${base}/api/admin/stats`, { headers: { Cookie: cookie2 } });
    assert.equal(denied.status, 403);

    // Admin can access Admin stats
    const okStats = await fetch(`${base}/api/admin/stats`, { headers: { Cookie: cookie1 } });
    assert.equal(okStats.status, 200);
    const statsJson = await okStats.json() as any;
    assert.equal(statsJson.stats.totalUsers, 2);

    // Image generation honestly reports pending API key (never fakes image)
    const imgRes = await fetch(`${base}/api/tools/image`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie1 },
      body: JSON.stringify({ prompt: 'a sunset over mountains' }),
    });
    assert.equal(imgRes.status, 503);
    const imgJson = await imgRes.json() as any;
    assert.equal(imgJson.configured, false);

    // Memory CRUD works
    const memAdd = await fetch(`${base}/api/memory`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie1 },
      body: JSON.stringify({ content: 'Prefers TypeScript' }),
    });
    assert.equal(memAdd.status, 201);

    // Voice endpoints require authentication & never leak secrets
    const voiceUnauth = await fetch(`${base}/api/voice/status`);
    assert.equal(voiceUnauth.status, 401);

    const voiceStatus = await fetch(`${base}/api/voice/status`, { headers: { Cookie: cookie1 } });
    assert.equal(voiceStatus.status, 200);
    const vsText = await voiceStatus.text();
    assert.equal(vsText.includes('sk_'), false);
    const vsJson = JSON.parse(vsText);
    assert.equal(typeof vsJson.elevenlabsConfigured, 'boolean');
    assert.equal(vsJson.supportsMultilingualHindiEnglish, true);

    // Voice TTS payload validation
    const badTts = await fetch(`${base}/api/voice/tts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie1 },
      body: JSON.stringify({ text: '' }),
    });
    assert.equal(badTts.status, 400);

    // Profile persists voice_name & voice_auto_play
    const profRes = await fetch(`${base}/api/auth/profile`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: cookie1 },
      body: JSON.stringify({ voice_name: 'testVoiceId1234', voice_auto_play: true, default_personality: 'coding' }),
    });
    assert.equal(profRes.status, 200);
    const profJson = await profRes.json() as any;
    assert.equal(profJson.profile.voice_name, 'testVoiceId1234');
    assert.equal(profJson.profile.voice_auto_play, 1);
    assert.equal(profJson.profile.default_personality, 'coding');

    // Personalities endpoint returns all 10 selectable personalities (including JARVIS)
    const pRes = await fetch(`${base}/api/chat/personalities`, { headers: { Cookie: cookie1 } });
    assert.equal(pRes.status, 200);
    const pJson = await pRes.json() as any;
    assert.equal(pJson.personalities.length, 10);
    assert.equal(pJson.personalities.some((p: any) => p.id === 'jarvis'), true);

    // Conversation share token -> public read-only -> revoke
    const shareRes = await fetch(`${base}/api/chat/conversations/${convId}/share`, { method: 'POST', headers: { Cookie: cookie1 } });
    assert.equal(shareRes.status, 200);
    const shareJson = await shareRes.json() as any;
    const pubView = await fetch(`${base}${shareJson.sharePath}`);
    assert.equal(pubView.status, 200);
    await fetch(`${base}/api/chat/conversations/${convId}/share`, { method: 'DELETE', headers: { Cookie: cookie1 } });
    const revokedView = await fetch(`${base}${shareJson.sharePath}`);
    assert.equal(revokedView.status, 404);

    // Document generator creates real downloadable PDF + blocks other user
    const docRes = await fetch(`${base}/api/documents/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie1 },
      body: JSON.stringify({ title: 'Q4 Summary', content: '# Overview\nRevenue up 20%.', docType: 'report', format: 'pdf' }),
    });
    assert.equal(docRes.status, 201);
    const docJson = await docRes.json() as any;
    const dlOwner = await fetch(`${base}${docJson.document.downloadUrl}`, { headers: { Cookie: cookie1 } });
    assert.equal(dlOwner.status, 200);
    const pdfText = await dlOwner.text();
    assert.equal(pdfText.startsWith('%PDF-1.4'), true);
    const dlOther = await fetch(`${base}${docJson.document.downloadUrl}`, { headers: { Cookie: cookie2 } });
    assert.equal(dlOther.status, 404);

    // Personal tasks & reminders + notification creation
    const ptRes = await fetch(`${base}/api/personal/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie1 },
      body: JSON.stringify({ title: 'Standup meeting', category: 'reminder', priority: 'high', due_at: '2026-12-30T09:00' }),
    });
    assert.equal(ptRes.status, 201);
    const notifs = await (await fetch(`${base}/api/personal/notifications`, { headers: { Cookie: cookie1 } })).json() as any;
    assert.equal(notifs.notifications.length >= 1, true);

    // Education progress tracker CRUD
    const eduRes = await fetch(`${base}/api/education/progress`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie1 },
      body: JSON.stringify({ subject: 'Python', topic: 'Decorators', language: 'en', mastery_pct: 40 }),
    });
    assert.equal(eduRes.status, 201);

    // Agent safety gate requires explicit confirmation for sensitive action
    const agentGate = await fetch(`${base}/api/agents/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie1 },
      body: JSON.stringify({ goal: 'Send email to all clients announcing launch' }),
    });
    assert.equal(agentGate.status, 201);
    const gateJson = await agentGate.json() as any;
    assert.equal(gateJson.task.status, 'awaiting_confirmation');

    // Admin settings returns env status checklist without exposing secret values
    const cfgRes = await fetch(`${base}/api/admin/settings`, { headers: { Cookie: cookie1 } });
    assert.equal(cfgRes.status, 200);
    const cfgText = await cfgRes.text();
    assert.equal(cfgText.includes('sk_'), false);
    const kbRes = await fetch(`${base}/api/admin/knowledge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie1 },
      body: JSON.stringify({ title: 'FAQ', content: 'AURA AI platform FAQ' }),
    });
    assert.equal(kbRes.status, 201);
  } finally {
    server.close();
  }
});

test('cleanTextForSpeech strips markdown, code blocks, and emojis for natural TTS', () => {
  const cleaned = cleanTextForSpeech('**Hello** [World](https://example.com) 🚀 ```js\nconst x=1;\n``` `code`');
  assert.equal(cleaned.includes('**'), false);
  assert.equal(cleaned.includes('https://'), false);
  assert.equal(cleaned.includes('🚀'), false);
  assert.equal(cleaned.includes('const x=1'), false);
  assert.equal(cleaned.includes('Hello World'), true);
});

test('Enhanced CSV analysis, dataset cleaning, PDF/DOC generation, and SSRF guard work', async () => {
  const dirtyCsv = 'name,score,hours\nA,90,10\nB,80,8\nA,90,10\nC,,6\nD,100,12\n';
  const analysis = analyzeCsv(dirtyCsv);
  assert.equal(analysis.duplicateRows, 1);
  assert.equal(analysis.totalMissing, 1);
  assert.equal(analysis.correlations.length, 1);

  const cleaned = cleanCsvDataset(dirtyCsv, { dropDuplicates: true, fillMissing: 'median_or_mode' });
  assert.equal(cleaned.stats.removedDuplicates, 1);
  assert.equal(cleaned.stats.filledCells, 1);
  assert.equal(cleaned.stats.cleanedRows, 4);

  const pdf = buildPdfBuffer('Test Report', '# Heading\nLine one.\n\n## Sub\nLine two.');
  assert.equal(pdf.toString('utf8').startsWith('%PDF-1.4'), true);
  assert.equal(pdf.toString('utf8').includes('%%EOF'), true);

  const doc = buildWordDocBuffer('Test Doc', '# Hello\nWorld');
  assert.equal(doc.toString('utf8').includes('urn:schemas-microsoft-com:office:word'), true);

  const ssrf = await fetchWebPage('http://127.0.0.1:5000/api/status');
  assert.equal(ssrf.status, 403);
});
