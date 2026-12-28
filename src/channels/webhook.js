import { call } from './_http.js';

export default {
  id: 'webhook', name: 'Webhook', kind: 'self', about: 'Tes rappels vers n’importe quelle adresse : n8n, Home Assistant, Gotify, ton script.',
  fields: [
    { key: 'url', label: 'Adresse', type: 'secret', required: true, url: true, target: true },
    { key: 'auth', label: 'En-tête Authorization', type: 'secret', header: true, placeholder: 'Bearer …' },
  ],
  send: (c, m) => call('Le webhook', c.url, { headers: c.auth ? { authorization: c.auth } : {}, json: { title: m.subject, message: m.short, link: m.link || null, urgent: !!m.urgent } }),
};
