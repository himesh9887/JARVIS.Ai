import { getDb } from '../../database/db.js';
import { newId } from '../../utils/crypto.js';
import { writeAudit } from '../../utils/audit.js';
import { generateWithFallback } from '../../providers/aiOrchestrator.js';
import { analyzeScreenImage } from './screenAnalyzer.js';

export type HubProvider = 'google' | 'linkedin' | 'facebook' | 'instagram';

interface ConnRow {
  id: string;
  user_id: string;
  provider: HubProvider;
  status: string;
  account_label: string;
  credentials_json: string;
  auto_reply: number;
  updated_at: string;
}

function getConn(userId: string, provider: HubProvider): { row: ConnRow | null; creds: Record<string, string> } {
  const row = getDb()
    .prepare('SELECT * FROM jarvis_connections WHERE user_id = ? AND provider = ?')
    .get(userId, provider) as ConnRow | undefined;
  if (!row) return { row: null, creds: {} };
  try {
    return { row, creds: JSON.parse(row.credentials_json || '{}') };
  } catch {
    return { row, creds: {} };
  }
}

function upsertConn(userId: string, provider: HubProvider, patch: { status?: string; accountLabel?: string; creds?: Record<string, string>; autoReply?: boolean }) {
  const db = getDb();
  const cur = getConn(userId, provider);
  const mergedCreds = { ...cur.creds, ...(patch.creds || {}) };
  const status = patch.status ?? cur.row?.status ?? 'disconnected';
  const label = patch.accountLabel ?? cur.row?.account_label ?? '';
  const autoReply = patch.autoReply !== undefined ? (patch.autoReply ? 1 : 0) : (cur.row?.auto_reply ?? 0);

  if (cur.row) {
    db.prepare(`
      UPDATE jarvis_connections
      SET status = ?, account_label = ?, credentials_json = ?, auto_reply = ?, updated_at = datetime('now')
      WHERE user_id = ? AND provider = ?
    `).run(status, label, JSON.stringify(mergedCreds), autoReply, userId, provider);
  } else {
    db.prepare(`
      INSERT INTO jarvis_connections (id, user_id, provider, status, account_label, credentials_json, auto_reply)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(newId('con'), userId, provider, status, label, JSON.stringify(mergedCreds), autoReply);
  }
}

export function listConnectionsStatus(userId: string) {
  const providers: HubProvider[] = ['google', 'linkedin', 'facebook', 'instagram'];
  return providers.map((p) => {
    const { row, creds } = getConn(userId, p);
    return {
      provider: p,
      status: row?.status || 'disconnected',
      accountLabel: row?.account_label || '',
      hasClientConfig: Boolean(creds.clientId && creds.clientSecret),
      hasAccessToken: Boolean(creds.accessToken),
      autoReply: Boolean(row?.auto_reply),
      updatedAt: row?.updated_at || null,
    };
  });
}

export async function saveConnectionCredentials(
  userId: string,
  provider: HubProvider,
  input: { clientId?: string; clientSecret?: string; accessToken?: string; refreshToken?: string; pageId?: string; autoReply?: boolean }
) {
  const clean: Record<string, string> = {};
  if (input.clientId !== undefined) clean.clientId = input.clientId.trim();
  if (input.clientSecret !== undefined) clean.clientSecret = input.clientSecret.trim();
  if (input.accessToken !== undefined) clean.accessToken = input.accessToken.trim();
  if (input.refreshToken !== undefined) clean.refreshToken = input.refreshToken.trim();
  if (input.pageId !== undefined) clean.pageId = input.pageId.trim();

  let status = 'configured';
  let accountLabel = '';

  // Live-verify token when provided so we never fake a connected state
  if (provider === 'google' && clean.accessToken) {
    const r = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
      headers: { Authorization: `Bearer ${clean.accessToken}` },
      signal: AbortSignal.timeout(6000),
    });
    if (!r.ok) throw new Error('Google access token is invalid or expired.');
    const info = (await r.json()) as any;
    accountLabel = info.email || info.name || 'Google Account';
    status = 'connected';
  } else if (provider === 'linkedin' && clean.accessToken) {
    const r = await fetch('https://api.linkedin.com/v2/userinfo', {
      headers: { Authorization: `Bearer ${clean.accessToken}` },
      signal: AbortSignal.timeout(6000),
    });
    if (!r.ok) throw new Error('LinkedIn access token is invalid or missing openid/profile scope.');
    const info = (await r.json()) as any;
    clean.personSub = String(info.sub || '');
    accountLabel = info.name || info.email || 'LinkedIn Profile';
    status = 'connected';
  } else if (provider === 'facebook' && clean.accessToken) {
    const target = clean.pageId || 'me';
    const r = await fetch(`https://graph.facebook.com/v20.0/${encodeURIComponent(target)}?fields=id,name&access_token=${encodeURIComponent(clean.accessToken)}`, {
      signal: AbortSignal.timeout(6000),
    });
    if (!r.ok) throw new Error('Facebook access token or Page ID is invalid.');
    const info = (await r.json()) as any;
    if (info.id && !clean.pageId) clean.pageId = String(info.id);
    accountLabel = info.name || `Page ${clean.pageId}`;
    status = 'connected';
  } else if (provider === 'instagram' && clean.accessToken) {
    const target = clean.pageId || 'me';
    const r = await fetch(`https://graph.facebook.com/v20.0/${encodeURIComponent(target)}?fields=id,username,name&access_token=${encodeURIComponent(clean.accessToken)}`, {
      signal: AbortSignal.timeout(6000),
    });
    if (!r.ok) throw new Error('Instagram access token or IG/Page ID is invalid.');
    const info = (await r.json()) as any;
    if (info.id && !clean.pageId) clean.pageId = String(info.id);
    accountLabel = info.username ? `@${info.username}` : (info.name || `IG ${clean.pageId}`);
    status = 'connected';
  } else if (clean.clientId && clean.clientSecret) {
    status = 'oauth_ready';
  }

  upsertConn(userId, provider, { status, accountLabel, creds: clean, autoReply: input.autoReply });
  writeAudit('jarvis.hub.connection_updated', { userId, resource: provider, details: { status, accountLabel } });
  return listConnectionsStatus(userId).find((c) => c.provider === provider);
}

