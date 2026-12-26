// Canaux d'envoi, automatisations et jetons d'API d'un membre.
import crypto from 'node:crypto';
import { Router } from 'express';
import { q } from '../db/index.js';
import { DRIVERS, describeDrivers, checkConfig, visibleConfig } from '../channels/index.js';
import { encryptJson, decryptJson, randomToken, sha256 } from '../lib/crypto.js';
import { assertPublicUrl } from '../lib/net.js';
import { HttpError, cleanText, jsonParse, needInt, needUuid, oneLine } from '../lib/util.js';
import { rateLimit } from '../lib/auth.js';
import { channelContext, sendVia, kindOf } from '../services/deliver.js';
import { EVENTS, automationContext, runAutomation } from '../services/events.js';
import { trialMessage } from '../services/messages.js';
import { getSetting } from '../services/settings.js';

export const router = Router();
export const SCOPES = { checkin: 'Donner signe de vie', status: 'Lire l’état de la veille', pause: 'Mettre en pause et reprendre', ask: 'Demander un signe de vie tout de suite' };
const mine = (table, req) => {
  const row = q.one(`SELECT * FROM ${table} WHERE id = ? AND user_id = ?`, needUuid(req.params.id), req.user.id);
  if (!row) throw new HttpError(404, 'Élément introuvable.');
  return row;
};

router.get('/', (req, res) => {
  const hidden = getSetting('drivers');
  res.json({
    drivers: describeDrivers().filter((d) => !hidden.includes(d.id)),
    events: Object.fromEntries(Object.entries(EVENTS).map(([k, v]) => [k, v.label])),
    scopes: SCOPES,
    channels: q.all('SELECT * FROM channels WHERE user_id = ? ORDER BY position, created_at', req.user.id).map((c) => ({
      id: c.id, driver: c.driver, name: DRIVERS[c.driver]?.name || c.driver, kind: kindOf(c), label: c.label, enabled: !!c.enabled, okAt: c.ok_at, error: c.error,
      fields: DRIVERS[c.driver]?.fields || [], config: DRIVERS[c.driver] ? visibleConfig(DRIVERS[c.driver], decryptJson(c.config_e, channelContext(c.id))) : {},
    })),
    automations: q.all('SELECT * FROM automations WHERE user_id = ? ORDER BY created_at', req.user.id).map((a) => {
      const { secret, ...c } = decryptJson(a.config_e, automationContext(a.id));
      return { id: a.id, label: a.label, events: jsonParse(a.events, []), delayHours: a.delay_hours, enabled: !!a.enabled, ranAt: a.ran_at, result: a.result, secret, ...c };
    }),
    tokens: q.all('SELECT id, label, scopes, used_at usedAt, created_at createdAt FROM tokens WHERE user_id = ? ORDER BY created_at', req.user.id).map((t) => ({ ...t, scopes: jsonParse(t.scopes, []) })),
  });
});

// ---------------------------------------------------------------- canaux
router.post('/channels', (req, res) => {
  const d = Object.hasOwn(DRIVERS, req.body.driver) && !getSetting('drivers').includes(req.body.driver) ? DRIVERS[req.body.driver] : null;
  if (!d) throw new HttpError(400, 'Ce type de canal n’est pas proposé ici.');
  const n = q.one('SELECT COUNT(*) n FROM channels WHERE user_id = ?', req.user.id).n;
  if (n >= 20) throw new HttpError(409, 'Tu as déjà 20 canaux.');
  const id = crypto.randomUUID();
  const cfg = checkConfig(d, req.body.config);
  q.run('INSERT INTO channels (id, user_id, driver, label, config_e, position, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', id, req.user.id, d.id, oneLine(req.body.label, 60) || d.name, encryptJson(cfg, channelContext(id)), n, Date.now());
  res.status(201).json({ id });
});
router.patch('/channels/:id', (req, res) => {
  const c = mine('channels', req);
  const d = DRIVERS[c.driver];
  if (!d) throw new HttpError(409, 'Ce type de canal n’existe plus : supprime-le.');
  const cfg = req.body.config ? checkConfig(d, req.body.config, decryptJson(c.config_e, channelContext(c.id))) : null;
  q.run('UPDATE channels SET label = ?, enabled = ?, config_e = ?, error = CASE WHEN ? THEN NULL ELSE error END WHERE id = ?', oneLine(req.body.label ?? c.label, 60) || d.name, req.body.enabled ?? !!c.enabled, cfg ? encryptJson(cfg, channelContext(c.id)) : c.config_e, !!cfg, c.id);
  res.json({ ok: true });
});
/** Le premier canal d'e-mail qui répond sert à joindre les proches : l'ordre compte. */
router.post('/channels/:id/first', (req, res) => {
  const c = mine('channels', req);
  q.run('UPDATE channels SET position = position + 1 WHERE user_id = ?', req.user.id);
  q.run('UPDATE channels SET position = 0 WHERE id = ?', c.id);
  res.json({ ok: true });
});
router.post('/channels/:id/test', async (req, res) => {
  const c = mine('channels', req);
  rateLimit(`test:${req.user.id}`, 20, 3_600_000);
  if (!DRIVERS[c.driver]) throw new HttpError(409, 'Ce type de canal n’existe plus.');
  await sendVia(c, { ...trialMessage({ name: req.user.name }), to: kindOf(c) === 'email' ? req.user.email : '' });
  res.json({ ok: true });
});
router.delete('/channels/:id', (req, res) => {
  q.run('DELETE FROM channels WHERE id = ?', mine('channels', req).id);
  res.json({ ok: true });
});

