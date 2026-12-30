import { initConfig, loadConfig } from './config.js';
import { initDb } from './db/index.js';
import { createApp, initJobs } from './app.js';
import { startCleanup } from './lib/auth.js';
import { adminExists } from './services/accounts.js';
import { tick } from './services/protocol.js';
import { getSetting } from './services/settings.js';
import { startTelemetry } from './services/telemetry.js';
import { safeRequest } from './lib/net.js';

const config = initConfig(loadConfig());
const { db } = initDb(config.dbPath);

const server = createApp().listen(config.port, config.host, () => {
  console.log(`\n  ICOD veille sur http://${config.host === '0.0.0.0' ? 'localhost' : config.host}:${config.port}\n`);
  if (!adminExists()) console.log(config.setupCode ? '  Crée le premier compte avec le code d’installation pour devenir administrateur.' : '  Le premier compte créé deviendra administrateur.');
});

initJobs();
startCleanup();
startTelemetry(); // n'envoie rien sans l'accord de l'administrateur
const watch = () => tick().catch((err) => console.error('[veille]', err));
watch();
const watchTimer = setInterval(watch, 60_000);
// Prévient une surveillance extérieure que la veille tourne encore : si l'appel cesse, c'est elle qui alerte.
const heartbeatTimer = setInterval(() => {
  const url = getSetting('heartbeatUrl');
  if (url && Date.now() - (getSetting('state.lastTick') || 0) < 300_000) {
    safeRequest(url, { method: 'GET', timeout: 15_000 })
      .then((res) => {
        if (!res.ok) console.error('[surveillance]', `HTTP ${res.status}`);
      })
      .catch((err) => console.error('[surveillance]', err.message));
  }
}, 300_000);

let stopping = false;
for (const signal of ['SIGTERM', 'SIGINT'])
  process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    clearInterval(watchTimer);
    clearInterval(heartbeatTimer);
    const end = () => {
      db.close();
      process.exit(0);
    };
    server.close(end);
    server.closeIdleConnections();
    setTimeout(end, 5000).unref();
  });