export function disconnectHubProvider(userId: string, provider: HubProvider) {
  getDb().prepare('DELETE FROM jarvis_connections WHERE user_id = ? AND provider = ?').run(userId, provider);
  writeAudit('jarvis.hub.disconnected', { userId, resource: provider });
}

export function buildOAuthStartUrl(userId: string, provider: 'google' | 'linkedin', redirectUri: string): string {
  const { creds } = getConn(userId, provider);
  if (!creds.clientId || !creds.clientSecret) {
    throw new Error(`Save ${provider} Client ID and Client Secret first.`);
  }
  const state = Buffer.from(JSON.stringify({ userId, provider })).toString('base64url');
  if (provider === 'google') {
    const scopes = [
      'openid',
      'email',
      'profile',
      'https://www.googleapis.com/auth/gmail.readonly',
      'https://www.googleapis.com/auth/gmail.send',
      'https://www.googleapis.com/auth/calendar',
    ].join(' ');
    const params = new URLSearchParams({
      client_id: creds.clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: scopes,
      access_type: 'offline',
      prompt: 'consent',
      state,
    });
    return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
  }
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: creds.clientId,
    redirect_uri: redirectUri,
    scope: 'openid profile email w_member_social',
    state,
  });
  return `https://www.linkedin.com/oauth/v2/authorization?${params.toString()}`;
}

export async function completeOAuthCallback(provider: 'google' | 'linkedin', code: string, stateStr: string, redirectUri: string) {
  const parsed = JSON.parse(Buffer.from(stateStr, 'base64url').toString('utf8')) as { userId: string; provider: HubProvider };
  const { creds } = getConn(parsed.userId, provider);
  if (!creds.clientId || !creds.clientSecret) throw new Error('OAuth client credentials missing.');

  if (provider === 'google') {
    const tokRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: creds.clientId,
        client_secret: creds.clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }),
    });
    const tok = (await tokRes.json()) as any;
    if (!tokRes.ok || !tok.access_token) throw new Error(tok.error_description || 'Google token exchange failed.');
    await saveConnectionCredentials(parsed.userId, 'google', {
      accessToken: tok.access_token,
      refreshToken: tok.refresh_token || creds.refreshToken,
    });
    return;
  }

  const tokRes = await fetch('https://www.linkedin.com/oauth/v2/accessToken', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
    }),
  });
  const tok = (await tokRes.json()) as any;
  if (!tokRes.ok || !tok.access_token) throw new Error(tok.error_description || 'LinkedIn token exchange failed.');
  await saveConnectionCredentials(parsed.userId, 'linkedin', { accessToken: tok.access_token });
}

