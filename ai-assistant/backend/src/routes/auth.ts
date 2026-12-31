import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../database/db.js';
import { env } from '../config/env.js';
import {
  buildAccountRestoreToken,
  buildSelfContainedSessionToken,
  generateSessionToken,
  hashPassword,
  hashToken,
  newId,
  verifyAccountRestoreToken,
  verifyPassword,
} from '../utils/crypto.js';
import { SESSION_COOKIE, requireAuth } from '../middleware/auth.js';
import { writeAudit } from '../utils/audit.js';

export const authRouter = Router();

const registerSchema = z.object({
  email: z.string().email().max(160),
  password: z.string().min(8).max(128),
  displayName: z.string().min(1).max(80),
  phone: z.string().max(30).optional(),
});

const loginSchema = z.object({
  email: z.string().min(1).max(160),
  password: z.string().min(1),
  accountRestoreToken: z.string().optional(),
});

function issueSession(userId: string, req: any, res: any): { rawToken: string; accountRestoreToken?: string } {
  const db = getDb();
  const uRow = db.prepare('SELECT id, email, password_hash, display_name, phone, role, plan FROM users WHERE id = ?').get(userId) as any;
  const expiresAtMs = Date.now() + env.sessionTtlHours * 3600 * 1000;
  const expiresAt = new Date(expiresAtMs).toISOString();
  const rawToken = uRow
    ? buildSelfContainedSessionToken(
        {
          id: uRow.id,
          email: uRow.email,
          display_name: uRow.display_name,
          phone: uRow.phone || '',
          role: uRow.role,
          plan: uRow.plan,
          password_hash: uRow.password_hash,
        },
        expiresAtMs
      )
    : generateSessionToken();
  const accountRestoreToken = uRow
    ? buildAccountRestoreToken({
        id: uRow.id,
        email: uRow.email,
        display_name: uRow.display_name,
        phone: uRow.phone || '',
        role: uRow.role,
        plan: uRow.plan,
        password_hash: uRow.password_hash,
      })
    : undefined;

  db.prepare(`
    INSERT INTO user_sessions (id, user_id, token_hash, ip_address, user_agent, expires_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(newId('ses'), userId, hashToken(rawToken), req.ip || null, (req.headers['user-agent'] || '').slice(0, 200), expiresAt);

  res.cookie(SESSION_COOKIE, rawToken, {
    httpOnly: true,
    sameSite: env.cookieSecure ? 'none' : 'lax',
    secure: env.cookieSecure,
    expires: new Date(expiresAt),
    path: '/',
  });
  return { rawToken, accountRestoreToken };
}

authRouter.post('/register', (req, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });
    return;
  }
  const email = parsed.data.email.trim().toLowerCase();
  const db = getDb();
  const exists = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (exists) {
    res.status(409).json({ error: 'An account with this email already exists' });
    return;
  }

  // First registered user becomes superadmin automatically for frictionless setup
  const countRow = db.prepare('SELECT COUNT(*) AS cnt FROM users').get() as { cnt: number };
  const role = countRow.cnt === 0 ? 'superadmin' : 'user';
  const userId = newId('usr');
  const cleanName = parsed.data.displayName.trim();
  const cleanPhone = (parsed.data.phone || '').trim();

  db.prepare('INSERT INTO users (id, email, password_hash, display_name, phone, role, plan) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(userId, email, hashPassword(parsed.data.password), cleanName, cleanPhone, role, role === 'superadmin' ? 'enterprise' : 'free');
  db.prepare('INSERT INTO user_profiles (user_id) VALUES (?)').run(userId);
  db.prepare('INSERT INTO subscriptions (id, user_id, plan, status) VALUES (?, ?, ?, ?)').run(newId('sub'), userId, role === 'superadmin' ? 'enterprise' : 'free', 'active');
  // Auto-seed user's own identity into their isolated memory
  db.prepare('INSERT INTO user_memory (id, user_id, content, category) VALUES (?, ?, ?, ?)').run(newId('mem'), userId, `User Name: ${cleanName}`, 'profile');
  if (cleanPhone) {
    db.prepare('INSERT INTO user_memory (id, user_id, content, category) VALUES (?, ?, ?, ?)').run(newId('mem'), userId, `User Contact Number: ${cleanPhone}`, 'profile');
  }
  if (role === 'superadmin') {
    db.prepare('INSERT INTO admin_users (user_id) VALUES (?)').run(userId);
  }

  const { rawToken: sessionToken, accountRestoreToken } = issueSession(userId, req, res);
  writeAudit('auth.register', { userId, ip: req.ip, details: { role } });
  res.status(201).json({
    sessionToken,
    accountRestoreToken,
    user: { id: userId, email, display_name: cleanName, phone: cleanPhone, role, plan: role === 'superadmin' ? 'enterprise' : 'free' },
  });
});

authRouter.post('/login', (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Email and password are required' });
    return;
  }
  const identifier = parsed.data.email.trim().toLowerCase();
  const db = getDb();
  let user = (
    db.prepare('SELECT id, email, password_hash, display_name, phone, role, plan, is_blocked FROM users WHERE LOWER(email) = ?').get(identifier) ||
    db.prepare('SELECT id, email, password_hash, display_name, phone, role, plan, is_blocked FROM users WHERE LOWER(display_name) = ? LIMIT 1').get(identifier)
  ) as any;

  // Restore user from signed accountRestoreToken if server storage restarted (e.g. Render ephemeral disk)
  if (!user && parsed.data.accountRestoreToken) {
    const p = verifyAccountRestoreToken(parsed.data.accountRestoreToken);
    if (p && (p.email.toLowerCase() === identifier || p.display_name.toLowerCase() === identifier)) {
      try {
        db.prepare('INSERT OR IGNORE INTO users (id, email, password_hash, display_name, phone, role, plan) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(p.id, p.email.toLowerCase(), p.password_hash, p.display_name, p.phone || '', p.role || 'user', p.plan || 'free');
        db.prepare('INSERT OR IGNORE INTO user_profiles (user_id) VALUES (?)').run(p.id);
        db.prepare('INSERT OR IGNORE INTO subscriptions (id, user_id, plan, status) VALUES (?, ?, ?, ?)').run(newId('sub'), p.id, p.plan || 'free', 'active');
        user = db.prepare('SELECT id, email, password_hash, display_name, phone, role, plan, is_blocked FROM users WHERE id = ?').get(p.id) as any;
      } catch { /* ignore */ }
    }
  }

  if (!user || !verifyPassword(parsed.data.password, user.password_hash)) {
    writeAudit('auth.login_failed', { ip: req.ip, details: { identifier } });
    res.status(401).json({ error: 'Invalid email/name or password' });
    return;
  }
  if (user.is_blocked) {
    res.status(403).json({ error: 'Account is suspended. Contact administrator.' });
    return;
  }
  const { rawToken: sessionToken, accountRestoreToken } = issueSession(user.id, req, res);
  writeAudit('auth.login', { userId: user.id, ip: req.ip });
  res.json({
    sessionToken,
    accountRestoreToken,
    user: { id: user.id, email: user.email, display_name: user.display_name, phone: user.phone || '', role: user.role, plan: user.plan },
  });
});

// Dedicated Super Admin Portal login (separate credentials from normal user accounts)
authRouter.post('/superadmin-login', (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Super Admin email and password are required' });
    return;
  }
  const emailInput = parsed.data.email.trim().toLowerCase();
  const pwInput = parsed.data.password;
  const db = getDb();

  // 1. Check dedicated SUPERADMIN_EMAIL / SUPERADMIN_PASSWORD from env if configured
  if (env.superadminPassword && emailInput === env.superadminEmail && pwInput === env.superadminPassword) {
    let sa = db.prepare('SELECT id, email, display_name, phone, role, plan, is_blocked FROM users WHERE LOWER(email) = ?').get(env.superadminEmail) as any;
    if (!sa) {
      const id = newId('usr');
      db.prepare('INSERT INTO users (id, email, password_hash, display_name, phone, role, plan) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(id, env.superadminEmail, hashPassword(env.superadminPassword), 'Super Admin', '', 'superadmin', 'enterprise');
      db.prepare('INSERT INTO user_profiles (user_id) VALUES (?)').run(id);
      db.prepare('INSERT OR IGNORE INTO admin_users (user_id) VALUES (?)').run(id);
      sa = db.prepare('SELECT id, email, display_name, phone, role, plan, is_blocked FROM users WHERE id = ?').get(id);
    }
    const { rawToken: sessionToken } = issueSession(sa.id, req, res);
    writeAudit('auth.superadmin_login', { userId: sa.id, ip: req.ip });
    res.json({ sessionToken, user: sa });
    return;
  }

  // 2. Otherwise allow existing superadmin DB account ONLY
  const user = db.prepare("SELECT id, email, password_hash, display_name, phone, role, plan, is_blocked FROM users WHERE LOWER(email) = ? AND role = 'superadmin'").get(emailInput) as any;
  if (!user || !verifyPassword(pwInput, user.password_hash)) {
    writeAudit('auth.superadmin_login_failed', { ip: req.ip, details: { emailInput } });
    res.status(401).json({ error: 'Invalid Super Admin email or password' });
    return;
  }
  const sessionToken = issueSession(user.id, req, res);
  writeAudit('auth.superadmin_login', { userId: user.id, ip: req.ip });
  res.json({
    sessionToken,
    user: { id: user.id, email: user.email, display_name: user.display_name, phone: user.phone || '', role: user.role, plan: user.plan },
  });
});

authRouter.post('/logout', (req, res) => {
  if (req.sessionId) {
    getDb().prepare('DELETE FROM user_sessions WHERE id = ?').run(req.sessionId);
    writeAudit('auth.logout', { userId: req.user?.id, ip: req.ip });
  }
  res.clearCookie(SESSION_COOKIE, {
    path: '/',
    sameSite: env.cookieSecure ? 'none' : 'lax',
    secure: env.cookieSecure,
  });
  res.json({ ok: true });
});

authRouter.get('/me', requireAuth, (req, res) => {
  const db = getDb();
  const profile = db.prepare('SELECT * FROM user_profiles WHERE user_id = ?').get(req.user!.id) || {};
  const uRow = db.prepare('SELECT id, email, password_hash, display_name, phone, role, plan FROM users WHERE id = ?').get(req.user!.id) as any;
  const accountRestoreToken = uRow
    ? buildAccountRestoreToken({
        id: uRow.id,
        email: uRow.email,
        display_name: uRow.display_name,
        phone: uRow.phone || '',
        role: uRow.role,
        plan: uRow.plan,
        password_hash: uRow.password_hash,
      })
    : undefined;
  res.json({ user: req.user, profile, accountRestoreToken });
});

authRouter.patch('/profile', requireAuth, (req, res) => {
  const schema = z.object({
    display_name: z.string().min(1).max(80).optional(),
    preferred_language: z.string().max(20).optional(),
    bio: z.string().max(600).optional(),
    theme: z.enum(['dark', 'light']).optional(),
    voice_enabled: z.boolean().optional(),
    voice_auto_play: z.boolean().optional(),
    voice_name: z.string().max(120).optional(),
    default_personality: z.string().max(40).optional(),
    memory_consent: z.boolean().optional(),
    custom_instructions: z.string().max(1500).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid profile update' });
    return;
  }
  const db = getDb();
  const d = parsed.data;
  if (d.display_name) {
    db.prepare("UPDATE users SET display_name = ?, updated_at = datetime('now') WHERE id = ?").run(d.display_name, req.user!.id);
  }
  const fields: Array<[string, unknown]> = [];
  if (d.preferred_language !== undefined) fields.push(['preferred_language', d.preferred_language]);
  if (d.bio !== undefined) fields.push(['bio', d.bio]);
  if (d.theme !== undefined) fields.push(['theme', d.theme]);
  if (d.voice_enabled !== undefined) fields.push(['voice_enabled', d.voice_enabled ? 1 : 0]);
  if (d.voice_auto_play !== undefined) fields.push(['voice_auto_play', d.voice_auto_play ? 1 : 0]);
  if (d.voice_name !== undefined) fields.push(['voice_name', d.voice_name]);
  if (d.default_personality !== undefined) fields.push(['default_personality', d.default_personality]);
  if (d.memory_consent !== undefined) fields.push(['memory_consent', d.memory_consent ? 1 : 0]);
  if (d.custom_instructions !== undefined) fields.push(['custom_instructions', d.custom_instructions]);

  if (fields.length > 0) {
    const sets = fields.map(([k]) => `${k} = ?`).join(', ');
    db.prepare(`UPDATE user_profiles SET ${sets}, updated_at = datetime('now') WHERE user_id = ?`)
      .run(...fields.map(([, v]) => v as any), req.user!.id);
  }
  const profile = db.prepare('SELECT * FROM user_profiles WHERE user_id = ?').get(req.user!.id);
  const user = db.prepare('SELECT id, email, display_name, role, plan FROM users WHERE id = ?').get(req.user!.id);
  res.json({ user, profile });
});

authRouter.post('/change-password', requireAuth, (req, res) => {
  const schema = z.object({
    current_password: z.string().min(1),
    new_password: z.string().min(8).max(128),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Current password and a new password (min 8 chars) are required.' });
    return;
  }
  const db = getDb();
  const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user!.id) as { password_hash: string } | undefined;
  if (!row || !verifyPassword(parsed.data.current_password, row.password_hash)) {
    res.status(401).json({ error: 'Current password is incorrect.' });
    return;
  }
  db.prepare("UPDATE users SET password_hash = ?, updated_at = datetime('now') WHERE id = ?")
    .run(hashPassword(parsed.data.new_password), req.user!.id);
  writeAudit('auth.password_changed', { userId: req.user!.id, ip: req.ip });
  res.json({ ok: true });
});
