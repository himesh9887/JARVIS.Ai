import { getDb } from '../../database/db.js';
import { newId } from '../../utils/crypto.js';
import { writeAudit } from '../../utils/audit.js';

export interface RegisteredDevice {
  id: string;
  user_id: string;
  device_name: string;
  platform: string;
  capabilities_json: string;
  last_seen_at: string;
  created_at: string;
}

export function registerUserDevice(
  userId: string,
  deviceName: string,
  platform: string,
  capabilities: string[] = []
) {
  const db = getDb();
  const cleanName = deviceName.trim().slice(0, 80) || 'Device';
  const cleanPlatform = platform.trim().slice(0, 30) || 'web';
  const existing = db
    .prepare('SELECT id FROM jarvis_devices WHERE user_id = ? AND device_name = ? AND platform = ?')
    .get(userId, cleanName, cleanPlatform) as { id: string } | undefined;

  const id = existing?.id || newId('dev');
  if (existing) {
    db.prepare("UPDATE jarvis_devices SET capabilities_json = ?, last_seen_at = datetime('now') WHERE id = ?")
      .run(JSON.stringify(capabilities), id);
  } else {
    db.prepare(`
      INSERT INTO jarvis_devices (id, user_id, device_name, platform, capabilities_json)
      VALUES (?, ?, ?, ?, ?)
    `).run(id, userId, cleanName, cleanPlatform, JSON.stringify(capabilities));
  }
  writeAudit('jarvis.device.registered', { userId, resource: id, details: { deviceName: cleanName, platform: cleanPlatform } });
  return db.prepare('SELECT * FROM jarvis_devices WHERE id = ?').get(id) as unknown as RegisteredDevice;
}

export function listUserDevices(userId: string): RegisteredDevice[] {
  return getDb()
    .prepare('SELECT * FROM jarvis_devices WHERE user_id = ? ORDER BY last_seen_at DESC LIMIT 20')
    .all(userId) as unknown as RegisteredDevice[];
}

export function createDeviceHandoffTask(
  userId: string,
  targetPlatform: 'desktop' | 'mobile',
  prompt: string
) {
  const db = getDb();
  const id = newId('hnd');
  db.prepare(`
    INSERT INTO jarvis_mobile_actions (id, user_id, action_type, label, status, detail, platform)
    VALUES (?, ?, 'DEVICE_HANDOFF', ?, 'pending', ?, ?)
  `).run(id, userId, `Handoff to ${targetPlatform}`, prompt.slice(0, 500), targetPlatform);
  writeAudit('jarvis.device.handoff', { userId, resource: id, details: { targetPlatform } });
  return { id, targetPlatform, prompt, status: 'pending' };
}

export interface DeviceLocationRecord {
  user_id: string;
  device_id: string;
  device_name: string;
  lat: number;
  lng: number;
  accuracy: number;
  battery_pct: number;
  charging: number;
  updated_at: string;
}

export function upsertDeviceLocation(
  userId: string,
  payload: {
    deviceId: string;
    deviceName?: string;
    lat: number;
    lng: number;
    accuracy?: number;
    batteryPct?: number;
    charging?: boolean;
  }
) {
  const db = getDb();
  const deviceId = String(payload.deviceId || 'primary-phone').trim().slice(0, 80);
  const deviceName = String(payload.deviceName || 'Mobile Phone').trim().slice(0, 80);
  db.prepare(`
    INSERT INTO jarvis_device_locations (user_id, device_id, device_name, lat, lng, accuracy, battery_pct, charging, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(user_id, device_id) DO UPDATE SET
      device_name = excluded.device_name,
      lat = excluded.lat,
      lng = excluded.lng,
      accuracy = excluded.accuracy,
      battery_pct = excluded.battery_pct,
      charging = excluded.charging,
      updated_at = datetime('now')
  `).run(
    userId,
    deviceId,
    deviceName,
    payload.lat,
    payload.lng,
    Number(payload.accuracy || 0),
    Number.isFinite(Number(payload.batteryPct)) ? Math.round(Number(payload.batteryPct)) : -1,
    payload.charging ? 1 : 0
  );
  return db
    .prepare('SELECT * FROM jarvis_device_locations WHERE user_id = ? AND device_id = ?')
    .get(userId, deviceId) as unknown as DeviceLocationRecord;
}

export function listDeviceLocations(userId: string): DeviceLocationRecord[] {
  return getDb()
    .prepare('SELECT * FROM jarvis_device_locations WHERE user_id = ? ORDER BY updated_at DESC LIMIT 10')
    .all(userId) as unknown as DeviceLocationRecord[];
}

export function getLostMode(userId: string): boolean {
  const row = getDb()
    .prepare('SELECT lost_mode FROM jarvis_settings WHERE user_id = ?')
    .get(userId) as { lost_mode?: number } | undefined;
  return Boolean(row?.lost_mode);
}

export function setLostMode(userId: string, enabled: boolean): boolean {
  getDb().prepare(`
    INSERT INTO jarvis_settings (user_id, lost_mode, updated_at)
    VALUES (?, ?, datetime('now'))
    ON CONFLICT(user_id) DO UPDATE SET lost_mode = excluded.lost_mode, updated_at = datetime('now')
  `).run(userId, enabled ? 1 : 0);
  writeAudit('jarvis.device.lost_mode', { userId, details: { enabled } });
  return enabled;
}
