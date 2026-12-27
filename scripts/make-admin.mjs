// Nomme un membre administrateur : npm run make-admin -- personne@exemple.org
import { initConfig, loadConfig } from '../src/config.js';
import { initDb } from '../src/db/index.js';

const config = initConfig(loadConfig());
const { q } = initDb(config.dbPath);
const email = String(process.argv[2] || '').trim().toLowerCase();
if (!email) console.log('Usage : npm run make-admin -- personne@exemple.org');
else console.log(q.run("UPDATE users SET role = 'admin' WHERE email = ?", email).changes ? `${email} est administrateur.` : `Aucun compte avec l’adresse ${email}.`);
process.exit(0);
