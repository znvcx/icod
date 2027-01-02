// Composant des moteurs IA personnels (BYOK) et outils partagés pour les fenêtres d'aide IA.
import { api } from './api.js';
import { state } from './vault.js';
import { $, esc, icon, field, input, select, dialog, onSubmit, busy, confirmBox, toast, fail, redraw } from './ui.js';

export const hasAi = () => (state.me?.ai?.count || 0) > 0;
export const PRIVACY_NOTE = `<div class="notice">${icon('shield')}<p>Seul le texte saisi ici est envoyé au moteur IA que tu as choisi. Ne saisis jamais de mot de passe réel, de code bancaire ni de secret : utilise des repères comme <code>[à compléter]</code>.</p></div>`;

let providersCache = null;
const loadProviders = async () => (providersCache ||= (await api.get('/me/ai/providers')).providers);

/** Affiche une invitation vers les réglages si aucun moteur IA n'est encore configuré. */
export function needAiDialog() {
  const d = dialog(`<h2>Aucun moteur IA configuré</h2><p>L’aide IA fonctionne avec ta propre clé API (Anthropic, OpenAI, Gemini, Mistral, OpenRouter…) ou avec un serveur local comme Ollama ou LM Studio.</p><p class="soft">Rien ne part vers une IA sans ton action explicite.</p><div class="actions"><a class="btn btn-main" href="#/reglages" data-close>Configurer dans Réglages</a><button type="button" class="btn" data-close>Fermer</button></div>`, 'Aucun moteur IA');
  return d;
}

/** Brouillon transmis depuis « Idées d'enveloppes » vers « Nouvelle enveloppe ». */
let pendingDraft = null;
export function setPendingDraft(draft) {
  pendingDraft = draft;
}
export function takePendingDraft() {
  const d = pendingDraft;
  pendingDraft = null;
  return d;
}

/** Conservation locale des idées d'enveloppes proposées (sessionStorage, jamais envoyées au serveur). */
const IDEAS_KEY = 'icod.ai.ideas';
export function getSavedIdeas() {
  const email = state.me?.user?.email;
  if (!email) return null;
  try {
    const raw = sessionStorage.getItem(IDEAS_KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw);
    if (saved?.for !== email || !Array.isArray(saved.ideas) || !saved.ideas.length) return null;
    return saved;
  } catch {
    return null;
  }
}
export function saveIdeas(situation, ideas) {
  const email = state.me?.user?.email;
  if (!email) return;
  try {
    sessionStorage.setItem(IDEAS_KEY, JSON.stringify({ for: email, situation: String(situation || ''), ideas, at: Date.now() }));
  } catch {
    // sessionStorage plein ou bloqué : on ignore silencieusement
  }
}
export function clearSavedIdeas() {
  try {
    sessionStorage.removeItem(IDEAS_KEY);
  } catch {
    // rien à faire
  }
}

