# API et automatisations

## Donner signe de vie, lire l'état

Crée un jeton dans **Connexions**, puis envoie-le dans l'en-tête `Authorization`. Un jeton ne donne jamais accès aux enveloppes.

| Requête | Autorisation | Effet |
| --- | --- | --- |
| `POST /api/v1/checkin` | `checkin` | Signe de vie. Corps facultatif : `{"source": "réveil"}`, noté au journal. |
| `GET /api/v1/status` | `status` | `phase`, `last_checkin`, `next_due`, `reminders_sent`, `release_at`, `paused_until`. |
| `POST /api/v1/pause` | `pause` | `{"days": 14}`. La veille reprend d'elle-même. |
| `POST /api/v1/resume` | `pause` | Reprend tout de suite. |
| `POST /api/v1/ask` | `ask` | Avance l'échéance à maintenant : le premier rappel part. |

`phase` vaut `setup`, `waiting`, `reminding`, `alert`, `released` ou `paused`. Les dates sont en ISO 8601, UTC. Les erreurs ont la forme `{"error": "…"}`.

```bash
curl -X POST https://veille.exemple.org/api/v1/checkin -H "Authorization: Bearer icod_…"
```

Le code personnel n'est pas demandé par l'API : garde ce jeton comme une clé. Relie-le à un geste réel (arrêter le réveil, badger, un raccourci), pas à une tâche planifiée qui continuerait sans toi.

## Recevoir les événements

Une automatisation appelle une adresse quand un événement survient, tout de suite ou après un délai.

| Événement | Quand |
| --- | --- |
| `checkin` | Signe de vie reçu |
| `reminder` | Rappel envoyé |
| `alert` | Personnes de confiance consultées |
| `released` | Déclenchement |
| `envelope` | Enveloppe transmise |
| `opened` | Enveloppe ouverte par un proche |
| `returned` | Retour après un déclenchement |
| `paused`, `resumed` | Pause et reprise |
| `duress` | Code de détresse utilisé |

Sans modèle, le corps est l'événement complet :

```json
{ "id": "…", "event": "reminder", "at": "2027-01-02T08:00:00.000Z", "user": "Camille", "detail": "1 sur 3", "data": { "rappel": 1, "total": 3 } }
```

Avec un modèle, `{{event}}`, `{{libelle}}`, `{{date}}`, `{{nom}}`, `{{detail}}` et les clés de `data` sont remplacés, et échappés pour du JSON. Exemple pour Slack : `{"text": "{{libelle}} : {{nom}}"}`.

Un appel en échec est retenté douze fois, à intervalles croissants. Ceux qui attendent après un déclenchement sont annulés si tu donnes signe de vie.

### Vérifier la signature

`X-ICOD-Signature: t=1767340800,v1=…` où `v1` est le HMAC-SHA256 de `t.corps` avec le secret de l'automatisation. `X-ICOD-Delivery` est identique à chaque nouvel essai : il sert à écarter les doublons.

```js
const [, t, v1] = /^t=(\d+),v1=(\w+)$/.exec(req.headers['x-icod-signature']);
const ok = crypto.createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex') === v1;
```

### Réseau local

Home Assistant, n8n ou ntfy sur ton réseau : un administrateur doit activer « Autoriser le réseau local », ou citer le site dans « Sites locaux de confiance » pour n'ouvrir que lui. C'est aussi le cas d'un site public hébergé sur la même machine qu'ICOD, qui s'y résout souvent en adresse privée. Les adresses publiques exigent HTTPS.
