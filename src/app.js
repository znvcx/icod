// Fabrique de l'application Express, sans effet de bord (ni écoute, ni veille).
import path from 'node:path';
import { readFileSync } from 'node:fs';
import express from 'express';
import { config } from './config.js';
import { initChannels } from './channels/index.js';
import { loadUser, requireAuth, requireAdmin, requireHeader } from './lib/auth.js';
import { adminExists } from './services/accounts.js';
import { registerAutomationJob } from './services/events.js';
import { registerContactJob } from './services/protocol.js';
import { registerExportJob } from './services/exports.js';
import { router as auth } from './routes/auth.js';
import { router as me } from './routes/me.js';
import { router as ai } from './routes/ai.js';
import { router as protocolRoutes } from './routes/protocol.js';
import { router as vault } from './routes/vault.js';
import { router as connections } from './routes/connections.js';
import { router as links } from './routes/links.js';
import { router as portal } from './routes/portal.js';
import { router as v1 } from './routes/v1.js';
import { router as admin } from './routes/admin.js';
import { publicSettings } from './services/settings.js';

const ROOT = path.resolve(import.meta.dirname, '..');
export const { version } = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  // require-trusted-types-for n'est pas posé : l'interface échappe tout par esc() et n'accepte aucun script en ligne.
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; worker-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: blob:; connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};
const BODY_ERRORS = { 'entity.parse.failed': 'Requête mal formée.', 'entity.too.large': 'Ce fichier ou ce texte est trop volumineux.' };

const nm = (p) => path.join(ROOT, 'node_modules', p);
const font = (name) => nm(`@fontsource-variable/${name}`);
const VENDOR = {
  'uqr.js': nm('uqr/dist/index.mjs'),
  ...Object.fromEntries(['argon2', 'blake2', 'utils', '_blake', '_md', '_u64'].map((f) => [`noble/${f}.js`, nm(`@noble/hashes/${f}.js`)])),
  ...Object.fromEntries(
    [['saira', 'titre', 'wdth'], ['brygada-1918', 'lettre'], ['atkinson-hyperlegible-next', 'texte'], ['atkinson-hyperlegible-mono', 'code']].flatMap(([f, as, axis = 'wght']) => [
      [`fonts/${as}.woff2`, `${font(f)}/files/${f}-latin-${axis}-normal.woff2`],
      [`fonts/${as}-ext.woff2`, `${font(f)}/files/${f}-latin-ext-${axis}-normal.woff2`],
    ])
  ),
};

export function initJobs() {
  registerAutomationJob();
  registerContactJob();
  registerExportJob();
}

export function createApp() {
  initChannels();
  initJobs();
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);
  app.use((req, res, next) => {
    res.set(HEADERS);
    if (config.secureCookies || req.secure) res.set('Strict-Transport-Security', 'max-age=31536000');
    next();
  });

  const api = express.Router();
  api.use((_req, res, next) => {
    res.set({ 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' });
    next();
  });
  // Un nouveau code rechiffre toutes les enveloppes du proche. Un corps aussi gros n'est lu qu'après la connexion : le lire bloque aussi la veille.
  api.use('/vault/contacts', loadUser, requireHeader, requireAuth, express.json({ limit: '16mb' }));
  api.use(express.json({ limit: '1mb' }));
  api.use((req, _res, next) => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) req.body = {};
    next();
  });
  api.use('/v1', v1);
  api.use(loadUser, requireHeader);
  api.get('/about', (_req, res) => res.json({ version, demo: config.demo, ...publicSettings(), setup: adminExists() ? null : { code: !!config.setupCode } }));
  api.use('/auth', auth);
  api.use('/portal', portal);
  api.use(requireAuth);
  api.use('/me/ai', ai);
  api.use('/me', me, protocolRoutes);
  api.use('/vault', vault);
  api.use('/connections', connections);
  api.use('/links', links);
  api.use('/admin', requireAdmin, admin);
  api.use((_req, res) => res.status(404).json({ error: 'Route inconnue.' }));
  api.use((err, _req, res, _next) => {
    if (!err.status) console.error('[api]', err);
    res.status(err.status || 500).json({ error: err.status ? BODY_ERRORS[err.type] || err.message : 'Erreur interne du serveur.', code: err.code });
  });
  app.use('/api', api);

  app.get('/vendor/{*file}', (req, res) => {
    const name = req.params.file.join('/');
    if (!Object.hasOwn(VENDOR, name)) return res.status(404).end();
    res.type(name.endsWith('.woff2') ? 'font/woff2' : 'text/javascript').sendFile(VENDOR[name], { headers: { 'Cache-Control': 'public, max-age=86400' }, dotfiles: 'allow' });
  });
  // L'ouvreuse hors ligne se télécharge, elle ne s'exécute pas ici.
  app.get('/ouvreuse.html', (_req, res) => res.download(path.join(config.root, 'docs', 'ouvreuse.html'), 'ouvreuse-icod.html'));
  app.use(express.static(config.publicDir, { setHeaders: (res) => res.set('Cache-Control', 'no-cache') }));
  app.use((_req, res) => res.status(404).type('text').send('Page introuvable.'));
  return app;
}
