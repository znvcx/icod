import { state } from '../vault.js';
import { esc, icon, logo } from '../ui.js';

export function render(root) {
  const text = `<h1>Comment c’est protégé</h1><p class="soft" style="margin-top:12px">Ce que l’outil garantit, et ce qu’il ne garantit pas.</p>
    <h2>Le serveur garde l’enveloppe, ton proche garde la clé</h2><p>Tes textes, leurs titres et tes fichiers sont chiffrés dans ton navigateur (AES-256-GCM) avant l’envoi. Pour ouvrir une enveloppe, il faut à la fois que le serveur la livre et que ton proche saisisse le code de sa carte. Aucun des deux n’y arrive seul.</p>
    <ul><li>Avant le déclenchement, un proche qui a son code n’obtient rien.</li><li>Un pirate qui copie la base n’obtient que des blocs illisibles, chiffrés une seconde fois avec un secret rangé ailleurs.</li><li>L’administrateur peut arrêter la veille ou la provoquer. Il ne peut pas lire.</li></ul>
    <h2>Ton mot de passe ne quitte pas ton appareil</h2><p>Il est étiré par Argon2id (64 Mio de mémoire, 3 passes). Il en sort deux clés sans lien entre elles : l’une ouvre ton coffre et reste ici, l’autre sert à te connecter. Si tu l’oublies, seul ton code de secours ouvre encore.</p>
    <h2>Ouvrir à plusieurs</h2><p>Pour une enveloppe sensible, tu peux exiger deux proches sur trois, par exemple. La clé est découpée selon le partage de Shamir : un fragment seul n’apprend rien, même avec une puissance de calcul illimitée.</p>
    <h2>Si ce serveur disparaît</h2><p>Chaque proche reçoit avec son message une copie chiffrée de ses enveloppes. L’<a href="ouvreuse.html">ouvreuse</a>, un simple fichier à garder, la lit sans Internet avec le code de la carte.</p>
    <h2>Ce que le serveur voit</h2><ul><li>Ton nom, ton adresse, ceux de tes proches et l’adresse où leur écrire.</li><li>Tes dates, ton déroulé et ton message d’accompagnement.</li><li>Le nombre d’enveloppes, leur taille arrondie, leurs destinataires et leurs délais.</li><li>Tes clés d’envoi, comme celle de Mailgun : il en a besoin en ton absence. Elles sont chiffrées sur le disque, mais pas pour lui.</li></ul>
    <h2>Ce que l’outil ne peut pas empêcher</h2><ul><li>Un serveur piraté pourrait te servir une page modifiée. C’est la limite de toute application web chiffrée : héberge-la chez toi ou chez quelqu’un de confiance.</li><li>Il pourrait aussi déclencher l’envoi trop tôt, ou ne jamais le faire.</li><li>Un appareil infecté voit ce que tu vois.</li><li>Ceci n’est pas un testament. Pour tes biens, la loi demande un document en bonne et due forme.</li></ul>
    <p class="soft" style="margin-top:40px">Version ${esc(state.about.version || '')}. <a href="#/changelog">Voir les nouveautés</a>.</p>`;
  if (state.me) return void (root.innerHTML = `<div class="page is-narrow long">${text}</div>`);
  root.innerHTML = `<header class="top"><a class="brand" href="#/">${logo}${esc(state.about.instanceName)}</a><a class="btn btn-small" href="#/">${icon('back')}Accueil</a></header><main class="page is-narrow long">${text}</main>`;
}
