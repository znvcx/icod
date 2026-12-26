import { call } from './_http.js';

export default {
  id: 'chat', name: 'Discord, Slack ou Mattermost', kind: 'self', about: 'Message dans un salon, par un webhook entrant.',
  fields: [
    { key: 'url', label: 'Adresse du webhook', type: 'secret', required: true, url: true },
    { key: 'format', label: 'Service', type: 'select', options: { discord: 'Discord', slack: 'Slack ou Mattermost' } },
  ],
  send: (c, m) => call('Le salon', c.url, { json: { [c.format === 'slack' ? 'text' : 'content']: [m.subject, m.short, m.link].filter(Boolean).join('\n') } }),
};
