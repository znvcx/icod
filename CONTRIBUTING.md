# Participer

- `npm run dev` (port 3400), `npm run demo` (port 3401, base jetable), `npm test`.
- Parcours complet dans Chrome : `npm run demo` dans un terminal, `node scripts/parcours.mjs` dans un autre. Captures : `node scripts/shots.mjs --mobile --light home proches`.
- Après un clone : `git config core.hooksPath .githooks`. Un commit `feat` ou `fix` vient avec sa ligne dans `public/changelog.json` : `node scripts/changelog.mjs "Résumé simple"`.
- Les règles à ne pas casser sont dans [AGENTS.md](AGENTS.md).

## Ajouter un canal d'envoi

Un fichier dans `src/channels/`, une ligne dans `src/channels/index.js`. Le formulaire se construit d'après `fields`.

```js
export default {
  id: 'exemple', name: 'Exemple', kind: 'self', // 'email' et 'phone' joignent aussi les proches
  about: 'Une phrase.',
  fields: [{ key: 'token', label: 'Jeton', type: 'secret', required: true }],
  send: (config, message) => call('Exemple', 'https://api.exemple.org/send', { json: { text: message.short } }),
};
```

## Ajouter un réglage d'administration

Une ligne dans `SCHEMA` (`src/services/settings.js`), puis `getSetting('cle')`. Le panneau l'affiche tout seul.
