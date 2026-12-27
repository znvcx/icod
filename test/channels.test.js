import test from 'node:test';
import assert from 'node:assert/strict';
import { DRIVERS, describeDrivers, checkConfig, visibleConfig } from '../src/channels/index.js';
import { basic, sender } from '../src/channels/_http.js';

test('describeDrivers expose les pilotes sans leur fonction send', () => {
  const list = describeDrivers();
  assert.ok(list.length >= 9);
  for (const d of list) {
    assert.ok(d.id && d.name && d.kind && Array.isArray(d.fields));
    assert.equal(d.send, undefined);
    assert.ok(['email', 'phone', 'self'].includes(d.kind));
  }
});

test('checkConfig valide les champs requis, secrets, e-mails, URL et retours à la ligne', () => {
  const driver = {
    id: 'test',
    fields: [
      { key: 'apiKey', label: 'Clé API', type: 'secret', required: true, header: true },
      { key: 'from', label: 'Expéditeur', type: 'email', required: true },
      { key: 'url', label: 'Adresse', type: 'url' },
      { key: 'region', label: 'Région', type: 'select', options: { eu: 'Europe', us: 'US' } },
      { key: 'note', label: 'Note', type: 'text', pattern: '^[a-z0-9-]+$' },
    ],
  };

  // Valeurs valides + secret conservé si vide
  const first = checkConfig(driver, { apiKey: 'secret-1', from: 'veille@exemple.org', url: 'https://exemple.org/hook', region: 'invalid', note: 'abc-1' });
  assert.deepEqual(first, { apiKey: 'secret-1', from: 'veille@exemple.org', url: 'https://exemple.org/hook', region: 'eu', note: 'abc-1' });

  const updated = checkConfig(driver, { apiKey: '', from: 'autre@exemple.org', url: '', region: 'us', note: '' }, first);
  assert.equal(updated.apiKey, 'secret-1');
  assert.equal(updated.region, 'us');

  // Champs invalides refusés
  assert.throws(() => checkConfig(driver, { from: 'veille@exemple.org' }), /Clé API/);
  assert.throws(() => checkConfig(driver, { apiKey: 'k', from: 'pas-un-email' }), /adresse invalide/i);
  assert.throws(() => checkConfig(driver, { apiKey: 'k', from: 'a@b.org', url: 'pas une url' }), /adresse web invalide/i);
  assert.throws(() => checkConfig(driver, { apiKey: 'k', from: 'a@b.org', url: 'ftp://exemple.org' }), /adresse web invalide/i);
  assert.throws(() => checkConfig(driver, { apiKey: 'k', from: 'a@b.org', url: 'javascript:alert(1)' }), /adresse web invalide/i);
  assert.throws(() => checkConfig(driver, { apiKey: 'Bearer …', from: 'a@b.org' }), /caractères non acceptés/i);
  assert.throws(() => checkConfig(driver, { apiKey: 'k€1', from: 'a@b.org' }), /caractères non acceptés/i);
  assert.equal(checkConfig(driver, { apiKey: 'Custom key="café"', from: 'a@b.org' }).apiKey, 'Custom key="café"');
  assert.throws(() => checkConfig(driver, { apiKey: 'k', from: 'a@b.org', note: 'MAJ!' }), /format inattendu/i);
  assert.throws(() => checkConfig(driver, { apiKey: 'k\nmalicious', from: 'a@b.org' }), /une seule ligne/i);
});

test('visibleConfig ne révèle jamais la valeur des secrets', () => {
  const driver = DRIVERS.resend;
  const shown = visibleConfig(driver, { apiKey: 're_super_secret', from: 'veille@exemple.org', fromName: 'ICOD' });
  assert.equal(shown.apiKey, true);
  assert.equal(shown.from, 'veille@exemple.org');
  assert.equal(shown.fromName, 'ICOD');

  const empty = visibleConfig(driver, { apiKey: '', from: 'veille@exemple.org', fromName: '' });
  assert.equal(empty.apiKey, false);
});

test('_http : basic et sender formatent proprement les en-têtes', () => {
  assert.equal(basic('api', 'key'), `Basic ${Buffer.from('api:key').toString('base64')}`);
  assert.equal(sender({ from: 'veille@exemple.org' }), 'veille@exemple.org');
  assert.equal(sender({ from: 'veille@exemple.org', fromName: 'Camille "test" <x>\\' }), '"Camille test x" <veille@exemple.org>');
});
