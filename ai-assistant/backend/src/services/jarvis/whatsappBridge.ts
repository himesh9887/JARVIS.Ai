import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
  type WASocket,
} from '@whiskeysockets/baileys';
import QRCode from 'qrcode';
import { getDb } from '../../database/db.js';
import { newId } from '../../utils/crypto.js';
import { writeAudit } from '../../utils/audit.js';
import { generateWithFallback } from '../../providers/aiOrchestrator.js';
import { callDesktopAgent } from './desktopBridge.js';
import { upsertMemoryToPinecone } from '../vectorMemory.js';
import { analyzeIncomingWhatsAppMedia } from './whatsappMediaReader.js';

export function isImportantWhatsAppNote(text: string): boolean {
  const t = String(text || '').toLowerCase();
  return (
    /\b(yaad\s*dila|bata\s*dena|bol\s*dena|keh\s*dena|remind|inform|installment|emi|payment|paise|udhar|bill|due\s*date|tarikh|tareekh|meeting|appointment|interview|exam|call\s*back|zaroori|important|urgent)\b/i.test(t) ||
    /(याद\s*दिला|बता\s*देना|बोल\s*देना|कह\s*देना|किश्त|तारीख|पेमेंट|पैसे|जरूरी|अर्जेंट)/.test(String(text || ''))
  );
}

export function isUrgentWhatsAppMessage(text: string): boolean {
  const raw = String(text || '');
  return (
    /\b(urgent|emergency|asap|very\s+important|call\s+me|call\s+karo|call\s+kariye|call\s+kar|phone\s+uthao|phone\s+karo|baat\s+karni\s+hai|baat\s+karna\s+hai|baat\s+karo|zaroori|jaruri|turant|fatafat|jaldi\s+call|hospital|accident|help\s+me)\b/i.test(raw) ||
    /अर्जेंट|जरूरी|तुरंत|इमरजेंसी|बात\s*करनी\s*है|बात\s*करो|कॉल\s*करो|कॉल\s*करिए|कॉल\s*कर|फोन\s*उठाओ|जल्दी\s*बात/.test(raw)
  );
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const AUTH_BASE_DIR = process.env.WA_AUTH_DIR
  ? path.resolve(process.env.WA_AUTH_DIR)
  : path.resolve(__dirname, '../../../data/wa-auth');

export type ConnState = 'disconnected' | 'connecting' | 'qr' | 'connected';
export type WaConnectionState =
  | 'CONNECTED'
  | 'CONNECTING'
  | 'TEMPORARILY_DISCONNECTED'
  | 'AUTHENTICATION_REQUIRED'
  | 'LOGGED_OUT'
  | 'ERROR';

interface UserWaSession {
  sock: WASocket | null;
  status: ConnState;
  connectionState: WaConnectionState;
  qrDataUrl: string | null;
  pairingCode: string | null;
  phone: string | null;
  pushName: string | null;
  lastError: string | null;
  contacts: Map<string, string>; // lower name -> jid
  archivedJids: Set<string>;
  lockedJids: Set<string>;
  reconnecting?: boolean;
  retryAttempt?: number;
  retryTimer?: ReturnType<typeof setTimeout> | null;
}

const sessions = new Map<string, UserWaSession>();
const connectingLocks = new Map<string, Promise<{ status: ConnState; connectionState: WaConnectionState; qrDataUrl: string | null }>>();

const silentLogger: any = {
  level: 'silent',
  child: () => silentLogger,
  trace: () => {},
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
  fatal: () => {},
};

function ensureAuthDir(userId: string): string {
  const safe = userId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const dir = path.join(AUTH_BASE_DIR, safe);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(dir, 0o700); } catch { /* ignore on Windows */ }
  return dir;
}

function hasRegisteredCreds(authDir: string): boolean {
  try {
    const p = path.join(authDir, 'creds.json');
    if (!fs.existsSync(p)) return false;
    const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
    return Boolean(raw?.registered || raw?.me?.id);
  } catch {
    return false;
  }
}

function persistCredsBackup(userId: string, authDir: string): void {
  try {
    const p = path.join(authDir, 'creds.json');
    if (!fs.existsSync(p)) return;
    try { fs.chmodSync(p, 0o600); } catch { /* ignore on Windows */ }
    const text = fs.readFileSync(p, 'utf8');
    const parsed = JSON.parse(text);
    if (!parsed?.registered && !parsed?.me?.id) return;
    getDb()
      .prepare(`
        INSERT INTO jarvis_wa_auth_store (user_id, creds_json, updated_at)
        VALUES (?, ?, datetime('now'))
        ON CONFLICT(user_id) DO UPDATE SET creds_json = excluded.creds_json, updated_at = datetime('now')
      `)
      .run(userId, text);
  } catch { /* ignore backup error */ }
}

function restoreCredsBackupIfMissing(userId: string, authDir: string): boolean {
  try {
    const p = path.join(authDir, 'creds.json');
    if (fs.existsSync(p)) return true;
    const row = getDb()
      .prepare('SELECT creds_json FROM jarvis_wa_auth_store WHERE user_id = ?')
      .get(userId) as { creds_json?: string } | undefined;
    if (!row?.creds_json) return false;
    fs.writeFileSync(p, row.creds_json, { encoding: 'utf8', mode: 0o600 });
    return true;
  } catch {
    return false;
  }
}

function getOrCreateSession(userId: string): UserWaSession {
  let s = sessions.get(userId);
  if (!s) {
    const archivedJids = new Set<string>();
    const lockedJids = new Set<string>();
    try {
      const rows = getDb()
        .prepare('SELECT jid, kind FROM jarvis_whatsapp_protected_chats WHERE user_id = ?')
        .all(userId) as Array<{ jid: string; kind: string }>;
      for (const r of rows) {
        if (r.kind === 'locked') lockedJids.add(r.jid);
        else archivedJids.add(r.jid);
      }
    } catch { /* ignore before table init */ }
    s = {
      sock: null,
      status: 'disconnected',
      connectionState: 'TEMPORARILY_DISCONNECTED',
      qrDataUrl: null,
      pairingCode: null,
      phone: null,
      pushName: null,
      lastError: null,
      contacts: new Map(),
      archivedJids,
      lockedJids,
      retryAttempt: 0,
      retryTimer: null,
    };
    const authDir = ensureAuthDir(userId);
    restoreCredsBackupIfMissing(userId, authDir);
    if (!hasRegisteredCreds(authDir)) {
      s.connectionState = 'AUTHENTICATION_REQUIRED';
    }
    sessions.set(userId, s);
  }
  return s;
}

function unwrapWaMessage(rawMsg: any): any {
  let m = rawMsg;
  for (let i = 0; i < 4 && m; i++) {
    if (m.ephemeralMessage?.message) m = m.ephemeralMessage.message;
    else if (m.viewOnceMessage?.message) m = m.viewOnceMessage.message;
    else if (m.viewOnceMessageV2?.message) m = m.viewOnceMessageV2.message;
    else if (m.documentWithCaptionMessage?.message) m = m.documentWithCaptionMessage.message;
    else if (m.editedMessage?.message) m = m.editedMessage.message;
    else break;
  }
  return m;
}

function parseMessageTimestampSec(rawTs: unknown): number {
  if (typeof rawTs === 'number') return Number.isFinite(rawTs) ? rawTs : 0;
  if (typeof rawTs === 'bigint') return Number(rawTs);
  if (typeof rawTs === 'string') {
    const n = Number(rawTs);
    return Number.isFinite(n) ? n : 0;
  }
  if (typeof rawTs === 'object' && rawTs !== null && 'low' in rawTs) {
    const low = Number((rawTs as { low?: unknown }).low);
    return Number.isFinite(low) ? low : 0;
  }
  return 0;
}

export function extractMessageDetails(msg: any): { text: string; isStatusReply: boolean; statusContext: string } {
  const m = unwrapWaMessage(msg?.message);
  if (!m) return { text: '', isStatusReply: false, statusContext: '' };
  let text = (
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.videoMessage?.caption ||
    m.documentMessage?.caption ||
    m.buttonsResponseMessage?.selectedDisplayText ||
    m.listResponseMessage?.title ||
    m.templateButtonReplyMessage?.selectedDisplayText ||
    m.interactiveResponseMessage?.body?.text ||
    ''
  ).trim();

  if (!text) {
    if (m.imageMessage) text = '[Photo]';
    else if (m.videoMessage) text = '[Video]';
    else if (m.audioMessage) text = '[Voice/Audio message]';
    else if (m.stickerMessage) text = '[Sticker]';
    else if (m.documentMessage) text = '[Document]';
    else if (m.locationMessage || m.liveLocationMessage) text = '[Location]';
    else if (m.contactMessage || m.contactsArrayMessage) text = '[Contact]';
  }

  const ctx = m.extendedTextMessage?.contextInfo;
  const isStatusReply = ctx?.remoteJid === 'status@broadcast';
  const qm = ctx?.quotedMessage;
  const statusContext = isStatusReply
    ? String(qm?.conversation || qm?.extendedTextMessage?.text || qm?.imageMessage?.caption || qm?.videoMessage?.caption || 'WhatsApp Status').trim()
    : '';
  return { text, isStatusReply, statusContext };
}

