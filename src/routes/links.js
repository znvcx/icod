// Transmissions d'un membre : applications reliées et destinations. La logique vit dans src/services/links.js et exports.js.
import { Router } from 'express';
import { rateLimit } from '../lib/auth.js';
import { listLinks, createLink, updateLink, deleteLink, testLink, createPlace, updatePlace, deletePlace, testPlace, startAuthorization, finishAuthorization } from '../services/links.js';
import { rehearseExport, sendExport, trialOf } from '../services/exports.js';
import { kick } from '../services/protocol.js';

export const router = Router();
// Ces actions appellent un serveur extérieur ; une autorisation, elle, interroge toutes les cinq secondes.
const outside = (max) => (req, _res, next) => {
  rateLimit(`links:${max}:${req.user.id}`, max, 3_600_000);
  next();
};
const act = (fn) => async (req, res) => {
  await fn(req.user.id, req.params.id, req.body);
  res.json({ ok: true });
};

router.get('/', (req, res) => res.json(listLinks(req.user.id)));

router.post('/destinations', outside(40), async (req, res) => res.status(201).json({ id: await createPlace(req.user.id, req.body) }));
router.patch('/destinations/:id', outside(40), act(updatePlace));
router.delete('/destinations/:id', act(deletePlace));
router.post('/destinations/:id/test', outside(40), act(testPlace));
router.post('/destinations/:id/authorize', outside(40), async (req, res) => res.json(await startAuthorization(req.user.id, req.params.id)));
router.post('/destinations/:id/authorized', outside(800), async (req, res) => res.json(await finishAuthorization(req.user.id, req.params.id)));

router.get('/trials/:id', (req, res) => sendExport(res, trialOf(req.user.id, req.params.id)));

router.post('/', outside(40), async (req, res) => res.status(201).json({ id: await createLink(req.user.id, req.body) }));
router.patch('/:id', outside(40), act(updateLink));
router.delete('/:id', act(deleteLink));
router.post('/:id/test', outside(40), act(testLink));
router.post('/:id/rehearse', outside(40), (req, res) => {
  rehearseExport(req.user.id, req.params.id);
  kick();
  res.json({ ok: true });
});
