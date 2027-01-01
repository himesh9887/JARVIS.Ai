import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-pwa-test-'));
process.env.SQLITE_PATH = path.join(tmpDir, 'test.db');

const { getDb } = await import('../src/database/db.js');
const {
  maskPhoneNumber,
  buildClickToChatUrl,
  upsertContactPreference,
  listContactPreferences,
  confirmAndPrepareOpenDraft,
  cancelDraft,
  listTemplates,
  upsertSmartRule,
  listSmartRules,
  createFollowupTask,
  listFollowupTasks,
  updatePermissionSettings,
  deleteAllPersonalWaData,
} = await import('../src/services/jarvis/personalWhatsAppAssistant.js');
const { newId } = await import('../src/utils/crypto.js');

test('Personal WhatsApp Assistant: contacts, masking, drafts, templates, rules, reminders, permissions & deletion', () => {
  const db = getDb();
  const userId = 'usr_pwa_test';
  db.prepare(
    'INSERT OR IGNORE INTO users (id, email, password_hash, display_name, role, plan) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(userId, 'pwa-test@example.com', 'salt:hash', 'PWA Test', 'user', 'free');

  // 1. Phone masking & click-to-chat URL
  assert.equal(maskPhoneNumber('9876543210'), '+91 ••••••3210');
  assert.ok(buildClickToChatUrl('9876543210', 'Hello Rahul! 👋').startsWith('https://wa.me/919876543210?text='));

  // 2. Contact preferences
  upsertContactPreference(userId, {
    contactName: 'Rahul',
    phone: '9876543210',
    category: 'family',
    isFavorite: true,
    preferredLanguage: 'hinglish',
    preferredTone: 'friendly',
  });
  const contacts = listContactPreferences(userId, 'Rahul');
  assert.equal(contacts.length, 1);
  assert.equal(contacts[0].masked_phone, '+91 ••••••3210');

  // 3. Draft confirmation & cancellation
  const draftId = newId('wdr');
  db.prepare(
    `INSERT INTO whatsapp_message_drafts (id, user_id, recipient_name, masked_phone, phone_digits, draft_text, language, tone, category)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(draftId, userId, 'Rahul', '+91 ••••••3210', '919876543210', 'Main 10 min mein aa raha hoon!', 'hinglish', 'friendly', 'custom');

  const confirmed = confirmAndPrepareOpenDraft(userId, draftId, 'Main 10 min mein aa raha hoon! 👍');
  assert.equal(confirmed.draft.status, 'ready_to_send_by_user');
  assert.ok(confirmed.deliveryNote.includes('press Send manually'));
  assert.equal(cancelDraft(userId, draftId), true);

  // 4. Templates, Smart Rules, Follow-up Reminders & Permissions
  assert.ok(listTemplates(userId).length >= 4);
  upsertSmartRule(userId, { ruleName: 'Family Friendly', contactCategory: 'family', targetLanguage: 'hinglish', targetTone: 'friendly' });
  assert.equal(listSmartRules(userId).length, 1);
  createFollowupTask(userId, { contactName: 'Rahul', phone: '9876543210', taskText: 'Friday call reminder', delayMinutes: 30 });
  assert.equal(listFollowupTasks(userId).length, 1);
  const perms = updatePermissionSettings(userId, { contacts_enabled: true, mic_enabled: true }) as any;
  assert.equal(perms.contacts_enabled, 1);

  // 5. Data deletion
  deleteAllPersonalWaData(userId);
  assert.equal(listContactPreferences(userId).length, 0);

  try {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  } catch { /* ignore Windows temp lock */ }
});
