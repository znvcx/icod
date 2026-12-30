// Administration de l'instance ; la logique vit dans src/services/admin.js.
import { Router } from 'express';
import { setSettings } from '../services/settings.js';
import { getAdminDashboard, updateUser, deleteUser } from '../services/admin.js';
import { telemetryStatus, setTelemetry } from '../services/telemetry.js';
import { HttpError } from '../lib/util.js';

export const router = Router();

router.get('/', (req, res) => res.json(getAdminDashboard(req.user.id)));
router.put('/settings', (req, res) => {
  setSettings(req.body);
  res.json({ ok: true });
});
router.get('/telemetry', (_req, res) => res.json(telemetryStatus()));
router.post('/telemetry', (req, res) => {
  if (typeof req.body.enabled !== 'boolean') throw new HttpError(400, 'Réponds par oui ou par non.');
  res.json(setTelemetry(req.body.enabled));
});
router.patch('/users/:id', (req, res) => {
  updateUser(req.user.id, req.params.id, req.body);
  res.json({ ok: true });
});
router.delete('/users/:id', (req, res) => {
  deleteUser(req.user.id, req.params.id);
  res.json({ ok: true });
});
