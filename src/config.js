import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const root = path.resolve(import.meta.dirname, '..');

/**
 * Secret du serveur : il protège les clés d'envoi (Mailgun…) et ajoute une seconde couche
 * autour des blocs déjà chiffrés par les navigateurs. Il vit à part de la base : une copie
 * de la base seule ne donne rien à attaquer, même à qui détient le code d'un proche.
 */
function loadSecret(env, dataDir) {
  if (env.APP_SECRET) {
    const secret = env.APP_SECRET.trim();
    if (secret.length < 32) throw new Error('APP_SECRET doit compter au moins 32 caractères aléatoires (openssl rand -hex 32).');
    return secret;
  }
  const file = path.resolve(root, env.SECRET_FILE || '.secret');
  if (!fs.existsSync(file)) {
    // Une base déjà remplie sans son secret serait illisible : mieux vaut s'arrêter que d'en créer un autre.
    if (fs.existsSync(path.join(dataDir, 'icod.db'))) throw new Error(`Le secret ${file} est introuvable alors que la base existe. Restaure-le depuis ta sauvegarde.`);
    fs.writeFileSync(file, crypto.randomBytes(32).toString('hex'), { mode: 0o600, flag: 'wx' });
    console.log(`[config] Secret généré dans ${file}. Sauvegarde-le à part de la base : sans lui, tout devient illisible.`);
  }
  const secret = fs.readFileSync(file, 'utf8').trim();
  if (secret.length < 32) throw new Error(`Le fichier de secret ${file} est vide ou trop court : restaure sa valeur.`);
  return secret;
}

const int = (v, d) => (Number.isFinite(Number.parseInt(v, 10)) ? Number.parseInt(v, 10) : d);
const bool = (v, d) => (v === undefined || v === '' ? d : ['true', '1', 'yes', 'on'].includes(String(v).toLowerCase()));

/** Charge la configuration et prépare le dossier de données / secret (sans effet de bord à l'import). */
export function loadConfig(env = process.env) {
  const dataDir = path.resolve(root, env.DATA_DIR || 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  return {
    root,
    dataDir,
    publicDir: path.join(root, 'public'),
    dbPath: path.join(dataDir, 'icod.db'),
    host: env.HOST || '127.0.0.1',
    port: int(env.PORT, 3400),
    secret: loadSecret(env, dataDir),
    secureCookies: bool(env.SECURE_COOKIES, false),
    trustProxy: env.TRUST_PROXY || 'loopback',
    // Valeurs de départ de deux réglages d'administration : l'installateur (YunoHost…) connaît l'adresse et le choix d'accès.
    publicUrl: (env.PUBLIC_URL || '').replace(/\/+$/, ''),
    openRegistration: bool(env.ALLOW_REGISTRATION, true),
    setupCode: env.SETUP_CODE || '',
    basePath: '/' + (env.BASE_PATH || '').replace(/^\/+|\/+$/g, ''),
    // Statistiques communes, envoyées seulement si l'administrateur dit oui. Vide : la question n'est pas posée.
    telemetryUrl: env.TELEMETRY_URL ?? 'https://ping.zrx.one/',
    // Canal « essai » : garde les messages en mémoire au lieu de les envoyer (tests et démonstration).
    demo: bool(env.ICOD_DEMO, false),
  };
}

export let config = null;
export function initConfig(cfg = loadConfig()) {
  config = cfg;
  return config;
}