/** Monte la gestion des moteurs IA dans `box` (page Réglages). */
export async function mountAiEngines(box) {
  const [providers, { engines: initial }] = await Promise.all([loadProviders(), api.get('/me/ai/engines')]);
  let list = initial;

  const paint = () => {
    box.innerHTML = `
      ${list.length
        ? `<ul class="rows">${list.map((e) => `<li><div class="row" data-id="${esc(e.id)}">
            <span class="row-main">
              <b>${esc(e.label)}</b>
              <small>${e.status === 'ok' ? 'Prêt' : 'En erreur'} · Clé ${esc(e.keyHint || 'aucune')}${e.status !== 'ok' && e.lastError ? `<br><span style="color:var(--madder)">${esc(e.lastError)}</span>` : ''}</small>
            </span>
            <span class="row-side">
              ${e.isDefault ? '<span class="tag is-ok">Par défaut</span>' : `<button type="button" class="link" data-ai-default>Par défaut</button>`}
              <button type="button" class="btn btn-small" data-ai-test>Tester</button>
              <button type="button" class="icon-btn" data-ai-edit aria-label="Modifier ${esc(e.label)}">${icon('gear')}</button>
              <button type="button" class="icon-btn" data-ai-del aria-label="Supprimer ${esc(e.label)}">${icon('trash')}</button>
            </span>
          </div></li>`).join('')}</ul>`
        : '<p class="soft">Aucun moteur configuré pour l’instant.</p>'}
      <div class="actions"><button type="button" class="btn btn-small" data-ai-add>${icon('plus')}Ajouter un moteur IA</button></div>
      <div data-ai-slot></div>`;
  };

  const reload = async () => {
    const r = await api.get('/me/ai/engines');
    list = r.engines;
    if (state.me) state.me.ai = { count: list.length };
    paint();
  };

  const openForm = (existing = null) => {
    const slot = $('[data-ai-slot]', box);
    const provider = existing?.provider || 'anthropic';
    slot.innerHTML = `<form class="sheet" style="margin-top:18px" data-ai-form>
      <h3>${existing ? 'Modifier le moteur IA' : 'Nouveau moteur IA'}</h3>
      ${field('Fournisseur', select('provider', Object.fromEntries(Object.entries(providers).map(([k, v]) => [k, v.label])), provider))}
      <div data-base-wrap>${field('Adresse du serveur', input('baseUrl', existing?.baseUrl || '', 'type="url" autocomplete="off" placeholder="https://mon-serveur.exemple/v1"'), 'Adresse de l’API compatible OpenAI accessible depuis ce serveur. Pour Ollama ou LM Studio sur le réseau local, l’administrateur doit autoriser le réseau local.')}</div>
      ${field('Clé API', input('apiKey', '', `type="password" autocomplete="off" spellcheck="false" placeholder="${existing ? `Inchangée (${esc(existing.keyHint || '')})` : 'Colle ta clé ici'}"`), '<span data-keyurl></span>')}
      <div class="field">
        <span class="field-label">Modèle</span>
        <input type="search" data-filter placeholder="Filtrer la liste" aria-label="Filtrer les modèles" autocomplete="off" style="margin-bottom:8px" hidden>
        <div class="select" data-select-wrap><select data-select aria-label="Modèle"></select>${icon('down')}</div>
        <input name="model" data-typed aria-label="Nom du modèle" value="${esc(existing?.model || '')}" maxlength="120" autocomplete="off" spellcheck="false" placeholder="Nom exact du modèle" hidden>
        <span class="field-help" data-model-note></span>
        <button type="button" class="link" data-manual style="margin-top:6px" hidden></button>
      </div>
      ${field('Nom affiché (facultatif)', input('label', existing?.customLabel || '', 'maxlength="60" placeholder="Ex. Claude rédaction"'))}
      <p class="field-help">La clé est chiffrée sur le serveur et n’est jamais renvoyée au navigateur.</p>
      <div class="actions">
        <button class="btn btn-main" type="submit">${existing ? 'Enregistrer' : 'Ajouter et tester'}</button>
        <button class="btn" type="button" data-cancel>Annuler</button>
      </div>
    </form>`;

    const f = $('[data-ai-form]', slot);
    const sel = $('[data-select]', f);
    const selWrap = $('[data-select-wrap]', f);
    const filter = $('[data-filter]', f);
    const typed = $('[data-typed]', f);
    const note = $('[data-model-note]', f);
    const manual = $('[data-manual]', f);
    let models = [];
    let asked = '';
    let run = 0;
    let byHand = false;

    const paintModels = () => {
      const words = filter.value.toLowerCase().split(/\s+/).filter(Boolean);
      const cur = f.model.value;
      const opt = (m) => `<option value="${esc(m.id)}" ${m.id === cur ? 'selected' : ''}>${esc(m.name ? `${m.name} (${m.id})` : m.id)}</option>`;
      const shown = models.filter((m) => m.id === cur || words.every((w) => `${m.id} ${m.name || ''}`.toLowerCase().includes(w)));
      const group = (label, l) => (l.length ? `<optgroup label="${label}">${l.map(opt).join('')}</optgroup>` : '');
      const lost = cur && !models.some((m) => m.id === cur);
      sel.innerHTML =
        (lost ? `<option value="${esc(cur)}" selected>${esc(cur)} (absent de la liste)</option>` : '') +
        group('Conseillés', shown.filter((m) => m.suggested)) +
        group(shown.some((m) => m.suggested) ? 'Autres modèles' : 'Modèles disponibles', shown.filter((m) => !m.suggested));
    };

    const layout = () => {
      const ready = models.length > 0;
      selWrap.hidden = byHand;
      typed.hidden = !byHand;
      sel.disabled = !ready;
      filter.hidden = byHand || models.length < 25;
      manual.hidden = byHand && !ready;
      manual.textContent = byHand ? 'Choisir dans la liste' : 'Saisir le nom à la main';
    };

    const waiting = (text, help = '', isErr = false) => {
      models = [];
      sel.innerHTML = `<option value="">${esc(text)}</option>`;
      note.textContent = help;
      note.style.color = isErr ? 'var(--madder)' : '';
      layout();
    };

    const loadModels = async () => {
      const pKey = f.provider.value;
      const p = providers[pKey];
      const apiKey = f.apiKey.value.trim();
      const baseUrl = f.baseUrl.value.trim();
      const stored = existing && existing.provider === pKey && (!p.custom || existing.baseUrl === baseUrl);
      const sign = JSON.stringify([pKey, apiKey, p.custom ? baseUrl : '']);
      if (sign === asked) return;
      asked = sign;
      const mine = ++run;
      if (p.custom ? !baseUrl || !f.baseUrl.validity.valid : !apiKey && !stored && pKey !== 'openrouter') {
        return waiting(p.custom ? 'Indique d’abord l’adresse du serveur' : 'Colle d’abord ta clé');
      }
      waiting('Lecture des modèles…');
      try {
        const r = await api.post('/me/ai/models', { provider: pKey, apiKey: apiKey || undefined, baseUrl: p.custom ? baseUrl : undefined, engine: existing?.id });
        if (mine !== run) return;
        if (!r.models.length) throw new Error('Aucun modèle utilisable dans la réponse du fournisseur.');
        models = r.models;
        if (!f.model.value) f.model.value = models[0].id;
        filter.value = '';
        paintModels();
        note.textContent = `${models.length} ${models.length > 1 ? 'modèles proposés' : 'modèle proposé'} par ${p.short || p.label}.`;
        note.style.color = '';
        layout();
      } catch (err) {
        if (mine !== run) return;
        asked = '';
        waiting('Liste indisponible', err.message, true);
        if (existing?.model && f.model.value === existing.model) sel.innerHTML = `<option>${esc(existing.model)}</option>`;
      }
    };

    const sync = () => {
      const p = providers[f.provider.value];
      $('[data-base-wrap]', f).hidden = !p.custom;
      const ku = $('[data-keyurl]', f);
      ku.innerHTML = p.keyUrl
        ? `Où la trouver : <a href="${esc(p.keyUrl)}" target="_blank" rel="noopener noreferrer">${esc(new URL(p.keyUrl).hostname)}</a>`
        : p.custom ? 'Facultative pour un serveur local (Ollama, LM Studio). Pour Infomaniak, hébergé en Suisse : un jeton API de portée « ai-tools », et l’adresse <code>https://api.infomaniak.com/2/ai/IDENTIFIANT/openai/v1</code> avec l’identifiant de ton produit AI Tools.' : '';
      loadModels();
    };

    let timer;
    f.provider.addEventListener('change', () => {
      f.apiKey.value = '';
      f.model.value = existing?.provider === f.provider.value ? existing.model : '';
      byHand = false;
      sync();
    });
    f.apiKey.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(loadModels, 700);
    });
    f.apiKey.addEventListener('change', loadModels);
    f.baseUrl.addEventListener('change', loadModels);
    sel.addEventListener('change', () => (f.model.value = sel.value));
    filter.addEventListener('input', paintModels);
    filter.addEventListener('keydown', (ev) => ev.key === 'Enter' && ev.preventDefault());
    manual.addEventListener('click', () => {
      byHand = !byHand;
      if (!byHand) paintModels();
      layout();
      (byHand ? typed : sel).focus();
    });
    $('[data-cancel]', f).addEventListener('click', () => (slot.innerHTML = ''));

    onSubmit(f, async () => {
      if (!f.model.value.trim()) throw new Error('Choisis un modèle.');
      const body = { provider: f.provider.value, model: f.model.value.trim(), baseUrl: f.baseUrl.value || undefined, label: f.label.value };
      if (f.apiKey.value) body.apiKey = f.apiKey.value;
      const saved = existing ? await api.patch(`/me/ai/engines/${existing.id}`, body) : await api.post('/me/ai/engines', body);
      slot.innerHTML = '';
      await reload();
      if (!existing) await testOne(saved.id);
      else toast('Moteur IA enregistré.');
    });

    sync();
    f.provider.focus();
  };

  const testOne = async (id, btn) => {
    const fn = async () => {
      const r = await api.post(`/me/ai/engines/${id}/test`);
      toast(`Connexion réussie en ${(r.ms / 1000).toFixed(1).replace('.', ',')} s.`);
      await reload();
    };
    if (btn) return busy(btn, fn);
    try {
      await fn();
    } catch (err) {
      fail(err);
      await reload();
    }
  };

  box.addEventListener('click', async (ev) => {
    const add = ev.target.closest('[data-ai-add]');
    if (add) return openForm();
    const row = ev.target.closest('[data-id]');
    const id = row?.dataset.id;
    if (!id) return;
    const testBtn = ev.target.closest('[data-ai-test]');
    if (testBtn) return testOne(id, testBtn);
    if (ev.target.closest('[data-ai-edit]')) return openForm(list.find((x) => x.id === id));
    const defBtn = ev.target.closest('[data-ai-default]');
    if (defBtn) {
      return busy(defBtn, async () => {
        await api.post(`/me/ai/engines/${id}/default`);
        await reload();
      });
    }
    const delBtn = ev.target.closest('[data-ai-del]');
    if (delBtn && (await confirmBox('Supprimer ce moteur IA ?', 'Sa clé chiffrée est retirée de ton compte.', 'Supprimer', true))) {
      return busy(delBtn, async () => {
        await api.del(`/me/ai/engines/${id}`);
        await reload();
        redraw();
      });
    }
  });

  paint();
}
