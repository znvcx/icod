import { Router } from 'express';
import { q, tx } from '../db/index.js';
import { config } from '../config.js';
import { encrypt, decrypt, verifier, newTotpSecret, checkTotp, same } from '../lib/crypto.js';
import { sessionHash, revokeOtherSessions, destroySession, rateLimit, clearLimit } from '../lib/auth.js';
import { HttpError, needEmail, needBlob, needSecret, oneLine, jsonParse } from '../lib/util.js';
import { getSetting } from '../services/settings.js';
import * as protocol from '../services/protocol.js';
import { emit, eventLabel } from '../services/events.js';
import { confirmPassword, authHash, needSalt, vaultOf } from './auth.js';

export const router = Router();

/** Tout ce que l'application affiche, en une lecture. Les blocs chiffrés le restent. */
router.get('/', (req, res) => {
  const u = req.user;
  const p = protocol.protocolOf(u.id);
  const c = protocol.configOf(p);
  const envelopes = q.all('SELECT * FROM envelopes WHERE user_id = ? ORDER BY delay_hours, created_at', u.id);
  const recipientsByEnv = new Map();
  for (const r of q.all('SELECT r.envelope_id, r.contact_id id, r.opened_at openedAt FROM recipients r JOIN envelopes e ON e.id = r.envelope_id WHERE e.user_id = ? ORDER BY r.rowid', u.id)) {
    let list = recipientsByEnv.get(r.envelope_id);
    if (!list) recipientsByEnv.set(r.envelope_id, (list = []));
    list.push({ id: r.id, openedAt: r.openedAt });
  }
  const filesByEnv = new Map();
  let used = 0;
  for (const f of q.all('SELECT id, envelope_id, size FROM files WHERE user_id = ?', u.id)) {
    used += f.size;
    if (f.envelope_id) {
      let list = filesByEnv.get(f.envelope_id);
      if (!list) filesByEnv.set(f.envelope_id, (list = []));
      list.push(f.id);
    }
  }
  res.json({
    user: { name: u.name, email: u.email, role: u.role, totp: !!u.totp_on, pin: !!u.pin_hash, ...vaultOf(u) },
    protocol: { status: p.status, phase: protocol.phaseOf(p), config: c, pausedUntil: p.paused_until, failing: !!p.fail_since, timeline: p.next_due ? protocol.timeline(p, c) : null },
    ready: protocol.readiness(u.id),
    contacts: q.all('SELECT * FROM contacts WHERE user_id = ? ORDER BY created_at, rowid', u.id).map((k) => ({
      id: k.id, name: k.name, email: k.email, phone: k.phone, guardian: !!k.guardian, notify: !!k.notify, sealed: decrypt(k.sealed_e, `contact/${k.id}`),
      token: decrypt(k.token_e, `contact/${k.id}`), testedAt: k.tested_at, invitedAt: k.invited_at, notifiedAt: k.notified_at, confirmedAt: k.confirmed_at,
    })),
    envelopes: envelopes.map((e) => ({
      id: e.id, revision: e.revision, delayHours: e.delay_hours, quorum: e.quorum, releasedAt: e.released_at, updatedAt: e.updated_at,
      content: decrypt(e.content_e, `envelope/${e.id}`), ownerKey: decrypt(e.owner_key_e, `envelope/${e.id}`),
      recipients: recipientsByEnv.get(e.id) || [],
      files: filesByEnv.get(e.id) || [],
    })),
    storage: { used, max: getSetting('maxStorageMb') * 1048576 },
  });
});

router.patch('/', (req, res) => {
  const name = oneLine(req.body.name, 60);
  if (!name) throw new HttpError(400, 'Indique ton nom.');
  const email = needEmail(req.body.email);
  if (email !== req.user.email) {
    confirmPassword(req);
    if (q.one('SELECT 1 FROM users WHERE email = ?', email)) throw new HttpError(409, 'Un compte existe déjà avec cette adresse.');
    emit(req.user, 'security', 'Adresse e-mail modifiée');
  }
  q.run('UPDATE users SET name = ?, email = ? WHERE id = ?', name, email, req.user.id);
  res.json({ ok: true });
});
router.post('/password', (req, res) => {
  confirmPassword(req);
  q.run('UPDATE users SET salt = ?, auth_hash = ?, vault_e = ? WHERE id = ?', needSalt(req.body.salt), authHash(req.body.newAuth), encrypt(needBlob(req.body.vault), 'vault'), req.user.id);
  revokeOtherSessions(req, req.user.id);
  emit(req.user, 'security', 'Mot de passe modifié');
  res.json({ ok: true });
});
router.post('/recovery', (req, res) => {
  confirmPassword(req);
  q.run('UPDATE users SET recovery_hash = ?, recovery_e = ? WHERE id = ?', verifier(needSecret(req.body.recoveryAuth), 'recovery'), encrypt(needBlob(req.body.recovery), 'vault-recovery'), req.user.id);
  emit(req.user, 'security', 'Code de secours remplacé');
  res.json({ ok: true });
});

