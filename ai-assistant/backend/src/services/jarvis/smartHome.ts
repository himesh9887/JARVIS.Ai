import { env } from '../../config/env.js';
import { getDb } from '../../database/db.js';
import { writeAudit } from '../../utils/audit.js';

export interface SmartDevice {
  id: string;
  user_id: string;
  name: string;
  device_type: 'light' | 'fan' | 'ac' | 'plug' | 'sensor' | 'appliance';
  room: string;
  provider: 'home_assistant' | 'webhook';
  entity_id: string;
  endpoint_url: string;
  authorized: number;
  state_json: string;
  last_synced_at: string | null;
  created_at: string;
}

export function isHomeAssistantConfigured(): boolean {
  return Boolean(env.homeAssistantUrl && env.homeAssistantToken);
}

function isAllowedDeviceWebhook(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    const h = u.hostname.toLowerCase();
    // Always block cloud metadata endpoints
    if (h === '169.254.169.254' || h === 'metadata.google.internal') return false;
    return true;
  } catch {
    return false;
  }
}

export interface SmartCommandResult {
  ok: boolean;
  configured: boolean;
  state?: Record<string, unknown>;
  error?: string;
}

function mapHomeAssistantDomain(type: SmartDevice['device_type']): string {
  switch (type) {
    case 'light': return 'light';
    case 'fan': return 'fan';
    case 'ac': return 'climate';
    case 'plug': return 'switch';
    case 'appliance': return 'switch';
    default: return 'sensor';
  }
}

export async function sendSmartDeviceCommand(
  userId: string,
  deviceId: string,
  command: 'turn_on' | 'turn_off' | 'toggle' | 'set_temperature' | 'set_brightness' | 'read_state',
  value?: number
): Promise<SmartCommandResult> {
  const db = getDb();
  const device = db.prepare('SELECT * FROM jarvis_smart_devices WHERE id = ? AND user_id = ?').get(deviceId, userId) as SmartDevice | undefined;
  if (!device) {
    return { ok: false, configured: false, error: 'Device not found.' };
  }
  if (!device.authorized) {
    writeAudit('jarvis.smart_home.denied', { userId, resource: deviceId, details: { command, reason: 'not_authorized' } });
    return { ok: false, configured: true, error: `Device "${device.name}" is not authorized for JARVIS control. Enable authorization first.` };
  }

  if (device.provider === 'home_assistant') {
    if (!isHomeAssistantConfigured()) {
      return {
        ok: false,
        configured: false,
        error: 'Home Assistant is not configured. Set HOME_ASSISTANT_URL and HOME_ASSISTANT_TOKEN in ai-assistant/backend/.env.',
      };
    }
    if (!device.entity_id) {
      return { ok: false, configured: true, error: 'Home Assistant entity_id is required on this device.' };
    }

    const base = env.homeAssistantUrl.replace(/\/+$/, '');
    const headers = {
      Authorization: `Bearer ${env.homeAssistantToken}`,
      'Content-Type': 'application/json',
    };

    try {
      if (command === 'read_state') {
        const resp = await fetch(`${base}/api/states/${encodeURIComponent(device.entity_id)}`, {
          headers,
          signal: AbortSignal.timeout(7000),
        });
        if (!resp.ok) throw new Error(`Home Assistant HTTP ${resp.status}`);
        const data = (await resp.json()) as any;
        const state = { power: data.state, attributes: data.attributes || {} };
        db.prepare("UPDATE jarvis_smart_devices SET state_json = ?, last_synced_at = datetime('now') WHERE id = ?")
          .run(JSON.stringify(state), deviceId);
        return { ok: true, configured: true, state };
      }

      const domain = mapHomeAssistantDomain(device.device_type);
      const service = command === 'set_temperature' ? 'set_temperature'
        : command === 'set_brightness' ? 'turn_on'
          : command;
      const body: Record<string, unknown> = { entity_id: device.entity_id };
      if (command === 'set_temperature' && value !== undefined) body.temperature = value;
      if (command === 'set_brightness' && value !== undefined) body.brightness_pct = Math.max(1, Math.min(100, value));

      const resp = await fetch(`${base}/api/services/${domain}/${service}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(7000),
      });
      if (!resp.ok) throw new Error(`Home Assistant HTTP ${resp.status}`);

      const newState = {
        power: command === 'turn_on' || command === 'set_brightness' ? 'on' : command === 'turn_off' ? 'off' : 'toggled',
        ...(value !== undefined ? { value } : {}),
        updatedAt: new Date().toISOString(),
      };
      db.prepare("UPDATE jarvis_smart_devices SET state_json = ?, last_synced_at = datetime('now') WHERE id = ?")
        .run(JSON.stringify(newState), deviceId);
      writeAudit('jarvis.smart_home.command', { userId, resource: deviceId, details: { name: device.name, command, value, provider: 'home_assistant' } });
      return { ok: true, configured: true, state: newState };
    } catch (err: any) {
      return { ok: false, configured: true, error: err?.message || 'Home Assistant request failed.' };
    }
  }

  // User-configured explicit HTTP webhook adapter
  if (!device.endpoint_url || !isAllowedDeviceWebhook(device.endpoint_url)) {
    return {
      ok: false,
      configured: false,
      error: 'A valid HTTP/HTTPS device webhook URL is required (and cannot target cloud metadata endpoints).',
    };
  }

  try {
    const resp = await fetch(device.endpoint_url, {
      method: command === 'read_state' ? 'GET' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: command === 'read_state' ? undefined : JSON.stringify({ entityId: device.entity_id || device.id, command, value }),
      signal: AbortSignal.timeout(6000),
    });
    if (!resp.ok) throw new Error(`Device webhook returned HTTP ${resp.status}`);
    const data = await resp.json().catch(() => ({}));
    const newState = typeof data === 'object' && data !== null && Object.keys(data).length > 0
      ? data as Record<string, unknown>
      : { power: command === 'turn_on' ? 'on' : command === 'turn_off' ? 'off' : 'updated', value };
    db.prepare("UPDATE jarvis_smart_devices SET state_json = ?, last_synced_at = datetime('now') WHERE id = ?")
      .run(JSON.stringify(newState), deviceId);
    writeAudit('jarvis.smart_home.command', { userId, resource: deviceId, details: { name: device.name, command, value, provider: 'webhook' } });
    return { ok: true, configured: true, state: newState };
  } catch (err: any) {
    return { ok: false, configured: true, error: err?.message || 'Device webhook unreachable.' };
  }
}
