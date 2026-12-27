import { api } from '../api.js';
import { state, unlocked, saveEnvelope } from '../vault.js';
import { $, esc, icon, field, check, dialog, onSubmit, busy, toast, listWords, span, plural, delayLabel, redraw } from '../ui.js';
import { lockedPage } from '../shared.js';
import { hasAi, needAiDialog, PRIVACY_NOTE, setPendingDraft, getSavedIdeas, saveIdeas, clearSavedIdeas } from '../ai.js';

export function render(root) {
  if (!unlocked()) return lockedPage(root);
  const { envelopes, contacts, protocol } = state.me;
  const fixed = protocol.status === 'released';
  const name = (id) => contacts.find((k) => k.id === id)?.name;
  const savedCount = getSavedIdeas()?.ideas.length || 0;
  root.innerHTML = `<div class="page"><div class="head"><div><h1>Enveloppes</h1><p>Chacune est scellée dans ton navigateur. Le serveur en garde une version qu’il ne peut pas lire.</p></div>${!fixed ? `<div class="actions" style="margin-top:0"><button type="button" class="btn" data-ai-ideas>${icon('spark')}Idées d’enveloppes${savedCount ? ` (${savedCount})` : ''}</button>${envelopes.length ? `<a class="btn btn-main" href="#/enveloppe/nouvelle">${icon('plus')}Nouvelle enveloppe</a>` : ''}</div>` : ''}</div>
    ${envelopes.length ? `<div class="envelopes">${envelopes.map((e) => `<a class="envelope" href="#/enveloppe/${e.id}"><svg class="envelope-flap" viewBox="0 0 100 50" preserveAspectRatio="none" aria-hidden="true"><path d="M0-1h100v1L50 44 0 0z"/></svg>
      <span class="stamp ${e.delayHours ? '' : 'is-now'}"><span>${e.delayHours ? `+ ${span(e.delayHours * 3600000).replace(' ', '<br>')}` : 'Au<br>départ'}</span></span>
      <h3>${esc(e.data.title || 'Sans titre')}</h3><small>${e.recipients.length ? `Pour ${esc(listWords(e.recipients.map((r) => name(r.id))))}` : 'Sans destinataire'}${e.quorum > 1 ? `, ${e.quorum} codes nécessaires` : ''}${e.files.length ? `, ${plural(e.files.length, 'pièce jointe', 'pièces jointes')}` : ''}</small></a>`).join('')}</div>`
      : `<div class="empty"><h2>Aucune enveloppe pour l’instant</h2><p>Commence par la plus utile : ce qu’il faudrait savoir et faire dans les premiers jours.</p><a class="btn btn-main" href="#/enveloppe/nouvelle">${icon('plus')}Écrire une enveloppe</a></div>`}</div>`;

  $('[data-ai-ideas]', root)?.addEventListener('click', () => {
    if (!hasAi()) return needAiDialog();
    const saved = getSavedIdeas();
    let currentIdeas = saved ? [...saved.ideas] : [];
    const selected = new Set();

    const isAdded = (idea) => {
      const target = String(idea.title || '').trim().toLowerCase();
      return !!target && state.me.envelopes.some((e) => String(e.data?.title || '').trim().toLowerCase() === target);
    };

    const d = dialog(`<h2>Idées d’enveloppes</h2>${PRIVACY_NOTE}
      <form>
        ${field('Ta situation en quelques mots', `<textarea name="situation" rows="3" maxlength="1500" required placeholder="Ex. marié, deux enfants, locataire, un chat, travailleur indépendant, quelques comptes en ligne.">${esc(saved?.situation || '')}</textarea>`, 'Plus tu es concret, plus les idées seront utiles.')}
        ${envelopes.length ? check('shareTitles', 'Partager les titres existants pour éviter les doublons', false, { help: 'Seuls les titres sont envoyés, jamais le contenu des enveloppes.' }) : ''}
        <div class="actions"><button class="btn btn-main">${icon('spark')}${currentIdeas.length ? 'Nouvelles idées' : 'Proposer des idées'}</button><button type="button" class="btn" data-close>Fermer</button></div>
      </form>
      <div data-out style="margin-top:22px"></div>`, 'Idées d’enveloppes', 'is-wide');

    const out = $('[data-out]', d);
    const submitBtn = $('form button.btn-main', d);

    const updateBulkButtons = () => {
      const remaining = currentIdeas.filter((x) => !isAdded(x)).length;
      const selBtn = $('[data-add-selected]', out);
      const allBtn = $('[data-add-all]', out);
      if (selBtn) {
        selBtn.disabled = selected.size === 0;
        selBtn.textContent = selected.size ? `Ajouter la sélection (${selected.size})` : 'Ajouter la sélection';
      }
      if (allBtn) {
        allBtn.hidden = remaining === 0;
        allBtn.textContent = `Tout ajouter (${remaining})`;
      }
    };

    const paintIdeas = () => {
      if (!currentIdeas.length) {
        out.innerHTML = '';
        return;
      }
      const remaining = currentIdeas.filter((x) => !isAdded(x)).length;
      out.innerHTML = `<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:10px">
          <h3 style="margin:0">${plural(currentIdeas.length, 'idée conservée', 'idées conservées')}</h3>
          <button type="button" class="link" data-clear-ideas>Effacer la liste</button>
        </div>
        <p class="soft" style="margin-bottom:12px">Ces propositions restent gardées sur cet appareil tant que le coffre est ouvert. Tu peux en ouvrir une, puis revenir ici.</p>
        <ul class="rows">${currentIdeas.map((idea, i) => {
          const added = isAdded(idea);
          return `<li><div class="row">
            <label class="check" style="padding:0;margin-right:4px;flex:none"><input type="checkbox" data-pick="${i}" ${selected.has(i) && !added ? 'checked' : ''} ${added ? 'disabled' : ''} aria-label="Sélectionner ${esc(idea.title)}"></label>
            <span class="row-main"><b>${esc(idea.title)}</b><small>${esc(idea.why)}<br>Départ conseillé : ${esc(delayLabel(idea.delayHours))}</small></span>
            <span class="row-side">${added ? '<span class="tag is-ok">Ajoutée</span>' : `<button type="button" class="btn btn-small" data-use="${i}">Ouvrir</button>`}</span>
          </div></li>`;
        }).join('')}</ul>
        ${remaining ? `<div class="actions"><button type="button" class="btn btn-main" data-add-selected ${selected.size ? '' : 'disabled'}>${selected.size ? `Ajouter la sélection (${selected.size})` : 'Ajouter la sélection'}</button><button type="button" class="btn" data-add-all>Tout ajouter (${remaining})</button></div>` : ''}`;
      updateBulkButtons();
    };

    const addMany = async (btn, indices) => {
      const toAdd = indices.map((i) => currentIdeas[i]).filter((idea) => idea && !isAdded(idea));
      if (!toAdd.length) return;
      await busy(btn, async () => {
        for (const idea of toAdd) {
          await saveEnvelope(null, {
            data: { title: idea.title, body: idea.body || '', files: [] },
            recipients: [],
            quorum: 1,
            delayHours: Number(idea.delayHours) || 0,
          });
        }
        selected.clear();
        paintIdeas();
        await redraw();
        toast(`${plural(toAdd.length, 'enveloppe ajoutée', 'enveloppes ajoutées')}. Tu pourras les compléter et choisir leurs destinataires.`);
      });
    };

    out.addEventListener('change', (ev) => {
      const box = ev.target.closest('[data-pick]');
      if (!box) return;
      const i = Number(box.dataset.pick);
      if (box.checked) selected.add(i);
      else selected.delete(i);
      updateBulkButtons();
    });

    out.addEventListener('click', (ev) => {
      const use = ev.target.closest('[data-use]');
      if (use) {
        const idea = currentIdeas[Number(use.dataset.use)];
        setPendingDraft({ title: idea.title, body: idea.body || '', delayHours: idea.delayHours });
        d.close();
        location.hash = '#/enveloppe/nouvelle';
        return;
      }
      const addSel = ev.target.closest('[data-add-selected]');
      if (addSel) return addMany(addSel, [...selected].sort((a, b) => a - b));
      const addAll = ev.target.closest('[data-add-all]');
      if (addAll) return addMany(addAll, currentIdeas.map((_, i) => i));
      if (ev.target.closest('[data-clear-ideas]')) {
        clearSavedIdeas();
        currentIdeas = [];
        selected.clear();
        paintIdeas();
        submitBtn.innerHTML = `${icon('spark')}Proposer des idées`;
        const trigger = $('[data-ai-ideas]', root);
        if (trigger) trigger.innerHTML = `${icon('spark')}Idées d’enveloppes`;
      }
    });

    onSubmit($('form', d), async (f) => {
      const situation = String(f.get('situation') || '').trim();
      const existingTitles = f.has('shareTitles') ? state.me.envelopes.map((e) => e.data.title).filter(Boolean) : [];
      const r = await api.post('/me/ai/assist', { task: 'ideas', situation, existingTitles });
      currentIdeas = r.ideas;
      selected.clear();
      saveIdeas(situation, currentIdeas);
      submitBtn.innerHTML = `${icon('spark')}Nouvelles idées`;
      const trigger = $('[data-ai-ideas]', root);
      if (trigger) trigger.innerHTML = `${icon('spark')}Idées d’enveloppes (${currentIdeas.length})`;
      paintIdeas();
    });

    paintIdeas();
  });
}
