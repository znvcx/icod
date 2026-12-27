# ICOD : guide pour les agents et les contributeurs

Veilleur numérique auto-hébergé. Priorités, dans l'ordre : ne jamais déclencher à tort, ne jamais oublier de déclencher, ne jamais laisser lire.

## Organisation
- `src/services/protocol.js` : le déroulé (rappels, sursis, personnes de confiance, déclenchement). `deliver.js` : envois et file d'attente. `events.js` : journal et automatisations.
- `src/channels/` : un fichier par service d'envoi. `src/routes/portal.js` : pages sans compte (lien d'un rappel, page d'un proche). `src/routes/v1.js` : API à jeton.
- `src/services/links.js` et `exports.js` : applications reliées et leurs dossiers. `src/destinations/` : un fichier par lieu de dépôt. Protocole dans `docs/TRANSMISSION.md` : aucune application n'a de traitement particulier dans le code, seule l'aide en cite.
- `public/js/crypto.js` : toute la cryptographie, pure, partagée avec les tests et l'ouvreuse. `vault.js` : coffre et enregistrements. `sky.js` : l'horizon et son disque. `views/` : une vue par page, `render(root, page, ...args)`, qui peut renvoyer une fonction de nettoyage.
- `docs/ouvreuse.html` est généré : `npm run build:offline` après toute modification de `crypto.js` ou de `scripts/offline.html`. Un test le vérifie.

## Règles à ne pas casser
- **Aucun texte d'enveloppe, titre, nom de fichier, mot de passe ou code de carte ne part en clair au serveur.** Toute nouvelle donnée confidentielle passe par `seal` avec un contexte propre.
- **Changer un format chiffré casse des enveloppes qui serviront dans dix ans.** Ajouter une version, ne jamais modifier l'ancienne. Un fichier `icod/1` déjà envoyé doit toujours s'ouvrir.
- **Rien ne se déclenche sans que chaque rappel soit parti, un par délai.** Un arrêt du serveur ne se rattrape pas.
- **Une lecture ne valide jamais rien** : les robots des messageries suivent les liens.
- **Le code de détresse ne laisse aucune trace** visible : ni journal, ni réponse différente.
- **Un membre n'atteint jamais les données d'un autre** : toute requête filtre par `user_id`. Toute adresse saisie par un membre passe par `safeRequest`.
- Toute écriture exige l'en-tête `x-icod`. Pas de script dans le HTML (CSP). Toute valeur affichée passe par `esc()`. Aucune ressource externe.

## Changelog (obligatoire)
- À chaque commit `feat` ou `fix`, rédige et ajoute automatiquement l'entrée correspondante dans `public/changelog.json`, dans le même commit et sans attendre que l'utilisateur le demande :
  `node scripts/changelog.mjs "Résumé simple du changement"` puis `git add public/changelog.json`.
- Tout ajout de fonctionnalité ou modification visible est consigné, même petit. Un seul commit par sujet, une entrée par sujet.
- Chaque entrée décrit ce que le membre voit, en une phrase courte et claire, sans jargon, sans emoji ni tiret cadratin, à la deuxième personne (« tu », « ton », « tes »).
- Avant un push, vérifie que `git log origin/main..HEAD` ne contient aucun `feat` ou `fix` sans entrée dans `public/changelog.json`.
- Le numéro de version est posé à la publication via `node scripts/changelog.mjs --release X.Y.Z` (commit `chore: release vX.Y.Z`).
- Le contrôle est automatique : `.githooks/commit-msg` refuse un `feat` ou `fix` sans `public/changelog.json`. Activation après un clone : `git config core.hooksPath .githooks`.

## Publier
`node scripts/changelog.mjs --release X.Y.Z`, `npm version X.Y.Z --no-git-tag-version`, commit `chore: release vX.Y.Z`, étiquette `vX.Y.Z`, version GitHub. Ensuite, dans `icod_ynh` : adresse, `sha256` et `version = "X.Y.Z~ynh1"` du `manifest.toml`. Le paquet attend la ligne « ICOD veille sur » au démarrage.

## Écriture et design
- Français, phrases courtes, pas d'emoji ni de tiret cadratin. « Tu » pour le membre, « vous » pour ses proches, qui lisent peut-être dans un moment difficile.
- Sombre par défaut, esprit Tron discret : bleu-noir, traits fins, une seule source de lumière par écran. Pas de néon décoratif, pas de lueur sans raison.
- L'horizon (`sky.js`) est la seule grande image, et une mesure : le disque descend vers l'échéance, son anneau est le temps restant, sa traînée le temps écoulé.
- La lumière (`--lite`) dit l'état : glace (tout va bien), ambre (échéance proche), orange (rappels), corail (alerte, déclenchement). Une page de proche qui ouvre une lettre reste en glace.
- Titres en Saira élargie, texte en Atkinson. Brygada est réservée aux lettres : la machine est froide, la lettre vient d'une personne.
- Regarder tout changement à 390 et 1360 px, en sombre et en clair (`--light`), et à l'impression.
