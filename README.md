# ICOD

[![Tests](https://github.com/znvcx/icod/actions/workflows/ci.yml/badge.svg)](https://github.com/znvcx/icod/actions/workflows/ci.yml)

*In Case Of Death.* Tant que tu donnes signe de vie, rien ne part. Le jour où tu ne réponds plus à plusieurs rappels, tes proches reçoivent les instructions que tu as préparées pour eux, chiffrées de bout en bout.

*English: a self-hosted, end-to-end encrypted dead man's switch. Miss enough reminders and your loved ones receive the envelopes you sealed for them. The server holds the ciphertext, they hold the key, and neither can open anything alone. The interface is in French.*

![L'accueil : le disque descend vers la prochaine échéance](docs/accueil.png)

| Un rappel sans réponse | Les enveloppes | Un proche ouvre la sienne |
| --- | --- | --- |
| ![Le disque a passé l'horizon, la lumière vire à l'orange](docs/rappel.png) | ![Quatre enveloppes et leur délai](docs/enveloppes.png) | ![La lettre déchiffrée](docs/ouverture.png) |

## Ce que ça fait

- **Des enveloppes scellées dans ton navigateur** : lettres, instructions, fichiers. Chacune a ses destinataires et son délai (au déclenchement, une semaine après, un an après).
- **Une carte par proche**, à imprimer, avec un code et un QR. Aucun compte à créer pour eux, et ils peuvent vérifier leur code à l'avance.
- **L'ouverture à plusieurs** : « deux proches sur trois », par exemple, pour ce qui est sensible.
- **Un déroulé entièrement réglable** : rythme, nombre de rappels, délais, canal de chaque rappel, sursis.
- **Des personnes de confiance** consultées avant tout envoi. Si l'une a de tes nouvelles, tout s'arrête.
- **Un code de détresse** : si on te force à répondre, l'écran réagit normalement et tes proches sont alertés.
- **Une copie de secours** jointe aux messages, chiffrée, lisible hors ligne avec l'[ouvreuse](docs/ouvreuse.html) même si le serveur a disparu.
- **La pause, la répétition générale, la fausse alerte** : tu peux partir en voyage, tester sans risque, et revenir.
- **Tes propres canaux** : Mailgun, Resend, Brevo, SMTP, SMS (Twilio), ntfy, Telegram, Discord, Slack, Mattermost, webhook.
- **Les dossiers de tes autres applications** : après un déclenchement, ICOD leur demande un export lisible et le remet aux proches choisis, sur leur page, dans Google Drive ou en WebDAV. Protocole ouvert : [docs/TRANSMISSION.md](docs/TRANSMISSION.md).
- **Des automatisations et une API** : n8n, Home Assistant, Zapier, un raccourci de téléphone. Voir [docs/API.md](docs/API.md).

## Sécurité, en bref

| | |
| --- | --- |
| Mot de passe | Argon2id (64 Mio, 3 passes) dans le navigateur. Le serveur ne reçoit qu'un secret dérivé, inutile pour ouvrir le coffre. |
| Contenus | AES-256-GCM, une clé neuve à chaque enregistrement, liée à l'enveloppe et à sa version. Titres et noms de fichiers compris. |
| Proches | Code de 150 bits. Sans lui, le serveur ne livre même pas les blocs chiffrés. |
| À plusieurs | Partage de Shamir. Le serveur relaie des fragments qu'il ne peut pas lire. |
| Base volée | Seconde couche de chiffrement avec un secret rangé hors de la base. |

Le modèle de menace, ce que le serveur voit et les limites sont dans [SECURITY.md](SECURITY.md). Le code n'a pas encore été audité par un tiers.

## Installer

Il faut [Node.js](https://nodejs.org) 22.13 ou plus récent.

```bash
git clone https://github.com/znvcx/icod.git
cd icod
npm ci --omit=dev
npm start
```

L'application est sur http://127.0.0.1:3400. Le premier compte créé devient administrateur. Pour l'ouvrir sur Internet, place-la derrière un proxy HTTPS, copie `.env.example` en `.env` et règle au moins `SECURE_COOKIES=true` et `SETUP_CODE`. Le chiffrement du navigateur exige HTTPS, sauf en local.

Sur YunoHost, le paquet [icod_ynh](https://github.com/znvcx/icod_ynh) fait tout :

```bash
sudo yunohost app install https://github.com/znvcx/icod_ynh
```

Avec Docker : `cp compose.example.yaml compose.yaml`, puis `docker compose up -d`.

Pour essayer sans rien configurer : `npm run demo`, puis http://127.0.0.1:3401. Le bouton « avancer d'un jour » montre tout le déroulé en une minute.

## Deux choses à ne pas oublier

1. **Sauvegarde la base et le secret, séparément.** La base est `data/icod.db`. Le secret est `APP_SECRET` ou le fichier `.secret`. L'un sans l'autre est illisible.
2. **Surveille le serveur.** Un veilleur éteint ne prévient personne. Donne une « adresse de surveillance » (Healthchecks.io, Uptime Kuma) dans l'administration.

ICOD ne remplace ni un testament ni un service d'urgence.

## Participation aux statistiques

À sa première visite, l'administrateur voit un écran qui lui demande si son instance peut être comptée. Sans son accord, rien n'est envoyé. S'il accepte, l'instance envoie une fois par semaine à [ping.zrx.one](https://ping.zrx.one/) le nom de l'application, sa version et un numéro tiré au hasard. Le nombre de comptes, d'enveloppes ou de proches n'en fait pas partie.

Le choix se change à tout moment dans **Administration**, « Participation » ; l'instance est alors retirée des chiffres. `TELEMETRY_URL=` (vide) supprime la question et tout envoi.

## Participer

Voir [CONTRIBUTING.md](CONTRIBUTING.md). Pour une faille, [SECURITY.md](SECURITY.md).

## Licence

[MIT](LICENSE). Polices Saira, Brygada 1918 et Atkinson Hyperlegible sous licence OFL.
