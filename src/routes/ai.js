import { Router } from 'express';
import { rateLimit } from '../lib/auth.js';
import { PROVIDERS } from '../llm/index.js';
import * as ai from '../services/ai.js';

export const router = Router();

router.get('/providers', (_req, res) => res.json({ providers: PROVIDERS }));
router.get('/engines', (req, res) => res.json({ engines: ai.listEngines(req.user.id).map(ai.publicEngine) }));

router.post('/engines', async (req, res) => res.status(201).json(await ai.addEngine(req.user.id, req.body)));
router.patch('/engines/:id', async (req, res) => res.json(await ai.updateEngine(req.user.id, req.params.id, req.body)));
router.post('/engines/:id/default', (req, res) => {
  ai.setDefault(req.user.id, req.params.id);
  res.json({ ok: true });
});
router.post('/engines/:id/test', async (req, res) => {
  rateLimit(`ai-test:${req.user.id}`, 30);
  res.json(await ai.testEngine(req.user.id, req.params.id));
});
router.delete('/engines/:id', (req, res) => {
  ai.removeEngine(req.user.id, req.params.id);
  res.json({ ok: true });
});

router.post('/models', async (req, res) => {
  rateLimit(`ai-models:${req.user.id}`, 60);
  res.json({ models: await ai.availableModels(req.user.id, req.body) });
});

router.post('/assist', async (req, res) => {
  rateLimit(`ai-assist:${req.user.id}`, 40);
  res.json(await ai.runTask(req.user.id, req.body));
});
