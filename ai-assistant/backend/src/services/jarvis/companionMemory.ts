import { getDb } from '../../database/db.js';
import { newId } from '../../utils/crypto.js';
import { upsertMemoryToPinecone, queryPineconeMemories, isPineconeConfigured } from '../vectorMemory.js';
import {
  findContactsByNameOrRelation,
  listContacts,
  logMemoryAudit,
  upsertContact,
  type JarvisContact,
} from './relationshipManager.js';

export interface PermanentMemory {
  id: string;
  user_id: string;
  contact_id: string;
  topic: string;
  project_name: string;
  content: string;
  category: string;
  confidence: number;
  is_deleted: number;
  created_at: string;
  updated_at: string;
}

export interface TemporaryMemory {
  id: string;
  user_id: string;
  contact_id: string;
  content: string;
  expires_at_ms: number;
  status: 'active' | 'completed' | 'expired';
  created_at: string;
  updated_at: string;
}

export interface ConversationMemory {
  id: string;
  user_id: string;
  session_id: string;
  speaker_type: 'owner' | 'visitor';
  speaker_name: string;
  active_topic: string;
  summary: string;
  context_json: string;
  created_at: string;
  updated_at: string;
}

// ---- A. Permanent Memory ----

export async function rehydratePermanentMemoriesFromPinecone(userId: string): Promise<number> {
  if (!isPineconeConfigured()) return 0;
  const db = getDb();
  const countRow = db
    .prepare('SELECT COUNT(*) AS c FROM jarvis_permanent_memories WHERE user_id = ? AND is_deleted = 0')
    .get(userId) as { c: number };
  if ((countRow?.c || 0) > 0) return 0;
  const remote = await queryPineconeMemories(userId, 'Himesh friend family work project preference memory', 50);
  let restored = 0;
  for (const item of remote) {
    const res = savePermanentMemory(userId, { content: item.content, category: item.category });
    if (!res.duplicate) restored += 1;
  }
  return restored;
}

export function listPermanentMemories(userId: string, query = ''): PermanentMemory[] {
  const db = getDb();
  const q = query.trim().toLowerCase();
  if (!q) {
    return db
      .prepare('SELECT * FROM jarvis_permanent_memories WHERE user_id = ? AND is_deleted = 0 ORDER BY updated_at DESC LIMIT 200')
      .all(userId) as unknown as PermanentMemory[];
  }
  const like = `%${q}%`;
  return db
    .prepare(
      `SELECT * FROM jarvis_permanent_memories
       WHERE user_id = ? AND is_deleted = 0
         AND (LOWER(content) LIKE ? OR LOWER(topic) LIKE ? OR LOWER(project_name) LIKE ? OR LOWER(category) LIKE ?)
       ORDER BY updated_at DESC LIMIT 100`
    )
    .all(userId, like, like, like, like) as unknown as PermanentMemory[];
}

