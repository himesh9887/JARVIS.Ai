import { getDb } from '../../database/db.js';
import { newId } from '../../utils/crypto.js';
import { writeAudit } from '../../utils/audit.js';
import { generateWithFallback } from '../../providers/aiOrchestrator.js';

export type MobileActionType =
  | 'OPEN_APP'
  | 'OPEN_WHATSAPP'
  | 'OPEN_CHAT'
  | 'PREPARE_WHATSAPP_MESSAGE'
  | 'OPEN_DIALER'
  | 'PREPARE_SMS'
  | 'OPEN_CAMERA'
  | 'PICK_IMAGE'
  | 'GET_LOCATION'
  | 'OPEN_MAPS'
  | 'CREATE_REMINDER'
  | 'CREATE_CALENDAR_EVENT'
  | 'SET_TIMER'
  | 'OPEN_SETTINGS'
  | 'SET_TORCH'
  | 'SEARCH_WEB'
  | 'READ_SELECTED_DOCUMENT'
  | 'SUMMARIZE_DOCUMENT';

export type MobilePermissionKey =
  | 'microphone'
  | 'camera'
  | 'location'
  | 'contacts'
  | 'notifications'
  | 'photos_media'
  | 'bluetooth'
  | 'calendar'
  | 'nearby_devices'
  | 'files';

export interface MobileStructuredAction {
  id: string;
  type: MobileActionType;
  label: string;
  requiredPermissions: MobilePermissionKey[];
  requiresConfirmation: boolean;
  confirmationReason?: string;
  params: Record<string, string | number | boolean>;
  deepLinkUrl?: string;
  androidPackage?: string;
  iosScheme?: string;
}

export function validateAndFormatPhone(raw: string, defaultCountryCode = '91'): { valid: boolean; e164: string; digits: string; error?: string } {
  const cleaned = String(raw || '').trim();
  let digits = cleaned.replace(/[^\d]/g, '');
  if (!digits) return { valid: false, e164: '', digits: '', error: 'Phone number is empty.' };
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  if (digits.length === 10) digits = `${defaultCountryCode}${digits}`;
  if (digits.length < 11 || digits.length > 15) {
    return { valid: false, e164: '', digits, error: 'Invalid phone number length (expected 10-15 digits with country code).' };
  }
  return { valid: true, e164: `+${digits}`, digits };
}

export function buildWhatsAppDeepLink(phoneDigits: string, message = '', business = false): {
  webUrl: string;
  nativeUri: string;
  androidPackage: string;
} {
  const textParam = message ? `&text=${encodeURIComponent(message)}` : '';
  const webText = message ? `?text=${encodeURIComponent(message)}` : '';
  return {
    webUrl: phoneDigits ? `https://wa.me/${phoneDigits}${webText}` : 'https://wa.me/',
    nativeUri: phoneDigits ? `whatsapp://send?phone=${phoneDigits}${textParam}` : 'whatsapp://send',
    androidPackage: business ? 'com.whatsapp.w4b' : 'com.whatsapp',
  };
}

