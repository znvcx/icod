// Logique métier du coffre côté serveur : proches, enveloppes, pièces jointes (toujours chiffrés côté navigateur).
import { q, tx } from '../db/index.js';
import { encrypt, encryptBytes, randomToken, sha256, verifier } from '../lib/crypto.js';
import { HttpError, needUuid, needEmail, needBlob, needInt, needSecret, oneLine } from '../lib/util.js';
import { getSetting } from './settings.js';
import { inviteContact, protocolOf } from './protocol.js';
import { bundle } from './bundle.js';

const count = (sql, id) => q.one(sql, id).n;

export function contactOf(userId, rawId) {
  const k = q.one('SELECT * FROM contacts WHERE id = ? AND user_id = ?', needUuid(rawId), userId);
  if (!k) throw new HttpError(404, 'Ce proche est introuvable.');
  return k;
}

export function envelopeOf(userId, rawId) {
  const e = q.one('SELECT * FROM envelopes WHERE id = ? AND user_id = ?', needUuid(rawId), userId);
  if (!e) throw new HttpError(404, 'Cette enveloppe est introuvable.');
  return e;
}

function assertNotReleased(userId) {
  if (protocolOf(userId).status === 'released') throw new HttpError(409, 'Les enveloppes ne se modifient plus après le déclenchement. Donne d’abord signe de vie.');
}

function contactFields(b) {
  const f = { name: oneLine(b.name, 60), email: b.email ? needEmail(b.email) : '', phone: oneLine(b.phone, 30) };
  if (!f.name) throw new HttpError(400, 'Indique le nom de ce proche.');
  if (f.phone && !/^\+[0-9 ]{8,}$/.test(f.phone)) throw new HttpError(400, 'Écris le numéro au format international, par exemple +41 79 123 45 67.');
  if (!f.email && !f.phone) throw new HttpError(400, 'Indique au moins une adresse e-mail ou un numéro.');
  return f;
}

export function createContact(userId, b) {
  assertNotReleased(userId);
  if (count('SELECT COUNT(*) n FROM contacts WHERE user_id = ?', userId) >= getSetting('maxContacts')) throw new HttpError(409, 'Tu as atteint le nombre maximal de proches.');
  const id = needUuid(b.id);
  if (q.one('SELECT 1 FROM contacts WHERE id = ?', id)) throw new HttpError(409, 'Ce proche existe déjà.');
  const f = contactFields(b);
  const token = randomToken(24);
  q.run(
    'INSERT INTO contacts (id, user_id, name, email, phone, guardian, notify, sealed_e, lock_e, proof_hash, token_hash, token_e, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    id, userId, f.name, f.email, f.phone, b.guardian === true, b.notify !== false, encrypt(needBlob(b.sealed), `contact/${id}`), encrypt(needBlob(b.lock), `contact/${id}`), verifier(needSecret(b.proof), `proof/${id}`), sha256(token), encrypt(token, `contact/${id}`), Date.now()
  );
}

export function updateContact(userId, rawId, b) {
  const k = contactOf(userId, rawId);
  const f = contactFields(b);
  q.run('UPDATE contacts SET name = ?, email = ?, phone = ?, guardian = ?, notify = ? WHERE id = ?', f.name, f.email, f.phone, b.guardian === true, b.notify !== false, k.id);
}

/** Enregistre une version complète d'une enveloppe (à appeler dans une transaction). */
export function saveEnvelope(userId, id, b) {
  const old = q.one('SELECT * FROM envelopes WHERE id = ?', id);
  if (old && old.user_id !== userId) throw new HttpError(404, 'Cette enveloppe est introuvable.');
  if (!old && count('SELECT COUNT(*) n FROM envelopes WHERE user_id = ?', userId) >= getSetting('maxEnvelopes')) throw new HttpError(409, 'Tu as atteint le nombre maximal d’enveloppes.');
  if (b.revision !== (old?.revision ?? 0) + 1) throw new HttpError(409, 'Cette enveloppe a été modifiée ailleurs. Recharge la page avant de recommencer.');
  const recipients = Array.isArray(b.recipients) ? b.recipients : [];
  if (new Set(recipients.map((r) => r?.contact)).size !== recipients.length) throw new HttpError(400, 'Un destinataire figure deux fois.');
  const quorum = needInt(b.quorum, 1, Math.max(1, recipients.length), 'Nombre de proches nécessaires');
  const files = (Array.isArray(b.files) ? b.files : []).map(needUuid);
  const now = Date.now();
  const values = [b.revision, encrypt(needBlob(b.content, 400_000), `envelope/${id}`), encrypt(needBlob(b.ownerKey), `envelope/${id}`), needInt(b.delayHours, 0, 24 * 3660, 'Délai en heures'), quorum, now];
  if (old) q.run('UPDATE envelopes SET revision = ?, content_e = ?, owner_key_e = ?, delay_hours = ?, quorum = ?, updated_at = ? WHERE id = ?', ...values, id);
  else q.run('INSERT INTO envelopes (revision, content_e, owner_key_e, delay_hours, quorum, updated_at, id, user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', ...values, id, userId, now);
  q.run('DELETE FROM recipients WHERE envelope_id = ?', id);
  for (const r of recipients) {
    if (!q.one('SELECT 1 FROM contacts WHERE id = ? AND user_id = ?', needUuid(r?.contact), userId)) throw new HttpError(400, 'Destinataire inconnu.');
    q.run('INSERT INTO recipients (envelope_id, contact_id, payload_e) VALUES (?, ?, ?)', id, r.contact, encrypt(needBlob(r.payload), `recipient/${id}/${r.contact}`));
  }
  // Les fichiers cités rejoignent l'enveloppe, les autres disparaissent.
  for (const f of q.all('SELECT id FROM files WHERE envelope_id = ?', id)) if (!files.includes(f.id)) q.run('DELETE FROM files WHERE id = ?', f.id);
  for (const f of files) if (!q.run('UPDATE files SET envelope_id = ? WHERE id = ? AND user_id = ? AND (envelope_id IS NULL OR envelope_id = ?)', id, f, userId, id).changes) throw new HttpError(400, 'Une pièce jointe est introuvable. Ajoute-la de nouveau.');
}