async function getValidGoogleToken(userId: string): Promise<string> {
  const { row, creds } = getConn(userId, 'google');
  if (!row || row.status !== 'connected' || !creds.accessToken) {
    throw new Error('Google (Gmail & Calendar) is not connected yet. Connect it in the Connections tab.');
  }
  // Attempt refresh if refreshToken & clientId/Secret are present
  if (creds.refreshToken && creds.clientId && creds.clientSecret) {
    try {
      const r = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: creds.clientId,
          client_secret: creds.clientSecret,
          refresh_token: creds.refreshToken,
          grant_type: 'refresh_token',
        }),
        signal: AbortSignal.timeout(5000),
      });
      const d = (await r.json()) as any;
      if (r.ok && d.access_token) {
        upsertConn(userId, 'google', { creds: { accessToken: d.access_token } });
        return d.access_token;
      }
    } catch { /* fall back to existing accessToken */ }
  }
  return creds.accessToken;
}

function detectMessageLanguage(text: string): 'en' | 'hi' | 'hinglish' {
  if (/[\u0900-\u097F]/.test(text)) return 'hi';
  if (/\b(kya|hai|hain|hoon|hu|bhai|aap|kaise|kaisa|karo|kr|batao|kal|aaj|nhi|nahi|haan)\b/i.test(text)) return 'hinglish';
  return 'en';
}

