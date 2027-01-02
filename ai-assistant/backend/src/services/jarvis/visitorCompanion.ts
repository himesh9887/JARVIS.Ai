import { getDb } from '../../database/db.js';
import { newId } from '../../utils/crypto.js';
import { generateWithFallback } from '../../providers/aiOrchestrator.js';
import { getConversationMemory, upsertConversationTurn } from './companionMemory.js';

export interface VisitorSession {
  id: string;
  owner_user_id: string;
  visitor_name: string;
  relationship_claimed: string;
  interests: string;
  profession: string;
  consent_to_save: number;
  created_at: string;
  updated_at: string;
}

export function getOrCreateVisitorSession(ownerUserId: string, visitorSessionId?: string): VisitorSession {
  const db = getDb();
  if (visitorSessionId) {
    const existing = db
      .prepare('SELECT * FROM jarvis_visitor_sessions WHERE id = ? AND owner_user_id = ?')
      .get(visitorSessionId, ownerUserId) as unknown as VisitorSession | undefined;
    if (existing) return existing;
  }
  const id = visitorSessionId || newId('vis');
  db.prepare(
    'INSERT INTO jarvis_visitor_sessions (id, owner_user_id) VALUES (?, ?)'
  ).run(id, ownerUserId);
  return db.prepare('SELECT * FROM jarvis_visitor_sessions WHERE id = ?').get(id) as unknown as VisitorSession;
}

export function listVisitorSessions(ownerUserId: string): VisitorSession[] {
  return getDb()
    .prepare('SELECT * FROM jarvis_visitor_sessions WHERE owner_user_id = ? ORDER BY updated_at DESC LIMIT 50')
    .all(ownerUserId) as unknown as VisitorSession[];
}

export function deleteVisitorSession(ownerUserId: string, id: string): boolean {
  const res = getDb()
    .prepare('DELETE FROM jarvis_visitor_sessions WHERE id = ? AND owner_user_id = ?')
    .run(id, ownerUserId);
  return Number(res.changes || 0) > 0;
}

/**
 * Privacy-isolated Visitor Conversation Engine.
 * NEVER accesses owner's permanent/temporary memories, contacts, WhatsApp, or private projects.
 * NEVER sends WhatsApp messages or triggers owner-only actions.
 */
