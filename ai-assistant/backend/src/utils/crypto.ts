import crypto from 'node:crypto';

export function newId(prefix = ''): string {
  const raw = crypto.randomUUID();
  return prefix ? `${prefix}_${raw}` : raw;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function getSigningSecret(): string {
  return process.env.SESSION_SECRET || process.env.JWT_SECRET || 'jarvis-aura-persistent-secret-2026-v1';
}

export function signPayload(payload: Record<string, unknown>): string {
  const data = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getSigningSecret()).update(data).digest('base64url');
  return `${data}.${sig}`;
}

export function verifySignedPayload<T = Record<string, unknown>>(signed: string): T | null {
  try {
    const parts = String(signed || '').split('.');
    if (parts.length !== 2) return null;
    const [data, sig] = parts;
    const expected = crypto.createHmac('sha256', getSigningSecret()).update(data).digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    return JSON.parse(Buffer.from(data, 'base64url').toString('utf8')) as T;
  } catch {
    return null;
  }
}

export interface PersistentUserPayload {
  id: string;
  email: string;
  display_name: string;
  phone: string;
  role: 'user' | 'admin' | 'superadmin';
  plan: 'free' | 'pro' | 'enterprise';
  password_hash: string;
  exp?: number;
}

export function buildSelfContainedSessionToken(user: PersistentUserPayload, expiresAtMs: number): string {
  return `jrvs1.${signPayload({ ...user, exp: expiresAtMs, jti: crypto.randomBytes(8).toString('hex') })}`;
}

export function verifySelfContainedSessionToken(token: string): PersistentUserPayload | null {
  if (!token || !token.startsWith('jrvs1.')) return null;
  const payload = verifySignedPayload<PersistentUserPayload>(token.slice(6));
  if (!payload?.id || !payload?.email || !payload?.password_hash) return null;
  if (payload.exp && payload.exp <= Date.now()) return null;
  return payload;
}

export function buildAccountRestoreToken(user: PersistentUserPayload): string {
  return `jrva1.${signPayload(user as unknown as Record<string, unknown>)}`;
}

export function verifyAccountRestoreToken(token: string): PersistentUserPayload | null {
  if (!token || !token.startsWith('jrva1.')) return null;
  const payload = verifySignedPayload<PersistentUserPayload>(token.slice(6));
  if (!payload?.id || !payload?.email || !payload?.password_hash) return null;
  return payload;
}
