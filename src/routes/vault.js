// Proches, enveloppes, pièces jointes. Les contenus arrivent déjà chiffrés ; la logique vit dans src/services/vault.js.
import express, { Router } from 'express';
import { sendFile } from '../services/files.js';
import { getSetting } from '../services/settings.js';
import { rateLimit } from '../lib/auth.js';
import { createContact, updateContact, renewContactCode, deleteContact, sendContactInvite, contactBundle, putEnvelope, deleteEnvelope, storeFile, fileOf } from '../services/vault.js';

export const router = Router();

router.post('/contacts', (req, res) => {
  createContact(req.user.id, req.body);
  res.status(201).json({ ok: true });
});
router.patch('/contacts/:id', (req, res) => {
  updateContact(req.user.id, req.params.id, req.body);
  res.json({ ok: true });
});
router.put('/contacts/:id/code', (req, res) => {
  renewContactCode(req.user.id, req.params.id, req.body);
  res.json({ ok: true });
});
router.delete('/contacts/:id', (req, res) => {
  deleteContact(req.user.id, req.params.id, req.body.envelopes);
  res.json({ ok: true });
});
router.post('/contacts/:id/invite', async (req, res) => {
  rateLimit(`invite:${req.user.id}`, 20, 3_600_000);
  await sendContactInvite(req.user, req.params.id);
  res.json({ ok: true });
});
router.get('/contacts/:id/bundle', (req, res) => res.json(contactBundle(req.user, req.params.id)));

router.put('/envelopes/:id', (req, res) => {
  putEnvelope(req.user.id, req.params.id, req.body);
  res.json({ ok: true });
});
router.delete('/envelopes/:id', (req, res) => {
  deleteEnvelope(req.user.id, req.params.id);
  res.json({ ok: true });
});

router.put('/files/:id', (req, res, next) => express.raw({ type: 'application/octet-stream', limit: getSetting('maxFileMb') * 1048576 + 1024 })(req, res, next), (req, res) => {
  storeFile(req.user.id, req.params.id, req.body);
  res.status(201).json({ ok: true });
});
router.get('/files/:id', (req, res) => {
  sendFile(res, fileOf(req.user.id, req.params.id));
});
