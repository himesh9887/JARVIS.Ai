import { getDb } from '../database/db.js';
import { newId } from '../utils/crypto.js';
import { writeAudit } from '../utils/audit.js';

export interface ExtractedMemory {
  content: string;
  category: 'identity' | 'profile' | 'preference' | 'goal' | 'fact';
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
    ins.run(newId('mem'), userId, item.content, item.category);
    existingSet.add(key);
    saved.push(item);
  }

  if (saved.length > 0) {
    writeAudit('memory.auto_saved', { userId, details: { count: saved.length, items: saved.map((s) => s.content) } });
  }
  return saved;
}
