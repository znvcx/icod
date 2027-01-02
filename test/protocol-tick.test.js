import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { member, q, protocol, skip, close } from './helpers.mjs';
import { DRIVERS } from '../src/channels/index.js';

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

test('tick : libère une enveloppe différée échue pendant le rappel d’un autre compte', async () => {
  const sender = await member('sender-tick@exemple.org');
  await sender.channel();
  await sender.contact('Noé');
  await sender.ok('POST', '/me/protocol/start');

  const delayed = await member('delayed-tick@exemple.org');
  await delayed.channel();
  const k = await delayed.contact('Léo');
  const envId = await delayed.envelope({ title: 'Différée' }, [k], { delayHours: 1 });
  await delayed.ok('POST', '/me/protocol/start');
  for (const h of [24 * 8, 24, 24, 25]) await skip(delayed.id, h);
  assert.equal(protocol.protocolOf(delayed.id).status, 'released');
  assert.equal(q.one('SELECT released_at FROM envelopes WHERE id = ?', envId).released_at, null);

  const t0 = Date.now();
  let fakeNow = t0;
  q.run('UPDATE protocols SET next_due = ? WHERE user_id = ?', t0 - 1_000, sender.id);
  q.run('UPDATE protocols SET released_at = ? WHERE user_id = ?', t0 - 3_600_000 + 1_000, delayed.id);

  const origDateNow = Date.now;
  const origSend = DRIVERS.essai.send;
  Date.now = () => fakeNow;
  DRIVERS.essai.send = async (c, m) => {
    fakeNow += 5_000;
    return origSend(c, m);
  };
  try {
    await protocol.tick();
  } finally {
    Date.now = origDateNow;
    DRIVERS.essai.send = origSend;
  }

  assert.ok(q.one('SELECT released_at FROM envelopes WHERE id = ?', envId).released_at);
});