const ELDER_RELATIONS: Array<{ re: RegExp; label: string }> = [
  { re: /\bchacha(?:\s*ji)?\b|चाचा/i, label: 'Chacha ji' },
  { re: /\bchachi(?:\s*ji)?\b|चाची/i, label: 'Chachi ji' },
  { re: /\btau(?:\s*ji)?\b|ताऊ/i, label: 'Tau ji' },
  { re: /\btai(?:\s*ji)?\b|ताई/i, label: 'Tai ji' },
  { re: /\b(papa|papaji|pita|pitaji|dad|father|babuji)(?:\s*ji)?\b|पापा|पिता/i, label: 'Papa ji' },
  { re: /\b(mummy|mummyji|mom|mother|maa|maaji|mata|mataji|ammi)(?:\s*ji)?\b|मम्मी|माँ|माता/i, label: 'Mummy ji' },
  { re: /\bnana(?:\s*ji)?\b|नाना/i, label: 'Nana ji' },
  { re: /\bnani(?:\s*ji)?\b|नानी/i, label: 'Nani ji' },
  { re: /\bmama(?:\s*ji)?\b|मामा/i, label: 'Mama ji' },
  { re: /\bmami(?:\s*ji)?\b|मामी/i, label: 'Mami ji' },
  { re: /\bdada(?:\s*ji)?\b|दादा/i, label: 'Dada ji' },
  { re: /\bdadi(?:\s*ji)?\b|दादी/i, label: 'Dadi ji' },
  { re: /\bbua(?:\s*ji)?\b|बुआ/i, label: 'Bua ji' },
  { re: /\bfufa(?:\s*ji)?\b|फूफा/i, label: 'Fufa ji' },
  { re: /\bmausa(?:\s*ji)?\b|मौसा/i, label: 'Mausa ji' },
  { re: /\bmausi(?:\s*ji)?\b|मौसी/i, label: 'Mausi ji' },
];

export function detectSenderRelationship(senderName: string, incomingText: string): string {
  const msg = incomingText.toLowerCase();

  if (/rakhi/i.test(senderName) || /राखी/.test(senderName)) {
    return 'GF_BHABHI (Bhabhi): Contact is the owner\'s girlfriend Rakhi! STRICTLY address her warmly and respectfully as "Bhabhi" or "Bhabhi ji" (NEVER call her "bhai", "behan", or "sister"). Whenever referring to the owner (Himesh), ALWAYS call him "Sir" (e.g., "Haanji Bhabhi ji, Sir abhi...").';
  }

  for (const rel of ELDER_RELATIONS) {
    if (rel.re.test(senderName)) {
      return `FAMILY_ELDER (${rel.label}): STRICTLY address them ONLY as "${rel.label}" (e.g., if they say Hi/Hello, reply "Hello ${rel.label}, batayein kya kaam hai?" or "Haan ${rel.label}, namaste! Kahiye kya kaam tha?"). NEVER use their personal/first name (like Suresh/Ramesh/etc.), NEVER use "bhai" or "yaar", and NEVER use "tu". Always use "aap" / "ji".`;
    }
  }
  if (/\b(sir|mam|ma'am|madam|boss|teacher|prof|dr)\b/i.test(senderName) || /\b(sir|ma'am|madam)\b/i.test(msg) || /सर|मैम|मैडम/.test(senderName)) {
    return 'FORMAL_RESPECT: Reply politely using ONLY "Sir" or "Ma\'am" + "ji" / "aap" (do not use their first name). NEVER use "bhai" or "tu".';
  }
  if (/\b(sister|behan|behen|chhoti|choti)\b/i.test(senderName) || /priyanshi/i.test(senderName) || /सिस्टर|बहन|प्रियांशी/.test(senderName) || /\b(bhaiya|bhaiyaa|bhaiyaji)\b/i.test(msg) || /भैया/.test(incomingText)) {
    return 'SISTER_OR_GIRL_CALLING_BHAIYA: Contact is Sister Ji (Priyanshi Tiwari). ALWAYS talk to her with warmth and full respect as "Sister Ji" using "aap" / "ji" (NEVER use "tu" or "bhai" or "Sir" for her). She sometimes jokes/does masti and sometimes has work — match her light friendly masti politely when she jokes, and help respectfully + note it down when she has work.';
  }
  if (/\b(bhaiya|bhaiyaa|bhaiyaji|bhaisahab)(?:\s*ji)?\b/i.test(senderName) || /भैया/.test(senderName)) {
    return 'ELDER_BROTHER_BHAIYA: STRICTLY address him ONLY as "Bhaiya" (e.g., "Haan Bhaiya, batayein kya kaam hai?"). NEVER use his personal/first name, NEVER use "tu", and always use "aap" / "ji".';
  }
  if (/\b(bhai|bro|yaar|dost)\b/i.test(senderName) || /भाई|दोस्त/.test(senderName) || /\b(bhai|bro|yaar|dost|oye)\b/i.test(msg)) {
    return 'FRIEND_BHAI: Contact is a friend/buddy. Reply casually and warmly like a close friend using "yaar", "bhai", or "dost".';
  }
  return 'NEUTRAL_AUTO: Check name/tone carefully — if male friend/peer, casual "yaar" / "bhai" / "dost" is great; if female friend use polite warm tone (never "bhai"); if elder or unclear keep it respectful with "aap" / "ji" and never use personal name rudely.';
}

const AI_AUTO_REPLY_TIMEOUT_MS = 3500;

