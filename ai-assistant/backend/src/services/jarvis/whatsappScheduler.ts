import { getDb } from '../../database/db.js';
import { newId } from '../../utils/crypto.js';
import { sendDirectWhatsAppViaBaileys } from './whatsappBridge.js';

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

export interface ScheduledWhatsAppParse {
  recipient: string;
  message: string;
  sendAtMs: number;
  sendAtLabel: string;
  recurringDaily: boolean;
}

export interface ScheduledWhatsAppRow {
  id: string;
  user_id: string;
  recipient: string;
  message: string;
  send_at_ms: number;
  send_at_label: string;
  recurring_daily: number;
  status: string;
  last_error: string;
  sent_at: string | null;
  created_at: string;
}

function computeNextIstTimestamp(
  hourRaw: number,
  minute: number,
  periodHint: string,
  forceTomorrow: boolean
): { sendAtMs: number; sendAtLabel: string } {
  let hour = hourRaw;
  const hint = periodHint.toLowerCase();

  if (/\b(subah|subhe|subha|morning|am|savere)\b/.test(hint)) {
    if (hour === 12) hour = 0;
  } else if (/\b(dopahar|afternoon)\b/.test(hint)) {
    if (hour >= 1 && hour <= 6) hour += 12;
  } else if (/\b(shaam|sham|evening|raat|rat|night|pm)\b/.test(hint)) {
    if (hour >= 1 && hour <= 11) hour += 12;
    else if (hour === 12 && /\b(raat|rat|night)\b/.test(hint)) hour = 0;
  }

  hour = Math.max(0, Math.min(23, hour));
  minute = Math.max(0, Math.min(59, minute));

  const nowMs = Date.now();
  const nowIst = new Date(nowMs + IST_OFFSET_MS);
  const y = nowIst.getUTCFullYear();
  const m = nowIst.getUTCMonth();
  const d = nowIst.getUTCDate();

  let targetMs = Date.UTC(y, m, d, hour, minute, 0, 0) - IST_OFFSET_MS;
  if (forceTomorrow || targetMs <= nowMs + 10_000) {
    targetMs += 24 * 60 * 60 * 1000;
  }

  const targetIst = new Date(targetMs + IST_OFFSET_MS);
  const hh12 = targetIst.getUTCHours() % 12 || 12;
  const mmStr = String(targetIst.getUTCMinutes()).padStart(2, '0');
  const ampm = targetIst.getUTCHours() >= 12 ? 'PM' : 'AM';
  const dayStr = targetIst.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    timeZone: 'UTC',
  });
  return {
    sendAtMs: targetMs,
    sendAtLabel: `${String(hh12).padStart(2, '0')}:${mmStr} ${ampm} IST (${dayStr})`,
  };
}