export function savePermanentMemory(
  userId: string,
  input: {
    content: string;
    category?: string;
    topic?: string;
    projectName?: string;
    contactId?: string;
    confidence?: number;
  }
): { memory: PermanentMemory; duplicate: boolean } {
  const db = getDb();
  const clean = input.content.replace(/\s+/g, ' ').trim();
  const existing = db
    .prepare('SELECT * FROM jarvis_permanent_memories WHERE user_id = ? AND is_deleted = 0 AND LOWER(content) = ? LIMIT 1')
    .get(userId, clean.toLowerCase()) as unknown as PermanentMemory | undefined;

  if (existing) {
    return { memory: existing, duplicate: true };
  }

  const id = newId('pmem');
  const category = input.category || 'fact';
  db.prepare(
    `INSERT INTO jarvis_permanent_memories (id, user_id, contact_id, topic, project_name, content, category, confidence)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    userId,
    input.contactId || '',
    input.topic || 'general',
    input.projectName || '',
    clean,
    category,
    input.confidence ?? 1.0
  );

  // Also mirror into legacy user_memory for backward compatibility with existing recall & Pinecone
  try {
    const legacyExists = db
      .prepare('SELECT id FROM user_memory WHERE user_id = ? AND LOWER(content) = ? LIMIT 1')
      .get(userId, clean.toLowerCase());
    if (!legacyExists) {
      db.prepare('INSERT INTO user_memory (id, user_id, content, category) VALUES (?, ?, ?, ?)').run(
        id,
        userId,
        clean,
        category
      );
      void upsertMemoryToPinecone(userId, id, clean, category, new Date().toISOString());
    }
  } catch {
    // ignore legacy sync failures
  }

  logMemoryAudit(userId, 'permanent_memory', id, 'create', { category, topic: input.topic || 'general' });
  const row = db.prepare('SELECT * FROM jarvis_permanent_memories WHERE id = ?').get(id) as unknown as PermanentMemory;
  return { memory: row, duplicate: false };
}

export function updatePermanentMemory(
  userId: string,
  id: string,
  updates: { content?: string; category?: string; topic?: string; projectName?: string }
): PermanentMemory | null {
  const db = getDb();
  const existing = db
    .prepare('SELECT * FROM jarvis_permanent_memories WHERE id = ? AND user_id = ? AND is_deleted = 0')
    .get(id, userId) as unknown as PermanentMemory | undefined;
  if (!existing) return null;

  const content = updates.content?.trim() || existing.content;
  const category = updates.category?.trim() || existing.category;
  const topic = updates.topic?.trim() || existing.topic;
  const projectName = updates.projectName !== undefined ? updates.projectName.trim() : existing.project_name;

  db.prepare(
    `UPDATE jarvis_permanent_memories
     SET content = ?, category = ?, topic = ?, project_name = ?, updated_at = datetime('now')
     WHERE id = ? AND user_id = ?`
  ).run(content, category, topic, projectName, id, userId);

  logMemoryAudit(userId, 'permanent_memory', id, 'update', { content });
  return db.prepare('SELECT * FROM jarvis_permanent_memories WHERE id = ?').get(id) as unknown as PermanentMemory;
}

export function deletePermanentMemory(userId: string, id: string): boolean {
  const res = getDb()
    .prepare("UPDATE jarvis_permanent_memories SET is_deleted = 1, updated_at = datetime('now') WHERE id = ? AND user_id = ?")
    .run(id, userId);
  if (Number(res.changes || 0) > 0) {
    try {
      getDb().prepare('DELETE FROM user_memory WHERE id = ? AND user_id = ?').run(id, userId);
    } catch {
      /* ignore */
    }
    logMemoryAudit(userId, 'permanent_memory', id, 'soft_delete');
    return true;
  }
  return false;
}

// ---- B. Temporary Memory ----

export function expireEligibleTemporaryMemories(userId?: string): number {
  const db = getDb();
  const now = Date.now();
  const res = userId
    ? db
        .prepare(
          "UPDATE jarvis_temporary_memories SET status = 'expired', updated_at = datetime('now') WHERE user_id = ? AND status = 'active' AND expires_at_ms <= ?"
        )
        .run(userId, now)
    : db
        .prepare(
          "UPDATE jarvis_temporary_memories SET status = 'expired', updated_at = datetime('now') WHERE status = 'active' AND expires_at_ms <= ?"
        )
        .run(now);
  return Number(res.changes || 0);
}

export function listTemporaryMemories(userId: string, includeExpired = false): TemporaryMemory[] {
  expireEligibleTemporaryMemories(userId);
  const db = getDb();
  if (includeExpired) {
    return db
      .prepare('SELECT * FROM jarvis_temporary_memories WHERE user_id = ? ORDER BY created_at DESC LIMIT 100')
      .all(userId) as unknown as TemporaryMemory[];
  }
  return db
    .prepare("SELECT * FROM jarvis_temporary_memories WHERE user_id = ? AND status = 'active' ORDER BY expires_at_ms ASC LIMIT 100")
    .all(userId) as unknown as TemporaryMemory[];
}

export function saveTemporaryMemory(
  userId: string,
  input: { content: string; contactId?: string; expiresAtMs?: number; ttlHours?: number }
): TemporaryMemory {
  const db = getDb();
  const id = newId('tmem');
  const expiresAtMs = input.expiresAtMs ?? Date.now() + (input.ttlHours ?? 24) * 3600_000;
  db.prepare(
    `INSERT INTO jarvis_temporary_memories (id, user_id, contact_id, content, expires_at_ms, status)
     VALUES (?, ?, ?, ?, ?, 'active')`
  ).run(id, userId, input.contactId || '', input.content.trim(), expiresAtMs);
  logMemoryAudit(userId, 'temporary_memory', id, 'create', { expiresAtMs });
  return db.prepare('SELECT * FROM jarvis_temporary_memories WHERE id = ?').get(id) as unknown as TemporaryMemory;
}

export function updateTemporaryMemoryStatus(
  userId: string,
  id: string,
  status: 'active' | 'completed' | 'expired',
  extendHours?: number
): TemporaryMemory | null {
  const db = getDb();
  const existing = db
    .prepare('SELECT * FROM jarvis_temporary_memories WHERE id = ? AND user_id = ?')
    .get(id, userId) as unknown as TemporaryMemory | undefined;
  if (!existing) return null;
  const nextExpiry = extendHours ? Date.now() + extendHours * 3600_000 : existing.expires_at_ms;
  db.prepare(
    "UPDATE jarvis_temporary_memories SET status = ?, expires_at_ms = ?, updated_at = datetime('now') WHERE id = ? AND user_id = ?"
  ).run(status, nextExpiry, id, userId);
  logMemoryAudit(userId, 'temporary_memory', id, 'update_status', { status, extendHours });
  return db.prepare('SELECT * FROM jarvis_temporary_memories WHERE id = ?').get(id) as unknown as TemporaryMemory;
}

export function deleteTemporaryMemory(userId: string, id: string): boolean {
  const res = getDb().prepare('DELETE FROM jarvis_temporary_memories WHERE id = ? AND user_id = ?').run(id, userId);
  return Number(res.changes || 0) > 0;
}

// ---- C. Conversation Memory (Isolated per session & speaker_type) ----

export function getConversationMemory(userId: string, sessionId: string): ConversationMemory | null {
  const row = getDb()
    .prepare('SELECT * FROM jarvis_conversation_memories WHERE user_id = ? AND session_id = ?')
    .get(userId, sessionId) as unknown as ConversationMemory | undefined;
  return row || null;
}

export function listConversationMemories(userId: string): ConversationMemory[] {
  return getDb()
    .prepare('SELECT * FROM jarvis_conversation_memories WHERE user_id = ? ORDER BY updated_at DESC LIMIT 50')
    .all(userId) as unknown as ConversationMemory[];
}

export function upsertConversationTurn(
  userId: string,
  sessionId: string,
  speakerType: 'owner' | 'visitor',
  speakerName: string,
  userMessage: string,
  assistantReply: string,
  activeTopic?: string
): ConversationMemory {
  const db = getDb();
  const existing = getConversationMemory(userId, sessionId);
  let turns: Array<{ role: string; text: string; at: string }> = [];
  if (existing?.context_json) {
    try {
      const parsed = JSON.parse(existing.context_json);
      if (Array.isArray(parsed)) turns = parsed;
    } catch {
      turns = [];
    }
  }
  const nowIso = new Date().toISOString();
  turns.push({ role: 'user', text: userMessage.slice(0, 400), at: nowIso });
  turns.push({ role: 'assistant', text: assistantReply.slice(0, 400), at: nowIso });
  const trimmed = turns.slice(-16);
  const topic = activeTopic || existing?.active_topic || userMessage.slice(0, 80);
  const summary = `Last discussed: ${userMessage.slice(0, 140)}`;

  if (existing) {
    db.prepare(
      `UPDATE jarvis_conversation_memories
       SET speaker_name = COALESCE(NULLIF(?, ''), speaker_name), active_topic = ?, summary = ?, context_json = ?, updated_at = datetime('now')
       WHERE user_id = ? AND session_id = ?`
    ).run(speakerName, topic, summary, JSON.stringify(trimmed), userId, sessionId);
  } else {
    db.prepare(
      `INSERT INTO jarvis_conversation_memories (id, user_id, session_id, speaker_type, speaker_name, active_topic, summary, context_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(newId('cmem'), userId, sessionId, speakerType, speakerName, topic, summary, JSON.stringify(trimmed));
  }
  return getConversationMemory(userId, sessionId)!;
}

// ---- AI Memory Retrieval & Ranking Engine ----

export function searchCompanionMemories(
  userId: string,
  query: string
): {
  permanent: PermanentMemory[];
  temporary: TemporaryMemory[];
  contacts: JarvisContact[];
} {
  expireEligibleTemporaryMemories(userId);
  const terms = query
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2);

  const allPerm = listPermanentMemories(userId);
  const allTemp = listTemporaryMemories(userId, false);
  const contacts = findContactsByNameOrRelation(userId, query);

  const scoreText = (txt: string) => {
    const low = txt.toLowerCase();
    return terms.reduce((acc, t) => acc + (low.includes(t) ? 1 : 0), 0);
  };

  const rankedPerm = allPerm
    .map((m) => ({ m, s: scoreText(`${m.content} ${m.topic} ${m.project_name} ${m.category}`) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s)
    .slice(0, 10)
    .map((x) => x.m);

  const rankedTemp = allTemp
    .map((m) => ({ m, s: scoreText(m.content) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s)
    .slice(0, 6)
    .map((x) => x.m);

  return { permanent: rankedPerm, temporary: rankedTemp, contacts };
}

// ---- Natural Language Memory & Relationship Command Handler ----

const REL_MAP: Array<{ re: RegExp; label: string }> = [
  { re: /\b(best\s*friend)\b/i, label: 'Best Friend' },
  { re: /\b(school\s*friend|college\s*friend|childhood\s*friend|dost|friend)\b/i, label: 'Friend' },
  { re: /\b(papa|father|dad|pitaji|pita\s*ji)\b/i, label: 'Father' },
  { re: /\b(mummy|maa|mother|mom|mataji)\b/i, label: 'Mother' },
  { re: /\b(cousin|relative|rishtedar|chacha|mama|bua|mausi)\b/i, label: 'Relative' },
  { re: /\b(brother|bhai|bhaiya)\b/i, label: 'Brother' },
  { re: /\b(sister|behan|behen)\b/i, label: 'Sister' },
  { re: /\b(teacher|sir|madam|mam|professor|prof)\b/i, label: 'Teacher' },
  { re: /\b(student)\b/i, label: 'Student' },
  { re: /\b(client)\b/i, label: 'Client' },
  { re: /\b(business\s*partner|partner)\b/i, label: 'Business Partner' },
  { re: /\b(colleague|teammate)\b/i, label: 'Colleague' },
];

function detectRelLabel(text: string): string | null {
  for (const r of REL_MAP) {
    if (r.re.test(text)) return r.label;
  }
  return null;
}

export function handleNaturalLanguageMemoryCommand(
  userId: string,
  prompt: string
): { handled: boolean; reply: string } | null {
  const raw = prompt.trim();
  const lower = raw.toLowerCase();

  // 1. List friends / contacts ("Mere friends ki list dikhao")
  if (/\b(friends?|dost|contacts?|rishtedar|family)\s+(?:ki\s+)?list\b/i.test(lower) || /\bshow\s+(?:my\s+)?(?:friends|contacts)\b/i.test(lower)) {
    const all = listContacts(userId);
    const isFriendQuery = /\b(friends?|dost)\b/i.test(lower);
    const filtered = isFriendQuery
      ? all.filter((c) => /friend|dost/i.test(c.relationship) || /friend|dost/i.test(c.relationship_details))
      : all;
    if (filtered.length === 0) {
      return {
        handled: true,
        reply: isFriendQuery
          ? 'Abhi aapke Contacts mein koi Friend save nahi hai. Aap bol sakte ho: *"Rahul mera best friend hai"* — main turant save kar dunga!'
          : 'Abhi koi contact save nahi hai.',
      };
    }
    const lines = filtered.map(
      (c, i) => `${i + 1}. **${c.full_name}** (${c.relationship}${c.relationship_details ? ` — ${c.relationship_details}` : ''})${c.phone ? ` · +${c.phone}` : ''}`
    );
    return {
      handled: true,
      reply: `Yeh rahi aapki ${isFriendQuery ? 'Friends' : 'Contacts'} list:\n\n${lines.join('\n')}`,
    };
  }

  // 2. Forget / Delete memory ("Ye information bhool jao" / "Rahul ke baare mein ... bhool jao")
  if (/\b(bhool\s*jao|bhul\s*jao|forget|delete\s+memory|hata\s*do)\b/i.test(lower)) {
    const target = raw
      .replace(/\b(ye|yeh|information|baat|memory|ko|bhool\s*jao|bhul\s*jao|forget|delete|hata\s*do|please|jarvis)\b/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (target.length >= 2) {
      const found = searchCompanionMemories(userId, target);
      if (found.permanent.length > 0) {
        deletePermanentMemory(userId, found.permanent[0].id);
        return {
          handled: true,
          reply: `Theek hai Sir, maine permanent memory se yeh hata diya hai: *"${found.permanent[0].content}"* ✅`,
        };
      }
    }
    return {
      handled: true,
      reply: 'Batayein kaunsi specific memory ya naam bhoolna hai — main turant hata dunga.',
    };
  }

  // 3. Recall about a person or project ("Rahul ke baare mein tumhe kya yaad hai?" / "Mere ExamPro project ka current status kya hai?")
  const aboutMatch =
    raw.match(/([a-zA-Z0-9\u0900-\u097F ._+\-]{2,40}?)\s+(?:ke\s+baare\s+mein|k\s+baare\s+me|about)\s+.*?(?:kya\s+yaad|yaad\s+hai|kya\s+bataya|status\s+kya|batao)/i) ||
    raw.match(/(?:about|status\s+of)\s+([a-zA-Z0-9\u0900-\u097F ._+\-]{2,40})/i);
  if (aboutMatch?.[1] && /\?|yaad|bataya|status|batao/i.test(raw)) {
    const subject = aboutMatch[1].replace(/^(?:mere|meri|my|last\s+time)\s+/i, '').trim();
    const res = searchCompanionMemories(userId, subject);
    const parts: string[] = [];
    if (res.contacts.length > 0) {
      for (const c of res.contacts.slice(0, 3)) {
        parts.push(`- **Contact:** ${c.full_name} — *${c.relationship}*${c.relationship_details ? ` (${c.relationship_details})` : ''}${c.phone ? ` · +${c.phone}` : ''}`);
      }
    }
    if (res.permanent.length > 0) {
      for (const m of res.permanent.slice(0, 5)) {
        parts.push(`- **Permanent Memory:** ${m.content}`);
      }
    }
    if (res.temporary.length > 0) {
      for (const t of res.temporary.slice(0, 3)) {
        parts.push(`- **Temporary Note:** ${t.content}`);
      }
    }
    if (parts.length === 0) {
      return {
        handled: true,
        reply: `Mujhe abhi **${subject}** ke baare mein koi saved memory ya record nahi mila. Agar aap kuch batana chahein toh main abhi save kar leta hoon!`,
      };
    }
    return {
      handled: true,
      reply: `**${subject}** ke baare mein mujhe yeh yaad hai:\n\n${parts.join('\n')}`,
    };
  }

  // 4. Explicit Temporary Memory ("aaj Rahul aane wala hai", "kal Amit ko call karna hai", "is baat ko temporary memory...")
  const isTempCue = /\b(aaj|kal|tomorrow|today|this\s+evening|aaj\s+shaam|temporary\s+memory)\b/i.test(lower) &&
    !/\b(whatsapp|msg|message|bhej|send|subah\s+\d|baje)\b/i.test(lower) &&
    /\b(yaad|aane|visit|visiting|call|meeting|schedule|document|bhejna|karna\s+hai|milna)\b/i.test(lower);
  if (isTempCue) {
    const ttlHours = /\bkal\b|\btomorrow\b/i.test(lower) ? 36 : 18;
    const tmem = saveTemporaryMemory(userId, { content: raw, ttlHours });
    return {
      handled: true,
      reply: `Samajh gaya Sir! Maine yeh **Temporary Memory** mein note kar liya hai (${ttlHours}h expiry ke saath): *"${tmem.content}"* ⏳`,
    };
  }

  // 5. Explicit Relationship Save/Update ("JARVIS, yaad rakhna Rahul mera best friend hai", "Amit mera cousin hai", "Rahul mera college friend hai", "Ye mere papa ka number hai")
  const relLabel = detectRelLabel(raw);
  const relSaveMatch =
    raw.match(/(?:(?:jarvis|yaad\s*(?:rakhna|rakh|rakho)|ye|yeh)\s*[,:]?\s*)*([a-zA-Z\u0900-\u097F][a-zA-Z\u0900-\u097F .]{1,30}?)\s+(?:mera|meri|mere)\s+([a-zA-Z ]{2,25}?)\s+(?:hai|h)\b/i) ||
    raw.match(/(?:ye|yeh)\s+(?:mera|meri|mere)\s+(?:dost|friend|bhai|papa|mummy|cousin)\s+([a-zA-Z\u0900-\u097F][a-zA-Z\u0900-\u097F .]{1,30}?)\s+(?:hai|h)\b/i);

  const hasExplicitRemember = /\b(yaad\s*(?:rakhna|rakh|rakho)|permanent\s+memory|memory\s+mein\s+save|relationship\s+update|remember\s+that)\b/i.test(lower);

  if (relLabel && (relSaveMatch || hasExplicitRemember)) {
    const phoneMatch = raw.match(/(?:\+?91[\s-]?)?(\d{10,12})\b/);
    let personName = relSaveMatch?.[1]?.trim() || '';
    personName = personName.replace(/^(?:jarvis|yaad\s*rakhna|yaad\s*rakh|ki|ye|yeh|is|ka|number|dost|friend)\s+/gi, '').trim();
    if (!personName && (relLabel === 'Father' || relLabel === 'Mother')) {
      personName = relLabel === 'Father' ? 'Papa' : 'Mummy';
    }
    if (personName.length >= 2) {
      const detail = relSaveMatch?.[2]?.trim() || relLabel;
      const upserted = upsertContact(userId, {
        fullName: personName,
        phone: phoneMatch?.[1],
        relationship: relLabel,
        relationshipDetails: detail,
      });
      if (upserted.duplicateMatches && upserted.duplicateMatches.length > 1) {
        const opts = upserted.duplicateMatches.map((c, i) => `${i + 1}. **${c.full_name}** (${c.phone || 'no phone'}, ${c.relationship})`).join('\n');
        return {
          handled: true,
          reply: `Mujhe **${personName}** naam ke ${upserted.duplicateMatches.length} contacts mile hain:\n${opts}\n\nBatayein kis wale ka relationship **${relLabel}** set karna hai?`,
        };
      }
      const pmem = savePermanentMemory(userId, {
        content: `${upserted.contact.full_name} is Himesh's ${relLabel}${detail && detail !== relLabel ? ` (${detail})` : ''}.`,
        category: 'people',
        topic: upserted.contact.full_name,
        contactId: upserted.contact.id,
      });
      return {
        handled: true,
        reply: `Done Sir! Maine **${upserted.contact.full_name}** ko **${relLabel}** ke roop mein Contacts aur Permanent Memory mein save kar liya hai${pmem.duplicate ? ' (already recorded)' : ''}. ✅`,
      };
    }
  }

  return null;
}
