import test from 'node:test';
import assert from 'node:assert/strict';
import * as c from '../public/js/crypto.js';

test('chiffrer puis déchiffrer, et refuser un autre contexte ou un bloc modifié', async () => {
  const key = c.randomBytes(32);
  const sealed = await c.seal(key, { a: 'été' }, 'x/1');
  assert.deepEqual(await c.open(key, sealed, 'x/1'), { a: 'été' });
  await assert.rejects(c.open(key, sealed, 'x/2'));
  await assert.rejects(c.open(c.randomBytes(32), sealed, 'x/1'));
  const bytes = c.unb64(sealed);
  bytes[20] ^= 1;
  await assert.rejects(c.open(key, c.b64(bytes), 'x/1'));
});

test('la taille chiffrée ne trahit pas la longueur exacte', async () => {
  const key = c.randomBytes(32);
  const sizes = await Promise.all(['', 'a'.repeat(200), 'b'.repeat(900)].map(async (t) => (await c.seal(key, { t }, 'x', 1024)).length));
  assert.equal(new Set(sizes).size, 1);
});

test('codes : lisibles, tolérants à la saisie, refusés si incomplets', () => {
  const code = c.newCode();
  assert.match(code, /^([0-9A-HJKMNP-TV-Z]{5}-){5}[0-9A-HJKMNP-TV-Z]{5}$/);
  assert.equal(c.cleanCode(code.toLowerCase().replaceAll('-', ' ')), code);
  assert.equal(c.cleanCode('OIL00-00000-00000-00000-00000-00000'), '01100-00000-00000-00000-00000-00000');
  assert.equal(c.cleanCode(code.slice(1)), null);
});

test('Shamir : toute combinaison de k fragments suffit, k-1 jamais', () => {
  for (let run = 0; run < 20; run++) {
    const secret = c.randomBytes(32);
    const s = c.split(secret, 5, 3);
    for (let a = 0; a < 5; a++)
      for (let b = a + 1; b < 5; b++) {
        assert.notDeepEqual(c.combine([s[a], s[b]]), secret);
        for (let d = b + 1; d < 5; d++) assert.deepEqual(c.combine([s[d], s[a], s[b]]), secret);
      }
  }
  assert.throws(() => c.split(c.randomBytes(32), 2, 3));
});

test('Shamir : vecteur connu de GF(256) (polynôme AES)', () => {
  // f(x) = 0x42 + 0x57·x ; 0x57·2 = 0xae, 0x57·3 = 0xf9
  const share = (x, y) => `${x}.${c.b64(Uint8Array.of(y))}`;
  assert.deepEqual([...c.combine([share(2, 0x42 ^ 0xae), share(3, 0x42 ^ 0xf9)])], [0x42]);
});

const pack = async (quorum, n = 3) => {
  const vaultKey = c.randomBytes(32);
  const recipients = Array.from({ length: n }, (_, i) => ({ id: `c${i}`, code: c.newCode() }));
  const packed = await c.packEnvelope({ id: 'e1', revision: 4, content: { title: 'Lettre', body: 'Secret' }, recipients, quorum, vaultKey });
  const env = (i) => ({ id: 'e1', revision: 4, quorum, content: packed.content, payload: packed.recipients[i].payload });
  return { vaultKey, recipients, packed, env };
};

test('enveloppe simple : chaque proche ouvre avec son code, pas avec celui d’un autre', async () => {
  const { vaultKey, recipients, packed, env } = await pack(1);
  assert.equal((await c.openOwn({ id: 'e1', ...packed }, vaultKey)).body, 'Secret');
  const part = await c.openPayload(env(1), 'c1', recipients[1].code);
  assert.equal((await c.openContent(env(1), part)).body, 'Secret');
  await assert.rejects(c.openPayload(env(1), 'c1', recipients[0].code));
  assert.ok(!JSON.stringify(packed).includes('Secret'));
});

test('enveloppe à plusieurs : un fragment ne suffit pas, l’échange passe par des blocs illisibles', async () => {
  const { recipients, env } = await pack(2);
  const a = await c.openPayload(env(0), 'c0', recipients[0].code);
  const b = await c.openPayload(env(2), 'c2', recipients[2].code);
  assert.equal(a.key, undefined);
  assert.equal(await c.openContent(env(0), a), null);
  const relayed = await c.sealShare(b, env(2));
  assert.ok(!relayed.includes(b.share));
  assert.equal((await c.openContent(env(0), a, [await c.openShare(a, env(0), relayed)])).body, 'Secret');
});

test('le secret de connexion ne permet pas de retrouver la clé du coffre', async () => {
  const k = await c.passwordKeys(c.randomBytes(32));
  assert.notEqual(k.auth, c.b64(k.kek));
});