export function parseScheduledWhatsAppCommand(prompt: string): ScheduledWhatsAppParse | null {
  const raw = prompt.trim();
  const lower = raw.toLowerCase();

  // Must look like a message/send intent
  if (!/\b(msg|message|messages|bhej|bhejna|send|bol|bata|reply|wish|good\s+morning|good\s+night)\b/i.test(lower)) {
    return null;
  }

  let matchedTimeStr = '';
  let sendAtMs = 0;
  let sendAtLabel = '';
  let recurringDaily = false;

  // 1) Relative time: "2 minute baad", "1 min mein", "30 sec baad", "1 ghante baad"
  const relMatch = raw.match(
    /(?:abhi\s+)?(\d{1,3})\s*(sec|secs|second|seconds|min|mins|minute|minutes|minit|ghanta|ghante|hour|hours|hr|hrs)\s*(?:ke\s*)?(baad|bad|mein|me|after)\b/i
  );

  // 2) Clock time: "subah 7 baje", "12:12 par", "7:30 pm", "shaam 6:30 ko"
  const timeMatch = !relMatch
    ? raw.match(
        /(?:(?:roz|daily|har\s*roz|everyday|kal|aaj)\s+)*(?:(subah|subhe|subha|savere|morning|dopahar|afternoon|shaam|sham|evening|raat|rat|night)\s+(?:ke|ko)?\s*)?(?:(\d{1,2}):(\d{2})\s*(am|pm|baje|bhje|bje|bajey|par|pe|pr|ko)?|(\d{1,2})\s*(am|pm|baje|bhje|bje|bajey))(?:\s*(subah|subhe|subha|morning|shaam|sham|evening|raat|rat|night))?(?:\s*(?:par|pe|pr|ko))?/i
      )
    : null;

  if (relMatch) {
    const amount = Number(relMatch[1]);
    const unit = relMatch[2].toLowerCase();
    if (Number.isNaN(amount) || amount <= 0) return null;
    const multMs = unit.startsWith('sec') ? 1000 : unit.startsWith('g') || unit.startsWith('h') ? 3600_000 : 60_000;
    sendAtMs = Date.now() + amount * multMs;
    const targetIst = new Date(sendAtMs + IST_OFFSET_MS);
    const hh12 = targetIst.getUTCHours() % 12 || 12;
    const mmStr = String(targetIst.getUTCMinutes()).padStart(2, '0');
    const ampm = targetIst.getUTCHours() >= 12 ? 'PM' : 'AM';
    sendAtLabel = `${String(hh12).padStart(2, '0')}:${mmStr} ${ampm} IST (in ${amount} ${relMatch[2]})`;
    matchedTimeStr = relMatch[0];
  } else if (timeMatch) {
    const hourRaw = Number(timeMatch[2] ?? timeMatch[5]);
    const minute = timeMatch[3] ? Number(timeMatch[3]) : 0;
    if (Number.isNaN(hourRaw) || hourRaw < 0 || hourRaw > 23 || minute < 0 || minute > 59) return null;
    const periodHint = [timeMatch[1] || '', timeMatch[4] || '', timeMatch[6] || '', timeMatch[7] || ''].join(' ').trim();
    const forceTomorrow = /\bkal\b|\btomorrow\b/i.test(lower);
    recurringDaily = /\b(roz|rozz|daily|har\s*roz|har\s*din|everyday)\b/i.test(lower);
    const computed = computeNextIstTimestamp(hourRaw, minute, periodHint, forceTomorrow);
    sendAtMs = computed.sendAtMs;
    sendAtLabel = computed.sendAtLabel;
    matchedTimeStr = timeMatch[0];
  } else {
    return null;
  }

  // Strip time phrase and scheduling prefixes to isolate "<recipient> ko <message>..."
  let rest = raw
    .replace(matchedTimeStr, ' ')
    .replace(/\b(roz|rozz|daily|har\s*roz|har\s*din|everyday|kal|aaj|tomorrow|today)\b/gi, ' ')
    .replace(/\b(whatsapp|whatsaap|watsapp)\s*(?:par|pe|pr|per|on)?\b/gi, ' ')
    .replace(/\b(schedule\s*(?:kar|kr)?\s*(?:do|de|dena)?)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Pattern A: "<recipient> ko/ke liye <message> (ka msg kr dena / msg bhej dena / bol dena)"
  const patA = rest.match(
    /^(?:ki\s+)?([a-zA-Z0-9\u0900-\u097F ._+\-]{1,40}?)\s+(?:ko|ke\s+liye)\s+(?:ki\s+)?(.+?)(?:\s+(?:ka\s+)?(?:whatsapp\s+)?(?:msg|message)\s*(?:kar|kr|bhej|send)?\s*(?:do|de|dena|dijiye)?|\s+(?:msg|message|bhej|send|bol|bata|likh)\s*(?:kar|kr)?\s*(?:do|de|dena|dijiye)?)?$/i
  );

  // Pattern B: "<message> bhej dena <recipient> ko"
  const patB = rest.match(
    /^(?:ki\s+)?(.+?)\s+(?:msg|message|bhej|send|bol)\s*(?:kar|kr)?\s*(?:do|de|dena|dijiye)?\s+([a-zA-Z0-9\u0900-\u097F ._+\-]{1,40}?)\s+ko$/i
  );

  let recipient = '';
  let message = '';

  if (patA) {
    recipient = patA[1].replace(/^(?:ki|ye|wo|sir)\s+/i, '').trim();
    message = patA[2].trim();
  } else if (patB) {
    message = patB[1].trim();
    recipient = patB[2].trim();
  }

  // Clean trailing filler from message ("ka msg kr dena", "ye msg kr dena", etc.)
  message = message
    .replace(/\s*(?:ka|ye)\s+(?:msg|message)\s*(?:kar|kr|bhej|send)?\s*(?:do|de|dena|dijiye)?$/i, '')
    .replace(/\s*(?:msg|message|bhej|send|bol|bata)\s*(?:kar|kr)?\s*(?:do|de|dena|dijiye)?$/i, '')
    .replace(/^["'“”]|["'“”]$/g, '')
    .trim();

  if (!recipient || !message) return null;

  return {
    recipient,
    message,
    sendAtMs,
    sendAtLabel,
    recurringDaily,
  };
}

export function createScheduledWhatsApp(
  userId: string,
  data: ScheduledWhatsAppParse
): ScheduledWhatsAppRow {
  const db = getDb();
  const id = newId('swa');
  db.prepare(`
    INSERT INTO jarvis_scheduled_whatsapp (id, user_id, recipient, message, send_at_ms, send_at_label, recurring_daily, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'pending')
  `).run(id, userId, data.recipient, data.message, data.sendAtMs, data.sendAtLabel, data.recurringDaily ? 1 : 0);

  const delayMs = data.sendAtMs - Date.now();
  if (delayMs <= 120_000) {
    const t = setTimeout(() => {
      void processDueScheduledWhatsApp();
    }, Math.max(500, delayMs + 250));
    t.unref();
  }

  return db.prepare('SELECT * FROM jarvis_scheduled_whatsapp WHERE id = ?').get(id) as unknown as ScheduledWhatsAppRow;
}

export function listPendingScheduledWhatsApp(userId: string): ScheduledWhatsAppRow[] {
  const db = getDb();
  return db
    .prepare("SELECT * FROM jarvis_scheduled_whatsapp WHERE user_id = ? AND status = 'pending' ORDER BY send_at_ms ASC LIMIT 30")
    .all(userId) as unknown as ScheduledWhatsAppRow[];
}

export function cancelAllScheduledWhatsApp(userId: string): number {
  const db = getDb();
  const res = db
    .prepare("UPDATE jarvis_scheduled_whatsapp SET status = 'cancelled' WHERE user_id = ? AND status = 'pending'")
    .run(userId);
  return Number(res.changes || 0);
}

let schedulerTimer: NodeJS.Timeout | null = null;
let schedulerRunning = false;

export async function processDueScheduledWhatsApp(): Promise<void> {
  if (schedulerRunning) return;
  schedulerRunning = true;
  try {
    const db = getDb();
    const now = Date.now();
    const dueRows = db
      .prepare("SELECT * FROM jarvis_scheduled_whatsapp WHERE status = 'pending' AND send_at_ms <= ? ORDER BY send_at_ms ASC LIMIT 10")
      .all(now) as unknown as ScheduledWhatsAppRow[];

    for (const row of dueRows) {
      try {
        const res = await sendDirectWhatsAppViaBaileys(row.user_id, row.recipient, row.message);
        if (res.sent) {
          if (row.recurring_daily === 1) {
            const nextMs = row.send_at_ms + 24 * 60 * 60 * 1000;
            const nextIst = new Date(nextMs + IST_OFFSET_MS);
            const hh12 = nextIst.getUTCHours() % 12 || 12;
            const mmStr = String(nextIst.getUTCMinutes()).padStart(2, '0');
            const ampm = nextIst.getUTCHours() >= 12 ? 'PM' : 'AM';
            const dayStr = nextIst.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', timeZone: 'UTC' });
            const nextLabel = `${String(hh12).padStart(2, '0')}:${mmStr} ${ampm} IST (${dayStr})`;
            db.prepare("UPDATE jarvis_scheduled_whatsapp SET send_at_ms = ?, send_at_label = ?, sent_at = datetime('now'), last_error = '' WHERE id = ?")
              .run(nextMs, nextLabel, row.id);
          } else {
            db.prepare("UPDATE jarvis_scheduled_whatsapp SET status = 'sent', sent_at = datetime('now'), last_error = '' WHERE id = ?")
              .run(row.id);
          }
          console.log(`[WA Scheduler] Sent scheduled message ${row.id} to ${res.matchedName || row.recipient}`);
        } else {
          const ageMs = now - row.send_at_ms;
          if (ageMs > 15 * 60 * 1000) {
            db.prepare("UPDATE jarvis_scheduled_whatsapp SET status = 'failed', last_error = ? WHERE id = ?")
              .run('WhatsApp not connected or contact not found', row.id);
          } else {
            db.prepare('UPDATE jarvis_scheduled_whatsapp SET last_error = ? WHERE id = ?')
              .run('Retrying...', row.id);
          }
        }
      } catch (err: any) {
        const ageMs = now - row.send_at_ms;
        if (ageMs > 15 * 60 * 1000) {
          db.prepare("UPDATE jarvis_scheduled_whatsapp SET status = 'failed', last_error = ? WHERE id = ?")
            .run(String(err?.message || err), row.id);
        }
      }
    }
  } finally {
    schedulerRunning = false;
  }
}

export function startWhatsAppScheduler(): void {
  if (schedulerTimer) return;
  schedulerTimer = setInterval(() => {
    void processDueScheduledWhatsApp();
  }, 15_000);
  schedulerTimer.unref();
  console.log('[WA Scheduler] Background WhatsApp scheduler started (15s interval)');
}
