// Copie de secours d'un proche : ses enveloppes chiffrées dans un fichier, lisible hors ligne avec son code.
import { q } from '../db/index.js';
import { decrypt, decryptBytes } from '../lib/crypto.js';

const MAX_FILES = 8 * 1024 * 1024; // au-delà, les messageries refusent souvent la pièce jointe

export function bundle(user, contact, { all = false } = {}) {
  const rows = q.all(
    `SELECT e.*, r.payload_e, (SELECT COUNT(*) FROM recipients x WHERE x.envelope_id = e.id) total FROM envelopes e JOIN recipients r ON r.envelope_id = e.id
     WHERE r.contact_id = ? AND e.user_id = ?${all ? '' : ' AND e.released_at IS NOT NULL'} ORDER BY e.delay_hours, e.created_at`,
    contact.id, user.id
  );
  let room = MAX_FILES;
  return {
    format: 'icod/1', from: user.name, for: contact.name, contact: contact.id, made: new Date().toISOString(),
    envelopes: rows.map((e) => ({
      id: e.id, revision: e.revision, quorum: e.quorum, total: e.total,
      content: decrypt(e.content_e, `envelope/${e.id}`), payload: decrypt(e.payload_e, `recipient/${e.id}/${contact.id}`),
      files: q.all('SELECT id, size FROM files WHERE envelope_id = ? ORDER BY size', e.id).map((f) => {
        if (f.size > room) return { id: f.id, missing: true };
        room -= f.size;
        return { id: f.id, data: decryptBytes(q.one('SELECT data FROM files WHERE id = ?', f.id).data, `file/${f.id}`).toString('base64url') };
      }),
    })),
  };
}
export const bundleAttachment = (user, contact, options) => ({ name: 'enveloppe-icod.txt', type: 'text/plain', data: Buffer.from(JSON.stringify(bundle(user, contact, options))) });
