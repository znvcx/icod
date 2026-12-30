// Routes du déroulé de veille (signe de vie, réglages, actions).
import { Router } from 'express';
import { q } from '../db/index.js';
import { config } from '../config.js';
import { rateLimit } from '../lib/auth.js';
import { HttpError, jsonParse } from '../lib/util.js';
import { confirmPassword, checkPin } from '../services/accounts.js';
import * as protocol from '../services/protocol.js';

export const router = Router();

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

// Démonstration : avance l'horloge du compte, pour voir le déroulé sans attendre des jours.
router.post('/demo/skip', async (req, res, next) => {
  if (!config?.demo) return next();
  const hours = Number(req.body.hours);
  if (!Number.isFinite(hours)) throw new HttpError(400, 'Durée invalide.');
  const ms = hours * 3_600_000;
  const p = protocol.protocolOf(req.user.id);
  const back = (v) => (v == null ? null : v - ms);
  q.run('UPDATE protocols SET last_checkin = ?, next_due = ?, sent = ?, alert_at = ?, released_at = ?, paused_until = ?, postponed_until = ? WHERE user_id = ?', back(p.last_checkin), back(p.next_due), JSON.stringify(jsonParse(p.sent, []).map(back)), back(p.alert_at), back(p.released_at), back(p.paused_until), back(p.postponed_until), req.user.id);
  await protocol.tick();
  await protocol.tick();
  res.json({ ok: true });
});
