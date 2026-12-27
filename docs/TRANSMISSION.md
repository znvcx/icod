# Relier une application à ICOD

ICOD peut demander à une autre application un dossier lisible, puis le remettre aux proches après un déclenchement. ICOD n'en connaît aucune d'avance : toute application qui répond au protocole `icod-transmission/1` se relie depuis la page Connexions. [TribuManager](https://tribumanager.com) est la première.

## Le lien de liaison

L'application donne à son utilisateur un lien à coller dans ICOD :

```
https://exemple.org/Api/Transmission#jeton
```

Avant le `#`, l'adresse de base, en HTTPS et sans paramètres. Après, un jeton de 20 à 500 caractères (`A-Z a-z 0-9 _ . ~ -`). Il ne sert qu'à demander ce dossier. Ne le garde qu'en empreinte, et permets de le révoquer.

## Les requêtes

Toutes portent `Authorization: Bearer <jeton>` et répondent en JSON, sauf le fichier. ICOD ne suit pas les redirections et attend 120 secondes au plus par réponse JSON.

| Requête | Rôle |
| --- | --- |
| `GET {base}` | Ce que l'application propose. |
| `POST {base}/exports` | Demande un dossier. |
| `GET {base}/exports/{id}` | État du dossier. |
| `GET {base}/exports/{id}/file` | Le fichier, réponse 200 de la taille annoncée. |
| `DELETE {base}/exports/{id}` | ICOD n'en a plus besoin. |

### Présentation

```json
{
  "protocol": "icod-transmission/1",
  "app": "Agenda",
  "account": "Famille Martin",
  "sections": [{ "id": "notes", "label": "Notes", "about": "Listes et textes." }],
  "notes": ["Une phrase que le membre doit connaître, par exemple un accord qui manque."]
}
```

ICOD relit cette réponse chaque semaine, et chaque jour après une panne. Elle ne doit rien déclencher.

### Demande

```json
{ "request": "uuid", "reason": "release", "sections": ["notes"], "max_bytes": 314572800 }
```

- `request` : la même valeur désigne toujours le même dossier. ICOD répète sa demande après une coupure. Si le dossier a échoué ou expiré, prépare-le à nouveau.
- `reason` : `release` après un déclenchement, `trial` pour un essai du membre.
- `sections` : contenus voulus. Vide : tous.
- `max_bytes` : taille maximale. Laisse de côté les plus gros fichiers et dis-le dans le dossier.

### État

```json
{ "id": "abc", "status": "ready", "name": "Agenda 2026-12-27.zip", "size": 1234, "sha256": "…" }
```

`status` vaut `building`, `ready` ou `failed`. ICOD revient tant que c'est `building`, puis vérifie la taille et l'empreinte du fichier.

## Un bon dossier

- Il s'ouvre sans compte ni logiciel particulier : une archive ZIP avec un `index.html` autonome, des CSV et les fichiers d'origine.
- Il ne contient que les données du compte relié, et celles des autres adultes seulement s'ils ont accepté.
- Il ne contient ni mot de passe, ni jeton.
- Il reste disponible 48 heures au moins, même si l'abonnement a pris fin : les paiements s'arrêtent justement à ce moment.