// ---------------------------------------------------------------- automatisations
async function automationFields(b, previous) {
  const events = (Array.isArray(b.events) ? b.events : []).filter((e) => Object.hasOwn(EVENTS, e));
  if (!events.length) throw new HttpError(400, 'Choisis au moins un événement.');
  const method = ['POST', 'PUT', 'PATCH', 'GET', 'DELETE'].includes(b.method) ? b.method : 'POST';
  const url = (await assertPublicUrl(oneLine(b.url, 2000))).href;
  const headers = (Array.isArray(b.headers) ? b.headers : []).slice(0, 20).map(([k, v]) => [oneLine(k, 100), oneLine(v, 2000)]).filter(([k]) => k);
  for (const [k, v] of headers) {
    if (!/^[A-Za-z0-9-]+$/.test(k) || /^(host|content-length|transfer-encoding|connection)$/i.test(k)) throw new HttpError(400, `L’en-tête « ${k} » n’est pas accepté.`);
    if (!/^[\x20-\x7e]*$/.test(v)) throw new HttpError(400, `L’en-tête « ${k} » contient des caractères non acceptés.`);
  }
  return {
    label: oneLine(b.label, 60) || new URL(url).hostname, events, delay: needInt(b.delayHours ?? 0, 0, 24 * 365, 'Délai en heures'),
    config: { url, method, headers, body: cleanText(b.body, 10_000), secret: previous?.secret || `whsec_${randomToken(24)}` },
  };
}
router.post('/automations', async (req, res) => {
  const f = await automationFields(req.body);
  if (q.one('SELECT COUNT(*) n FROM automations WHERE user_id = ?', req.user.id).n >= 50) throw new HttpError(409, 'Tu as déjà 50 automatisations.');
  const id = crypto.randomUUID();
  q.run('INSERT INTO automations (id, user_id, label, events, delay_hours, config_e, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', id, req.user.id, f.label, JSON.stringify(f.events), f.delay, encryptJson(f.config, automationContext(id)), Date.now());
  res.status(201).json({ id });
});
router.patch('/automations/:id', async (req, res) => {
  const a = mine('automations', req);
  if (typeof req.body.enabled === 'boolean' && !req.body.url) q.run('UPDATE automations SET enabled = ? WHERE id = ?', req.body.enabled, a.id);
  else {
    const f = await automationFields(req.body, decryptJson(a.config_e, automationContext(a.id)));
    q.run('UPDATE automations SET label = ?, events = ?, delay_hours = ?, config_e = ? WHERE id = ?', f.label, JSON.stringify(f.events), f.delay, encryptJson(f.config, automationContext(a.id)), a.id);
  }
  res.json({ ok: true });
});
router.post('/automations/:id/test', async (req, res) => {
  const a = mine('automations', req);
  rateLimit(`test:${req.user.id}`, 20, 3_600_000);
  const event = jsonParse(a.events, [])[0];
  res.json({ result: await runAutomation(a, { id: crypto.randomUUID(), event, at: new Date().toISOString(), user: req.user.name, detail: 'Essai', data: { essai: true } }) });
});
router.delete('/automations/:id', (req, res) => {
  q.run('DELETE FROM automations WHERE id = ?', mine('automations', req).id);
  res.json({ ok: true });
});

// ---------------------------------------------------------------- jetons
router.post('/tokens', (req, res) => {
  const scopes = (Array.isArray(req.body.scopes) ? req.body.scopes : []).filter((s) => Object.hasOwn(SCOPES, s));
  if (!scopes.length) throw new HttpError(400, 'Choisis au moins une autorisation.');
  if (q.one('SELECT COUNT(*) n FROM tokens WHERE user_id = ?', req.user.id).n >= 30) throw new HttpError(409, 'Tu as déjà 30 jetons.');
  const token = `icod_${randomToken(32)}`;
  q.run('INSERT INTO tokens (id, user_id, label, hash, scopes, created_at) VALUES (?, ?, ?, ?, ?, ?)', crypto.randomUUID(), req.user.id, oneLine(req.body.label, 60) || 'Sans nom', sha256(token), JSON.stringify(scopes), Date.now());
  res.status(201).json({ token });
});
router.delete('/tokens/:id', (req, res) => {
  q.run('DELETE FROM tokens WHERE id = ?', mine('tokens', req).id);
  res.json({ ok: true });
});
