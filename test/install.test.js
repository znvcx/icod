// Réglages de départ donnés par l'installateur (PUBLIC_URL, ALLOW_REGISTRATION).
import test from 'node:test';
import assert from 'node:assert/strict';

Object.assign(process.env, { PUBLIC_URL: 'https://un.exemple.org/icod/', ALLOW_REGISTRATION: '0' });
const { q, setSettings, close, member } = await import('./helpers.mjs');
const { getSetting, publicSettings } = await import('../src/services/settings.js');
test.after(close);

test('l’adresse et l’accès viennent de l’installation, sans être figés en base', async () => {
  await member('admin@exemple.org');
  assert.equal(getSetting('publicUrl'), 'https://un.exemple.org/icod');
  assert.equal(publicSettings().registration, 'closed');
  const stored = () => q.all("SELECT key FROM settings WHERE key IN ('publicUrl', 'registration')").length;
  assert.equal(stored(), 0);
  setSettings({ publicUrl: 'https://un.exemple.org/icod', registration: 'closed' }); // panneau enregistré sans rien changer
  assert.equal(stored(), 0);
  await assert.rejects(member('autre@exemple.org'), /fermées/);
  setSettings({ registration: 'open' });
  assert.equal(stored(), 1);
  setSettings({ registration: 'closed' });
  assert.equal(getSetting('registration'), 'closed');
  assert.equal(stored(), 0);
});
