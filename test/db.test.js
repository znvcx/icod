import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db/index.js';

test('openDb et transactions imbriquées avec SAVEPOINT', () => {
  const { db, q, tx } = openDb(':memory:');
  try {
    q.run('CREATE TABLE t (id INTEGER PRIMARY KEY, val TEXT)');
    tx(() => {
      q.run('INSERT INTO t (id, val) VALUES (1, ?)', 'outer');
      assert.throws(() => {
        tx(() => {
          q.run('INSERT INTO t (id, val) VALUES (2, ?)', 'inner');
          throw new Error('rollback inner');
        });
      }, /rollback inner/);
      tx(() => {
        q.run('INSERT INTO t (id, val) VALUES (3, ?)', 'kept');
      });
    });
    assert.deepEqual(
      q.all('SELECT id, val FROM t ORDER BY id').map((r) => ({ id: r.id, val: r.val })),
      [
        { id: 1, val: 'outer' },
        { id: 3, val: 'kept' },
      ]
    );
  } finally {
    db.close();
  }
});
