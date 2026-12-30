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
