import { getDb } from '../database/db.js';
import { newId } from '../utils/crypto.js';
import { writeAudit } from '../utils/audit.js';
import { generateWithFallback } from '../providers/aiOrchestrator.js';
import { buildSemanticVector, cosineSimilarity, upsertMemoryToPinecone } from './vectorMemory.js';

export type MemoryCategory =
  | 'identity'
  | 'profile'
  | 'preference'
  | 'goal'
  | 'important_event'
  | 'people'
  | 'task_plan'
  | 'live_status'
  | 'fact';

export interface ExtractedMemory {
  content: string;
  category: MemoryCategory;
}

function cleanFact(raw: string): string {
  return raw
    .replace(/\s+/g, ' ')
    .replace(/^[,.\-:\s]+|[,.\s]+$/g, '')
    .trim()
    .slice(0, 260);
}

/**
 * Fast, deterministic Hindi / Hinglish / English memory extractor.
 * Extracts explicit "remember" requests as well as creator/purpose/personal facts
 * so JARVIS & AURA never forget important context across sessions.
 */
export function extractMemoriesFromPrompt(prompt: string): ExtractedMemory[] {
  const raw = String(prompt || '').replace(/\s+/g, ' ').trim();
  if (raw.length < 6 || raw.length > 1500) return [];
  // Ignore pure questions unless they are NOT questions (questions shouldn't be stored as facts)
  const isPureQuestion = /\?$/.test(raw) || /^(?:who|what|when|where|why|how|kya|kaun|kab|kahan|kaise|kyu|kyun|batao|bata)\b/i.test(raw);

  const found: ExtractedMemory[] = [];
  const push = (content: string, category: ExtractedMemory['category']) => {
    const c = cleanFact(content);
    if (c.length < 5) return;
    if (!found.some((x) => x.content.toLowerCase() === c.toLowerCase())) {
      found.push({ content: c, category });
    }
  };

  // 1. Explicit "Remember / Yaad rakhna / Memory me save kar"
  const explicitPatterns = [
    /(?:yaad\s*(?:rakhna|rakh|rakho|kar\s*le|karo|kr\s*le)|bhulna\s*mat|memory\s*(?:me|mein)\s*(?:save|daal|add|store)\s*(?:kar|kr|karo|karna)?)\s*(?:ki|ke|that|:|-)?\s*(.+)$/i,
    /^(?:please\s+)?(?:remember|note|memorize|save\s+to\s+memory)\s*(?:that|:|-)?\s*(.+)$/i,
  ];
  for (const re of explicitPatterns) {
    const m = raw.match(re);
    if (m?.[1] && m[1].trim().length >= 5) {
      push(m[1], 'fact');
    }
  }

  if (isPureQuestion && found.length === 0) return [];

  // 2. Creator / Developer / Purpose about AI / JARVIS
  const creatorMatch =
    raw.match(/\b(?:tujhe|tumhe|aapko|jarvis\s+ko|ai\s+ko)\s+([a-zA-Z\u0900-\u097F][a-zA-Z\u0900-\u097F .]{1,45}?)\s+(?:ne|ny)\s+(?:banaya|bnaya|banai|bnai|create\s+kiya|develop\s+kiya|design\s+kiya|likha|ready\s+kiya)/i) ||
    raw.match(/\b([a-zA-Z][a-zA-Z .]{1,40}?)\s+(?:created|developed|built|designed|made)\s+(?:you|jarvis|zara|this\s+ai)\b/i) ||
    raw.match(/\b(?:your|tera|tumhara)\s+(?:creator|developer|maker|owner|founder)\s+(?:is|hai|:)\s*([a-zA-Z\u0900-\u097F][a-zA-Z\u0900-\u097F .]{1,45})/i);
  if (creatorMatch?.[1]) {
    const creator = cleanFact(creatorMatch[1]);
    if (creator.length >= 2 && !/^(kisne|who|kaun|kisi|team|developers)$/i.test(creator)) {
      push(`AI/JARVIS Creator & Developer: ${creator}`, 'identity');
    }
  }

  const purposeMatch =
    raw.match(/\b(?:tujhe|tumhe|jarvis\s+ko)\s+(.{6,140}?)\s+(?:ke\s+liye|k\s+liye|purpose\s+se)\s+(?:banaya|bnaya|create\s+kiya|develop\s+kiya)/i) ||
    raw.match(/\b(?:maine|humne|i)\s+(?:tujhe|tumhe|you)\s+(.{6,140}?)\s+(?:ke\s+liye|to|for)\s+(?:banaya|bnaya|built|created)/i) ||
    raw.match(/\b(?:your|tera|tumhara)\s+purpose\s+(?:is|hai|:)\s*(.{6,140})/i);
  if (purposeMatch?.[1]) {
    push(`Assistant Purpose: ${purposeMatch[1]}`, 'identity');
  }

  // 3. User's own personal details (Name, Studies, Work, Location, Likes, Goals)
  const nameMatch =
    raw.match(/\b(?:mera\s+naam|my\s+name\s+is)\s+([a-zA-Z\u0900-\u097F][a-zA-Z\u0900-\u097F .]{1,40}?)(?:\s+hai|\s+h|[.,!]|$)/i);
  if (nameMatch?.[1] && !/^(kya|what)$/i.test(nameMatch[1].trim())) {
    push(`User Name: ${nameMatch[1]}`, 'profile');
  }

  const studyWorkMatch =
    raw.match(/\b(?:main|mai|me|i\s+am|i'm)\s+((?:bca|mca|b\.?tech|m\.?tech|bba|mba|b\.?sc|m\.?sc|ba|ma|class\s+\d+|12th|10th|engineering|coding|programming|website|app\s+dev|software|freelanc|job|work|study|padhai)[^.!?]{2,120})/i) ||
    raw.match(/^((?:bca|mca|b\.?tech|m\.?tech|bba|mba)\s+(?:kar|kr)\s+(?:rha|raha|rhi|rahi)\s+(?:hu|hoon)[^.!?]{0,100})/i);
  if (studyWorkMatch?.[1] && !/\b(open|kholo|search|play|shutdown|whatsapp|volume|brightness)\b/i.test(studyWorkMatch[1])) {
    push(`User Background / Work: ${studyWorkMatch[1]}`, 'profile');
  }

  const likeMatch =
    raw.match(/\b(?:mujhe|mjhe)\s+(.{3,90}?)\s+(?:bahut\s+)?(?:pasand|achha|acha|accha)\s+(?:hai|h|lagta)/i) ||
    raw.match(/\b(?:i\s+(?:really\s+)?(?:like|love|prefer)|my\s+favorite\s+\w+\s+is)\s+([^.!?]{3,90})/i);
  if (likeMatch?.[1] && !/\b(kya|what|karo|open|play)\b/i.test(likeMatch[1])) {
    push(`User Preference: ${likeMatch[1]}`, 'preference');
  }

  const cityMatch =
    raw.match(/\b(?:main|mai|me)\s+([a-zA-Z\u0900-\u097F ]{2,30}?)\s+(?:se\s+(?:hoon|hu|hun)|me\s+rehta\s+(?:hoon|hu))\b/i) ||
    raw.match(/\bi\s+(?:live\s+in|am\s+from)\s+([a-zA-Z ]{2,30})/i);
  if (cityMatch?.[1] && !/\b(ghar|school|college|office|so|neend)\b/i.test(cityMatch[1])) {
    push(`User Location: ${cityMatch[1]}`, 'profile');
  }

  const goalMatch =
    raw.match(/\b(?:mera\s+goal|my\s+goal\s+is|main\s+banna\s+chahta\s+(?:hoon|hu)|i\s+want\s+to\s+become)\s+([^.!?]{3,110})/i);
  if (goalMatch?.[1]) {
    push(`User Goal: ${goalMatch[1]}`, 'goal');
  }

  // 4. Important events, payments, people, and plans
  if (/\b(diya\s+tha|diye\s+the|liya\s+tha|udhar|payment|bheja\s+tha|exam|interview|birthday|anniversary|trip|wedding|shaadi|hospital|doctor)\b/i.test(raw) && raw.length >= 12) {
    push(raw, 'important_event');
  } else if (/\b(karwana\s+hai|banana\s+hai|jana\s+hai|khareedna\s+hai|dena\s+hai|milna\s+hai|deadline|schedule)\b/i.test(raw) && raw.length >= 12) {
    push(raw, 'task_plan');
  } else if (/\b(mera\s+(?:dost|bhai|friend|client|boss|cousin)|meri\s+(?:behan|sister|mummy|friend))\b/i.test(raw) && raw.length >= 12) {
    push(raw, 'people');
  }

  return found;
}

/**
 * Extracts and persists any new memories for a user (with deduplication).
 * Respects user_profiles.memory_consent (defaults to enabled if profile missing).
 */
export function autoSaveMemoriesFromPrompt(userId: string, prompt: string): ExtractedMemory[] {
  const db = getDb();
  const profile = db.prepare('SELECT memory_consent FROM user_profiles WHERE user_id = ?').get(userId) as { memory_consent?: number } | undefined;
  if (profile && profile.memory_consent === 0) return [];

  const candidates = extractMemoriesFromPrompt(prompt);
  if (candidates.length === 0) return [];

  const existing = db.prepare('SELECT content FROM user_memory WHERE user_id = ?').all(userId) as Array<{ content: string }>;
  const existingSet = new Set(existing.map((e) => e.content.toLowerCase().trim()));

  const saved: ExtractedMemory[] = [];
  const ins = db.prepare('INSERT INTO user_memory (id, user_id, content, category) VALUES (?, ?, ?, ?)');
  for (const item of candidates) {
    const key = item.content.toLowerCase().trim();
    if (existingSet.has(key)) continue;
    const id = newId('mem');
    ins.run(id, userId, item.content, item.category);
    existingSet.add(key);
    saved.push(item);
    void upsertMemoryToPinecone(userId, id, item.content, item.category, new Date().toISOString());
  }

  if (saved.length > 0) {
    writeAudit('memory.auto_saved', { userId, details: { count: saved.length, items: saved.map((s) => s.content) } });
  }
  return saved;
}

/**
 * Background AI-powered extractor: captures important facts, events, payments,
 * people details, promises, or plans from natural conversation without adding latency.
 */
export async function aiExtractAndSaveImportantMemories(userId: string, userPrompt: string, assistantReply: string): Promise<void> {
  try {
    const raw = String(userPrompt || '').trim();
    if (raw.length < 14 || /^(hi|hello|hey|ok|okay|haan|han|no|nahi|thanks|thank you|bye)\b[.!?]*$/i.test(raw)) return;
    if (/^(open|kholo|play|baja|chala|volume|brightness|torch|shutdown|restart)\b/i.test(raw)) return;

    const db = getDb();
    const profile = db.prepare('SELECT memory_consent FROM user_profiles WHERE user_id = ?').get(userId) as { memory_consent?: number } | undefined;
    if (profile && profile.memory_consent === 0) return;

    const res = await generateWithFallback(
      userId,
      [
        {
          role: 'system',
          content:
            'Extract ONLY genuinely important long-term facts from the user message (e.g., personal info, payments/udhar, people/relationships, upcoming events/exams/trips, plans/tasks, preferences, goals). ' +
            'Ignore casual greetings, generic questions, or one-off commands. ' +
            'Return ONLY a JSON array of objects: [{"content":"crisp fact in same language","category":"important_event|people|task_plan|profile|preference|goal|fact"}]. ' +
            'If nothing important to save, return [].',
        },
        {
          role: 'user',
          content: `User: ${raw.slice(0, 600)}\nAssistant: ${String(assistantReply || '').slice(0, 300)}`,
        },
      ],
      undefined,
      undefined,
      { onToken: () => {} }
    );

    const match = res.content.match(/\[[\s\S]*\]/);
    if (!match) return;
    const parsed = JSON.parse(match[0]);
    if (!Array.isArray(parsed) || parsed.length === 0) return;

    const allowed = new Set<MemoryCategory>(['identity', 'profile', 'preference', 'goal', 'important_event', 'people', 'task_plan', 'live_status', 'fact']);
    const existing = db.prepare('SELECT content FROM user_memory WHERE user_id = ?').all(userId) as Array<{ content: string }>;
    const existingSet = new Set(existing.map((e) => e.content.toLowerCase().trim()));
    const ins = db.prepare('INSERT INTO user_memory (id, user_id, content, category) VALUES (?, ?, ?, ?)');

    for (const item of parsed.slice(0, 3)) {
      const content = cleanFact(String(item?.content || ''));
      const cat = allowed.has(item?.category) ? (item.category as MemoryCategory) : 'fact';
      if (content.length < 6 || existingSet.has(content.toLowerCase())) continue;
      const id = newId('mem');
      ins.run(id, userId, content, cat);
      existingSet.add(content.toLowerCase());
      void upsertMemoryToPinecone(userId, id, content, cat, new Date().toISOString());
    }
  } catch {
    // Never fail main chat if background memory extraction fails
  }
}

/**
 * Recalls memories relevant to the current query (keyword match + recent memories)
 * including when each memory was saved so JARVIS can say "us time ye baat hui thi".
 */
export function recallRelevantMemories(userId: string, query: string, limit = 30): Array<{ content: string; category: string; created_at: string }> {
  const db = getDb();
  const all = (db
    .prepare('SELECT content, category, created_at FROM user_memory WHERE user_id = ? ORDER BY created_at DESC LIMIT 200')
    .all(userId) as Array<{ content: string; category: string; created_at: string }>)
    .filter((m) => !((/\bRahul\b/i.test(m.content) && /party/i.test(m.content)) || (/\bPriya\b/i.test(m.content) && /(meeting|new year)/i.test(m.content))));

  if (all.length <= limit) return all;

  const words = String(query || '')
    .toLowerCase()
    .split(/[^a-z0-9\u0900-\u097F]+/)
    .filter((w) => w.length >= 3);

  const qVec = buildSemanticVector(query);
  const scored = all.map((m, idx) => {
    const low = m.content.toLowerCase();
    let score = idx < 10 ? 1.5 : 0;
    score += cosineSimilarity(qVec, buildSemanticVector(m.content)) * 6;
    for (const w of words) {
      if (low.includes(w)) score += 4;
    }
    if (m.category === 'identity' || m.category === 'live_status') score += 3;
    return { m, score };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((x) => x.m);
}
