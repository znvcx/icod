-- Les instants du déroulé sont en millisecondes (UTC). Les colonnes « _e » sont chiffrées par le serveur (src/lib/crypto.js) ;
-- celles marquées E2E l'étaient déjà par le navigateur : le serveur ne peut pas lire leur contenu.
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
  disabled INTEGER NOT NULL DEFAULT 0,
  salt TEXT NOT NULL,
  auth_hash TEXT NOT NULL,
  vault_e TEXT NOT NULL,          -- E2E : clé du coffre, sous le mot de passe
  recovery_hash TEXT NOT NULL,
  recovery_e TEXT NOT NULL,       -- E2E : clé du coffre, sous le code de secours
  totp_e TEXT,
  totp_on INTEGER NOT NULL DEFAULT 0,
  totp_last INTEGER NOT NULL DEFAULT 0,
  pin_hash TEXT,
  duress_hash TEXT,
  created_at INTEGER NOT NULL,
  seen_at INTEGER
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device TEXT,
  created_at INTEGER NOT NULL,
  used_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS protocols (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'setup' CHECK (status IN ('setup', 'active', 'paused', 'released')),
  config TEXT NOT NULL DEFAULT '{}',
  last_checkin INTEGER,
  next_due INTEGER,
  sent TEXT NOT NULL DEFAULT '[]', -- instants des rappels partis
  fail_since INTEGER,
  alert_at INTEGER,
  released_at INTEGER,
  paused_until INTEGER,
  postponed_until INTEGER -- report accordé par une personne de confiance
);
CREATE TABLE IF NOT EXISTS checkin_links (
  hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS contacts (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  email TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  guardian INTEGER NOT NULL DEFAULT 0,
  notify INTEGER NOT NULL DEFAULT 1,
  sealed_e TEXT NOT NULL,         -- E2E : code du proche, sous la clé du coffre
  lock_e TEXT NOT NULL,           -- E2E : preuve, sous le code du proche
  proof_hash TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  token_e TEXT NOT NULL,
  tested_at INTEGER,
  invited_at INTEGER,
  notified_at INTEGER,
  confirmed_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS contacts_user ON contacts(user_id);

CREATE TABLE IF NOT EXISTS envelopes (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  content_e TEXT NOT NULL,        -- E2E
  owner_key_e TEXT NOT NULL,      -- E2E
  delay_hours INTEGER NOT NULL DEFAULT 0,
  quorum INTEGER NOT NULL DEFAULT 1,
  released_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS envelopes_user ON envelopes(user_id);
CREATE TABLE IF NOT EXISTS recipients (
  envelope_id TEXT NOT NULL REFERENCES envelopes(id) ON DELETE CASCADE,
  contact_id TEXT NOT NULL REFERENCES contacts(id),
  payload_e TEXT NOT NULL,        -- E2E : clé ou fragment, sous le code du proche
  share_e TEXT,                   -- E2E : fragment confié aux autres destinataires
  opened_at INTEGER,
  PRIMARY KEY (envelope_id, contact_id)
);
CREATE TABLE IF NOT EXISTS files (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  envelope_id TEXT REFERENCES envelopes(id) ON DELETE CASCADE,
  size INTEGER NOT NULL,
  data BLOB NOT NULL,             -- E2E, puis seconde couche du serveur
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS files_envelope ON files(envelope_id);

CREATE TABLE IF NOT EXISTS channels (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  driver TEXT NOT NULL,
  label TEXT NOT NULL,
  config_e TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  position INTEGER NOT NULL DEFAULT 0,
  ok_at INTEGER,
  error TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS automations (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  events TEXT NOT NULL,
  delay_hours INTEGER NOT NULL DEFAULT 0,
  config_e TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  ran_at INTEGER,
  result TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS tokens (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  hash TEXT NOT NULL UNIQUE,
  scopes TEXT NOT NULL,
  used_at INTEGER,
  created_at INTEGER NOT NULL
);
-- Applications reliées : au déclenchement, chacune prépare un export lisible pour les proches choisis (docs/TRANSMISSION.md).
CREATE TABLE IF NOT EXISTS links (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  config_e TEXT NOT NULL,         -- adresse, jeton et dernière description donnée par l'application
  sections TEXT NOT NULL DEFAULT '[]', -- vide : toutes, y compris celles ajoutées plus tard
  delay_hours INTEGER NOT NULL DEFAULT 48,
  enabled INTEGER NOT NULL DEFAULT 1,
  checked_at INTEGER,
  fail_since INTEGER,
  alerted INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS links_user ON links(user_id);
CREATE TABLE IF NOT EXISTS link_contacts (
  link_id TEXT NOT NULL REFERENCES links(id) ON DELETE CASCADE,
  contact_id TEXT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  PRIMARY KEY (link_id, contact_id)
);
-- Où déposer une copie des exports, en plus de la page du proche.
CREATE TABLE IF NOT EXISTS destinations (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  driver TEXT NOT NULL,
  label TEXT NOT NULL,
  config_e TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  checked_at INTEGER,
  fail_since INTEGER,
  alerted INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS destinations_user ON destinations(user_id);
-- released_at vide : un essai, visible du titulaire seul et effacé après un jour.
CREATE TABLE IF NOT EXISTS exports (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  link_id TEXT NOT NULL REFERENCES links(id) ON DELETE CASCADE,
  released_at INTEGER,
  status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'building', 'ready', 'failed')),
  remote_id TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_at INTEGER NOT NULL,
  error TEXT,
  name TEXT,
  size INTEGER,
  announced INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS exports_link ON exports(link_id);
CREATE TABLE IF NOT EXISTS export_parts (
  export_id TEXT NOT NULL REFERENCES exports(id) ON DELETE CASCADE,
  n INTEGER NOT NULL,
  data BLOB NOT NULL,             -- chiffré par le serveur, morceau par morceau
  PRIMARY KEY (export_id, n)
);
CREATE TABLE IF NOT EXISTS export_copies (
  export_id TEXT NOT NULL REFERENCES exports(id) ON DELETE CASCADE,
  destination_id TEXT NOT NULL REFERENCES destinations(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'done', 'failed')),
  ref_e TEXT,
  url TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_at INTEGER NOT NULL,
  error TEXT,
  PRIMARY KEY (export_id, destination_id)
);
-- File d'envoi : rien ne se perd si un service ne répond pas.
CREATE TABLE IF NOT EXISTS jobs (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  dedupe TEXT UNIQUE,
  payload_e TEXT NOT NULL,
  release INTEGER NOT NULL DEFAULT 0, -- annulé si la personne donne signe de vie
  attempts INTEGER NOT NULL DEFAULT 0,
  next_at INTEGER NOT NULL,
  error TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS jobs_next ON jobs(next_at);
CREATE TABLE IF NOT EXISTS journal (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  at INTEGER NOT NULL,
  event TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS journal_user ON journal(user_id, id);

-- Moteurs IA personnels (clé chiffrée côté serveur, jamais renvoyée au navigateur).
CREATE TABLE IF NOT EXISTS ai_engines (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  label TEXT,
  api_key_e TEXT,
  key_hint TEXT,
  base_url TEXT,
  is_default INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'ok',
  last_error TEXT,
  last_error_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS ai_engines_user ON ai_engines(user_id);
