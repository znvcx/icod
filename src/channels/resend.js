import { call, FROM, sender } from './_http.js';

export default {
  id: 'resend', name: 'Resend', kind: 'email', about: 'E-mails par l’API Resend.', site: 'https://resend.com/api-keys',
  fields: [{ key: 'apiKey', label: 'Clé API', type: 'secret', required: true, header: true, placeholder: 're_…' }, ...FROM],
  send: (c, m) =>
    call('Resend', 'https://api.resend.com/emails', {
      headers: { authorization: `Bearer ${c.apiKey}` },
      json: { from: sender(c), to: [m.to], subject: m.subject, text: m.text, html: m.html, attachments: m.attachments.map((a) => ({ filename: a.name, content: a.data.toString('base64') })) },
    }),
};
