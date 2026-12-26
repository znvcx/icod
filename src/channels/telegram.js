import { call } from './_http.js';

export default {
  id: 'telegram', name: 'Telegram', kind: 'self', about: 'Message par ton propre bot Telegram.', site: 'https://t.me/BotFather',
  fields: [
    { key: 'token', label: 'Jeton du bot', type: 'secret', required: true, help: 'Crée un bot avec @BotFather, puis envoie-lui un premier message.' },
    { key: 'chat', label: 'Identifiant de la conversation', type: 'text', required: true, placeholder: '123456789' },
  ],
  send: (c, m) => call('Telegram', `https://api.telegram.org/bot${encodeURIComponent(c.token).replace('%3A', ':')}/sendMessage`, { json: { chat_id: c.chat, text: [m.subject, m.short, m.link].filter(Boolean).join('\n\n') } }),
};
