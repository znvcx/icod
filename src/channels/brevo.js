import { call, FROM } from './_http.js';

export default {
  id: 'brevo', name: 'Brevo', kind: 'email', about: 'E-mails par l’API Brevo.', site: 'https://app.brevo.com/settings/keys/api',
  fields: [{ key: 'apiKey', label: 'Clé API', type: 'secret', required: true, header: true, placeholder: 'xkeysib-…' }, ...FROM],
  send: (c, m) =>
    call('Brevo', 'https://api.brevo.com/v3/smtp/email', {
      headers: { 'api-key': c.apiKey },
      json: {
        sender: { email: c.from, name: c.fromName || undefined }, to: [{ email: m.to }], subject: m.subject, textContent: m.text, htmlContent: m.html,
        ...(m.attachments.length && { attachment: m.attachments.map((a) => ({ name: a.name, content: a.data.toString('base64') })) }),
      },
    }),
};
