// Proches, enveloppes, pièces jointes. Les contenus arrivent déjà chiffrés ; le serveur en contrôle la forme et le propriétaire.
import express, { Router } from 'express';
import { q, tx } from '../db/index.js';
import { encrypt, encryptBytes, decryptBytes, randomToken, sha256, verifier } from '../lib/crypto.js';
import { HttpError, needUuid, needEmail, needBlob, needInt, needSecret, oneLine } from '../lib/util.js';
import { getSetting } from '../services/settings.js';
import { inviteContact, protocolOf } from '../services/protocol.js';
import { bundle } from '../services/bundle.js';
import { rateLimit } from '../lib/auth.js';

export const router = Router();
const count = (sql, id) => q.one(sql, id).n;
const contactOf = (req) => {
  const k = q.one('SELECT * FROM contacts WHERE id = ? AND user_id = ?', needUuid(req.params.id), req.user.id);
  if (!k) throw new HttpError(404, 'Ce proche est introuvable.');
  return k;
};
const envelopeOf = (req) => {
  const e = q.one('SELECT * FROM envelopes WHERE id = ? AND user_id = ?', needUuid(req.params.id), req.user.id);
  if (!e) throw new HttpError(404, 'Cette enveloppe est introuvable.');
  return e;
};
function notReleased(req) {
  if (protocolOf(req.user.id).status === 'released') throw new HttpError(409, 'Les enveloppes ne se modifient plus après le déclenchement. Donne d’abord signe de vie.');
}

function contactFields(b) {
  const f = { name: oneLine(b.name, 60), email: b.email ? needEmail(b.email) : '', phone: oneLine(b.phone, 30) };
  if (!f.name) throw new HttpError(400, 'Indique le nom de ce proche.');
  if (f.phone && !/^\+[0-9 ]{8,}$/.test(f.phone)) throw new HttpError(400, 'Écris le numéro au format international, par exemple +41 79 123 45 67.');
  if (!f.email && !f.phone) throw new HttpError(400, 'Indique au moins une adresse e-mail ou un numéro.');
  return f;
}
router.post('/contacts', (req, res) => {
  notReleased(req);
  if (count('SELECT COUNT(*) n FROM contacts WHERE user_id = ?', req.user.id) >= getSetting('maxContacts')) throw new HttpError(409, 'Tu as atteint le nombre maximal de proches.');
  const b = req.body;
  const id = needUuid(b.id);
  if (q.one('SELECT 1 FROM contacts WHERE id = ?', id)) throw new HttpError(409, 'Ce proche existe déjà.');
  const f = contactFields(b);
  const token = randomToken(24);
  q.run(
    'INSERT INTO contacts (id, user_id, name, email, phone, guardian, notify, sealed_e, lock_e, proof_hash, token_hash, token_e, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    id, req.user.id, f.name, f.email, f.phone, b.guardian === true, b.notify !== false, encrypt(needBlob(b.sealed), `contact/${id}`), encrypt(needBlob(b.lock), `contact/${id}`), verifier(needSecret(b.proof), `proof/${id}`), sha256(token), encrypt(token, `contact/${id}`), Date.now()
  );
  res.status(201).json({ ok: true });
});
router.patch('/contacts/:id', (req, res) => {
  const k = contactOf(req);
  const f = contactFields(req.body);
  q.run('UPDATE contacts SET name = ?, email = ?, phone = ?, guardian = ?, notify = ? WHERE id = ?', f.name, f.email, f.phone, req.body.guardian === true, req.body.notify !== false, k.id);
  res.json({ ok: true });
});
/** Nouveau code et nouveau lien : la carte précédente ne vaut plus rien. Les enveloppes, rechiffrées par le navigateur, suivent dans la même transaction. */
router.put('/contacts/:id/code', (req, res) => {
  notReleased(req);
  const k = contactOf(req);
  const token = randomToken(24);
  tx(() => {
    resealAll(req, k);
    q.run('UPDATE contacts SET sealed_e = ?, lock_e = ?, proof_hash = ?, token_hash = ?, token_e = ?, tested_at = NULL WHERE id = ?', encrypt(needBlob(req.body.sealed), `contact/${k.id}`), encrypt(needBlob(req.body.lock), `contact/${k.id}`), verifier(needSecret(req.body.proof), `proof/${k.id}`), sha256(token), encrypt(token, `contact/${k.id}`), k.id);
  });
  res.json({ ok: true });
});
router.delete('/contacts/:id', (req, res) => {
  notReleased(req);
  const k = contactOf(req);
  tx(() => {
    resealAll(req, k);
    if (q.one('SELECT 1 FROM recipients WHERE contact_id = ?', k.id)) throw new HttpError(409, 'Retire d’abord ce proche de ses enveloppes.');
    q.run('DELETE FROM contacts WHERE id = ?', k.id);
  });
  res.json({ ok: true });
});
router.post('/contacts/:id/invite', async (req, res) => {
  const k = contactOf(req);
  rateLimit(`invite:${req.user.id}`, 20, 3_600_000);
  await inviteContact(req.user, k);
  q.run('UPDATE contacts SET invited_at = ? WHERE id = ?', Date.now(), k.id);
  res.json({ ok: true });
});
router.get('/contacts/:id/bundle', (req, res) => res.json(bundle(req.user, contactOf(req), { all: true })));

