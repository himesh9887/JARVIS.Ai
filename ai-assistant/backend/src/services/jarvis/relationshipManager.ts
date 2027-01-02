import { getDb } from '../../database/db.js';
import { newId } from '../../utils/crypto.js';

export const STANDARD_RELATIONSHIPS = [
  'Father',
  'Mother',
  'Brother',
  'Sister',
  'Family',
  'Best Friend',
  'Friend',
  'Relative',
  'Teacher',
  'Student',
  'Client',
  'Business Partner',
  'Colleague',
  'Other',
] as const;

export interface JarvisContact {
  id: string;
  user_id: string;
  full_name: string;
  phone: string;
  wa_jid: string;
  relationship: string;
  relationship_details: string;
  profession_or_studies: string;
  preferences: string;
  important_dates_json: string;
  notes: string;
  is_deleted: number;
  created_at: string;
  updated_at: string;
}

export function logMemoryAudit(
  userId: string,
  entityType: string,
  entityId: string,
  action: string,
  details: Record<string, unknown> = {}
): void {
  try {
    getDb()
      .prepare(
        'INSERT INTO jarvis_memory_audit_logs (id, user_id, entity_type, entity_id, action, details_json) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run(newId('aud'), userId, entityType, entityId, action, JSON.stringify(details));
  } catch {
    // ignore audit failures
  }
}

export function normalizePhone(raw?: string): string {
  const digits = String(raw || '').replace(/[^\d]/g, '');
  if (!digits) return '';
  const trimmed = digits.length === 11 && digits.startsWith('0') ? digits.slice(1) : digits;
  return trimmed.length === 10 ? `91${trimmed}` : trimmed;
}

export function listContacts(userId: string, query = ''): JarvisContact[] {
  const db = getDb();
  const q = query.trim().toLowerCase();
  if (!q) {
    return db
      .prepare('SELECT * FROM jarvis_contacts WHERE user_id = ? AND is_deleted = 0 ORDER BY full_name ASC')
      .all(userId) as unknown as JarvisContact[];
  }
  const like = `%${q}%`;
  return db
    .prepare(
      `SELECT * FROM jarvis_contacts
       WHERE user_id = ? AND is_deleted = 0
         AND (LOWER(full_name) LIKE ? OR phone LIKE ? OR LOWER(relationship) LIKE ? OR LOWER(relationship_details) LIKE ? OR LOWER(notes) LIKE ?)
       ORDER BY full_name ASC`
    )
    .all(userId, like, like, like, like, like) as unknown as JarvisContact[];
}

export function getContactById(userId: string, id: string): JarvisContact | null {
  const row = getDb()
    .prepare('SELECT * FROM jarvis_contacts WHERE id = ? AND user_id = ? AND is_deleted = 0')
    .get(id, userId) as unknown as JarvisContact | undefined;
  return row || null;
}

export function findContactsByNameOrRelation(userId: string, query: string): JarvisContact[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const all = listContacts(userId);
  const exact = all.filter((c) => c.full_name.toLowerCase() === q || c.relationship.toLowerCase() === q);
  if (exact.length > 0) return exact;
  return all.filter(
    (c) =>
      c.full_name.toLowerCase().includes(q) ||
      c.relationship.toLowerCase().includes(q) ||
      c.relationship_details.toLowerCase().includes(q) ||
      (c.phone && c.phone.endsWith(q.replace(/[^\d]/g, '') || '___'))
  );
}

export function upsertContact(
  userId: string,
  input: {
    id?: string;
    fullName: string;
    phone?: string;
    waJid?: string;
    relationship?: string;
    relationshipDetails?: string;
    professionOrStudies?: string;
    preferences?: string;
    importantDates?: unknown[];
    notes?: string;
  }
): { contact: JarvisContact; created: boolean; duplicateMatches?: JarvisContact[] } {
  const db = getDb();
  const cleanName = input.fullName.trim();
  const normPhone = normalizePhone(input.phone);
  const waJid = (input.waJid || (normPhone ? `${normPhone}@s.whatsapp.net` : '')).trim();

  let existing: JarvisContact | null = null;
  if (input.id) {
    existing = getContactById(userId, input.id);
  } else if (normPhone) {
    existing =
      (db
        .prepare('SELECT * FROM jarvis_contacts WHERE user_id = ? AND phone = ? AND is_deleted = 0 LIMIT 1')
        .get(userId, normPhone) as unknown as JarvisContact | undefined) || null;
  }
  if (!existing && !input.id && !normPhone) {
    const byName = db
      .prepare('SELECT * FROM jarvis_contacts WHERE user_id = ? AND LOWER(full_name) = ? AND is_deleted = 0')
      .all(userId, cleanName.toLowerCase()) as unknown as JarvisContact[];
    if (byName.length === 1) {
      existing = byName[0];
    } else if (byName.length > 1 && !normPhone) {
      return { contact: byName[0], created: false, duplicateMatches: byName };
    }
  }

  if (existing) {
    const nextName = cleanName || existing.full_name;
    const nextPhone = normPhone || existing.phone;
    const nextJid = waJid || existing.wa_jid;
    const nextRel = input.relationship?.trim() || existing.relationship;
    const nextRelDet = input.relationshipDetails !== undefined ? input.relationshipDetails.trim() : existing.relationship_details;
    const nextProf = input.professionOrStudies !== undefined ? input.professionOrStudies.trim() : existing.profession_or_studies;
    const nextPref = input.preferences !== undefined ? input.preferences.trim() : existing.preferences;
    const nextDates = input.importantDates !== undefined ? JSON.stringify(input.importantDates) : existing.important_dates_json;
    const nextNotes = input.notes !== undefined ? input.notes.trim() : existing.notes;

    db.prepare(
      `UPDATE jarvis_contacts
       SET full_name = ?, phone = ?, wa_jid = ?, relationship = ?, relationship_details = ?,
           profession_or_studies = ?, preferences = ?, important_dates_json = ?, notes = ?, updated_at = datetime('now')
       WHERE id = ? AND user_id = ?`
    ).run(nextName, nextPhone, nextJid, nextRel, nextRelDet, nextProf, nextPref, nextDates, nextNotes, existing.id, userId);

    logMemoryAudit(userId, 'contact', existing.id, 'update', { fullName: nextName, relationship: nextRel });
    return { contact: getContactById(userId, existing.id)!, created: false };
  }

  const id = newId('cnt');
  db.prepare(
    `INSERT INTO jarvis_contacts (
      id, user_id, full_name, phone, wa_jid, relationship, relationship_details,
      profession_or_studies, preferences, important_dates_json, notes
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    userId,
    cleanName,
    normPhone,
    waJid,
    input.relationship?.trim() || 'Other',
    input.relationshipDetails?.trim() || '',
    input.professionOrStudies?.trim() || '',
    input.preferences?.trim() || '',
    JSON.stringify(input.importantDates || []),
    input.notes?.trim() || ''
  );

  logMemoryAudit(userId, 'contact', id, 'create', { fullName: cleanName, relationship: input.relationship || 'Other' });
  return { contact: getContactById(userId, id)!, created: true };
}

export function deleteContact(userId: string, id: string): boolean {
  const res = getDb()
    .prepare("UPDATE jarvis_contacts SET is_deleted = 1, updated_at = datetime('now') WHERE id = ? AND user_id = ?")
    .run(id, userId);
  if (Number(res.changes || 0) > 0) {
    logMemoryAudit(userId, 'contact', id, 'soft_delete');
    return true;
  }
  return false;
}

export function getRelationshipToneInstruction(relationship: string): string {
  const rel = relationship.trim().toLowerCase();
  if (rel.includes('father') || rel.includes('papa') || rel.includes('mother') || rel.includes('maa') || rel.includes('mom')) {
    return 'Respectful, warm, and caring family tone (use "aap" and "ji").';
  }
  if (rel.includes('best friend') || rel === 'friend') {
    return 'Casual, friendly, and natural tone (avoid stiff corporate language).';
  }
  if (rel.includes('teacher') || rel.includes('client') || rel.includes('business') || rel.includes('partner') || rel.includes('colleague')) {
    return 'Polite, clear, and professional tone.';
  }
  if (rel.includes('sister') || rel.includes('brother')) {
    return 'Warm and respectful sibling tone.';
  }
  return 'Polite, natural, and context-appropriate tone.';
}