/** Rechiffre d'un bloc les enveloppes d'un proche : toutes, ou rien. */
function resealAll(userId, k, envelopes) {
  const list = Array.isArray(envelopes) ? envelopes : [];
  const mine = q.all('SELECT envelope_id id FROM recipients WHERE contact_id = ?', k.id).map((r) => r.id).sort();
  if (list.length !== mine.length || list.map((e) => e?.id).sort().join() !== mine.join()) throw new HttpError(409, 'Les enveloppes de ce proche ont changé entre-temps. Recharge la page avant de recommencer.');
  for (const e of list) saveEnvelope(userId, needUuid(e.id), e);
}

/** Nouveau code et nouveau lien : la carte précédente ne vaut plus rien. Les enveloppes suivent dans la même transaction. */
export function renewContactCode(userId, rawId, b) {
  assertNotReleased(userId);
  const k = contactOf(userId, rawId);
  const token = randomToken(24);
  tx(() => {
    resealAll(userId, k, b.envelopes);
    q.run('UPDATE contacts SET sealed_e = ?, lock_e = ?, proof_hash = ?, token_hash = ?, token_e = ?, tested_at = NULL WHERE id = ?', encrypt(needBlob(b.sealed), `contact/${k.id}`), encrypt(needBlob(b.lock), `contact/${k.id}`), verifier(needSecret(b.proof), `proof/${k.id}`), sha256(token), encrypt(token, `contact/${k.id}`), k.id);
  });
}

export function deleteContact(userId, rawId, envelopes) {
  assertNotReleased(userId);
  const k = contactOf(userId, rawId);
  tx(() => {
    resealAll(userId, k, envelopes);
    if (q.one('SELECT 1 FROM recipients WHERE contact_id = ?', k.id)) throw new HttpError(409, 'Retire d’abord ce proche de ses enveloppes.');
    q.run('DELETE FROM contacts WHERE id = ?', k.id);
  });
}

export async function sendContactInvite(user, rawId) {
  const k = contactOf(user.id, rawId);
  await inviteContact(user, k);
  q.run('UPDATE contacts SET invited_at = ? WHERE id = ?', Date.now(), k.id);
}

export function contactBundle(user, rawId) {
  return bundle(user, contactOf(user.id, rawId), { all: true });
}

export function putEnvelope(userId, rawId, b) {
  assertNotReleased(userId);
  tx(() => saveEnvelope(userId, needUuid(rawId), b));
}

export function deleteEnvelope(userId, rawId) {
  assertNotReleased(userId);
  q.run('DELETE FROM envelopes WHERE id = ?', envelopeOf(userId, rawId).id);
}

export function storeFile(userId, rawId, data) {
  const id = needUuid(rawId);
  if (!Buffer.isBuffer(data) || data.length < 28) throw new HttpError(400, 'Fichier vide.');
  if (q.one('SELECT 1 FROM files WHERE id = ?', id)) throw new HttpError(409, 'Ce fichier existe déjà.');
  if (count('SELECT COALESCE(SUM(size), 0) n FROM files WHERE user_id = ?', userId) + data.length > getSetting('maxStorageMb') * 1048576) throw new HttpError(413, 'Ton espace est plein. Retire une pièce jointe.');
  q.run('INSERT INTO files (id, user_id, size, data, created_at) VALUES (?, ?, ?, ?, ?)', id, userId, data.length, encryptBytes(data, `file/${id}`), Date.now());
}

export function fileOf(userId, rawId) {
  const f = q.one('SELECT * FROM files WHERE id = ? AND user_id = ?', needUuid(rawId), userId);
  if (!f) throw new HttpError(404, 'Pièce jointe introuvable.');
  return f;
}