/** Enregistre une version complète d'une enveloppe (à appeler dans une transaction). */
function saveEnvelope(userId, id, b) {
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
function resealAll(req, k) {
  const list = Array.isArray(req.body.envelopes) ? req.body.envelopes : [];
  const mine = q.all('SELECT envelope_id id FROM recipients WHERE contact_id = ?', k.id).map((r) => r.id).sort();
  if (list.map((e) => e?.id).sort().join() !== mine.join()) throw new HttpError(409, 'Les enveloppes de ce proche ont changé entre-temps. Recharge la page avant de recommencer.');
  for (const e of list) saveEnvelope(req.user.id, needUuid(e.id), e);
}
router.put('/envelopes/:id', (req, res) => {
  notReleased(req);
  tx(() => saveEnvelope(req.user.id, needUuid(req.params.id), req.body));
  res.json({ ok: true });
});
router.delete('/envelopes/:id', (req, res) => {
  notReleased(req);
  q.run('DELETE FROM envelopes WHERE id = ?', envelopeOf(req).id);
  res.json({ ok: true });
});

router.put('/files/:id', (req, res, next) => express.raw({ type: 'application/octet-stream', limit: getSetting('maxFileMb') * 1048576 + 1024 })(req, res, next), (req, res) => {
  const id = needUuid(req.params.id);
  if (!Buffer.isBuffer(req.body) || req.body.length < 28) throw new HttpError(400, 'Fichier vide.');
  if (q.one('SELECT 1 FROM files WHERE id = ?', id)) throw new HttpError(409, 'Ce fichier existe déjà.');
  if (count('SELECT COALESCE(SUM(size), 0) n FROM files WHERE user_id = ?', req.user.id) + req.body.length > getSetting('maxStorageMb') * 1048576) throw new HttpError(413, 'Ton espace est plein. Retire une pièce jointe.');
  q.run('INSERT INTO files (id, user_id, size, data, created_at) VALUES (?, ?, ?, ?, ?)', id, req.user.id, req.body.length, encryptBytes(req.body, `file/${id}`), Date.now());
  res.status(201).json({ ok: true });
});
export const sendFile = (res, f) => res.type('application/octet-stream').send(decryptBytes(f.data, `file/${f.id}`));
router.get('/files/:id', (req, res) => {
  const f = q.one('SELECT * FROM files WHERE id = ? AND user_id = ?', needUuid(req.params.id), req.user.id);
  if (!f) throw new HttpError(404, 'Pièce jointe introuvable.');
  sendFile(res, f);
});
