import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// Colonnes ajoutées après la première version : [table, colonne, type]. Une base existante les reçoit au démarrage.
const ADDED = [['protocols', 'postponed_until', 'INTEGER']];
const clean = (params) => params.map((p) => (p === undefined ? null : typeof p === 'boolean' ? Number(p) : p));

/** Ouvre une base SQLite, applique le schéma et renvoie { db, q, tx } (sans effet de bord à l'import). */
export function openDb(dbPath) {
  const instance = new DatabaseSync(dbPath);
  instance.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA trusted_schema = OFF; PRAGMA secure_delete = ON;');
  instance.exec(fs.readFileSync(path.join(import.meta.dirname, 'schema.sql'), 'utf8'));
  if (dbPath !== ':memory:' && process.platform !== 'win32') fs.chmodSync(dbPath, 0o600);

  for (const [table, column, type] of ADDED) {
    if (!instance.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column)) instance.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
  }

  const cache = new Map();
  const stmt = (sql) => {
    if (!cache.has(sql)) cache.set(sql, instance.prepare(sql));
    return cache.get(sql);
  };
  const queries = {
    one: (sql, ...p) => stmt(sql).get(...clean(p)),
    all: (sql, ...p) => stmt(sql).all(...clean(p)),
    run: (sql, ...p) => stmt(sql).run(...clean(p)),
  };

  /** Exécute fn (synchrone) dans une transaction ; un tx imbriqué utilise un SAVEPOINT SQLite. */
  let depth = 0;
  function runTx(fn) {
    if (depth === 0) {
      instance.exec('BEGIN IMMEDIATE');
      depth++;
      try {
        const result = fn();
        instance.exec('COMMIT');
        return result;
      } catch (err) {
        instance.exec('ROLLBACK');
        throw err;
      } finally {
        depth--;
      }
    }
    const sp = `sp_${depth}`;
    instance.exec(`SAVEPOINT ${sp}`);
    depth++;
    try {
      const result = fn();
      instance.exec(`RELEASE SAVEPOINT ${sp}`);
      return result;
    } catch (err) {
      instance.exec(`ROLLBACK TO SAVEPOINT ${sp}`);
      instance.exec(`RELEASE SAVEPOINT ${sp}`);
      throw err;
    } finally {
      depth--;
    }
  }

  return { db: instance, q: queries, tx: runTx };
}

export let db = null;
export let q = null;
export let tx = null;

export function initDb(dbPath) {
  const opened = openDb(dbPath);
  db = opened.db;
  q = opened.q;
  tx = opened.tx;
  return opened;
}
