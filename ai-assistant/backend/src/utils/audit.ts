import { getDb } from '../database/db.js';
import { newId } from './crypto.js';

export function writeAudit(
  action: string,
  options: { userId?: string | null; resource?: string; ip?: string; details?: Record<string, unknown> } = {}
): void {
  try {
    const db = getDb();
    db.prepare(`
      INSERT INTO audit_logs (id, user_id, action, resource, ip_address, details_json)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      newId('aud'),
      options.userId ?? null,
      action,
      options.resource ?? null,
      options.ip ?? null,
      JSON.stringify(options.details ?? {})
    );
  } catch {
    // Audit failure must never crash request handling
  }
}
