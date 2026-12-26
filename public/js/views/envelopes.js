import { state, unlocked } from '../vault.js';
import { esc, icon, listWords, span, plural } from '../ui.js';
import { lockedPage } from './login.js';

export const delayLabel = (h) => (h ? `Après ${span(h * 3600000)}` : 'Au départ');

export function render(root) {
  if (!unlocked()) return lockedPage(root);
  const { envelopes, contacts, protocol } = state.me;
  const name = (id) => contacts.find((k) => k.id === id)?.name;
  root.innerHTML = `<div class="page"><div class="head"><div><h1>Enveloppes</h1><p>Chacune est scellée dans ton navigateur. Le serveur en garde une version qu’il ne peut pas lire.</p></div>${envelopes.length && protocol.status !== 'released' ? `<a class="btn btn-main" href="#/enveloppe/nouvelle">${icon('plus')}Nouvelle enveloppe</a>` : ''}</div>
    ${envelopes.length ? `<div class="envelopes">${envelopes.map((e) => `<a class="envelope" href="#/enveloppe/${e.id}"><svg class="envelope-flap" viewBox="0 0 100 50" preserveAspectRatio="none" aria-hidden="true"><path d="M0-1h100v1L50 44 0 0z"/></svg>
      <span class="stamp ${e.delayHours ? '' : 'is-now'}"><span>${e.delayHours ? `+ ${span(e.delayHours * 3600000).replace(' ', '<br>')}` : 'Au<br>départ'}</span></span>
      <h3>${esc(e.data.title || 'Sans titre')}</h3><small>${e.recipients.length ? `Pour ${esc(listWords(e.recipients.map((r) => name(r.id))))}` : 'Sans destinataire'}${e.quorum > 1 ? `, ${e.quorum} codes nécessaires` : ''}${e.files.length ? `, ${plural(e.files.length, 'pièce jointe', 'pièces jointes')}` : ''}</small></a>`).join('')}</div>`
      : `<div class="empty"><h2>Aucune enveloppe pour l’instant</h2><p>Commence par la plus utile : ce qu’il faudrait savoir et faire dans les premiers jours.</p><a class="btn btn-main" href="#/enveloppe/nouvelle">${icon('plus')}Écrire une enveloppe</a></div>`}</div>`;
}
