// Canaux d'envoi, automatisations et jetons d'API d'un membre ; la logique vit dans src/services/connections.js.
import { Router } from 'express';
import { rateLimit } from '../lib/auth.js';
import { SCOPES, listConnections, createChannel, updateChannel, moveChannelFirst, testChannel, deleteChannel, createAutomation, updateAutomation, testAutomation, deleteAutomation, createToken, deleteToken } from '../services/connections.js';

export const router = Router();
export { SCOPES };

router.get('/', (req, res) => res.json(listConnections(req.user.id)));

router.post('/channels', (req, res) => res.status(201).json({ id: createChannel(req.user.id, req.body) }));
router.patch('/channels/:id', (req, res) => {
  updateChannel(req.user.id, req.params.id, req.body);
  res.json({ ok: true });
});
router.post('/channels/:id/first', (req, res) => {
  moveChannelFirst(req.user.id, req.params.id);
  res.json({ ok: true });
});
router.post('/channels/:id/test', async (req, res) => {
  rateLimit(`test:${req.user.id}`, 20, 3_600_000);
  await testChannel(req.user, req.params.id);
  res.json({ ok: true });
});
router.delete('/channels/:id', (req, res) => {
  deleteChannel(req.user.id, req.params.id);
  res.json({ ok: true });
});

router.post('/automations', async (req, res) => res.status(201).json({ id: await createAutomation(req.user.id, req.body) }));
router.patch('/automations/:id', async (req, res) => {
  await updateAutomation(req.user.id, req.params.id, req.body);
  res.json({ ok: true });
});
router.post('/automations/:id/test', async (req, res) => {
  rateLimit(`test:${req.user.id}`, 20, 3_600_000);
  res.json({ result: await testAutomation(req.user, req.params.id) });
});
router.delete('/automations/:id', (req, res) => {
  deleteAutomation(req.user.id, req.params.id);
  res.json({ ok: true });
});

router.post('/tokens', (req, res) => res.status(201).json({ token: createToken(req.user.id, req.body) }));
router.delete('/tokens/:id', (req, res) => {
  deleteToken(req.user.id, req.params.id);
  res.json({ ok: true });
});
