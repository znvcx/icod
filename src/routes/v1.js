// API publique, pour les automatisations : Authorization: Bearer icod_… (voir docs/API.md).
import { Router } from 'express';
import { q } from '../db/index.js';
import { sha256 } from '../lib/crypto.js';
import { rateLimit } from '../lib/auth.js';
import { HttpError, jsonParse, oneLine } from '../lib/util.js';
import * as protocol from '../services/protocol.js';

export const router = Router();
const allow = (scope) => (req, _res, next) => {
  rateLimit(`v1:${req.ip}`, 300);
  const [, token] = /^Bearer (icod_[\w-]+)$/.exec(req.get('authorization') || '') || [];
  const t = token && q.one('SELECT * FROM tokens WHERE hash = ?', sha256(token));
  const user = t && q.one('SELECT * FROM users WHERE id = ? AND disabled = 0', t.user_id);
  if (!user) throw new HttpError(401, 'Jeton absent ou invalide.');
  if (!jsonParse(t.scopes, []).includes(scope)) throw new HttpError(403, `Ce jeton n’a pas l’autorisation « ${scope} ».`);
  q.run('UPDATE tokens SET used_at = ? WHERE id = ?', Date.now(), t.id);
  req.user = user;
  req.via = t.label;
  next();
};
const iso = (ms) => (ms ? new Date(ms).toISOString() : null);
function status(user) {
  const p = protocol.protocolOf(user.id);
  const t = p.next_due ? protocol.timeline(p) : null;
  const running = ['active', 'released'].includes(p.status);
  return { phase: protocol.phaseOf(p), last_checkin: iso(p.last_checkin), next_due: running ? iso(p.next_due) : null, reminders_sent: t?.sent ?? 0, release_at: running ? iso(t?.release) : null, paused_until: iso(p.paused_until) };
}
router.get('/status', allow('status'), (req, res) => res.json(status(req.user)));
router.post('/checkin', allow('checkin'), (req, res) => {
  const note = oneLine(req.body.source, 60);
  protocol.checkin(req.user, `API : ${req.via}${note ? ` (${note})` : ''}`);
  res.json({ ok: true, next_due: status(req.user).next_due });
});
router.post('/pause', allow('pause'), (req, res) => {
  protocol.pause(req.user, req.body.days);
  res.json(status(req.user));
});
router.post('/resume', allow('pause'), (req, res) => {
  protocol.resume(req.user);
  res.json(status(req.user));
});
router.post('/ask', allow('ask'), (req, res) => {
  protocol.askNow(req.user);
  res.json(status(req.user));
});
