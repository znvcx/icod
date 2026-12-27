// Logique métier de l'administration de l'instance. L'administrateur règle et surveille ; il ne lit aucun coffre.
import { q } from '../db/index.js';
import { describeDrivers } from '../channels/index.js';
import { HttpError } from '../lib/util.js';
import { GROUPS, SCHEMA, getSetting } from './settings.js';

export function getAdminDashboard(userId) {
  const dynamic = {
    drivers: Object.fromEntries(describeDrivers().map((d) => [d.id, d.name])),
    channels: { '': 'Aucun', ...Object.fromEntries(q.all('SELECT id, label, driver FROM channels WHERE user_id = ? AND enabled = 1', userId).filter((c) => describeDrivers().find((d) => d.id === c.driver)?.kind === 'email').map((c) => [c.id, c.label])) },
  };
  // Un canal de secours choisi par un autre administrateur reste affiché.
  if (getSetting('fallbackChannel') && !dynamic.channels[getSetting('fallbackChannel')]) dynamic.channels[getSetting('fallbackChannel')] = 'Canal d’un autre administrateur';
  return {
    groups: GROUPS,
    fields: Object.entries(SCHEMA).map(([key, s]) => ({ key, ...s, options: s.dynamic ? dynamic[s.dynamic] : s.options, value: getSetting(key) })),
    health: { lastTick: getSetting('state.lastTick') || null, jobs: q.one('SELECT COUNT(*) n, COALESCE(SUM(attempts > 0), 0) late FROM jobs'), storage: q.one('SELECT COALESCE(SUM(size), 0) n FROM files').n },
    users: q.all(
      `SELECT u.id, u.name, u.email, u.role, u.disabled, u.created_at createdAt, u.seen_at seenAt, u.totp_on totp, p.status,
       (SELECT COUNT(*) FROM envelopes WHERE user_id = u.id) envelopes, (SELECT COALESCE(SUM(size), 0) FROM files WHERE user_id = u.id) storage FROM users u JOIN protocols p ON p.user_id = u.id ORDER BY u.created_at`
    ).map((u) => ({ ...u, me: u.id === userId })),
  };
}

function targetUser(adminId, rawId) {
  const u = q.one('SELECT * FROM users WHERE id = ?', Number(rawId) || 0);
  if (!u) throw new HttpError(404, 'Ce membre est introuvable.');
  if (u.id === adminId) throw new HttpError(409, 'Tu ne peux pas modifier ton propre compte ici.');
  return u;
}

export function updateUser(adminId, rawId, b) {
  const u = targetUser(adminId, rawId);
  const role = ['admin', 'member'].includes(b.role) ? b.role : u.role;
  const disabled = typeof b.disabled === 'boolean' ? b.disabled : !!u.disabled;
  q.run('UPDATE users SET role = ?, disabled = ? WHERE id = ?', role, disabled, u.id);
  if (disabled) q.run('DELETE FROM sessions WHERE user_id = ?', u.id);
}

export function deleteUser(adminId, rawId) {
  q.run('DELETE FROM users WHERE id = ?', targetUser(adminId, rawId).id);
}
