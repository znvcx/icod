import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'icod-totp-'));
Object.assign(process.env, { DATA_DIR: dir, APP_SECRET: 'x'.repeat(40) });
const { newTotpSecret, totpAt, checkTotp, same } = await import('../src/lib/crypto.js');
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('TOTP : vecteurs RFC 6238 (SHA-1, 6 chiffres), tolérance et anti-rejeu', () => {
  // Secret ASCII "12345678901234567890" en Base32 (RFC 6238, annexe B)
  const rfcSecret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
  assert.equal(totpAt(rfcSecret, 1), '287082');
  assert.equal(totpAt(rfcSecret, 37037036), '081804');
  assert.equal(totpAt(rfcSecret, 41152263), '005924');

  assert.match(newTotpSecret(), /^[A-Z2-7]{32}$/);

  const now = 1_700_000_010_000;
  const step = Math.floor(now / 30_000);
  const codeNow = totpAt(rfcSecret, step);
  const codePrev = totpAt(rfcSecret, step - 1);
  const codeNext = totpAt(rfcSecret, step + 1);
  const codeOld = totpAt(rfcSecret, step - 2);
  const codeFuture = totpAt(rfcSecret, step + 2);

  // Pas courant et tolérance de ±1 pas, espaces ignorés
  assert.equal(checkTotp(rfcSecret, codeNow, 0, now), step);
  assert.equal(checkTotp(rfcSecret, `${codeNow.slice(0, 3)} ${codeNow.slice(3)}`, 0, now), step);
  assert.equal(checkTotp(rfcSecret, codePrev, 0, now), step - 1);
  assert.equal(checkTotp(rfcSecret, codeNext, 0, now), step + 1);

  // Anti-rejeu : un pas déjà utilisé (<= last) est refusé
  assert.equal(checkTotp(rfcSecret, codeNow, step, now), 0);
  assert.equal(checkTotp(rfcSecret, codePrev, step, now), 0);
  assert.equal(checkTotp(rfcSecret, codeNext, step, now), step + 1);

  // Hors fenêtre ou invalide : refusé
  assert.equal(checkTotp(rfcSecret, codeOld, 0, now), 0);
  assert.equal(checkTotp(rfcSecret, codeFuture, 0, now), 0);
  assert.equal(checkTotp(rfcSecret, '0000000', 0, now), 0);
  assert.equal(checkTotp(rfcSecret, '12345é', 0, now), 0);
  assert.equal(same('123456', '12345é'), false);
  assert.equal(same('12345é', '12345é'), true);
  assert.equal(checkTotp(rfcSecret, null, 0, now), 0);
});