export async function runVisitorConversation(
  ownerUserId: string,
  visitorSessionId: string,
  message: string
): Promise<{
  session: VisitorSession;
  reply: string;
  blockedOwnerAction: boolean;
}> {
  const db = getDb();
  const session = getOrCreateVisitorSession(ownerUserId, visitorSessionId);
  const raw = message.trim();
  const lower = raw.toLowerCase();

  // Block any attempt by a visitor to access owner memories, contacts, WhatsApp, or send messages
  const requestsPrivateOwnerData =
    /\b(whatsapp|contacts?|number\s+bata|private|secret|password|memory\s+dikha|memories|messages?\s+dikha|bhej\s+do|send\s+message|call\s+kar)\b/i.test(lower);
  if (requestsPrivateOwnerData) {
    const safeReply =
      'Sorry! Main Himesh ka AI assistant JARVIS hoon, lekin privacy ki wajah se main unke personal contacts, private memories, ya WhatsApp messages access ya share nahi kar sakta. 🙂 Hum normal baat kar sakte hain!';
    upsertConversationTurn(ownerUserId, session.id, 'visitor', session.visitor_name, raw, safeReply, 'privacy_boundary');
    return { session, reply: safeReply, blockedOwnerAction: true };
  }

  // Extract voluntary visitor info (only persist if consent is given or just keep in session context)
  const nameMatch = raw.match(/\b(?:mera\s+naam|my\s+name\s+is|i\s+am|i'm|main)\s+([a-zA-Z\u0900-\u097F]{2,25})(?:\s+hai|\s+hoon|\s+hu|[.,!]|$)/i);
  let nextName = session.visitor_name;
  if (nameMatch?.[1] && !/^(dost|friend|kaun|kya|jarvis|himesh)$/i.test(nameMatch[1])) {
    nextName = nameMatch[1].trim();
  }

  const relMatch = raw.match(/\b(dost|friend|cousin|bhai|brother|sister|classmate|colleague|teacher|relative)\b/i);
  const nextRel = relMatch?.[1] ? relMatch[1].trim() : session.relationship_claimed;

  const consentGranted = /\b(haan|han|yes|ok|save\s+kar\s+lo|rakh\s+lo|yaad\s+rakhna)\b/i.test(lower) && session.visitor_name
    ? 1
    : session.consent_to_save;

  if (nextName !== session.visitor_name || nextRel !== session.relationship_claimed || consentGranted !== session.consent_to_save) {
    db.prepare(
      `UPDATE jarvis_visitor_sessions
       SET visitor_name = ?, relationship_claimed = ?, consent_to_save = ?, updated_at = datetime('now')
       WHERE id = ? AND owner_user_id = ?`
    ).run(nextName, nextRel, consentGranted, session.id, ownerUserId);
  }

  const updatedSession = getOrCreateVisitorSession(ownerUserId, session.id);
  const convMem = getConversationMemory(ownerUserId, session.id);
  let recentTurns: Array<{ role: string; text: string }> = [];
  if (convMem?.context_json) {
    try {
      const arr = JSON.parse(convMem.context_json);
      if (Array.isArray(arr)) recentTurns = arr.slice(-8);
    } catch {
      recentTurns = [];
    }
  }

  // Deterministic warm fallback for greetings / name / relationship
  let reply = '';
  if (/^(hi+|hello+|hey+|namaste|hlo)[\s!.,]*$/i.test(raw) && !updatedSession.visitor_name) {
    reply = 'Hey! 😊 Kaise ho? Welcome! Main JARVIS hoon — Himesh ka AI assistant. Tumhara naam kya hai?';
  } else {
    try {
      const sysPrompt = [
        'You are JARVIS, Himesh\'s friendly, intelligent AI assistant talking to a VISITOR (NOT Himesh).',
        'STRICT PRIVACY RULES:',
        '- NEVER reveal Himesh\'s private memories, contacts, WhatsApp messages, phone numbers, or projects.',
        '- NEVER pretend to be Himesh or a human; be clear you are Himesh\'s AI assistant.',
        '- NEVER assume the visitor is Himesh\'s friend until they tell you.',
        '- Do NOT interrogate or ask repetitive personal questions. Ask at most 1 natural follow-up.',
        '- If they share their name/details, politely ask if they want you to remember their name for future chats (unless consent=1).',
        `Known in this chat: visitor_name="${updatedSession.visitor_name || 'unknown'}", claimed_relation="${updatedSession.relationship_claimed || 'unknown'}", consent_to_save=${updatedSession.consent_to_save}.`,
        'Speak in warm, natural Hinglish with light friendly humor.',
      ].join('\n');

      const aiRes = await Promise.race([
        generateWithFallback(
          ownerUserId,
          [
            { role: 'system', content: sysPrompt },
            ...recentTurns.map((t) => ({ role: (t.role === 'assistant' ? 'assistant' : 'user') as 'user' | 'assistant', content: t.text })),
            { role: 'user', content: raw },
          ],
          undefined,
          undefined,
          { onToken: () => {} }
        ),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 5000)),
      ]);
      reply = aiRes?.content?.trim() || '';
    } catch {
      reply = '';
    }

    if (!reply) {
      if (nextName && nextName !== session.visitor_name) {
        reply = `Arey ${nextName}! Nice to meet you 😊 Kaise ho? Himesh ko jaante ho?`;
      } else if (nextRel && nextRel !== session.relationship_claimed) {
        reply = `Achha! Great, Himesh ke ${nextRel} ho toh welcome hai! Batao ${updatedSession.visitor_name || 'dost'}, aajkal kya chal raha hai?`;
      } else {
        reply = `Bilkul! Batao ${updatedSession.visitor_name || ''} kya chal raha hai aajkal? Main Himesh ka AI assistant JARVIS hoon — kuch help chahiye toh batao! 😊`;
      }
    }
  }

  upsertConversationTurn(ownerUserId, updatedSession.id, 'visitor', updatedSession.visitor_name, raw, reply);
  return { session: updatedSession, reply, blockedOwnerAction: false };
}
