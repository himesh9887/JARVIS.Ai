import { getDb } from '../../database/db.js';
import { newId } from '../../utils/crypto.js';
import { writeAudit } from '../../utils/audit.js';

export interface JarvisReminder {
  id: string;
  user_id: string;
  message: string;
  contact_name: string;
  phone: string;
  due_at_ms: number;
  delay_seconds: number;
  acknowledged: number;
  created_at: string;
}

export interface ParsedReminder {
  delaySeconds: number;
  humanDelay: string;
  message: string;
  contactName: string;
  phone: string;
}

/**
 * Parses Hindi / Hinglish / English timed reminder & call-back commands such as:
 * - "5 minute baad Rahul ko call karni hai yaad dila dena"
 * - "10 min baad medicine leni hai remind kar de"
 * - "30 second baad paani peena hai"
 * - "1 ghante baad meeting join karni hai"
 */
export function parseReminderCommand(prompt: string, userId?: string): ParsedReminder | null {
  const raw = String(prompt || '').trim();
  if (!raw) return null;
  const lower = raw.toLowerCase();

  const hasReminderIntent =
    /\b(yaad\s*dila|yaad\s*karwa|remind|reminder|alarm|timer|baad\s+.*(?:call|kaam|meeting|karna|karni|lena|leni|dena|jana|bata))\b/i.test(lower) ||
    /याद\s*दिला|रिमाइंड|मिनट\s*बाद|घंटे\s*बाद/.test(raw);
  if (!hasReminderIntent) return null;

  const timeMatch =
    raw.match(/(\d+(?:\.\d+)?)\s*(sec|secs|second|seconds|min|mins|minute|minutes|hr|hrs|hour|hours|ghanta|ghante|मिनट|सेकंड|घंटे)\b/i);
  if (!timeMatch) return null;

  const num = Number(timeMatch[1]);
  if (!Number.isFinite(num) || num <= 0) return null;
  const unit = timeMatch[2].toLowerCase();

  let delaySeconds = Math.round(num * 60);
  let humanDelay = `${num} minute`;
  if (/^(sec|secs|second|seconds|सेकंड)$/.test(unit)) {
    delaySeconds = Math.max(5, Math.round(num));
    humanDelay = `${num} second`;
  } else if (/^(hr|hrs|hour|hours|ghanta|ghante|घंटे)$/.test(unit)) {
    delaySeconds = Math.round(num * 3600);
    humanDelay = `${num} hour`;
  }
  delaySeconds = Math.min(delaySeconds, 24 * 3600);

  // Extract clean reminder task text
  const cleaned = raw
    .replace(timeMatch[0], ' ')
    .replace(/\b(baad|after|in|mujhe|mjhe|please|plz|yaad\s+dila\s*dena|yaad\s+dilana|yaad\s+dila\s*de|yaad\s+karwa\s*dena|remind\s+me(?:\s+to)?|set\s+(?:a\s+)?(?:reminder|timer)\s*(?:for|to)?|bata\s*dena)\b/gi, ' ')
    .replace(/याद\s*दिला\s*देना|याद\s*दिलाना|बाद|मुझे/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const message = cleaned.length >= 3 ? cleaned : 'Scheduled Task / Call Reminder';

  // Try resolving a contact phone if user mentioned "X ko call..."
  let contactName = '';
  let phone = '';
  const callMatch = message.match(/^([a-zA-Z\u0900-\u097F ]{2,30}?)\s+(?:ko|to)\s+(?:call|phone)/i);
  if (callMatch?.[1] && userId) {
    contactName = callMatch[1].trim();
    try {
      const row = getDb()
        .prepare('SELECT name, phone FROM jarvis_whatsapp_contacts WHERE user_id = ? AND LOWER(name) LIKE ? LIMIT 1')
        .get(userId, `%${contactName.toLowerCase()}%`) as { name: string; phone: string } | undefined;
      if (row) {
        contactName = row.name;
        phone = row.phone;
      }
    } catch { /* ignore */ }
  }

  return { delaySeconds, humanDelay, message, contactName, phone };
}

export function createReminder(
  userId: string,
  parsed: ParsedReminder
): JarvisReminder {
  const db = getDb();
  const id = newId('rem');
  const dueAtMs = Date.now() + parsed.delaySeconds * 1000;
  db.prepare(`
    INSERT INTO jarvis_reminders (id, user_id, message, contact_name, phone, due_at_ms, delay_seconds, acknowledged)
    VALUES (?, ?, ?, ?, ?, ?, ?, 0)
  `).run(id, userId, parsed.message, parsed.contactName, parsed.phone, dueAtMs, parsed.delaySeconds);

  writeAudit('jarvis.reminder.created', { userId, resource: id, details: { delaySeconds: parsed.delaySeconds, message: parsed.message } });
  return db.prepare('SELECT * FROM jarvis_reminders WHERE id = ?').get(id) as unknown as JarvisReminder;
}

export function listReminders(userId: string): JarvisReminder[] {
  return getDb()
    .prepare('SELECT * FROM jarvis_reminders WHERE user_id = ? AND acknowledged = 0 ORDER BY due_at_ms ASC LIMIT 50')
    .all(userId) as unknown as JarvisReminder[];
}

export function ackReminder(userId: string, id?: string): JarvisReminder[] {
  const db = getDb();
  if (id) {
    db.prepare('UPDATE jarvis_reminders SET acknowledged = 1 WHERE id = ? AND user_id = ?').run(id, userId);
  } else {
    db.prepare('UPDATE jarvis_reminders SET acknowledged = 1 WHERE user_id = ?').run(userId);
  }
  return listReminders(userId);
}
