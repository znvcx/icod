// Pages sans compte : le lien « Je vais bien » des rappels, et la page d'un proche.
// Le jeton voyage dans un en-tête, jamais dans l'adresse : il n'apparaît dans aucun journal de proxy.
// Aucune action n'a lieu sur une simple lecture : les robots qui suivent les liens des e-mails ne valident rien.
import { Router } from 'express';
import { q } from '../db/index.js';
import { decrypt, encrypt, same, sha256, verifier } from '../lib/crypto.js';
import { rateLimit } from '../lib/auth.js';
import { HttpError, needBlob, needUuid } from '../lib/util.js';
import { checkin, configOf, protocolOf, guardianVote } from '../services/protocol.js';
import { emit, journal } from '../services/events.js';
import { checkPin } from '../services/accounts.js';
import { sendFile } from '../services/files.js';
import { exportsFor, readyExport, sendExport } from '../services/exports.js';

export const router = Router();
router.use((req, _res, next) => {
  rateLimit(`portal:${req.ip}`, 200);
  next();
});
const tokenOf = (req) => sha256(String(req.get('x-token') || ''));

const linkUser = (req) => {
  const l = q.one('SELECT u.* FROM checkin_links l JOIN users u ON u.id = l.user_id WHERE l.hash = ? AND u.disabled = 0', tokenOf(req));
  if (!l) throw new HttpError(404, 'Ce lien a déjà servi, ou un signe de vie plus récent l’a remplacé.');
  return l;
};
const pinNeeded = (u) => !!u.pin_hash && configOf(protocolOf(u.id)).requirePin;
router.get('/checkin', (req, res) => {
  const u = linkUser(req);
  res.json({ name: u.name, pin: pinNeeded(u) });
});
router.post('/checkin', (req, res) => {
  const u = linkUser(req);
  checkin(u, 'Lien d’un rappel', { duress: pinNeeded(u) && checkPin(u, req.body.pin) });
  const p = protocolOf(u.id);
  res.json({ nextDue: p.next_due, tz: configOf(p).tz });
});

const contactOf = (req) => {
  const k = q.one('SELECT * FROM contacts WHERE token_hash = ?', tokenOf(req));
  const user = k && q.one('SELECT * FROM users WHERE id = ? AND disabled = 0', k.user_id);
  if (!user) throw new HttpError(404, 'Ce lien n’est plus valable. Un nouveau vous a peut-être été remis.');
  return { k, user, p: protocolOf(user.id) };
};
/** Preuve que la personne détient le code : sans elle, même les blocs chiffrés ne sortent pas. */
function proven(req, k) {
  rateLimit(`proof:${k.id}`, 60);
  if (!same(verifier(String(req.body.proof ?? ''), `proof/${k.id}`), k.proof_hash)) throw new HttpError(403, 'Ce code n’est pas le bon.');
}
router.get('/contact', (req, res) => {
  const { k, user, p } = contactOf(req);
  const alert = p.status === 'active' && !!p.alert_at && !!k.guardian;
  res.json({
    id: k.id, name: k.name, from: user.name, guardian: !!k.guardian, lock: decrypt(k.lock_e, `contact/${k.id}`), released: p.status === 'released',
    ask: alert ? { until: p.alert_at + configOf(p).guardianHours * 3_600_000, confirmed: !!k.confirmed_at } : null,
  });
});
router.post('/contact/open', (req, res) => {
  const { k, user, p } = contactOf(req);
  proven(req, k);
  if (p.status !== 'released') {
    if (!k.tested_at) journal(user.id, 'tested', k.name);
    q.run('UPDATE contacts SET tested_at = ? WHERE id = ?', Date.now(), k.id);
    return res.json({ released: false, envelopes: [] });
  }
  const rows = q.all('SELECT e.*, r.payload_e, r.share_e, r.opened_at FROM envelopes e JOIN recipients r ON r.envelope_id = e.id WHERE r.contact_id = ? AND e.released_at IS NOT NULL ORDER BY e.delay_hours, e.created_at', k.id);
  res.json({
    released: true,
    exports: exportsFor(k.id),
    later: q.one('SELECT COUNT(*) n FROM envelopes e JOIN recipients r ON r.envelope_id = e.id WHERE r.contact_id = ? AND e.released_at IS NULL', k.id).n,
    envelopes: rows.map((e) => {
      if (!e.opened_at) {
        q.run('UPDATE recipients SET opened_at = ? WHERE envelope_id = ? AND contact_id = ?', Date.now(), e.id, k.id);
        emit(user, 'opened', k.name, { enveloppe: e.id, proche: k.name });
      }
      const others = e.quorum > 1 ? q.all('SELECT c.name, r.contact_id, r.share_e FROM recipients r JOIN contacts c ON c.id = r.contact_id WHERE r.envelope_id = ? AND r.contact_id <> ?', e.id, k.id) : [];
      return {
        id: e.id, revision: e.revision, quorum: e.quorum, content: decrypt(e.content_e, `envelope/${e.id}`), payload: decrypt(e.payload_e, `recipient/${e.id}/${k.id}`), shared: !!e.share_e,
        others: others.map((o) => ({ name: o.name, share: o.share_e ? decrypt(o.share_e, `share/${e.id}/${o.contact_id}`) : null })),
      };
    }),
  });
});
const released = (k, id) => {
  const e = q.one('SELECT e.* FROM envelopes e JOIN recipients r ON r.envelope_id = e.id WHERE e.id = ? AND r.contact_id = ? AND e.released_at IS NOT NULL', needUuid(id), k.id);
  if (!e) throw new HttpError(404, 'Cette enveloppe n’est pas accessible.');
  return e;
};
router.post('/contact/share', (req, res) => {
  const { k, user } = contactOf(req);
  proven(req, k);
  const e = released(k, req.body.envelope);
  if (e.quorum < 2) throw new HttpError(400, 'Cette enveloppe s’ouvre sans partage.');
  q.run('UPDATE recipients SET share_e = ? WHERE envelope_id = ? AND contact_id = ?', encrypt(needBlob(req.body.share), `share/${e.id}/${k.id}`), e.id, k.id);
  journal(user.id, 'shared', k.name);
  res.json({ ok: true });
});
router.post('/contact/file', (req, res) => {
  const { k } = contactOf(req);
  proven(req, k);
  const f = q.one('SELECT * FROM files WHERE id = ? AND envelope_id = ?', needUuid(req.body.file), released(k, req.body.envelope).id);
  if (!f) throw new HttpError(404, 'Pièce jointe introuvable.');
  sendFile(res, f);
});
/** Un export relié n'est pas chiffré pour le proche : le code prouve seulement que c'est bien lui. */
router.post('/contact/export', async (req, res) => {
  const { k, p } = contactOf(req);
  proven(req, k);
  if (p.status !== 'released') throw new HttpError(404, 'Ce dossier n’est pas accessible.');
  await sendExport(res, readyExport(k.id, req.body.export));
});
router.post('/contact/vote', (req, res) => {
  const { k, user } = contactOf(req);
  const news = req.body.news === true;
  // Arrêter l'envoi doit rester simple ; l'accélérer demande le code.
  if (!news) proven(req, k);
  guardianVote(user, k, news);
  res.json({ ok: true });
});