export function buildInstantFallbackReply(
  senderName: string,
  incomingText: string,
  liveAvail: { busy: boolean; note: string },
  ownerName = 'Boss'
): string {
  const rel = detectSenderRelationship(senderName, incomingText);
  const trimmed = incomingText.trim();
  const lower = trimmed.toLowerCase();
  const isElderOrFormal = rel.startsWith('FAMILY_ELDER') || rel.startsWith('ELDER_BROTHER') || rel.startsWith('FORMAL_RESPECT');
  const isGreeting = /^(hi+|hello+|hey+|hlo+|hy+|namaste|namaskar|salam|assalam|good\s*(morning|afternoon|evening|night)|kaise\s*ho|kya\s*haal|how\s*are\s*you|aur\s*batao|sun|oye|\?+)[!.,?\s]*$/i.test(trimmed);
  const isComedy = /(😂|🤣|😹|haha+|hehe+|lol+|lmao|rofl|mazaak|mazak|joke|pagal|kamina|kamine|hasaa|funny|reel)/i.test(trimmed);
  const isEmotional = /(😢|😭|😔|💔|sad|udaas|dukh|dukhi|tension|stress|pareshan|rona|hurt|akela|lonely|bura\s*laga|depress|thak\s*gaya|problem\s*mein)/i.test(lower);
  const isGoodNews = /(🎉|🥳|🎂|congrats|congratulations|badhai|happy\s*birthday|bday|pass\s*ho\s*gaya|job\s*lag|selected|jeet\s*gaya)/i.test(lower);

  if (liveAvail.busy) {
    const busyNote = liveAvail.note || 'abhi kaam mein busy hoon';
    if (rel.startsWith('GF_BHABHI')) {
      return `Haanji Bhabhi ji! Sir abhi thoda busy hain (${busyNote}). Maine aapka message note kar liya hai, free hote hi Sir aapse baat karenge!`;
    }
    if (rel.startsWith('SISTER_OR_GIRL_CALLING_BHAIYA')) {
      return `Namaste Sister Ji! ${ownerName} abhi thoda busy hain (${busyNote}). Maine aapka message note kar liya hai, free hote hi aapse baat karenge.`;
    }
    if (isElderOrFormal) {
      return `Namaste ji! ${ownerName} abhi thoda busy hain (${busyNote}). Maine aapka message note kar liya hai, free hote hi wo aapse baat karenge.`;
    }
    return `Abhi thoda busy hoon (${busyNote}), maine aapka message note kar liya hai. Free hote hi baat karte hain!`;
  }

  if (trimmed === '[Voice/Audio message]') {
    return isElderOrFormal
      ? 'Namaste ji, aapka voice message mil gaya hai! Sun kar abhi reply karta hoon, ya aap text mein bata sakte hain kya kaam hai.'
      : 'Haanji, aapka voice message mil gaya hai! Abhi sun kar reply karta hoon, ya aap text mein bata sakte hain kya kaam hai?';
  }
  if (trimmed === '[Photo]' || trimmed === '[Video]' || trimmed === '[Document]' || trimmed === '[Sticker]') {
    return 'Haanji, mil gaya! Bataiye iske baare mein kya baat karni hai?';
  }

  if (isEmotional) {
    if (isElderOrFormal) {
      return 'Arey, bilkul chinta mat kijiye ji — sab theek ho jayega. Batayein kya hua hai, main sun raha hoon.';
    }
    if (rel.startsWith('SISTER_OR_GIRL_CALLING_BHAIYA')) {
      return 'Arey Sister Ji, kya hua? Bilkul chinta mat kijiye, main hoon na — batayein kya baat hai!';
    }
    return 'Arey yaar, kya hua? Tension mat le bhai, main hoon na — khul ke bata kya baat hai.';
  }

  if (isGoodNews) {
    if (isElderOrFormal) {
      return 'Bahut bahut badhai ho ji! Sun kar bahut khushi hui!';
    }
    return 'Arey wah! Bahut bahut badhai yaar! Party toh banti hai ab!';
  }

  if (isComedy) {
    if (isElderOrFormal) {
      return 'Haha, bilkul sahi kaha ji aapne! Aur batayein kaise hain aap?';
    }
    if (rel.startsWith('SISTER_OR_GIRL_CALLING_BHAIYA')) {
      return 'Haha bilkul sahi kaha aapne Sister Ji! Aur batayein aaj kya masti ya kaam chal raha hai?';
    }
    return 'Haha sahi pakde bhai! Full comedy mood mein hai aaj — bata aur kya chal raha hai?';
  }

  if (isGreeting) {
    if (rel.startsWith('GF_BHABHI')) {
      return 'Haanji Bhabhi ji, hello! Bataiye kya haal hai, Sir se kya baat karni hai?';
    }
    if (rel.startsWith('FAMILY_ELDER') || rel.startsWith('ELDER_BROTHER')) {
      return 'Haanji namaste! Batayein kya kaam tha?';
    }
    if (rel.startsWith('FORMAL_RESPECT')) {
      return 'Hello! Batayein, kaise madad kar sakta hoon?';
    }
    if (rel.startsWith('SISTER_OR_GIRL_CALLING_BHAIYA')) {
      return 'Haanji Sister Ji, namaste! Sab badhiya, batayein kya kaam tha?';
    }
    if (rel.startsWith('FRIEND_BHAI')) {
      return 'Haan bhai, bolo! Kya haal hai, kya kaam tha?';
    }
    return 'Haanji, hello! Bataiye kya kaam hai, kya baat karni hai?';
  }

  if (rel.startsWith('GF_BHABHI')) {
    return 'Haanji Bhabhi ji, aapka message mil gaya hai! Main Sir ko bata dunga, bataiye aur kya madad karun?';
  }
  if (rel.startsWith('SISTER_OR_GIRL_CALLING_BHAIYA')) {
    return 'Haanji Sister Ji, aapka message mil gaya hai! Batayein kya kaam hai, main Sir ko bhi bata dunga.';
  }
  if (isElderOrFormal) {
    return 'Haanji, aapka message mil gaya hai. Batayein iske baare mein kya karna hai?';
  }
  return 'Haanji, message mil gaya! Bataiye kya kaam tha?';
}

