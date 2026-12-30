# Sécurité

Pour signaler une faille, utilise le [signalement privé de GitHub](https://github.com/znvcx/icod/security/advisories/new) plutôt qu'un ticket public.

## Principe

Ouvrir une enveloppe demande deux choses tenues par deux parties : le bloc chiffré, gardé par le serveur, et le code de la carte, gardé par le proche.

```
mot de passe ── Argon2id (sel du compte) ──┬─ HKDF « kek »  → ouvre la clé du coffre (reste dans le navigateur)
                                           └─ HKDF « auth » → secret de connexion (envoyé, gardé en empreinte poivrée)
code de secours ── HKDF ── ouvre aussi la clé du coffre

clé du coffre ──┬─ chiffre les codes des proches
                └─ chiffre la clé de chaque enveloppe (pour que son auteur la relise)

clé d'enveloppe (neuve à chaque enregistrement) ── AES-256-GCM ── titre, texte, noms et clés des fichiers
     ├─ quorum 1 : remise à chaque proche, chiffrée sous HKDF(son code)
     └─ quorum k : découpée par Shamir ; chaque proche reçoit un fragment et une clé d'échange
```

Chaque bloc est lié à son usage par des données authentifiées (enveloppe, version, proche). Le serveur ajoute une couche AES-256-GCM sous une clé tirée de `APP_SECRET`. Aucune cryptographie à clé publique n'intervient. Le code est dans [`public/js/crypto.js`](public/js/crypto.js), sans dépendance.

## Qui peut quoi

| Attaquant | Résultat |
| --- | --- |
| Vole la base | Blocs doublement chiffrés, aucune empreinte attaquable sans `APP_SECRET`. |
| Vole la base et `APP_SECRET` | Lit les métadonnées et les clés d'envoi. Peut tenter de deviner les mots de passe, à 64 Mio par essai. |
| Vole la base, `APP_SECRET` et la carte d'un proche | Ouvre les enveloppes de ce proche (hors quorum). |
| Trouve la carte d'un proche | Rien avant le déclenchement. |
| Lit la boîte e-mail d'un proche | La copie chiffrée, illisible sans le code. |
| Administre le serveur | Peut empêcher, provoquer ou retarder l'envoi. Ne lit pas les enveloppes, sauf à modifier le code servi (voir plus bas). |

## Ce que le serveur voit

Noms, adresses et numéros des membres et des proches. Dates, déroulé, message d'accompagnement. Nombre, taille arrondie, destinataires et délais des enveloppes, taille exacte des fichiers. Clés des canaux d'envoi, nécessaires en l'absence du membre : elles sont chiffrées au repos et jamais réaffichées.

## Ce que l'instance signale

Seulement si l'administrateur l'a accepté : une fois par semaine, le nom de l'application, sa version et un numéro tiré au hasard, à ping.zrx.one. Aucun nombre de comptes, d'enveloppes ou de proches. `TELEMETRY_URL=` coupe tout.

## Limites assumées

- **Les dossiers des applications reliées ne sont pas scellés.** Contrairement aux enveloppes, ils arrivent lisibles sur le serveur, qui les chiffre au repos avec `APP_SECRET`. Le proche doit prouver son code pour les télécharger, mais l'hébergeur peut les lire, comme le service où une copie est déposée. Rien n'est demandé avant le déclenchement et le délai choisi, sauf un essai, effacé après 24 heures. Le retour du membre efface les dossiers et leurs copies, pas ce qu'un proche a déjà téléchargé.
- **Le code vient du serveur.** Un serveur compromis peut servir une page piégée qui capte le mot de passe à la prochaine visite. C'est vrai de toute application web chiffrée. La politique CSP bloque les scripts étrangers, pas celui-là.
- **Le déclenchement dépend du serveur.** Il n'est pas prouvé par la cryptographie : retarder l'ouverture repose sur l'honnêteté de l'hébergeur.
- **Les copies ne se reprennent pas.** Après une fausse alerte, le site se referme, mais un proche qui a ouvert ou reçu une copie la garde.
- **Un retour en arrière est possible** : un serveur malveillant pourrait présenter une ancienne version d'une enveloppe.
- **Les canaux tiers** (Mailgun, Twilio…) voient le destinataire et le texte de l'e-mail.
- Aucun audit extérieur n'a encore eu lieu.
