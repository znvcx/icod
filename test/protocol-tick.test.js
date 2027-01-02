import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { member, q, protocol, skip, close } from './helpers.mjs';

after(close);

test('tick : ignore les comptes sans échéance ni enveloppe imminente', async () => {
  const idle = await member('idle-tick@exemple.org');
  await idle.channel();
  await idle.contact('Noé');
  await idle.ok('POST', '/me/protocol/start');

  const paused = await member('paused-tick@exemple.org');
  await paused.channel();
  await paused.contact('Noé');
  await paused.ok('POST', '/me/protocol/start');
  await paused.ok('POST', '/me/protocol/pause', { days: 5 });

  const released = await member('released-tick@exemple.org');
  await released.channel();
  const k = await released.contact('Léo');
  const envLater = await released.envelope({ title: 'Plus tard' }, [k], { delayHours: 48 });
  await released.ok('POST', '/me/protocol/start');
  for (const h of [24 * 8, 24, 24, 25]) await skip(released.id, h);
  assert.equal(protocol.protocolOf(released.id).status, 'released');
  assert.equal(q.one('SELECT released_at FROM envelopes WHERE id = ?', envLater).released_at, null);

  let perUserQueries = 0;
  const origOne = q.one;
  const origAll = q.all;
  q.one = (sql, ...args) => {
    if (/SELECT \* FROM (protocols|contacts|envelopes)\b/.test(sql)) perUserQueries++;
    return origOne(sql, ...args);
  };
  q.all = (sql, ...args) => {
    if (/SELECT \* FROM (protocols|contacts|envelopes)\b/.test(sql)) perUserQueries++;
    return origAll(sql, ...args);
  };
  try {
    await protocol.tick();
  } finally {
    q.one = origOne;
    q.all = origAll;
  }
  assert.equal(perUserQueries, 0);

  await skip(released.id, 49);
  assert.ok(q.one('SELECT released_at FROM envelopes WHERE id = ?', envLater).released_at);
});
