import type { Request, Response, NextFunction } from 'express';
import { getDb } from '../database/db.js';
import { hashToken } from '../utils/crypto.js';

export const SESSION_COOKIE = 'aura_session';

export interface AuthUser {
  id: string;
  email: string;
  display_name: string;
  phone?: string;
  role: 'user' | 'admin' | 'superadmin';
  plan: 'free' | 'pro' | 'enterprise';
  is_blocked: number;
  chat_enabled?: number;
  access?: Record<string, boolean>;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
      sessionId?: string;
    }
  }
}

export function attachSession(req: Request, _res: Response, next: NextFunction): void {
  const token = req.cookies?.[SESSION_COOKIE] || req.header('x-session-token') || '';
  if (!token) return next();

  const db = getDb();
  const row = db.prepare(`
    SELECT s.id AS session_id, s.expires_at, u.id, u.email, u.display_name, u.phone, u.role, u.plan, u.is_blocked, u.chat_enabled, u.access_json
    FROM user_sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ?
  `).get(hashToken(token)) as (AuthUser & { session_id: string; expires_at: string; access_json?: string }) | undefined;

  if (!row) return next();
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    db.prepare('DELETE FROM user_sessions WHERE id = ?').run(row.session_id);
    return next();
  }
  if (row.is_blocked) return next();

  let access: Record<string, boolean> = { jarvis: true, voice: true, whatsapp: true, mobile: true, coding: true, research: true };
  try {
    if (row.access_json) access = { ...access, ...JSON.parse(row.access_json) };
  } catch { /* keep defaults */ }

  req.sessionId = row.session_id;
  req.user = {
    id: row.id,
    email: row.email,
    display_name: row.display_name,
    phone: row.phone || '',
    role: row.role,
    plan: row.plan,
    is_blocked: row.is_blocked,
    chat_enabled: row.chat_enabled ?? 1,
    access,
  };
  next();
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  next();
}

export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  if (req.user.role !== 'admin' && req.user.role !== 'superadmin') {
    res.status(403).json({ error: 'Admin access required' });
    return;
  }
  next();
}
