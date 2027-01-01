import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-wa-test-'));
process.env.SQLITE_PATH = path.join(tmpDir, 'test.db');
process.env.WA_AUTH_DIR = path.join(tmpDir, 'wa-auth');

const { getDb } = await import('../src/database/db.js');
const {
  getWhatsAppStatus,
  disconnectWhatsApp,
} = await import('../src/services/jarvis/whatsappBridge.js');

test('WhatsApp session persistence, QR suppression, and manual logout', async () => {
  const db = getDb();
  const userId = 'usr_test_wa_persist';
  db.prepare(
    'INSERT OR IGNORE INTO users (id, email, password_hash, display_name, role, plan) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(userId, 'wa-test@example.com', 'salt:hash', 'WA Test', 'user', 'free');

  // 1. Fresh user without creds -> AUTHENTICATION_REQUIRED, no creds exposed
  const fresh = getWhatsAppStatus(userId);
  assert.equal(fresh.connectionState, 'AUTHENTICATION_REQUIRED');
  assert.equal((fresh as any).creds_json, undefined);

  // 2. Seed registered creds in jarvis_wa_auth_store (simulating container restart where disk wa-auth was wiped)
  const fakeCreds = JSON.stringify({ registered: true, me: { id: '919999999999:1@s.whatsapp.net', name: 'Himesh' } });
  db.prepare('INSERT INTO jarvis_wa_auth_store (user_id, creds_json) VALUES (?, ?)').run(userId, fakeCreds);

  // Clear in-memory session by disconnecting non-destructively (logout=false), then check status restores creds.json
  await disconnectWhatsApp(userId, false);
  const restoredStatus = getWhatsAppStatus(userId);
  const restoredFile = path.join(process.env.WA_AUTH_DIR!, userId, 'creds.json');
  assert.equal(fs.existsSync(restoredFile), true, 'creds.json should be restored from DB backup');
  assert.equal(restoredStatus.qrDataUrl, null, 'QR must NOT be returned when registered creds exist');
  assert.notEqual(restoredStatus.connectionState, 'AUTHENTICATION_REQUIRED');

  // 3. Manual logout -> LOGGED_OUT and wipes both disk creds and DB backup
  await disconnectWhatsApp(userId, true);
  const loggedOut = getWhatsAppStatus(userId);
  assert.equal(loggedOut.connectionState, 'LOGGED_OUT');
  assert.equal(fs.existsSync(restoredFile), false, 'creds.json should be removed on explicit logout');
  const row = db.prepare('SELECT user_id FROM jarvis_wa_auth_store WHERE user_id = ?').get(userId);
  assert.equal(row, undefined, 'DB auth backup should be removed on explicit logout');

  try {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  } catch {
    // ignore Windows file lock on temp SQLite cleanup
  }
});