router.post('/totp/start', (req, res) => {
  confirmPassword(req);
  if (req.user.totp_on) throw new HttpError(409, 'La double authentification est déjà active.');
  const secret = newTotpSecret();
  q.run('UPDATE users SET totp_e = ? WHERE id = ?', encrypt(secret, `totp/${req.user.id}`), req.user.id);
  const issuer = encodeURIComponent(getSetting('instanceName'));
  res.json({ secret, uri: `otpauth://totp/${issuer}:${encodeURIComponent(req.user.email)}?secret=${secret}&issuer=${issuer}` });
});
router.post('/totp/confirm', (req, res) => {
  rateLimit(`totp:${req.user.id}`, 10);
  const step = req.user.totp_e && !req.user.totp_on && checkTotp(decrypt(req.user.totp_e, `totp/${req.user.id}`), req.body.code);
  if (!step) throw new HttpError(400, 'Ce code n’est pas valable. Vérifie l’heure de ton téléphone.');
  q.run('UPDATE users SET totp_on = 1, totp_last = ? WHERE id = ?', step, req.user.id);
  emit(req.user, 'security', 'Double authentification activée');
  res.json({ ok: true });
});
router.post('/totp/disable', (req, res) => {
  confirmPassword(req);
  q.run('UPDATE users SET totp_on = 0, totp_e = NULL WHERE id = ?', req.user.id);
  emit(req.user, 'security', 'Double authentification désactivée');
  res.json({ ok: true });
});

export const pinHash = (userId, pin) => verifier(pin, `pin/${userId}`);
router.put('/pin', (req, res) => {
  confirmPassword(req);
  const { pin = '', duress = '' } = req.body;
  for (const v of [pin, duress]) if (v && !/^\d{4,8}$/.test(v)) throw new HttpError(400, 'Un code compte de 4 à 8 chiffres.');
  if (duress && !pin) throw new HttpError(400, 'Le code de détresse demande aussi un code normal.');
  if (pin && pin === duress) throw new HttpError(400, 'Choisis deux codes différents.');
  q.run('UPDATE users SET pin_hash = ?, duress_hash = ? WHERE id = ?', pin && pinHash(req.user.id, pin), duress && pinHash(req.user.id, duress), req.user.id);
  if (!pin) {
    const p = protocol.protocolOf(req.user.id);
    if (p.config !== '{}') q.run('UPDATE protocols SET config = ? WHERE user_id = ?', JSON.stringify({ ...jsonParse(p.config, {}), requirePin: false }), req.user.id);
  }
  res.json({ ok: true });
});

router.get('/sessions', (req, res) => {
  const current = sessionHash(req);
  res.json(q.all('SELECT token_hash, device, created_at, used_at FROM sessions WHERE user_id = ? ORDER BY used_at DESC', req.user.id).map((s) => ({ device: s.device, createdAt: s.created_at, usedAt: s.used_at, current: s.token_hash === current })));
});
router.post('/sessions/close-others', (req, res) => {
  revokeOtherSessions(req, req.user.id);
  res.json({ ok: true });
});
router.get('/journal', (req, res) => {
  const before = Number(req.query.before) || Number.MAX_SAFE_INTEGER;
  res.json(q.all('SELECT id, at, event, detail FROM journal WHERE user_id = ? AND id < ? ORDER BY id DESC LIMIT 60', req.user.id, before).map((j) => ({ ...j, label: eventLabel(j.event) })));
});
router.delete('/', (req, res) => {
  confirmPassword(req);
  if (req.user.role === 'admin' && q.one("SELECT COUNT(*) n FROM users WHERE role = 'admin'").n === 1 && q.one('SELECT COUNT(*) n FROM users').n > 1) throw new HttpError(409, 'Nomme d’abord un autre administrateur.');
  tx(() => q.run('DELETE FROM users WHERE id = ?', req.user.id));
  destroySession(req, res);
  res.json({ ok: true });
});

// ---------------------------------------------------------------- veille

/** Contrôle le code personnel. Renvoie true si c'est le code de détresse. */
export function checkPin(user, pin) {
  rateLimit(`pin:${user.id}`, 6);
  const h = pinHash(user.id, String(pin ?? ''));
  const duress = same(h, user.duress_hash);
  if (!duress && !same(h, user.pin_hash)) throw new HttpError(403, 'Ce code n’est pas le bon.', 'PIN');
  clearLimit(`pin:${user.id}`);
  return duress;
}
router.post('/checkin', (req, res) => {
  const needed = req.user.pin_hash && protocol.configOf(protocol.protocolOf(req.user.id)).requirePin;
  if (needed && !req.body.pin) throw new HttpError(403, 'Saisis ton code personnel.', 'PIN');
  protocol.checkin(req.user, 'Application', { duress: !!needed && checkPin(req.user, req.body.pin) });
  res.json({ ok: true });
});
router.post('/protocol/:action', async (req, res) => {
  const { action } = req.params;
  if (action === 'start') protocol.start(req.user);
  else if (action === 'stop') {
    confirmPassword(req);
    protocol.stop(req.user);
  } else if (action === 'pause') protocol.pause(req.user, req.body.days);
  else if (action === 'resume') protocol.resume(req.user);
  else if (action === 'rehearse') {
    rateLimit(`rehearse:${req.user.id}`, 5, 3_600_000);
    return res.json({ sent: await protocol.rehearse(req.user) });
  } else throw new HttpError(404, 'Action inconnue.');
  res.json({ ok: true });
});
router.put('/protocol', (req, res) => {
  protocol.saveProtocol(req.user, req.body);
  res.json({ ok: true });
});
if (config.demo) {
  // Démonstration : avance l'horloge du compte, pour voir le déroulé sans attendre des jours.
  router.post('/demo/skip', async (req, res) => {
    const ms = Number(req.body.hours) * 3_600_000;
    const p = protocol.protocolOf(req.user.id);
    const back = (v) => (v == null ? null : v - ms);
    q.run('UPDATE protocols SET last_checkin = ?, next_due = ?, sent = ?, alert_at = ?, released_at = ?, paused_until = ? WHERE user_id = ?', back(p.last_checkin), back(p.next_due), JSON.stringify(jsonParse(p.sent, []).map(back)), back(p.alert_at), back(p.released_at), back(p.paused_until), req.user.id);
    await protocol.tick();
    await protocol.tick();
    res.json({ ok: true });
  });
}