async function draftLanguageMatchedReply(
  userId: string,
  platform: string,
  senderName: string,
  subject: string,
  incomingText: string
): Promise<{ lang: 'en' | 'hi' | 'hinglish'; reply: string }> {
  const lang = detectMessageLanguage(`${subject} ${incomingText}`);
  const langRule =
    lang === 'en'
      ? 'The incoming message is in ENGLISH. Reply STRICTLY in clear, polite, professional ENGLISH only.'
      : lang === 'hi'
        ? 'The incoming message is in Hindi (Devanagari). Reply naturally in polite Hindi.'
        : 'The incoming message is in Hinglish. Reply naturally in polite Hinglish matching their tone.';

  try {
    const db = getDb();
    const user = db.prepare('SELECT display_name FROM users WHERE id = ?').get(userId) as { display_name?: string } | undefined;
    const res = await generateWithFallback(
      userId,
      [
        {
          role: 'system',
          content:
            `You are drafting a ${platform} reply on behalf of ${user?.display_name || 'the user'} via J.A.R.V.I.S.\n` +
            `${langRule}\n` +
            'Match formality (Sir/Ma\'am/respectful if formal, friendly if casual). Keep it concise and ready to send without extra quotes.',
        },
        {
          role: 'user',
          content: `From: ${senderName}\n${subject ? `Subject: ${subject}\n` : ''}Message:\n"${incomingText}"\n\nWrite the reply:`,
        },
      ],
      undefined,
      undefined,
      { onToken: () => {} }
    );
    return { lang, reply: res.content.replace(/^["']|["']$/g, '').trim() };
  } catch {
    return {
      lang,
      reply: lang === 'en' ? 'Thank you for your message! I will get back to you shortly.' : 'Message mil gaya hai, main thodi der me reply karta hoon.',
    };
  }
}

export async function syncSocialInbox(userId: string) {
  const db = getDb();
  let synced = 0;

  // 1. Sync unread Gmail messages if Google connected
  const googleConn = getConn(userId, 'google');
  if (googleConn.row?.status === 'connected') {
    const token = await getValidGoogleToken(userId);
    const listRes = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages?q=is:unread&maxResults=8', {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(8000),
    });
    if (listRes.ok) {
      const listJson = (await listRes.json()) as { messages?: Array<{ id: string; threadId: string }> };
      for (const m of listJson.messages || []) {
        const exists = db.prepare("SELECT id FROM jarvis_social_inbox WHERE user_id = ? AND platform = 'gmail' AND external_id = ?").get(userId, m.id);
        if (exists) continue;
        const msgRes = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${m.id}?format=full`, {
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(6000),
        });
        if (!msgRes.ok) continue;
        const detail = (await msgRes.json()) as any;
        const headers: Array<{ name: string; value: string }> = detail?.payload?.headers || [];
        const fromRaw = headers.find((h) => h.name.toLowerCase() === 'from')?.value || 'Sender';
        const subject = headers.find((h) => h.name.toLowerCase() === 'subject')?.value || '(No subject)';
        const emailMatch = fromRaw.match(/<([^>]+)>/);
        const senderHandle = emailMatch ? emailMatch[1] : fromRaw;
        const senderName = fromRaw.replace(/<[^>]+>/g, '').replace(/"/g, '').trim() || senderHandle;
        const snippet = String(detail.snippet || '').trim();
        if (!snippet) continue;

        const drafted = await draftLanguageMatchedReply(userId, 'Email', senderName, subject, snippet);
        db.prepare(`
          INSERT INTO jarvis_social_inbox (id, user_id, platform, external_id, thread_id, sender_name, sender_handle, subject, incoming_text, detected_language, suggested_reply, status)
          VALUES (?, ?, 'gmail', ?, ?, ?, ?, ?, ?, ?, ?, 'pending_approval')
        `).run(newId('soc'), userId, m.id, m.threadId || '', senderName, senderHandle, subject, snippet, drafted.lang, drafted.reply);
        synced++;
      }
    }
  }

  // 2. Sync Facebook Page Conversations if Facebook connected
  const fbConn = getConn(userId, 'facebook');
  if (fbConn.row?.status === 'connected' && fbConn.creds.accessToken && fbConn.creds.pageId) {
    const url = `https://graph.facebook.com/v20.0/${encodeURIComponent(fbConn.creds.pageId)}/conversations?fields=id,updated_time,messages.limit(1){id,from,message}&limit=6&access_token=${encodeURIComponent(fbConn.creds.accessToken)}`;
    const fbRes = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (fbRes.ok) {
      const fbJson = (await fbRes.json()) as any;
      for (const conv of fbJson.data || []) {
        const latest = conv?.messages?.data?.[0];
        if (!latest?.id || !latest?.message) continue;
        if (String(latest?.from?.id || '') === fbConn.creds.pageId) continue;
        const exists = db.prepare("SELECT id FROM jarvis_social_inbox WHERE user_id = ? AND platform = 'facebook' AND external_id = ?").get(userId, latest.id);
        if (exists) continue;
        const senderName = String(latest?.from?.name || 'Facebook User');
        const senderHandle = String(latest?.from?.id || '');
        const drafted = await draftLanguageMatchedReply(userId, 'Facebook', senderName, '', latest.message);
        db.prepare(`
          INSERT INTO jarvis_social_inbox (id, user_id, platform, external_id, thread_id, sender_name, sender_handle, subject, incoming_text, detected_language, suggested_reply, status)
          VALUES (?, ?, 'facebook', ?, ?, ?, ?, '', ?, ?, ?, 'pending_approval')
        `).run(newId('soc'), userId, latest.id, conv.id, senderName, senderHandle, latest.message, drafted.lang, drafted.reply);
        synced++;
      }
    }
  }

  // 3. Sync Instagram DM Conversations if Instagram connected (with optional Auto-Reply!)
  const igConn = getConn(userId, 'instagram');
  if (igConn.row?.status === 'connected' && igConn.creds.accessToken && igConn.creds.pageId) {
    const igUrl = `https://graph.facebook.com/v20.0/${encodeURIComponent(igConn.creds.pageId)}/conversations?platform=instagram&fields=id,updated_time,messages.limit(1){id,from,message}&limit=6&access_token=${encodeURIComponent(igConn.creds.accessToken)}`;
    const igRes = await fetch(igUrl, { signal: AbortSignal.timeout(8000) });
    if (igRes.ok) {
      const igJson = (await igRes.json()) as any;
      for (const conv of igJson.data || []) {
        const latest = conv?.messages?.data?.[0];
        if (!latest?.id || !latest?.message) continue;
        if (String(latest?.from?.id || '') === igConn.creds.pageId) continue;
        const exists = db.prepare("SELECT id FROM jarvis_social_inbox WHERE user_id = ? AND platform = 'instagram' AND external_id = ?").get(userId, latest.id);
        if (exists) continue;
        const senderName = String(latest?.from?.username || latest?.from?.name || 'Instagram User');
        const senderHandle = String(latest?.from?.id || '');
        const drafted = await draftLanguageMatchedReply(userId, 'Instagram', senderName, '', latest.message);
        let status = 'pending_approval';
        let finalReply = '';
        let errorMsg = '';

        if (igConn.row.auto_reply === 1 && senderHandle) {
          try {
            const sendRes = await fetch(`https://graph.facebook.com/v20.0/${encodeURIComponent(igConn.creds.pageId)}/messages?access_token=${encodeURIComponent(igConn.creds.accessToken)}`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ recipient: { id: senderHandle }, message: { text: drafted.reply } }),
              signal: AbortSignal.timeout(8000),
            });
            if (sendRes.ok) {
              status = 'sent';
              finalReply = drafted.reply;
            } else {
              const errD = (await sendRes.json().catch(() => ({}))) as any;
              errorMsg = errD?.error?.message || 'Instagram auto-reply failed.';
            }
          } catch (e: any) {
            errorMsg = e?.message || 'Instagram auto-reply error.';
          }
        }

        db.prepare(`
          INSERT INTO jarvis_social_inbox (id, user_id, platform, external_id, thread_id, sender_name, sender_handle, subject, incoming_text, detected_language, suggested_reply, final_reply, status, error)
          VALUES (?, ?, 'instagram', ?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?)
        `).run(newId('soc'), userId, latest.id, conv.id, senderName, senderHandle, latest.message, drafted.lang, drafted.reply, finalReply, status, errorMsg);
        synced++;
      }
    }
  }

  return { synced, inbox: listSocialInbox(userId) };
}

