// Helpers partagés autour des comptes, mots de passe, coffre et code personnel.
import { q } from '../db/index.js';
import { decrypt, verifier, same } from '../lib/crypto.js';
import { rateLimit, clearLimit } from '../lib/auth.js';
import { HttpError, needSecret } from '../lib/util.js';

export const adminExists = () => !!q.one("SELECT 1 FROM users WHERE role = 'admin'");
export const authHash = (secret) => verifier(needSecret(secret), 'auth');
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

export const pinHash = (userId, pin) => verifier(pin, `pin/${userId}`);

/** Contrôle le code personnel. Renvoie true si c'est le code de détresse. */
export function checkPin(user, pin) {
  rateLimit(`pin:${user.id}`, 6);
  const h = pinHash(user.id, String(pin ?? ''));
  const duress = same(h, user.duress_hash);
  if (!duress && !same(h, user.pin_hash)) throw new HttpError(403, 'Ce code n’est pas le bon.', 'PIN');
  clearLimit(`pin:${user.id}`);
  return duress;
}
