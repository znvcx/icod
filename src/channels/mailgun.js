import { call, basic, FROM, sender } from './_http.js';

export default {
  id: 'mailgun', name: 'Mailgun', kind: 'email', about: 'E-mails par l’API Mailgun.', site: 'https://app.mailgun.com',
  fields: [
    { key: 'domain', label: 'Domaine d’envoi', type: 'text', required: true, placeholder: 'mg.exemple.org', pattern: '^[a-zA-Z0-9.-]+$' },
    { key: 'region', label: 'Région', type: 'select', options: { eu: 'Europe', us: 'États-Unis' }, help: 'Celle choisie en créant le domaine chez Mailgun.' },
    { key: 'apiKey', label: 'Clé API', type: 'secret', required: true, help: 'Chez Mailgun : domaine d’envoi, puis « Sending keys ». Une clé limitée à l’envoi suffit.' },
    ...FROM,
  ],
  send(c, m) {
    const form = new FormData();
    for (const [k, v] of Object.entries({ from: sender(c), to: m.to, subject: m.subject, text: m.text, html: m.html, 'o:tracking': 'no' })) form.append(k, v);
    for (const a of m.attachments) form.append('attachment', new Blob([a.data], { type: a.type }), a.name);
    return call('Mailgun', `https://api${c.region === 'us' ? '' : '.eu'}.mailgun.net/v3/${c.domain}/messages`, {
      form, headers: { authorization: basic('api', c.apiKey) },
      hints: { 401: 'Mailgun refuse la clé API. Vérifie qu’elle est complète et qu’elle appartient à cette région.', 404: 'Mailgun ne connaît pas ce domaine. Vérifie son orthographe et la région.' },
    });
  },
};