export function listSocialInbox(userId: string) {
  return getDb().prepare('SELECT * FROM jarvis_social_inbox WHERE user_id = ? ORDER BY created_at DESC LIMIT 40').all(userId);
}

export async function sendGmailEmail(userId: string, opts: { to: string; subject: string; body: string; threadId?: string }) {
  const token = await getValidGoogleToken(userId);
  const rawLines = [
    `To: ${opts.to}`,
    `Subject: ${opts.subject}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'MIME-Version: 1.0',
    '',
    opts.body,
  ];
  const raw = Buffer.from(rawLines.join('\r\n'), 'utf8').toString('base64url');
  const payload: any = { raw };
  if (opts.threadId) payload.threadId = opts.threadId;

  const r = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(10000),
  });
  const data = (await r.json()) as any;
  if (!r.ok) throw new Error(data?.error?.message || 'Gmail send failed.');
  writeAudit('jarvis.hub.email_sent', { userId, resource: opts.to, details: { subject: opts.subject } });
  return { ok: true, id: data.id };
}

export async function draftEmailWithAI(userId: string, to: string, topic: string, language: string) {
  const res = await generateWithFallback(
    userId,
    [
      {
        role: 'system',
        content:
          `Write a clean, ready-to-send email in ${language === 'hi' ? 'Hindi' : 'professional English'} as JSON ONLY: ` +
          '{"subject":"...","body":"..."}. No markdown code fences.',
      },
      { role: 'user', content: `Recipient: ${to || 'Recipient'}\nTopic/Request: ${topic}` },
    ],
    undefined,
    undefined,
    { onToken: () => {} }
  );
  try {
    const cleaned = res.content.replace(/```json|```/g, '').trim();
    const parsed = JSON.parse(cleaned);
    return { subject: String(parsed.subject || topic.slice(0, 60)), body: String(parsed.body || res.content) };
  } catch {
    return { subject: topic.slice(0, 60), body: res.content };
  }
}

export async function approveSocialInboxItem(userId: string, id: string, customReply?: string) {
  const db = getDb();
  const row = db.prepare('SELECT * FROM jarvis_social_inbox WHERE id = ? AND user_id = ?').get(id, userId) as any;
  if (!row) throw new Error('Inbox item not found.');
  const replyText = (customReply ?? row.suggested_reply ?? '').trim();
  if (!replyText) throw new Error('Reply cannot be empty.');

  if (row.platform === 'gmail') {
    const subj = row.subject?.toLowerCase().startsWith('re:') ? row.subject : `Re: ${row.subject || 'Message'}`;
    await sendGmailEmail(userId, { to: row.sender_handle, subject: subj, body: replyText, threadId: row.thread_id || undefined });
  } else if (row.platform === 'facebook') {
    const fb = getConn(userId, 'facebook');
    if (fb.row?.status !== 'connected' || !fb.creds.accessToken || !fb.creds.pageId) {
      throw new Error('Facebook is not connected.');
    }
    const r = await fetch(`https://graph.facebook.com/v20.0/${encodeURIComponent(fb.creds.pageId)}/messages?access_token=${encodeURIComponent(fb.creds.accessToken)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ recipient: { id: row.sender_handle }, message: { text: replyText } }),
      signal: AbortSignal.timeout(8000),
    });
    const d = (await r.json()) as any;
    if (!r.ok) throw new Error(d?.error?.message || 'Facebook reply failed.');
  } else if (row.platform === 'instagram') {
    const ig = getConn(userId, 'instagram');
    if (ig.row?.status !== 'connected' || !ig.creds.accessToken || !ig.creds.pageId) {
      throw new Error('Instagram is not connected.');
    }
    const r = await fetch(`https://graph.facebook.com/v20.0/${encodeURIComponent(ig.creds.pageId)}/messages?access_token=${encodeURIComponent(ig.creds.accessToken)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ recipient: { id: row.sender_handle }, message: { text: replyText } }),
      signal: AbortSignal.timeout(8000),
    });
    const d = (await r.json()) as any;
    if (!r.ok) throw new Error(d?.error?.message || 'Instagram reply failed.');
  }

  db.prepare("UPDATE jarvis_social_inbox SET final_reply = ?, status = 'sent', error = '', replied_at = datetime('now') WHERE id = ?").run(replyText, id);
  return db.prepare('SELECT * FROM jarvis_social_inbox WHERE id = ?').get(id);
}

export function skipSocialInboxItem(userId: string, id: string) {
  const db = getDb();
  const r = db.prepare("UPDATE jarvis_social_inbox SET status = 'skipped', replied_at = datetime('now') WHERE id = ? AND user_id = ?").run(id, userId);
  if (r.changes === 0) throw new Error('Inbox item not found.');
  return db.prepare('SELECT * FROM jarvis_social_inbox WHERE id = ?').get(id);
}

export async function listCalendarEvents(userId: string) {
  const token = await getValidGoogleToken(userId);
  const now = new Date().toISOString();
  const r = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/primary/events?timeMin=${encodeURIComponent(now)}&maxResults=10&singleEvents=true&orderBy=startTime`,
    { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000) }
  );
  const data = (await r.json()) as any;
  if (!r.ok) throw new Error(data?.error?.message || 'Failed to load calendar events.');
  return data.items || [];
}