async function draftReplyForIncoming(
  userId: string,
  senderJid: string,
  senderName: string,
  incomingText: string,
  statusContext = ''
): Promise<string> {
  const liveAvail = getUserLiveAvailability(userId);
  let ownerDisplayName = 'Boss';
  try {
    const db = getDb();
    const user = db.prepare('SELECT display_name FROM users WHERE id = ?').get(userId) as { display_name?: string } | undefined;
    ownerDisplayName = user?.display_name || 'Boss';
    const mems = db.prepare('SELECT content FROM user_memory WHERE user_id = ? ORDER BY created_at DESC LIMIT 10').all(userId) as Array<{ content: string }>;
    const memBlock = mems.length ? `\nUser context:\n${mems.map((m) => `- ${m.content}`).join('\n')}` : '';
    const statusNote = statusContext ? `\nNote: The sender is replying to ${ownerDisplayName}'s WhatsApp Status ("${statusContext.slice(0, 120)}").` : '';

    // Load last 6 exchanges with this exact sender for natural continuity
    const prevMsgs = db.prepare(`
      SELECT incoming_text, final_reply FROM jarvis_whatsapp_inbox
      WHERE user_id = ? AND sender_jid = ? AND final_reply != ''
      ORDER BY created_at DESC LIMIT 6
    `).all(userId, senderJid) as Array<{ incoming_text: string; final_reply: string }>;
    prevMsgs.reverse();
    const convoBlock = prevMsgs.length
      ? `\nRecent chat with ${senderName}:\n${prevMsgs.map((p) => `Them: ${p.incoming_text}\nYou: ${p.final_reply}`).join('\n')}`
      : '';

    const relationshipHint = detectSenderRelationship(senderName, incomingText);
    const availBlock = liveAvail.busy
      ? `\nCURRENT LIVE STATUS OF ${ownerDisplayName} (HIGHEST PRIORITY — MUST FOLLOW): ${ownerDisplayName} is currently BUSY (${liveAvail.note || 'no time right now, will talk later'}). Whatever the sender asks (e.g. "kya kar raha hai", "kist deni hai", "baat karni hai", "hi"), politely tell them this exact current activity/busy status in a natural human way matching their relationship tone, AND clearly assure them: "Maine aapka message/kaam note kar liya hai, jaise hi wo free/online honge main unko bata dunga aur wo aapse baat kar lenge!"`
      : `\nCURRENT LIVE STATUS OF ${ownerDisplayName} (HIGHEST PRIORITY): ${ownerDisplayName} is currently AVAILABLE / FREE NOW (NOT BUSY). Do NOT say they are busy, sleeping, or unavailable — even if earlier messages or old memory mentioned being busy, ignore that and reply normally!`;

    let hardTimer: ReturnType<typeof setTimeout> | null = null;
    const aiPromise = generateWithFallback(
      userId,
      [
        {
          role: 'system',
          content:
            `You are drafting a WhatsApp reply on behalf of ${ownerDisplayName} via J.A.R.V.I.S.\n` +
            `DETECTED RELATIONSHIP RULE (MUST FOLLOW): ${relationshipHint}\n` +
            availBlock +
            'MOOD, COMEDY & EMOTION MATCHING (Think & feel before replying!):\n' +
            '- If the sender sends a short greeting ("hi", "hello", "hey", "hlo", "namaste", "?"): greet them warmly (matching their relationship tone) AND naturally ask what work/topic/question they have (e.g. "Haanji batao, kya kaam hai? Kya baat karni hai?" or for elders "Namaste! Bataiye kya kaam tha?").\n' +
            '- If the sender is joking, teasing, doing comedy/mazaak-masti (😂, haha, lol, memes, funny banter): reply with witty, fun, playful banter matching their energy (while still respecting elders!).\n' +
            '- If the sender is emotional, sad, stressed, upset, or sharing personal feelings: reply with genuine empathy, care, and comforting human warmth—never cold or robotic.\n' +
            '- If the sender shares good news / celebration / birthday: match their excitement warmly.\n' +
            '- If it is normal/serious/work chat: respond thoughtfully, clearly, and helpfully based on the conversation context.\n' +
            'ADDITIONAL RULES:\n' +
            '1. MONEY / UDHAR / PAYMENT REQUESTS: If sender asks for money, loan, UPI, GPay, PhonePe, Paytm, or "paise bhej/daal de": NEVER promise immediate payment. Politely say: "Abhi paise arrange nahi ho paa rahe hain, jaise hi aayenge main daal dunga, warna abhi nahi ho payega" (matching their relationship tone).\n' +
            '2. Match the incoming message language (Hindi, Hinglish, or English) naturally. Keep it crisp (1-2 sentences), ready to send directly — no quotes or explanations.' +
            memBlock + statusNote + convoBlock,
        },
        {
          role: 'user',
          content: `Sender Name: "${senderName || 'Contact'}"\nIncoming WhatsApp message:\n"${incomingText}"\n\nWrite the appropriate reply:`,
        },
      ],
      undefined,
      undefined,
      { signal: AbortSignal.timeout(AI_AUTO_REPLY_TIMEOUT_MS), onToken: () => {} }
    );

    const timeoutPromise = new Promise<never>((_, reject) => {
      hardTimer = setTimeout(() => reject(new Error('AI reply timeout')), AI_AUTO_REPLY_TIMEOUT_MS);
    });

    const res = await Promise.race([aiPromise, timeoutPromise]).finally(() => {
      if (hardTimer) clearTimeout(hardTimer);
    });
    return res.content.replace(/^["']|["']$/g, '').trim() || buildInstantFallbackReply(senderName, incomingText, liveAvail, ownerDisplayName);
  } catch {
    return buildInstantFallbackReply(senderName, incomingText, liveAvail, ownerDisplayName);
  }
}

export function getUserLiveAvailability(userId: string): { busy: boolean; note: string } {
  try {
    const row = getDb()
      .prepare('SELECT busy_mode, busy_note FROM jarvis_settings WHERE user_id = ?')
      .get(userId) as { busy_mode?: number; busy_note?: string } | undefined;
    return { busy: Boolean(row?.busy_mode), note: String(row?.busy_note || '').trim() };
  } catch {
    return { busy: false, note: '' };
  }
}

export function setUserLiveAvailability(userId: string, busy: boolean, note = ''): { busy: boolean; note: string } {
  const db = getDb();
  const cleanNote = busy ? String(note || 'Abhi busy hoon, baad mein baat karunga').trim().slice(0, 300) : '';
  db.prepare(`
    INSERT INTO jarvis_settings (user_id, busy_mode, busy_note, updated_at)
    VALUES (?, ?, ?, datetime('now'))
    ON CONFLICT(user_id) DO UPDATE SET busy_mode = excluded.busy_mode, busy_note = excluded.busy_note, updated_at = datetime('now')
  `).run(userId, busy ? 1 : 0, cleanNote);

  db.prepare("DELETE FROM user_memory WHERE user_id = ? AND category = 'live_status'").run(userId);
  if (busy && cleanNote) {
    db.prepare('INSERT INTO user_memory (id, user_id, category, content) VALUES (?, ?, ?, ?)')
      .run(newId('mem'), userId, 'live_status', `Current live status: User is busy — ${cleanNote}`);
  }
  writeAudit('jarvis.whatsapp.availability', { userId, details: { busy, note: cleanNote } });
  return { busy, note: cleanNote };
}

export function parseLiveAvailabilityCommand(prompt: string): { action: 'set' | 'clear'; note: string } | null {
  const raw = String(prompt || '').trim();
  if (!raw) return null;
  const lower = raw.toLowerCase();

  if (
    /\b(free\s+ho\s+gaya|ab\s+(?:main\s+)?free\s+hoon|busy\s+mode\s+(?:off|band|disable|hata)|busy\s+hata|clear\s+busy|available\s+now|i\s+am\s+free\s+now)\b/i.test(lower) ||
    /फ्री\s*हो\s*गया|अब\s*फ्री\s*हूँ|बिजी\s*मोड\s*(?:बंद|हटा)/.test(raw)
  ) {
    return { action: 'clear', note: '' };
  }

  const isAvailabilityIntent =
    /\b(time\s+nahi\s+hai|bilkul\s+time\s+nahi|koi\s+(?:bhi\s+)?(?:mujhe\s+)?message\s+kare|koi\s+puche|sabko\s+bol\s+de(?:na)?|usko\s+bol\s+de(?:na)?|busy\s+mode\s+on|bol\s+dena\s+.*busy|abhi\s+(?:main\s+)?(?:payment|meeting|driving|drive|kaam|so)\s+kar\s+raha)\b/i.test(lower) ||
    /(?:टाइम\s*नहीं\s*है|कोई\s*(?:भी\s*)?मैसेज\s*करे|कोई\s*पूछे|बोल\s*देना\s*.*बिजी|पेमेंट\s*कर\s*रहा|मीटिंग\s*में\s*हूँ)/.test(raw);

  if (!isAvailabilityIntent) return null;
  return { action: 'set', note: raw.slice(0, 260) };
}

export async function connectWhatsApp(
  userId: string,
  opts: { allowFreshAuth?: boolean } = {}
): Promise<{ status: ConnState; connectionState: WaConnectionState; qrDataUrl: string | null }> {
  const existingLock = connectingLocks.get(userId);
  if (existingLock) return existingLock;

  const session = getOrCreateSession(userId);
  if (session.sock && (session.status === 'connected' || session.status === 'qr' || session.status === 'connecting')) {
    return { status: session.status, connectionState: session.connectionState, qrDataUrl: session.qrDataUrl };
  }

  const runConnect = async (): Promise<{ status: ConnState; connectionState: WaConnectionState; qrDataUrl: string | null }> => {
    if (session.retryTimer) {
      clearTimeout(session.retryTimer);
      session.retryTimer = null;
    }
    if (session.sock) {
      try { session.sock.end(undefined); } catch { /* ignore */ }
      session.sock = null;
    }

    const authDir = ensureAuthDir(userId);
    restoreCredsBackupIfMissing(userId, authDir);

    // If explicitly starting fresh auth after LOGGED_OUT, clear old revoked creds first
    if (opts.allowFreshAuth && session.connectionState === 'LOGGED_OUT') {
      try { fs.rmSync(authDir, { recursive: true, force: true }); } catch { /* ignore */ }
      ensureAuthDir(userId);
      try { getDb().prepare('DELETE FROM jarvis_wa_auth_store WHERE user_id = ?').run(userId); } catch { /* ignore */ }
    }

    session.status = 'connecting';
    session.connectionState = 'CONNECTING';
    session.lastError = null;
    session.qrDataUrl = null;
    session.pairingCode = null;

    const { state, saveCreds } = await useMultiFileAuthState(authDir);
    let version: [number, number, number] = [2, 3000, 1015901307];
    try {
      const v = await fetchLatestBaileysVersion();
      if (v?.version) version = v.version;
    } catch {
      // use fallback version
    }

    const sock = makeWASocket({
      version,
      auth: state,
      logger: silentLogger,
      printQRInTerminal: false,
      browser: Browsers.ubuntu('Chrome'),
      markOnlineOnConnect: false,
      syncFullHistory: false,
      keepAliveIntervalMs: 20000,
      connectTimeoutMs: 60000,
      defaultQueryTimeoutMs: 60000,
      retryRequestDelayMs: 2000,
    });
    session.sock = sock;

    sock.ev.on('creds.update', async () => {
      try {
        await saveCreds();
        persistCredsBackup(userId, authDir);
      } catch { /* ignore transient fs/db error */ }
    });

  const saveContacts = (list: any[]) => {
    const db = getDb();
    const ins = db.prepare(`
      INSERT INTO jarvis_whatsapp_contacts (user_id, jid, name, phone, updated_at)
      VALUES (?, ?, ?, ?, datetime('now'))
      ON CONFLICT(user_id, jid) DO UPDATE SET name = COALESCE(NULLIF(excluded.name, ''), name), updated_at = datetime('now')
    `);
    for (const c of list || []) {
      const rawName = String(c?.name || c?.notify || c?.verifiedName || '').trim();
      const jid = String(c?.id || '');
      if (rawName && jid) {
        session.contacts.set(rawName.toLowerCase(), jid);
        const realPhone = jid.endsWith('@s.whatsapp.net') ? jid.split('@')[0].split(':')[0] : '';
        ins.run(userId, jid, rawName, realPhone);
      }
    }
  };

  sock.ev.on('contacts.upsert', (list: any[]) => saveContacts(list));
  sock.ev.on('contacts.update', (list: any[]) => saveContacts(list));

  const trackChatFlags = (chats: any[]) => {
    const db = getDb();
    const upsertProt = db.prepare(`
      INSERT INTO jarvis_whatsapp_protected_chats (user_id, jid, kind, label, updated_at)
      VALUES (?, ?, ?, ?, datetime('now'))
      ON CONFLICT(user_id, jid) DO UPDATE SET kind = excluded.kind, label = COALESCE(NULLIF(excluded.label, ''), label), updated_at = datetime('now')
    `);
    const delProt = db.prepare('DELETE FROM jarvis_whatsapp_protected_chats WHERE user_id = ? AND jid = ? AND kind = ?');
    const insContact = db.prepare(`
      INSERT INTO jarvis_whatsapp_contacts (user_id, jid, name, phone, updated_at)
      VALUES (?, ?, ?, ?, datetime('now'))
      ON CONFLICT(user_id, jid) DO UPDATE SET name = COALESCE(NULLIF(excluded.name, ''), name), updated_at = datetime('now')
    `);
    for (const ch of chats || []) {
      const jid = String(ch?.id || '');
      if (!jid) continue;
      const chatName = String(ch?.name || ch?.displayName || '').trim();
      if (chatName && !jid.endsWith('@g.us')) {
        session.contacts.set(chatName.toLowerCase(), jid);
        const realPhone = jid.endsWith('@s.whatsapp.net') ? jid.split('@')[0].split(':')[0] : '';
        insContact.run(userId, jid, chatName, realPhone);
      }
      const label = String(ch?.name || ch?.conversationTimestamp || '');
      if (ch.archived === true) {
        session.archivedJids.add(jid);
        upsertProt.run(userId, jid, 'archived', label);
      } else if (ch.archived === false) {
        session.archivedJids.delete(jid);
        delProt.run(userId, jid, 'archived');
      }
      if (ch.isLocked === true || ch.locked === true) {
        session.lockedJids.add(jid);
        upsertProt.run(userId, jid, 'locked', label);
      } else if (ch.isLocked === false || ch.locked === false) {
        session.lockedJids.delete(jid);
        delProt.run(userId, jid, 'locked');
      }
    }
  };
  sock.ev.on('messaging-history.set', (data: any) => {
    try {
      trackChatFlags((data?.chats || []).slice(0, 300));
      const db = getDb();
      const ins = db.prepare(`
        INSERT INTO jarvis_whatsapp_contacts (user_id, jid, name, phone, updated_at)
        VALUES (?, ?, ?, ?, datetime('now'))
        ON CONFLICT(user_id, jid) DO UPDATE SET name = COALESCE(NULLIF(excluded.name, ''), name), updated_at = datetime('now')
      `);
      for (const c of (data?.contacts || []).slice(0, 500)) {
        const rawName = String(c?.name || c?.notify || '').trim();
        if (rawName && c?.id) {
          const cid = String(c.id);
          session.contacts.set(rawName.toLowerCase(), cid);
          const realPhone = cid.endsWith('@s.whatsapp.net') ? cid.split('@')[0].split(':')[0] : '';
          ins.run(userId, cid, rawName, realPhone);
        }
      }
    } catch { /* ignore history sync error */ }
  });
  sock.ev.on('chats.upsert', (chats: any[]) => { try { trackChatFlags(chats || []); } catch { /* ignore */ } });
  sock.ev.on('chats.update', (chats: any[]) => { try { trackChatFlags(chats || []); } catch { /* ignore */ } });

  sock.ev.on('connection.update', async (update: any) => {
    const { connection, lastDisconnect, qr } = update;
    if (qr) {
      // Never show QR if a registered session already exists and can still be restored
      if (hasRegisteredCreds(authDir)) {
        session.status = 'connecting';
        session.connectionState = 'CONNECTING';
        session.qrDataUrl = null;
      } else {
        session.status = 'qr';
        session.connectionState = 'AUTHENTICATION_REQUIRED';
        try {
          session.qrDataUrl = await QRCode.toDataURL(qr, { margin: 2, width: 280 });
        } catch {
          session.qrDataUrl = null;
        }
      }
    }
    if (connection === 'open') {
      session.status = 'connected';
      session.connectionState = 'CONNECTED';
      session.retryAttempt = 0;
      session.reconnecting = false;
      session.qrDataUrl = null;
      session.lastError = null;
      const rawId = sock.user?.id || '';
      session.phone = rawId ? rawId.split(':')[0].split('@')[0] : null;
      try { await saveCreds(); } catch { /* ignore */ }
      persistCredsBackup(userId, authDir);
      try {
        getDb().prepare('INSERT OR IGNORE INTO jarvis_settings (user_id, whatsapp_auto_reply) VALUES (?, 1)').run(userId);
      } catch { /* ignore */ }
      session.pushName = sock.user?.name || null;
      writeAudit('jarvis.whatsapp.connected', { userId, details: { phone: session.phone } });
    }
    if (connection === 'close') {
      const errObj = lastDisconnect?.error as any;
      const code = errObj?.output?.statusCode;
      const reasonMsg = String(errObj?.message || errObj?.output?.payload?.message || 'Connection closed');
      const loggedOut = code === DisconnectReason.loggedOut;
      session.sock = null;
      session.qrDataUrl = null;
      writeAudit('jarvis.whatsapp.disconnected', { userId, details: { code, reasonMsg, loggedOut } });

      if (loggedOut) {
        session.status = 'disconnected';
        session.connectionState = 'LOGGED_OUT';
        session.reconnecting = false;
        session.lastError = `WhatsApp session logged out (code ${code}: ${reasonMsg}). Click Connect WhatsApp to relink.`;
      } else if (hasRegisteredCreds(authDir) || code === DisconnectReason.restartRequired) {
        session.status = 'connecting';
        session.connectionState = 'TEMPORARILY_DISCONNECTED';
        session.lastError = `Temporary disconnect (code ${code || 'network'}: ${reasonMsg}). Auto-reconnecting...`;
        if (!session.reconnecting) {
          session.reconnecting = true;
          const attempt = (session.retryAttempt || 0) + 1;
          session.retryAttempt = attempt;
          const baseDelay =
            code === DisconnectReason.restartRequired ||
            code === DisconnectReason.connectionClosed ||
            code === DisconnectReason.timedOut
              ? 800
              : 1500;
          const delayMs = Math.min(baseDelay * Math.pow(2, Math.min(attempt - 1, 4)), 30000);
          session.retryTimer = setTimeout(async () => {
            session.reconnecting = false;
            session.retryTimer = null;
            if (!hasRegisteredCreds(authDir)) {
              session.status = 'disconnected';
              session.connectionState = 'AUTHENTICATION_REQUIRED';
              return;
            }
            try {
              await connectWhatsApp(userId);
            } catch (recErr: any) {
              session.connectionState = 'ERROR';
              session.lastError = recErr?.message || 'Reconnect failed';
            }
          }, delayMs);
        }
      } else {
        session.status = 'disconnected';
        session.connectionState = 'AUTHENTICATION_REQUIRED';
        session.reconnecting = false;
        session.lastError = reasonMsg;
      }
    }
  });

  sock.ev.on('call', async (calls: any[]) => {
    try {
      const db = getDb();
      for (const call of calls || []) {
        if (call?.status !== 'offer') continue;
        const fromJid = String(call?.from || '');
        if (!fromJid) continue;
        const callerPhone = fromJid.endsWith('@s.whatsapp.net') ? fromJid.split('@')[0].split(':')[0] : '';
        let callerName = callerPhone || fromJid.split('@')[0];
        try {
          const cRow = db
            .prepare('SELECT name FROM jarvis_whatsapp_contacts WHERE user_id = ? AND (jid = ? OR phone = ?) LIMIT 1')
            .get(userId, fromJid, callerPhone) as { name?: string } | undefined;
          if (cRow?.name) callerName = cRow.name;
        } catch { /* ignore */ }
        const displayPhone = callerPhone ? `+${callerPhone}` : 'Number hidden';
        const callType = call?.isVideo ? 'WhatsApp Video Call' : 'WhatsApp Voice Call';
        const alertMsg = `📞 Incoming ${callType} from ${callerName} (${displayPhone})`;

        db.prepare(`
          INSERT INTO jarvis_urgent_alerts (id, user_id, sender_name, sender_phone, message)
          VALUES (?, ?, ?, ?, ?)
        `).run(newId('urg'), userId, callerName, callerPhone, alertMsg);

        db.prepare(`
          INSERT INTO jarvis_whatsapp_inbox (id, user_id, wa_msg_id, sender_jid, sender_name, sender_phone, incoming_text, suggested_reply, final_reply, status, replied_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'call_logged', datetime('now'))
        `).run(newId('wa'), userId, `call_${call.id || Date.now()}`, fromJid, callerName, callerPhone, `[${callType}]`, '', '');

        try {
          const memId = newId('mem');
          const memContent = `[MAIN] Missed/Incoming ${callType} from ${callerName} (${displayPhone})`;
          db.prepare('INSERT INTO user_memory (id, user_id, content, category) VALUES (?, ?, ?, ?)').run(memId, userId, memContent, 'important_event');
          void upsertMemoryToPinecone(userId, memId, memContent, 'important_event', new Date().toISOString());
        } catch { /* ignore */ }

        void callDesktopAgent(userId, '/system/urgent-ring', {
          method: 'POST',
          body: { sender: callerName, message: alertMsg },
          timeoutMs: 4000,
        }).catch(() => {});

        const ownRaw = session.sock?.user?.id || '';
        const ownPhone = ownRaw ? ownRaw.split(':')[0].split('@')[0] : '';
        if (ownPhone && session.sock && session.status === 'connected') {
          const selfJid = `${ownPhone}@s.whatsapp.net`;
          if (selfJid !== fromJid) {
            void session.sock.sendMessage(selfJid, {
              text: `📞 *WHATSAPP CALL ALERT* 📞\n*From:* ${callerName} (${displayPhone})\n*Type:* ${callType}\n\nPlease check or call back!`,
            }).catch(() => {});
          }
        }
        writeAudit('jarvis.whatsapp.call_alert', { userId, resource: callerPhone || fromJid, details: { callerName, callType } });
      }
    } catch (callErr) {
      console.error('[WA call event error]', callErr);
    }
  });

  const handleIncomingMessage = async (msg: any, isRecentAppend: boolean, nowSec: number) => {
    const db = getDb();
    try {
      if (isRecentAppend) {
        const ts = parseMessageTimestampSec(msg?.messageTimestamp);
        if (!ts || nowSec - ts > 300) return;
      }
      const jid = String(msg?.key?.remoteJid || '');
      const altJid = String(msg?.key?.remoteJidAlt || '');
      if (!jid || msg?.key?.fromMe) return;
      if (jid.endsWith('@g.us') || jid === 'status@broadcast' || jid.endsWith('@newsletter')) return;

      // STRICT: Never auto-reply to Archived ("अचीवर्स") or Locked ("चैट लॉक") chats (check both JID & LID alias + phone)!
      const phoneKey = jid.split('@')[0];
      const pushLower = String(msg?.pushName || '').trim().toLowerCase();
      const isProtected =
        session.archivedJids.has(jid) ||
        session.lockedJids.has(jid) ||
        (altJid && (session.archivedJids.has(altJid) || session.lockedJids.has(altJid))) ||
        session.archivedJids.has(`${phoneKey}@s.whatsapp.net`) ||
        session.lockedJids.has(`${phoneKey}@s.whatsapp.net`) ||
        (pushLower && (session.archivedJids.has(`name:${pushLower}`) || session.lockedJids.has(`name:${pushLower}`)));
      if (isProtected) {
        writeAudit('jarvis.whatsapp.skipped_protected', { userId, resource: phoneKey });
        return;
      }

      const details = extractMessageDetails(msg);
      const text = details.text;
      if (!text) return;

      const waMsgId = String(msg?.key?.id || '');
      if (waMsgId) {
        const dup = db.prepare('SELECT id FROM jarvis_whatsapp_inbox WHERE user_id = ? AND wa_msg_id = ?').get(userId, waMsgId);
        if (dup) return;
      }

      const mediaInsight = await analyzeIncomingWhatsAppMedia(session.sock, msg).catch(() => ({
        kind: 'none' as const,
        summary: '',
        detail: '',
      }));
      const effectiveText = mediaInsight.summary
        ? `${['[Voice/Audio message]', '[Photo]', '[Document]'].includes(text) ? '' : `${text} `}${mediaInsight.summary}`.trim()
        : text;

      const rawPush = String(msg?.pushName || '').trim();
      let senderPhone = '';
      if (jid.endsWith('@s.whatsapp.net')) {
        senderPhone = jid.split('@')[0].split(':')[0];
      } else if (altJid && altJid.endsWith('@s.whatsapp.net')) {
        senderPhone = altJid.split('@')[0].split(':')[0];
      } else if (jid.endsWith('@lid')) {
        try {
          const pnJid = await (session.sock as any)?.signalRepository?.lidMapping?.getPNForLID?.(jid);
          if (typeof pnJid === 'string' && pnJid.includes('@')) {
            senderPhone = pnJid.split('@')[0].split(':')[0];
          }
        } catch { /* ignore */ }
      }
      if (!senderPhone && rawPush) {
        try {
          const cRow = db
            .prepare('SELECT phone FROM jarvis_whatsapp_contacts WHERE user_id = ? AND LOWER(name) LIKE ? AND phone != "" LIMIT 1')
            .get(userId, `%${rawPush.toLowerCase()}%`) as { phone?: string } | undefined;
          if (cRow?.phone) senderPhone = cRow.phone;
        } catch { /* ignore */ }
      }
      const senderName = rawPush || senderPhone || jid.split('@')[0];
      const displayPhone = senderPhone ? `+${senderPhone}` : 'Number hidden (WhatsApp LID)';
      if (senderName) {
        session.contacts.set(senderName.toLowerCase(), senderPhone ? `${senderPhone}@s.whatsapp.net` : jid);
      }

      const isUrgent = isUrgentWhatsAppMessage(effectiveText);
      const isNote = isImportantWhatsAppNote(effectiveText);

      if (isUrgent || isNote) {
        const alertId = newId('urg');
        const alertMsg = isUrgent ? effectiveText : `📌 Note from ${senderName}: ${effectiveText}`;
        db.prepare(`
          INSERT INTO jarvis_urgent_alerts (id, user_id, sender_name, sender_phone, message)
          VALUES (?, ?, ?, ?, ?)
        `).run(alertId, userId, senderName, senderPhone, alertMsg);
        writeAudit('jarvis.whatsapp.urgent_alert', { userId, resource: senderPhone || jid, details: { senderName, text: text.slice(0, 120) } });

        // 1. Ring Laptop speakers + Windows balloon notification via Desktop Agent
        if (isUrgent) {
          void callDesktopAgent(userId, '/system/urgent-ring', {
            method: 'POST',
            body: { sender: senderName, message: text },
            timeoutMs: 4000,
          }).catch(() => {});
        }

        // 2. Send alert to the user's OWN WhatsApp so their phone notifies/rings even away from PC
        const ownRaw = session.sock?.user?.id || '';
        const ownPhone = ownRaw ? ownRaw.split(':')[0].split('@')[0] : '';
        if (ownPhone && session.sock && session.status === 'connected') {
          const selfJid = `${ownPhone}@s.whatsapp.net`;
          if (selfJid !== jid) {
            const header = isUrgent ? '🚨 *URGENT WHATSAPP ALERT* 🚨' : '📌 *IMPORTANT WHATSAPP NOTE* 📌';
            void session.sock.sendMessage(selfJid, {
              text: `${header}\n*From:* ${senderName} (${displayPhone})\n*Message:* "${text}"\n\nMaine yeh note save kar liya hai.`,
            }).catch(() => {});
          }
        }
      }

      const ownerRow = db.prepare('SELECT display_name FROM users WHERE id = ?').get(userId) as { display_name?: string } | undefined;
      const ownerFirstName = String(ownerRow?.display_name || 'Boss').trim().split(/\s+/)[0] || 'Boss';
      const suggestedReply = isUrgent
        ? `Maine aapka urgent message turant ${ownerFirstName} tak pahuncha diya hai (alert ring bhej di hai). Wo abhi aapse baat karte hain!`
        : await draftReplyForIncoming(userId, jid, senderName, effectiveText, details.statusContext).catch(() =>
            buildInstantFallbackReply(senderName, effectiveText, getUserLiveAvailability(userId), ownerFirstName)
          );
      const settings = db.prepare('SELECT whatsapp_auto_reply FROM jarvis_settings WHERE user_id = ?').get(userId) as { whatsapp_auto_reply?: number } | undefined;
      const autoReply = settings ? Boolean(settings.whatsapp_auto_reply) : true;
      console.log(`[WA Incoming] user=${userId} from=${senderName} (${displayPhone}) jid=${jid} altJid=${altJid} autoReply=${autoReply} status=${session.status}`);

      const id = newId('wa');
      if (autoReply && session.sock && (session.status === 'connected' || Boolean(session.sock?.user?.id))) {
        try {
          const candidateJids = Array.from(
            new Set(
              [
                jid,
                altJid,
                senderPhone && senderPhone.length >= 10 && senderPhone.length <= 13 ? `${senderPhone}@s.whatsapp.net` : '',
              ].filter(Boolean)
            )
          );
          let sentOk = false;
          let lastSendErr: any = null;
          for (const target of candidateJids) {
            try {
              await session.sock.sendMessage(target, { text: suggestedReply });
              sentOk = true;
              break;
            } catch (sendErr) {
              lastSendErr = sendErr;
            }
          }
          if (!sentOk) throw lastSendErr || new Error('Auto-send failed');
          db.prepare(`
            INSERT INTO jarvis_whatsapp_inbox (id, user_id, wa_msg_id, sender_jid, sender_name, sender_phone, incoming_text, suggested_reply, final_reply, status, replied_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'auto_sent', datetime('now'))
          `).run(id, userId, waMsgId, jid, senderName, senderPhone, effectiveText, suggestedReply, suggestedReply);
          writeAudit('jarvis.whatsapp.auto_replied', { userId, resource: senderPhone, details: { senderName } });

          // Save replied message into THIS user's own memory (tag MAIN if urgent/important note)
          try {
            const memId = newId('mem');
            const memPrefix = isUrgent || isNote ? '[MAIN] WhatsApp Note from' : 'WhatsApp Replied to';
            const memCategory = isUrgent || isNote ? 'important_event' : 'people';
            const memContent = `${memPrefix} ${senderName} (${displayPhone}): "${effectiveText.slice(0, 220)}" | Reply: "${suggestedReply.slice(0, 120)}"`;
            db.prepare('INSERT INTO user_memory (id, user_id, content, category) VALUES (?, ?, ?, ?)').run(
              memId, userId, memContent, memCategory
            );
            void upsertMemoryToPinecone(userId, memId, memContent, memCategory, new Date().toISOString());
          } catch { /* ignore */ }
        } catch (err: any) {
          console.error('[WA auto-reply send error]', err?.message || err);
          db.prepare(`
            INSERT INTO jarvis_whatsapp_inbox (id, user_id, wa_msg_id, sender_jid, sender_name, sender_phone, incoming_text, suggested_reply, status, error)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending_approval', ?)
          `).run(id, userId, waMsgId, jid, senderName, senderPhone, text, suggestedReply, err?.message || 'Auto-send failed');
        }
      } else {
        db.prepare(`
          INSERT INTO jarvis_whatsapp_inbox (id, user_id, wa_msg_id, sender_jid, sender_name, sender_phone, incoming_text, suggested_reply, status)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending_approval')
        `).run(id, userId, waMsgId, jid, senderName, senderPhone, text, suggestedReply);
      }
    } catch (msgErr) {
      console.error('[WA messages.upsert error]', msgErr);
    }
  };

  sock.ev.on('messages.upsert', async (evt: any) => {
    const isNotify = evt?.type === 'notify';
    const isRecentAppend = evt?.type === 'append';
    if (!isNotify && !isRecentAppend) return;
    const nowSec = Math.floor(Date.now() / 1000);
    await Promise.allSettled(
      (evt.messages || []).map((msg: any) => handleIncomingMessage(msg, isRecentAppend, nowSec))
    );
  });

  return { status: session.status, connectionState: session.connectionState, qrDataUrl: session.qrDataUrl };
  };

  const p = runConnect().finally(() => {
    if (connectingLocks.get(userId) === p) {
      connectingLocks.delete(userId);
    }
  });
  connectingLocks.set(userId, p);
  return p;
}

export async function reconnectWhatsApp(userId: string) {
  const session = getOrCreateSession(userId);
  session.retryAttempt = 0;
  session.reconnecting = false;
  if (session.retryTimer) {
    clearTimeout(session.retryTimer);
    session.retryTimer = null;
  }
  return connectWhatsApp(userId, { allowFreshAuth: false });
}

export async function disconnectWhatsApp(userId: string, logout = false): Promise<void> {
  const session = sessions.get(userId);
  if (session?.retryTimer) {
    clearTimeout(session.retryTimer);
    session.retryTimer = null;
  }
  if (session?.sock) {
    try {
      if (logout) await session.sock.logout();
      else session.sock.end(undefined);
    } catch { /* ignore */ }
  }
  if (session) {
    session.sock = null;
    session.status = 'disconnected';
    session.connectionState = logout ? 'LOGGED_OUT' : 'TEMPORARILY_DISCONNECTED';
    session.qrDataUrl = null;
    session.reconnecting = false;
    if (logout) {
      session.phone = null;
      session.pushName = null;
    }
  }
  if (logout) {
    try { fs.rmSync(ensureAuthDir(userId), { recursive: true, force: true }); } catch { /* ignore */ }
    try { getDb().prepare('DELETE FROM jarvis_wa_auth_store WHERE user_id = ?').run(userId); } catch { /* ignore */ }
  }
}

export function getWhatsAppStatus(userId: string) {
  const db = getDb();
  const s = getOrCreateSession(userId);
  const authDir = ensureAuthDir(userId);
  restoreCredsBackupIfMissing(userId, authDir);
  if (
    s.status === 'disconnected' &&
    s.connectionState !== 'LOGGED_OUT' &&
    !s.reconnecting &&
    hasRegisteredCreds(authDir)
  ) {
    void connectWhatsApp(userId).catch(() => {});
  }
  const pendingCount = (db.prepare("SELECT COUNT(*) AS c FROM jarvis_whatsapp_inbox WHERE user_id = ? AND status = 'pending_approval'").get(userId) as { c: number }).c;
  const settingsRow = db.prepare('SELECT whatsapp_auto_reply FROM jarvis_settings WHERE user_id = ?').get(userId) as { whatsapp_auto_reply?: number } | undefined;
  const autoReply = settingsRow ? Boolean(settingsRow.whatsapp_auto_reply) : true;
  return {
    status: s.status,
    connectionState: s.connectionState,
    qrDataUrl: s.connectionState === 'AUTHENTICATION_REQUIRED' ? s.qrDataUrl : null,
    pairingCode: s.pairingCode,
    phone: s.phone,
    pushName: s.pushName,
    lastError: s.lastError,
    autoReply,
    pendingCount,
  };
}

/**
 * Generates an 8-character WhatsApp Pairing Code for linking directly from a mobile phone
 * without needing a second screen to scan a QR code.
 */
export async function requestWhatsAppPairingCode(userId: string, rawPhone: string): Promise<{ status: ConnState; pairingCode: string }> {
  const digits = String(rawPhone || '').replace(/[^\d]/g, '');
  const trimmed = digits.length === 11 && digits.startsWith('0') ? digits.slice(1) : digits;
  const cleanPhone = trimmed.length === 10 ? `91${trimmed}` : trimmed;
  if (cleanPhone.length < 11 || cleanPhone.length > 15) {
    throw new Error('Valid 10-digit Indian or E.164 WhatsApp number daalein (e.g. 9876543210).');
  }

  const session = getOrCreateSession(userId);
  if (session.status === 'connected') {
    throw new Error('WhatsApp pehle se connected hai!');
  }

  // If no active socket yet, start a fresh connection (clear stale unregistered creds if needed)
  if (!session.sock || session.status === 'disconnected') {
    await connectWhatsApp(userId);
  }

  // Wait up to 4s for Baileys socket to initialize before requesting pairing code
  for (let i = 0; i < 8; i++) {
    if (session.sock && typeof (session.sock as any).requestPairingCode === 'function') break;
    await new Promise((r) => setTimeout(r, 500));
  }
  await new Promise((r) => setTimeout(r, 1200));

  if (!session.sock) {
    throw new Error('WhatsApp socket ready nahi ho paaya, ek baar phir try karein.');
  }
  const rawCode = await (session.sock as any).requestPairingCode(cleanPhone);
  const formatted = String(rawCode || '').replace(/(.{4})(.{4})/, '$1-$2');
  session.pairingCode = formatted;
  return { status: session.status, pairingCode: formatted };
}

export function listWhatsAppInbox(userId: string) {
  return getDb()
    .prepare('SELECT * FROM jarvis_whatsapp_inbox WHERE user_id = ? ORDER BY created_at DESC LIMIT 40')
    .all(userId);
}

export async function approveAndSendWhatsAppReply(userId: string, inboxId: string, customReply?: string) {
  const db = getDb();
  const row = db.prepare('SELECT * FROM jarvis_whatsapp_inbox WHERE id = ? AND user_id = ?').get(inboxId, userId) as any;
  if (!row) throw new Error('Inbox item not found.');
  const session = sessions.get(userId);
  if (!session?.sock || session.status !== 'connected') {
    throw new Error('WhatsApp is not connected. Scan the QR code in the WhatsApp tab first.');
  }
  const textToSend = (customReply ?? row.suggested_reply ?? '').trim();
  if (!textToSend) throw new Error('Reply message cannot be empty.');
  await session.sock.sendMessage(row.sender_jid, { text: textToSend });
  db.prepare("UPDATE jarvis_whatsapp_inbox SET final_reply = ?, status = 'sent', error = '', replied_at = datetime('now') WHERE id = ?").run(textToSend, inboxId);
  writeAudit('jarvis.whatsapp.reply_sent', { userId, resource: row.sender_phone, details: { inboxId } });
  return db.prepare('SELECT * FROM jarvis_whatsapp_inbox WHERE id = ?').get(inboxId);
}

export function skipWhatsAppReply(userId: string, inboxId: string) {
  const db = getDb();
  const r = db.prepare("UPDATE jarvis_whatsapp_inbox SET status = 'skipped', replied_at = datetime('now') WHERE id = ? AND user_id = ?").run(inboxId, userId);
  if (r.changes === 0) throw new Error('Inbox item not found.');
  return db.prepare('SELECT * FROM jarvis_whatsapp_inbox WHERE id = ?').get(inboxId);
}

export function listProtectedChats(userId: string) {
  return getDb()
    .prepare('SELECT jid, kind, label, updated_at FROM jarvis_whatsapp_protected_chats WHERE user_id = ? ORDER BY updated_at DESC')
    .all(userId);
}

export function addProtectedChat(userId: string, target: string, kind: 'archived' | 'locked' = 'locked') {
  const clean = target.trim();
  if (!clean) throw new Error('Phone number or contact name required.');
  const digits = clean.replace(/[^\d]/g, '');
  const jid = clean.includes('@')
    ? clean
    : digits.length >= 10
      ? `${digits.length === 10 ? `91${digits}` : digits}@s.whatsapp.net`
      : `name:${clean.toLowerCase()}`;
  getDb()
    .prepare(`
      INSERT INTO jarvis_whatsapp_protected_chats (user_id, jid, kind, label, updated_at)
      VALUES (?, ?, ?, ?, datetime('now'))
      ON CONFLICT(user_id, jid) DO UPDATE SET kind = excluded.kind, label = excluded.label, updated_at = datetime('now')
    `)
    .run(userId, jid, kind, clean);
  const s = getOrCreateSession(userId);
  if (kind === 'locked') s.lockedJids.add(jid);
  else s.archivedJids.add(jid);
  return listProtectedChats(userId);
}

export function removeProtectedChat(userId: string, jid: string) {
  getDb().prepare('DELETE FROM jarvis_whatsapp_protected_chats WHERE user_id = ? AND jid = ?').run(userId, jid);
  const s = getOrCreateSession(userId);
  s.archivedJids.delete(jid);
  s.lockedJids.delete(jid);
  return listProtectedChats(userId);
}

export function listUrgentAlerts(userId: string) {
  return getDb()
    .prepare('SELECT * FROM jarvis_urgent_alerts WHERE user_id = ? AND acknowledged = 0 ORDER BY created_at DESC LIMIT 10')
    .all(userId);
}

export function ackUrgentAlert(userId: string, id?: string) {
  const db = getDb();
  if (id) {
    db.prepare('UPDATE jarvis_urgent_alerts SET acknowledged = 1 WHERE id = ? AND user_id = ?').run(id, userId);
  } else {
    db.prepare('UPDATE jarvis_urgent_alerts SET acknowledged = 1 WHERE user_id = ?').run(userId);
  }
  return listUrgentAlerts(userId);
}

export function setWhatsAppAutoReply(userId: string, enabled: boolean) {
  const db = getDb();
  const val = enabled ? 1 : 0;
  db.prepare('INSERT OR IGNORE INTO jarvis_settings (user_id, whatsapp_auto_reply) VALUES (?, ?)').run(userId, val);
  db.prepare("UPDATE jarvis_settings SET whatsapp_auto_reply = ?, updated_at = datetime('now') WHERE user_id = ?").run(val, userId);
  writeAudit('jarvis.whatsapp.auto_reply_toggled', { userId, details: { enabled } });
  return enabled;
}

function scoreContactMatch(query: string, candidateName: string): number {
  const cleanQuery = query
    .toLowerCase()
    .replace(/\b(sister|behan|behen|bhaiya|bhaiyaa|bhai|bro|ji|sir|mam|ma'am|madam|chacha|tau|mama|nana|dada)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim() || query.toLowerCase().trim();
  const cand = candidateName.toLowerCase().trim();
  if (!cand || !cleanQuery) return 0;
  if (cand === cleanQuery) return 100;
  if (cand.includes(cleanQuery)) return 85;
  if (cleanQuery.includes(cand) && cand.length >= 3) return 80;
  const tokens = cleanQuery.split(/\s+/).filter((t) => t.length >= 3);
  for (const t of tokens) {
    if (cand.includes(t)) return 75;
    const prefix = t.slice(0, Math.max(3, t.length - 1));
    if (cand.includes(prefix)) return 55;
  }
  return 0;
}

export async function sendDirectWhatsAppViaBaileys(userId: string, recipient: string, message: string): Promise<{ sent: boolean; target?: string; matchedName?: string }> {
  const session = sessions.get(userId);
  if (!session?.sock || (session.status !== 'connected' && !session.sock?.user?.id)) return { sent: false };

  const rawDigits = recipient.replace(/[^\d]/g, '');
  const cleanDigits = rawDigits.length === 11 && rawDigits.startsWith('0') ? rawDigits.slice(1) : rawDigits;
  let targetJid = '';
  let fallbackPhoneJid = '';
  let matchedName = recipient;

  if (recipient.includes('@')) {
    targetJid = recipient.trim();
  } else if (/^\+?[\d\s()-]{8,20}$/.test(recipient) && cleanDigits.length >= 10 && cleanDigits.length <= 15) {
    const phone = cleanDigits.length === 10 ? `91${cleanDigits}` : cleanDigits;
    targetJid = `${phone}@s.whatsapp.net`;
  } else {
    const candidates: Array<{ name: string; jid: string; phone?: string }> = [];
    for (const [name, jid] of session.contacts.entries()) {
      candidates.push({ name, jid });
    }
    const db = getDb();
    const savedContacts = db.prepare('SELECT name, jid, phone FROM jarvis_whatsapp_contacts WHERE user_id = ?').all(userId) as Array<{ name: string; jid: string; phone?: string }>;
    for (const c of savedContacts) candidates.push(c);
    const inboxSenders = db.prepare('SELECT DISTINCT sender_name AS name, sender_jid AS jid, sender_phone AS phone FROM jarvis_whatsapp_inbox WHERE user_id = ?').all(userId) as Array<{ name: string; jid: string; phone?: string }>;
    for (const s of inboxSenders) candidates.push(s);
    try {
      const prefContacts = db.prepare('SELECT display_name AS name, phone_e164 AS phone FROM whatsapp_contact_preferences WHERE user_id = ? AND phone_e164 != ""').all(userId) as Array<{ name: string; phone: string }>;
      for (const p of prefContacts) {
        const digits = String(p.phone || '').replace(/[^\d]/g, '');
        if (digits.length >= 10) {
          const pn = digits.length === 10 ? `91${digits}` : digits;
          candidates.push({ name: p.name, jid: `${pn}@s.whatsapp.net`, phone: pn });
        }
      }
    } catch { /* ignore if table absent */ }

    let bestScore = 0;
    for (const c of candidates) {
      const sc = scoreContactMatch(recipient, c.name);
      if (sc > bestScore) {
        bestScore = sc;
        targetJid = c.jid;
        matchedName = c.name;
        const p = String(c.phone || '').replace(/[^\d]/g, '');
        fallbackPhoneJid = p.length >= 10 && p.length <= 15 ? `${p.length === 10 ? `91${p}` : p}@s.whatsapp.net` : '';
      }
    }

    if (!targetJid && cleanDigits.length >= 10 && cleanDigits.length <= 15) {
      const phone = cleanDigits.length === 10 ? `91${cleanDigits}` : cleanDigits;
      targetJid = `${phone}@s.whatsapp.net`;
    }
  }

  if (!targetJid) return { sent: false };
  try {
    await session.sock.sendMessage(targetJid, { text: message });
  } catch (err) {
    if (fallbackPhoneJid && fallbackPhoneJid !== targetJid) {
      await session.sock.sendMessage(fallbackPhoneJid, { text: message });
      targetJid = fallbackPhoneJid;
    } else {
      throw err;
    }
  }
  writeAudit('jarvis.whatsapp.sent_live', { userId, resource: targetJid, details: { recipient, matchedName } });
  return { sent: true, target: targetJid, matchedName };
}

export function initSavedWhatsAppSessions() {
  try {
    const db = getDb();
    const users = db.prepare('SELECT id FROM users').all() as Array<{ id: string }>;
    for (const u of users) {
      const authDir = ensureAuthDir(u.id);
      restoreCredsBackupIfMissing(u.id, authDir);
      if (hasRegisteredCreds(authDir)) {
        void connectWhatsApp(u.id).catch(() => {});
      }
    }
  } catch { /* ignore */ }
}
