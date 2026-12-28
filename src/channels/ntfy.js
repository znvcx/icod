import { call } from './_http.js';

export default {
  id: 'ntfy', name: 'ntfy', kind: 'self', about: 'Notification sur ton téléphone, libre et auto-hébergeable.', site: 'https://ntfy.sh',
  fields: [
    { key: 'server', label: 'Serveur', type: 'url', required: true, target: true, value: 'https://ntfy.sh' },
    { key: 'topic', label: 'Sujet', type: 'text', required: true, pattern: '^[A-Za-z0-9_-]{1,64}$', help: 'Sur un serveur public, choisis un nom long et impossible à deviner : qui le connaît lit les rappels.' },
    { key: 'token', label: 'Jeton d’accès', type: 'secret', header: true, help: 'Seulement si le sujet est protégé.' },
  ],
  send: (c, m) =>
    call('ntfy', c.server, { headers: c.token ? { authorization: `Bearer ${c.token}` } : {}, json: { topic: c.topic, title: m.subject, message: m.short, click: m.link || undefined, priority: m.urgent ? 5 : 3 } }),
};
