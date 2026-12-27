import { api } from '../api.js';
import { state, unlocked } from '../vault.js';
import { $, esc, icon, field, check, dialog, onSubmit, listWords, span, plural, delayLabel } from '../ui.js';
import { lockedPage } from '../shared.js';
import { hasAi, needAiDialog, PRIVACY_NOTE, setPendingDraft } from '../ai.js';

export function render(root) {
  if (!unlocked()) return lockedPage(root);
  const { envelopes, contacts, protocol } = state.me;
  const fixed = protocol.status === 'released';
  const name = (id) => contacts.find((k) => k.id === id)?.name;
  root.innerHTML = `<div class="page"><div class="head"><div><h1>Enveloppes</h1><p>Chacune est scellée dans ton navigateur. Le serveur en garde une version qu’il ne peut pas lire.</p></div>${!fixed ? `<div class="actions" style="margin-top:0"><button type="button" class="btn" data-ai-ideas>${icon('spark')}Idées d’enveloppes</button>${envelopes.length ? `<a class="btn btn-main" href="#/enveloppe/nouvelle">${icon('plus')}Nouvelle enveloppe</a>` : ''}</div>` : ''}</div>
    ${envelopes.length ? `<div class="envelopes">${envelopes.map((e) => `<a class="envelope" href="#/enveloppe/${e.id}"><svg class="envelope-flap" viewBox="0 0 100 50" preserveAspectRatio="none" aria-hidden="true"><path d="M0-1h100v1L50 44 0 0z"/></svg>
      <span class="stamp ${e.delayHours ? '' : 'is-now'}"><span>${e.delayHours ? `+ ${span(e.delayHours * 3600000).replace(' ', '<br>')}` : 'Au<br>départ'}</span></span>
      <h3>${esc(e.data.title || 'Sans titre')}</h3><small>${e.recipients.length ? `Pour ${esc(listWords(e.recipients.map((r) => name(r.id))))}` : 'Sans destinataire'}${e.quorum > 1 ? `, ${e.quorum} codes nécessaires` : ''}${e.files.length ? `, ${plural(e.files.length, 'pièce jointe', 'pièces jointes')}` : ''}</small></a>`).join('')}</div>`
      : `<div class="empty"><h2>Aucune enveloppe pour l’instant</h2><p>Commence par la plus utile : ce qu’il faudrait savoir et faire dans les premiers jours.</p><a class="btn btn-main" href="#/enveloppe/nouvelle">${icon('plus')}Écrire une enveloppe</a></div>`}</div>`;

  $('[data-ai-ideas]', root)?.addEventListener('click', () => {
    if (!hasAi()) return needAiDialog();
    const d = dialog(`<h2>Idées d’enveloppes</h2>${PRIVACY_NOTE}
      <form>
        ${field('Ta situation en quelques mots', '<textarea name="situation" rows="3" maxlength="1500" required placeholder="Ex. marié, deux enfants, locataire, un chat, travailleur indépendant, quelques comptes en ligne."></textarea>', 'Plus tu es concret, plus les idées seront utiles.')}
        ${envelopes.length ? check('shareTitles', 'Partager les titres existants pour éviter les doublons', false, { help: 'Seuls les titres sont envoyés, jamais le contenu des enveloppes.' }) : ''}
        <div class="actions"><button class="btn btn-main">${icon('spark')}Proposer des idées</button><button type="button" class="btn" data-close>Fermer</button></div>
      </form>
      <div data-out style="margin-top:22px"></div>`, 'Idées d’enveloppes', 'is-wide');
    onSubmit($('form', d), async (f) => {
      const existingTitles = f.has('shareTitles') ? envelopes.map((e) => e.data.title).filter(Boolean) : [];
      const r = await api.post('/me/ai/assist', { task: 'ideas', situation: f.get('situation'), existingTitles });
      const out = $('[data-out]', d);
      out.innerHTML = `<ul class="rows">${r.ideas.map((idea, i) => `<li><div class="row"><span class="row-main"><b>${esc(idea.title)}</b><small>${esc(idea.why)}<br>Départ conseillé : ${esc(delayLabel(idea.delayHours))}</small></span><span class="row-side"><button type="button" class="btn btn-small btn-main" data-use="${i}">Créer</button></span></div></li>`).join('')}</ul>`;
      out.onclick = (ev) => {
        const b = ev.target.closest('[data-use]');
        if (!b) return;
        const idea = r.ideas[Number(b.dataset.use)];
        setPendingDraft({ title: idea.title, body: idea.body || '', delayHours: idea.delayHours });
        d.close();
        location.hash = '#/enveloppe/nouvelle';
      };
    });
  });
}
