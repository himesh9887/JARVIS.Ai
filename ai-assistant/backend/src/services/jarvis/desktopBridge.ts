import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { env } from '../../config/env.js';
import { getDb } from '../../database/db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LOCAL_TOKEN_FILE = path.resolve(__dirname, '../../../../desktop-agent/.agent-token');

export interface DesktopPermissions {
  openApps: boolean;
  fileRead: boolean;
  fileWrite: boolean;
  screenCapture: boolean;
  windowManagement: boolean;
  openUrls: boolean;
  devTasks: boolean;
  autoSendWhatsApp?: boolean;
}

export const DEFAULT_DESKTOP_PERMISSIONS: DesktopPermissions = {
  openApps: false,
  fileRead: false,
  fileWrite: false,
  screenCapture: false,
  windowManagement: false,
  openUrls: false,
  devTasks: false,
  autoSendWhatsApp: false,
};

function isLoopbackUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    const h = u.hostname.toLowerCase();
    return h === '127.0.0.1' || h === 'localhost' || h === '::1';
  } catch {
    return false;
  }
}

function resolveAgentUrl(userId?: string): string {
  if (userId) {
    const row = getDb().prepare('SELECT agent_url FROM jarvis_settings WHERE user_id = ?').get(userId) as { agent_url?: string } | undefined;
    if (row?.agent_url && isLoopbackUrl(row.agent_url)) return row.agent_url.replace(/\/+$/, '');
  }
  const fallback = env.jarvisAgentUrl || 'http://127.0.0.1:4717';
  return isLoopbackUrl(fallback) ? fallback.replace(/\/+$/, '') : 'http://127.0.0.1:4717';
}

function resolveAgentToken(): string {
  if (env.jarvisAgentToken && env.jarvisAgentToken.trim()) return env.jarvisAgentToken.trim();
  try {
    if (fs.existsSync(LOCAL_TOKEN_FILE)) {
      return fs.readFileSync(LOCAL_TOKEN_FILE, 'utf-8').trim();
    }
  } catch {
    // ignore missing local token file
  }
  return '';
}

export function getUserDesktopPermissions(userId: string): DesktopPermissions {
  const row = getDb().prepare('SELECT desktop_permissions_json FROM jarvis_settings WHERE user_id = ?').get(userId) as { desktop_permissions_json?: string } | undefined;
  try {
    return { ...DEFAULT_DESKTOP_PERMISSIONS, ...(row?.desktop_permissions_json ? JSON.parse(row.desktop_permissions_json) : {}) };
  } catch {
    return { ...DEFAULT_DESKTOP_PERMISSIONS };
  }
}

export interface BridgeResult<T = any> {
  ok: boolean;
  connected: boolean;
  status: number;
  data?: T;
  error?: string;
}

export async function callDesktopAgent<T = any>(
  userId: string,
  route: string,
  options: {
    method?: 'GET' | 'POST';
    body?: unknown;
    permissionKey?: keyof DesktopPermissions;
    userConsentHeader?: boolean;
    timeoutMs?: number;
  } = {}
): Promise<BridgeResult<T>> {
  const baseUrl = resolveAgentUrl(userId);
  if (!isLoopbackUrl(baseUrl)) {
    return { ok: false, connected: false, status: 403, error: 'Desktop agent URL must be loopback (127.0.0.1 / localhost).' };
  }

  // Enforce backend-side user permission check in addition to agent-side enforcement
  if (options.permissionKey) {
    const perms = getUserDesktopPermissions(userId);
    if (!perms[options.permissionKey]) {
      return {
        ok: false,
        connected: false,
        status: 403,
        error: `Permission '${options.permissionKey}' is disabled in JARVIS Security settings. Enable it explicitly before running this action.`,
      };
    }
  }

  const token = resolveAgentToken();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (options.userConsentHeader) headers['x-user-consent'] = 'true';

  try {
    const resp = await fetch(`${baseUrl}${route}`, {
      method: options.method || 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: AbortSignal.timeout(options.timeoutMs ?? 8000),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      return {
        ok: false,
        connected: true,
        status: resp.status,
        error: (data as any)?.error || `Desktop agent returned HTTP ${resp.status}`,
      };
    }
    return { ok: true, connected: true, status: resp.status, data: data as T };
  } catch (err: any) {
    const msg = err?.name === 'TimeoutError'
      ? 'Local Desktop Agent timed out.'
      : 'Local Desktop Agent is not running. Start it with: cd ai-assistant/desktop-agent && npm start';
    return { ok: false, connected: false, status: 503, error: msg };
  }
}

export async function getDesktopAgentStatus(userId: string) {
  const tokenConfigured = Boolean(resolveAgentToken());
  const url = resolveAgentUrl(userId);
  const perms = getUserDesktopPermissions(userId);
  const res = await callDesktopAgent(userId, '/status', { timeoutMs: 2500 });
  return {
    agentUrl: url,
    tokenConfigured,
    connected: res.connected && res.ok,
    statusMessage: res.ok ? 'Connected' : (res.error || 'Offline'),
    backendPermissions: perms,
    agentInfo: res.ok ? res.data : null,
  };
}
