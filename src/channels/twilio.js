import { call, basic } from './_http.js';

export default {
  id: 'twilio', name: 'SMS (Twilio)', kind: 'phone', about: 'SMS à toi et à tes proches, par Twilio.', site: 'https://console.twilio.com',
  fields: [
    { key: 'sid', label: 'Account SID', type: 'text', required: true, placeholder: 'AC…', pattern: '^AC[a-zA-Z0-9]+$' },
    { key: 'token', label: 'Auth Token', type: 'secret', required: true },
    { key: 'from', label: 'Numéro ou nom d’expéditeur', type: 'text', required: true, placeholder: '+41…' },
    { key: 'self', label: 'Ton numéro', type: 'text', required: true, placeholder: '+41…', pattern: '^\\+[0-9 ]+$', help: 'Pour recevoir tes propres rappels.' },
  ],
  send: (c, m) =>
    call('Twilio', `https://api.twilio.com/2010-04-01/Accounts/${c.sid}/Messages.json`, {
      headers: { authorization: basic(c.sid, c.token), 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ From: c.from, To: (m.to || c.self).replace(/\s/g, ''), Body: `${m.short}${m.link ? `\n${m.link}` : ''}` }).toString(),
    }),
};