export async function createCalendarEvent(userId: string, ev: { summary: string; startIso: string; endIso: string; description?: string }) {
  const token = await getValidGoogleToken(userId);
  const r = await fetch('https://www.googleapis.com/calendar/v3/calendars/primary/events', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      summary: ev.summary,
      description: ev.description || '',
      start: { dateTime: ev.startIso },
      end: { dateTime: ev.endIso },
    }),
    signal: AbortSignal.timeout(8000),
  });
  const data = (await r.json()) as any;
  if (!r.ok) throw new Error(data?.error?.message || 'Failed to create calendar event.');
  writeAudit('jarvis.hub.calendar_created', { userId, details: { summary: ev.summary } });
  return data;
}

export async function analyzeCertificateForLinkedIn(userId: string, imageDataUrl: string, userNotes = '') {
  const vision = await analyzeScreenImage(
    userId,
    imageDataUrl,
    'Analyze this certificate or achievement image carefully. Extract: recipient name, course/achievement title, issuing organization, date, and key skills. ' +
      `User notes: "${userNotes}". ` +
      'Then write an inspiring, professional LinkedIn post in English with: 1) Title, 2) Engaging Description (2-3 short paragraphs), and 3) 6-8 relevant Hashtags. ' +
      'Return ONLY valid JSON: {"title":"...","description":"...","hashtags":["#..."]}.',
    'en'
  );
  if (!vision.success || !vision.analysis) {
    throw new Error(vision.analysis || vision.error || 'Could not analyze certificate image.');
  }
  const analysisText = vision.analysis;
  try {
    const cleaned = analysisText.replace(/```json|```/g, '').trim();
    const parsed = JSON.parse(cleaned);
    const hashtags = Array.isArray(parsed.hashtags) ? parsed.hashtags.map((h: any) => String(h).trim()).filter(Boolean) : ['#Achievement', '#Learning'];
    return {
      title: String(parsed.title || 'New Achievement Unlocked!'),
      description: String(parsed.description || analysisText),
      hashtags,
      postText: `${parsed.title || ''}\n\n${parsed.description || ''}\n\n${hashtags.join(' ')}`.trim(),
    };
  } catch {
    return {
      title: 'New Achievement Unlocked!',
      description: analysisText,
      hashtags: ['#Achievement', '#Learning', '#CareerGrowth'],
      postText: `${analysisText}\n\n#Achievement #Learning #CareerGrowth`,
    };
  }
}

