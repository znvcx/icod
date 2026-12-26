// Comptes. Le mot de passe n'arrive jamais ici : le navigateur envoie un secret dérivé, inutile pour ouvrir le coffre.
import { Router } from 'express';
import { q, tx } from '../db/index.js';
import { config } from '../config.js';
import { encrypt, decrypt, verifier, same, fakeSalt, checkTotp } from '../lib/crypto.js';
import { createSession, destroySession, rateLimit, clearLimit } from '../lib/auth.js';
import { HttpError, needEmail, needBlob, needSecret, oneLine } from '../lib/util.js';
import { getSetting, setSettings } from '../services/settings.js';
import { checkin, configOf, protocolOf } from '../services/protocol.js';
import { emit } from '../services/events.js';

export const router = Router();
export const adminExists = () => !!q.one("SELECT 1 FROM users WHERE role = 'admin'");
const byEmail = (email) => q.one('SELECT * FROM users WHERE email = ?', email);
export const authHash = (secret) => verifier(needSecret(secret), 'auth');
const recoveryHash = (secret) => verifier(needSecret(secret), 'recovery');
export const vaultOf = (u) => ({ salt: u.salt, vault: decrypt(u.vault_e, 'vault') });

export function needSalt(v) {
  if (typeof v !== 'string' || !/^[A-Za-z0-9_-]{22}$/.test(v)) throw new HttpError(400, 'Sel invalide.');
  return v;
}
/** Vérifie le mot de passe actuel avant une action sensible. */
export function confirmPassword(req) {
  rateLimit(`confirm:${req.user.id}`, 10);
  if (!same(authHash(req.body.auth), req.user.auth_hash)) throw new HttpError(403, 'Mot de passe incorrect.');
  clearLimit(`confirm:${req.user.id}`);
}
/** Consomme un code à usage unique. */
export function useTotp(user, code) {
  const step = checkTotp(decrypt(user.totp_e, `totp/${user.id}`), code, user.totp_last);
  if (!step) return false;
  return q.run('UPDATE users SET totp_last = ? WHERE id = ? AND totp_last < ?', step, user.id, step).changes === 1;
}

router.post('/prelogin', (req, res) => {
  rateLimit(`prelogin:${req.ip}`, 60);
  const email = needEmail(req.body.email);
  res.json({ salt: byEmail(email)?.salt || fakeSalt(email) });
});

router.post('/register', (req, res) => {
  rateLimit(`register:${req.ip}`, 20);
  const b = req.body;
  const first = !adminExists();
  if (first) {
    if (config.setupCode && !same(verifier(String(b.code ?? ''), 'code'), verifier(config.setupCode, 'code'))) throw new HttpError(403, 'Code d’installation incorrect.');
  } else if (getSetting('registration') === 'closed') throw new HttpError(403, 'Les inscriptions sont fermées.');
  else if (getSetting('registration') === 'code' && !same(verifier(String(b.code ?? ''), 'code'), verifier(getSetting('registrationCode'), 'code'))) throw new HttpError(403, 'Code d’invitation incorrect.');
  const email = needEmail(b.email);
  const name = oneLine(b.name, 60);
  if (!name) throw new HttpError(400, 'Indique ton nom, celui que tes proches connaissent.');
  if (byEmail(email)) throw new HttpError(409, 'Un compte existe déjà avec cette adresse.');
  const id = tx(() => {
    const r = q.run(
      'INSERT INTO users (email, name, role, salt, auth_hash, vault_e, recovery_hash, recovery_e, created_at, seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      email, name, first ? 'admin' : 'member', needSalt(b.salt), authHash(b.auth), encrypt(needBlob(b.vault), 'vault'), recoveryHash(b.recoveryAuth), encrypt(needBlob(b.recovery), 'vault-recovery'), Date.now(), Date.now()
    );
    q.run('INSERT INTO protocols (user_id) VALUES (?)', r.lastInsertRowid);
    return Number(r.lastInsertRowid);
  });
  // L'adresse publique se devine d'après la première visite ; elle se corrige dans l'administration.
  const origin = req.get('origin');
  if (first && !getSetting('publicUrl') && origin && URL.canParse(origin)) setSettings({ publicUrl: origin + (config.basePath === '/' ? '' : config.basePath) });
  createSession(req, res, id);
  res.status(201).json({ ok: true });
});

router.post('/login', (req, res) => {
  const email = needEmail(req.body.email);
  rateLimit(`login:${req.ip}`, 30);
  rateLimit(`login:${email}`, 10);
  const user = byEmail(email);
  if (!same(authHash(req.body.auth), user?.auth_hash)) throw new HttpError(401, 'Adresse ou mot de passe incorrect.');
  if (user.disabled) throw new HttpError(403, 'Ce compte est suspendu. Contacte l’administrateur de l’instance.');
  if (user.totp_on) {
    if (!req.body.totp) throw new HttpError(401, 'Saisis le code de ton application d’authentification.', 'TOTP');
    if (!useTotp(user, req.body.totp)) throw new HttpError(401, 'Ce code n’est pas valable. Attends le suivant.', 'TOTP');
  }
  clearLimit(`login:${email}`);
  createSession(req, res, user.id);
  emit(user, 'login');
  const p = protocolOf(user.id);
  if (configOf(p).loginCounts && ['active', 'released'].includes(p.status)) checkin(user, 'Connexion');
  res.json({ ok: true });
});
router.post('/logout', (req, res) => {
  destroySession(req, res);
  res.json({ ok: true });
});

// Mot de passe oublié : le code de secours est la seule issue, le serveur ne sait pas ouvrir un coffre.
const byRecovery = (req) => {
  rateLimit(`recover:${req.ip}`, 10);
  const user = byEmail(needEmail(req.body.email));
  if (!same(recoveryHash(req.body.recoveryAuth), user?.recovery_hash) || user.disabled) throw new HttpError(403, 'Adresse ou code de secours incorrect.');
  return user;
};
router.post('/recover/start', (req, res) => res.json({ recovery: decrypt(byRecovery(req).recovery_e, 'vault-recovery') }));
router.post('/recover/finish', (req, res) => {
  const user = byRecovery(req);
  tx(() => {
    q.run('UPDATE users SET salt = ?, auth_hash = ?, vault_e = ?, totp_on = 0, totp_e = NULL WHERE id = ?', needSalt(req.body.salt), authHash(req.body.auth), encrypt(needBlob(req.body.vault), 'vault'), user.id);
    q.run('DELETE FROM sessions WHERE user_id = ?', user.id);
    emit(user, 'security', 'Mot de passe remplacé avec le code de secours');
  });
  createSession(req, res, user.id);
  res.json({ ok: true });
});
