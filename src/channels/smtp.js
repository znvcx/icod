import dns from 'node:dns/promises';
import nodemailer from 'nodemailer';
import { isPrivateIp } from '../lib/net.js';
import { getSetting } from '../services/settings.js';
import { HttpError } from '../lib/util.js';
import { FROM, sender } from './_http.js';

export default {
  id: 'smtp', name: 'SMTP', kind: 'email', about: 'E-mails par n’importe quel serveur de messagerie.',
  fields: [
    { key: 'host', label: 'Serveur', type: 'text', required: true, target: true,placeholder: 'smtp.exemple.org' },
    { key: 'port', label: 'Port', type: 'select', options: { 465: '465 (TLS)', 587: '587 (STARTTLS)' } },
    { key: 'user', label: 'Identifiant', type: 'text' },
    { key: 'pass', label: 'Mot de passe', type: 'secret', help: 'Avec la double authentification, crée un mot de passe d’application.' },
    ...FROM,
  ],
  async send(c, m) {
    // Le nom est résolu ici et la connexion se fait sur l'adresse vérifiée : pas de détour vers le réseau interne.
    const found = await dns.lookup(c.host).catch(() => null);
    if (!found) throw new HttpError(400, `Le serveur ${c.host} est introuvable.`);
    if (isPrivateIp(found.address) && !getSetting('allowPrivateUrls')) throw new HttpError(400, 'Les adresses du réseau local ne sont pas autorisées sur ce serveur.');
    const port = Number(c.port) === 587 ? 587 : 465;
    const transport = nodemailer.createTransport({
      host: found.address, port, secure: port === 465, requireTLS: true, tls: { servername: c.host },
      auth: c.user ? { user: c.user, pass: c.pass } : undefined,
      connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 30_000, disableFileAccess: true, disableUrlAccess: true,
    });
    try {
      await transport.sendMail({ from: sender(c), to: m.to, subject: m.subject, text: m.text, html: m.html, attachments: m.attachments.map((a) => ({ filename: a.name, content: a.data, contentType: a.type })) });
    } catch (err) {
      throw new HttpError(502, err.code === 'EAUTH' ? 'Le serveur SMTP refuse l’identifiant ou le mot de passe.' : `Le serveur SMTP a refusé l’envoi (${String(err.response || err.code || err.message).slice(0, 160)}).`);
    } finally {
      transport.close();
    }
  },
};