export async function publishLinkedInPost(userId: string, postText: string, imageDataUrl?: string) {
  const { row, creds } = getConn(userId, 'linkedin');
  if (!row || row.status !== 'connected' || !creds.accessToken || !creds.personSub) {
    throw new Error('LinkedIn is not connected yet. Connect LinkedIn in the Connections tab first.');
  }
  const authorUrn = `urn:li:person:${creds.personSub}`;
  let assetUrn: string | null = null;

  if (imageDataUrl && imageDataUrl.startsWith('data:image/')) {
    const regRes = await fetch('https://api.linkedin.com/v2/assets?action=registerUpload', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${creds.accessToken}`,
        'Content-Type': 'application/json',
        'X-Restli-Protocol-Version': '2.0.0',
      },
      body: JSON.stringify({
        registerUploadRequest: {
          recipes: ['urn:li:digitalmediaRecipe:feedshare-image'],
          owner: authorUrn,
          serviceRelationships: [{ relationshipType: 'OWNER', identifier: 'urn:li:userGeneratedContent' }],
        },
      }),
      signal: AbortSignal.timeout(10000),
    });
    const regData = (await regRes.json()) as any;
    const uploadUrl = regData?.value?.uploadMechanism?.['com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest']?.uploadUrl;
    assetUrn = regData?.value?.asset || null;
    if (!regRes.ok || !uploadUrl || !assetUrn) {
      throw new Error(regData?.message || 'Failed to register LinkedIn image upload.');
    }
    const base64 = imageDataUrl.split(',')[1] || '';
    const bin = Buffer.from(base64, 'base64');
    const upRes = await fetch(uploadUrl, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${creds.accessToken}`, 'Content-Type': 'application/octet-stream' },
      body: bin,
      signal: AbortSignal.timeout(15000),
    });
    if (!upRes.ok) throw new Error('Failed to upload certificate image bytes to LinkedIn.');
  }

  const shareContent: any = {
    shareCommentary: { text: postText },
    shareMediaCategory: assetUrn ? 'IMAGE' : 'NONE',
  };
  if (assetUrn) {
    shareContent.media = [{ status: 'READY', media: assetUrn }];
  }

  const postRes = await fetch('https://api.linkedin.com/v2/ugcPosts', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${creds.accessToken}`,
      'Content-Type': 'application/json',
      'X-Restli-Protocol-Version': '2.0.0',
    },
    body: JSON.stringify({
      author: authorUrn,
      lifecycleState: 'PUBLISHED',
      specificContent: { 'com.linkedin.ugc.ShareContent': shareContent },
      visibility: { 'com.linkedin.ugc.MemberNetworkVisibility': 'PUBLIC' },
    }),
    signal: AbortSignal.timeout(10000),
  });
  const postData = (await postRes.json()) as any;
  if (!postRes.ok) throw new Error(postData?.message || 'LinkedIn post publish failed.');
  writeAudit('jarvis.hub.linkedin_posted', { userId, resource: postData.id || '', details: { hasImage: Boolean(assetUrn) } });
  return { ok: true, postId: postData.id || 'published' };
}

export async function publishFacebookPost(userId: string, message: string) {
  const { row, creds } = getConn(userId, 'facebook');
  if (!row || row.status !== 'connected' || !creds.accessToken || !creds.pageId) {
    throw new Error('Facebook Page is not connected yet.');
  }
  const r = await fetch(`https://graph.facebook.com/v20.0/${encodeURIComponent(creds.pageId)}/feed?access_token=${encodeURIComponent(creds.accessToken)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message }),
    signal: AbortSignal.timeout(10000),
  });
  const data = (await r.json()) as any;
  if (!r.ok) throw new Error(data?.error?.message || 'Facebook post failed.');
  writeAudit('jarvis.hub.facebook_posted', { userId, resource: data.id || '' });
  return { ok: true, postId: data.id };
}
