// Administration de l'instance. L'administrateur règle et surveille ; il ne peut ni lire un coffre, ni rétablir un mot de passe.
import { Router } from 'express';
import { q } from '../db/index.js';
import { describeDrivers } from '../channels/index.js';
import { HttpError } from '../lib/util.js';
import { GROUPS, SCHEMA, getSetting, setSettings } from '../services/settings.js';

export const router = Router();
router.get('/', (req, res) => {
  const dynamic = {
    drivers: Object.fromEntries(describeDrivers().map((d) => [d.id, d.name])),
    channels: { '': 'Aucun', ...Object.fromEntries(q.all("SELECT id, label, driver FROM channels WHERE user_id = ? AND enabled = 1", req.user.id).filter((c) => describeDrivers().find((d) => d.id === c.driver)?.kind === 'email').map((c) => [c.id, c.label])) },
  };
  // Un canal de secours choisi par un autre administrateur reste affiché.
  if (getSetting('fallbackChannel') && !dynamic.channels[getSetting('fallbackChannel')]) dynamic.channels[getSetting('fallbackChannel')] = 'Canal d’un autre administrateur';
  res.json({
    groups: GROUPS,
    fields: Object.entries(SCHEMA).map(([key, s]) => ({ key, ...s, options: s.dynamic ? dynamic[s.dynamic] : s.options, value: getSetting(key) })),
    health: { lastTick: getSetting('state.lastTick') || null, jobs: q.one('SELECT COUNT(*) n, COALESCE(SUM(attempts > 0), 0) late FROM jobs'), storage: q.one('SELECT COALESCE(SUM(size), 0) n FROM files').n },
    users: q.all(
      `SELECT u.id, u.name, u.email, u.role, u.disabled, u.created_at createdAt, u.seen_at seenAt, u.totp_on totp, p.status,
       (SELECT COUNT(*) FROM envelopes WHERE user_id = u.id) envelopes, (SELECT COALESCE(SUM(size), 0) FROM files WHERE user_id = u.id) storage FROM users u JOIN protocols p ON p.user_id = u.id ORDER BY u.created_at`
    ).map((u) => ({ ...u, me: u.id === req.user.id })),
  });
});
router.put('/settings', (req, res) => {
  setSettings(req.body);
  res.json({ ok: true });
});
const target = (req) => {
  const u = q.one('SELECT * FROM users WHERE id = ?', Number(req.params.id) || 0);
  if (!u) throw new HttpError(404, 'Ce membre est introuvable.');
  if (u.id === req.user.id) throw new HttpError(409, 'Tu ne peux pas modifier ton propre compte ici.');
  return u;
};
router.patch('/users/:id', (req, res) => {
  const u = target(req);
  const role = ['admin', 'member'].includes(req.body.role) ? req.body.role : u.role;
  const disabled = typeof req.body.disabled === 'boolean' ? req.body.disabled : !!u.disabled;
  q.run('UPDATE users SET role = ?, disabled = ? WHERE id = ?', role, disabled, u.id);
  if (disabled) q.run('DELETE FROM sessions WHERE user_id = ?', u.id);
  res.json({ ok: true });
});
router.delete('/users/:id', (req, res) => {
  q.run('DELETE FROM users WHERE id = ?', target(req).id);
  res.json({ ok: true });
});