export function parseMobileOperatorIntent(prompt: string, userId?: string): MobileStructuredAction | null {
  const raw = String(prompt || '').trim();
  const lower = raw.toLowerCase();
  const id = newId('mact');

  // 1. SMS Draft / Composer (NEVER silently send SMS)
  if (/\b(sms|text\s+message)\b/i.test(lower) || /एसएमएस/.test(raw)) {
    const numMatch = raw.match(/(?:\+?91[\s-]?|0)?(\d[\d\s-]{8,13}\d)\b/);
    const phoneRes = numMatch ? validateAndFormatPhone(numMatch[1]) : { valid: false, e164: '', digits: '' };
    const body = raw
      .replace(/\b(send|prepare|draft|sms|text|message|to|ko|par|pe|bhej|likh|kar|karo)\b/gi, ' ')
      .replace(numMatch?.[0] || '', ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const smsUri = phoneRes.valid
      ? `sms:${phoneRes.e164}${body ? `?body=${encodeURIComponent(body)}` : ''}`
      : `sms:${body ? `?body=${encodeURIComponent(body)}` : ''}`;
    return {
      id,
      type: 'PREPARE_SMS',
      label: phoneRes.valid ? `Prepare SMS to ${phoneRes.e164}` : 'Prepare SMS Draft',
      requiredPermissions: phoneRes.valid ? [] : ['contacts'],
      requiresConfirmation: true,
      confirmationReason: 'Confirm before opening native SMS composer.',
      params: { phone: phoneRes.e164, body },
      deepLinkUrl: smsUri,
    };
  }

  // 2.5 Torch / Flashlight ON & OFF
  if (/\b(torch|flashlight|flash\s*light)\b/i.test(lower) || /टॉर्च|फ्लैश/.test(raw)) {
    const turnOff = /\b(off|band|close|stop|disable)\b/i.test(lower) || /बंद|ऑफ/.test(raw);
    return {
      id,
      type: 'SET_TORCH',
      label: turnOff ? 'Turn OFF Mobile Torch' : 'Turn ON Mobile Torch',
      requiredPermissions: ['camera'],
      requiresConfirmation: false,
      params: { enabled: !turnOff },
    };
  }

  // 2. Camera / Gallery
  if (/\b(open\s+camera|take\s+(?:a\s+)?photo|click\s+(?:a\s+)?photo|camera\s+kholo|photo\s+khich)\b/i.test(lower) || /कैमरा\s*खोलो|फोटो\s*खींच/.test(raw)) {
    return {
      id,
      type: 'OPEN_CAMERA',
      label: 'Launch Camera',
      requiredPermissions: ['camera'],
      requiresConfirmation: false,
      params: { mode: 'photo' },
    };
  }
  if (/\b(pick\s+image|select\s+image|open\s+gallery|gallery\s+kholo|photo\s+select)\b/i.test(lower) || /गैलरी\s*खोलो/.test(raw)) {
    return {
      id,
      type: 'PICK_IMAGE',
      label: 'Pick Image from Gallery',
      requiredPermissions: ['photos_media'],
      requiresConfirmation: false,
      params: { mode: 'gallery' },
    };
  }

  // 3. Location & Maps
  if (/\b(my\s+location|current\s+location|meri\s+location|kahan\s+hoon|where\s+am\s+i)\b/i.test(lower) || /मेरी\s*लोकेशन/.test(raw)) {
    return {
      id,
      type: 'GET_LOCATION',
      label: 'Get Current Location',
      requiredPermissions: ['location'],
      requiresConfirmation: false,
      params: {},
    };
  }
  if (/\b(open\s+maps|navigate\s+to|directions\s+to|nearby|google\s+maps|rasta\s+dikhao)\b/i.test(lower) || /मैप्स|रास्ता\s*दिखाओ|पास\s*में/.test(raw)) {
    const query = raw
      .replace(/\b(open|google|maps|navigate|to|directions|find|nearby|search|dikhao|rasta|kholo)\b/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim() || 'restaurants near me';
    return {
      id,
      type: 'OPEN_MAPS',
      label: `Open Maps: ${query}`,
      requiredPermissions: ['location'],
      requiresConfirmation: false,
      params: { query },
      deepLinkUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`,
    };
  }

  // 4. Timer / Alarm
  const timerMatch = lower.match(/\b(?:set\s+(?:a\s+)?)?timer\s+(?:for\s+)?(\d+)\s*(min|minute|minutes|sec|second|seconds|hr|hour|hours)\b/i);
  if (timerMatch) {
    const val = Number(timerMatch[1]);
    const unit = timerMatch[2].toLowerCase();
    const seconds = unit.startsWith('hr') || unit.startsWith('hour') ? val * 3600 : unit.startsWith('min') ? val * 60 : val;
    return {
      id,
      type: 'SET_TIMER',
      label: `Set Timer (${val} ${unit})`,
      requiredPermissions: ['notifications'],
      requiresConfirmation: false,
      params: { seconds, message: 'JARVIS Timer' },
    };
  }

  // 5. Calendar Event
  if (/\b(create\s+calendar|add\s+to\s+calendar|schedule\s+meeting|calendar\s+event)\b/i.test(lower)) {
    const title = raw.replace(/\b(create|add|to|calendar|event|schedule|meeting)\b/gi, ' ').replace(/\s+/g, ' ').trim() || 'JARVIS Event';
    return {
      id,
      type: 'CREATE_CALENDAR_EVENT',
      label: `Calendar Event: ${title}`,
      requiredPermissions: ['calendar'],
      requiresConfirmation: false,
      params: { title },
    };
  }

  // 6. Document Pick / Summarize
  if (/\b(summarize\s+document|read\s+document|pick\s+file|open\s+pdf|document\s+summary)\b/i.test(lower)) {
    return {
      id,
      type: 'SUMMARIZE_DOCUMENT',
      label: 'Pick & Summarize Document',
      requiredPermissions: ['files'],
      requiresConfirmation: false,
      params: {},
    };
  }

  void userId;
  return null;
}

export type StructuredActionStatus =
  | 'SUCCESS'
  | 'FAILED'
  | 'PERMISSION_REQUIRED'
  | 'CONFIRMATION_REQUIRED'
  | 'UNSUPPORTED'
  | 'APP_NOT_INSTALLED'
  | 'NETWORK_ERROR';

export async function draftMobileWhatsAppMessage(
  userId: string,
  opts: { recipientName?: string; topic: string; language?: 'hi' | 'en' | 'hinglish'; tone?: 'personal' | 'professional' | 'birthday' | 'translate' }
): Promise<string> {
  const langLabel = opts.language === 'hi' ? 'Hindi (Devanagari)' : opts.language === 'en' ? 'English' : 'natural Hinglish (Roman Hindi + English)';
  const toneLabel = opts.tone || 'personal';
  const res = await generateWithFallback(
    userId,
    [
      {
        role: 'system',
        content:
          `Draft a crisp, ready-to-send WhatsApp message in ${langLabel} (tone: ${toneLabel}). ` +
          'Return ONLY the message text with no quotes, explanations, or markdown.',
      },
      {
        role: 'user',
        content: `Recipient: ${opts.recipientName || 'Contact'}\nRequest/Text: ${opts.topic}`,
      },
    ],
    undefined,
    undefined,
    { onToken: () => {} }
  );
  return res.content.replace(/^["']|["']$/g, '').trim() || opts.topic;
}

export function recordMobileActionResult(
  userId: string,
  payload: {
    actionType: string;
    label: string;
    status: string;
    detail?: string;
    platform?: string;
  }
) {
  const db = getDb();
  const id = newId('mact');
  db.prepare(`
    INSERT INTO jarvis_mobile_actions (id, user_id, action_type, label, status, detail, platform)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    userId,
    payload.actionType,
    payload.label.slice(0, 180),
    payload.status.slice(0, 40),
    (payload.detail || '').slice(0, 600),
    payload.platform || 'web'
  );
  writeAudit('jarvis.mobile.action', {
    userId,
    resource: payload.actionType,
    details: { status: payload.status, label: payload.label, platform: payload.platform || 'web' },
  });
  return { id, ...payload };
}

export function listMobileActionHistory(userId: string, limit = 30) {
  return getDb()
    .prepare('SELECT * FROM jarvis_mobile_actions WHERE user_id = ? ORDER BY created_at DESC LIMIT ?')
    .all(userId, limit);
}

export function clearMobileActionHistory(userId: string) {
  getDb().prepare('DELETE FROM jarvis_mobile_actions WHERE user_id = ?').run(userId);
  writeAudit('jarvis.mobile.history_cleared', { userId });
}
