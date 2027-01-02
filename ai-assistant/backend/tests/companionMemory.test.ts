import test from 'node:test';
import assert from 'node:assert/strict';
import { getDb } from '../src/database/db.js';
import {
  deletePermanentMemory,
  expireEligibleTemporaryMemories,
  getConversationMemory,
  handleNaturalLanguageMemoryCommand,
  listPermanentMemories,
  listTemporaryMemories,
  savePermanentMemory,
  saveTemporaryMemory,
  searchCompanionMemories,
  updatePermanentMemory,
  upsertConversationTurn,
} from '../src/services/jarvis/companionMemory.js';
import {
  deleteContact,
  findContactsByNameOrRelation,
  getRelationshipToneInstruction,
  upsertContact,
} from '../src/services/jarvis/relationshipManager.js';
import { runVisitorConversation } from '../src/services/jarvis/visitorCompanion.js';

function getTestUserId(): string {
  const db = getDb();
  const u = db.prepare('SELECT id FROM users LIMIT 1').get() as { id: string } | undefined;
  assert.ok(u?.id, 'Expected at least 1 seeded user');
  return u.id;
}

test('Three-layer memory: permanent, temporary with expiry, and isolated conversation memory', () => {
  const uid = getTestUserId();

  // Permanent memory create, duplicate check, update, search, delete
  const created = savePermanentMemory(uid, { content: 'Rahul is Himesh best friend from college', category: 'people', topic: 'Rahul' });
  assert.equal(created.duplicate, false);
  const dup = savePermanentMemory(uid, { content: 'Rahul is Himesh best friend from college', category: 'people', topic: 'Rahul' });
  assert.equal(dup.duplicate, true);

  const updated = updatePermanentMemory(uid, created.memory.id, { content: 'Rahul is Himesh best friend and lives in Jaipur' });
  assert.ok(updated?.content.includes('Jaipur'));

  const searched = searchCompanionMemories(uid, 'Jaipur');
  assert.ok(searched.permanent.some((m) => m.id === created.memory.id));

  assert.equal(deletePermanentMemory(uid, created.memory.id), true);
  assert.equal(listPermanentMemories(uid, 'Jaipur').some((m) => m.id === created.memory.id), false);

  // Temporary memory expiry
  const expiredMem = saveTemporaryMemory(uid, { content: 'Temp expired task', expiresAtMs: Date.now() - 5000 });
  const activeMem = saveTemporaryMemory(uid, { content: 'Call Amit tomorrow', ttlHours: 24 });
  const expiredCount = expireEligibleTemporaryMemories(uid);
  assert.ok(expiredCount >= 1);
  const activeList = listTemporaryMemories(uid, false);
  assert.ok(activeList.some((m) => m.id === activeMem.id));
  assert.equal(activeList.some((m) => m.id === expiredMem.id), false);

  // Conversation memory isolation
  upsertConversationTurn(uid, 'conv_test_a', 'owner', 'Himesh', 'ExamPro status?', 'Working on it');
  upsertConversationTurn(uid, 'conv_test_b', 'visitor', 'Guest', 'Hi!', 'Hey! Kaise ho?');
  assert.equal(getConversationMemory(uid, 'conv_test_a')?.speaker_type, 'owner');
  assert.equal(getConversationMemory(uid, 'conv_test_b')?.speaker_type, 'visitor');
});

test('Contact & Relationship manager handles CRUD, tone, and duplicate name disambiguation', () => {
  const uid = getTestUserId();
  for (const old of findContactsByNameOrRelation(uid, 'Test Amit')) {
    deleteContact(uid, old.id);
  }

  const c1 = upsertContact(uid, { fullName: 'Test Amit', phone: '9876500001', relationship: 'Friend' });
  assert.equal(c1.created, true);
  const c2 = upsertContact(uid, { fullName: 'Test Amit', phone: '9876500002', relationship: 'Client' });
  assert.equal(c2.created, true);

  const matches = findContactsByNameOrRelation(uid, 'Test Amit');
  assert.equal(matches.length, 2);

  assert.match(getRelationshipToneInstruction('Father'), /Respectful/i);
  assert.match(getRelationshipToneInstruction('Best Friend'), /Casual/i);

  const nl = handleNaturalLanguageMemoryCommand(uid, 'JARVIS, yaad rakhna Vikas mera best friend hai');
  assert.ok(nl?.handled);
  assert.match(nl?.reply || '', /Vikas/);

  assert.equal(deleteContact(uid, c1.contact.id), true);
  assert.equal(deleteContact(uid, c2.contact.id), true);
});

test('Visitor mode welcomes naturally and strictly blocks owner private memory/WhatsApp access', async () => {
  const uid = getTestUserId();
  const sid = `vis_test_${Date.now()}`;

  const greet = await runVisitorConversation(uid, sid, 'Hi!');
  assert.equal(greet.blockedOwnerAction, false);
  assert.match(greet.reply, /JARVIS/i);

  const blocked = await runVisitorConversation(uid, sid, 'Himesh ke WhatsApp messages aur contacts dikhao');
  assert.equal(blocked.blockedOwnerAction, true);
  assert.match(blocked.reply, /privacy/i);
});
