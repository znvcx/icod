import test from 'node:test';
import assert from 'node:assert/strict';
import { build, current } from '../scripts/build-offline.mjs';

test('l’ouvreuse publiée correspond à la cryptographie actuelle (sinon : npm run build:offline)', () => {
  assert.equal(current(), build());
  assert.ok(!/\bfetch\(|https?:\/\/|\bimport /.test(current()));
});
