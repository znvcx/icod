import { api } from '../api.js';
import { state, unlocked, saveEnvelope, uploadFile, readFile } from '../vault.js';
import { $, $$, esc, icon, field, input, select, check, size, busy, confirmBox, dialog, prose, saveAs, toast, fail, plural, delayLabel } from '../ui.js';
import { TEMPLATES } from '../templates.js';
import { lockedPage } from '../shared.js';
import { hasAi, needAiDialog, PRIVACY_NOTE, takePendingDraft } from '../ai.js';

const DELAYS = [0, 24, 72, 168, 720, 2160, 4320, 8760, 26280];

export function render(root, _page, id) {
  if (!unlocked()) return lockedPage(root);
  const { contacts, envelopes, protocol } = state.me;
  const e = envelopes.find((x) => x.id === id);
  if (!e && id !== 'nouvelle') return void (location.hash = '#/enveloppes');
  const fixed = protocol.status === 'released';
  const draft = !e ? takePendingDraft() : null;
  const data = e?.data || { title: draft?.title || '', body: draft?.body || '', files: [] };
  let files = [...(data.files || [])];
  let dirty = !!draft;
  const chosen = new Set(e ? e.recipients.map((r) => r.id) : contacts.length === 1 ? [contacts[0].id] : []);
  const startDelay = e?.delayHours ?? draft?.delayHours ?? 0;
  const delays = [...new Set([...DELAYS, startDelay])].sort((a, b) => a - b);

  root.innerHTML = `<div class="page is-narrow"><a class="crumb" href="#/enveloppes">${icon('back')}Enveloppes</a><h1 style="margin-bottom:24px">${e ? esc(data.title || 'Sans titre') : 'Nouvelle enveloppe'}</h1>
    ${fixed ? `<div class="notice">${icon('lock')}<p>Les enveloppes sont parties : celle-ci ne se modifie plus. Donne signe de vie pour la refermer.</p></div>` : ''}
    <form><fieldset ${fixed ? 'disabled' : ''} style="border:0;margin:0;padding:0;min-width:0">
      ${e ? '' : `<p class="field-label">Partir d’un modèle</p><div class="templates">${TEMPLATES.map(([l], i) => `<button type="button" class="btn btn-small" data-tpl="${i}">${l}</button>`).join('')}</div>`}
      ${field('Titre', input('title', data.title, 'maxlength="120" required'), 'Chiffré lui aussi : le serveur ne le voit pas.')}
      <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:5px"><span class="field-label" style="margin:0">Contenu</span>${fixed ? '' : `<button type="button" class="btn btn-small" data-ai-draft>${icon('spark')}Aide IA</button>`}</div>
      <div class="field"><textarea name="body" class="letter" maxlength="200000" aria-label="Contenu">${esc(data.body)}</textarea></div>
      <p class="field-label">Pièces jointes</p><ul class="files"></ul><label class="btn btn-small">${icon('clip')}Joindre un fichier<input type="file" multiple class="sr"></label><p class="field-help" style="margin-bottom:30px">${state.about.maxFileMb} Mo par fichier. Leur nom est chiffré avec leur contenu.</p>
      <div class="sheet"><h2>Qui l’ouvre, et quand</h2>${contacts.length ? `<div class="to-pick">${contacts.map((k) => check('to', esc(k.name), chosen.has(k.id), { value: k.id })).join('')}</div>` : `<div class="notice">${icon('users')}<p>Tu n’as pas encore ajouté de proche. Enregistre l’enveloppe, puis <a href="#/proches">ajoute son destinataire</a>.</p></div>`}
        <div class="pair" style="margin-top:14px">${field('Départ', select('delay', Object.fromEntries(delays.map((h) => [` ${h}`, delayLabel(h)])), ` ${startDelay}`), 'Compté depuis le déclenchement.')}<div data-quorum></div></div></div>
      ${fixed ? '' : `<div class="bar"><button class="btn btn-main">Sceller l’enveloppe</button><button type="button" class="btn" data-preview>${icon('eye')}Aperçu</button>${e ? '<button type="button" class="link is-danger" data-del>Supprimer</button>' : ''}</div>`}</fieldset></form></div>`;
  const form = $('form', root);
  const recipients = () => $$('[name=to]:checked', form).map((x) => x.value);
  const title = $('[name=title]', form);
  const body = $('[name=body]', form);

  function drawQuorum(value) {
    const n = recipients().length;
    const box = $('[data-quorum]', form);
    const keep = Math.min(Number(value ?? $('[name=quorum]', box)?.value ?? 1), Math.max(1, n));
    box.innerHTML = n < 2 ? '' : field('Ouverture', select('quorum', Object.fromEntries(Array.from({ length: n }, (_, i) => [i + 1, i ? `${i + 1} proches ensemble sur ${n}` : 'Chacun de son côté'])), keep), keep > 1 ? 'Chaque code ne donne qu’un fragment de clé. Seul, il ne révèle rien.' : 'Tu peux exiger que plusieurs proches se réunissent.');
    $('[name=quorum]', box)?.addEventListener('change', (ev) => drawQuorum(ev.target.value));
  }
  function drawFiles() {
    $('.files', form).innerHTML = files.map((f, i) => `<li>${icon('file')}<span>${esc(f.name)} <small class="soft">${size(f.size)}</small></span><button type="button" class="icon-btn" data-get="${i}" aria-label="Télécharger ${esc(f.name)}">${icon('download')}</button><button type="button" class="icon-btn" data-drop="${i}" aria-label="Retirer ${esc(f.name)}">${icon('trash')}</button></li>`).join('');
  }
  drawQuorum(e?.quorum);
  drawFiles();

  form.addEventListener('input', () => (dirty = true));
  form.addEventListener('change', async (ev) => {
    if (ev.target.name === 'to') drawQuorum();
    if (ev.target.type !== 'file') return;
    const picked = [...ev.target.files];
    ev.target.value = '';
    for (const f of picked) {
      toast(`Chiffrement de « ${f.name} »…`);
      try {
        files.push(await uploadFile(f));
        dirty = true;
        drawFiles();
        toast(`« ${f.name} » est joint. Scelle l’enveloppe pour le garder.`);
      } catch (err) {
        fail(err);
      }
    }
  });
  form.addEventListener('click', async (ev) => {
    const b = ev.target.closest('button');
    if (!b) return;
    if (b.dataset.tpl) {
      const [, t, text] = TEMPLATES[b.dataset.tpl];
      if (body.value.trim() && !(await confirmBox('Remplacer le contenu ?', 'Le texte déjà écrit sera remplacé par le modèle.', 'Remplacer'))) return;
      title.value = t;
      body.value = text;
      dirty = true;
      body.focus();
    }
    if (b.dataset.get) busy(b, async () => saveAs(await readFile(files[b.dataset.get]), files[b.dataset.get].name));
    if (b.dataset.drop) {
      files = files.filter((_, i) => i !== Number(b.dataset.drop));
      dirty = true;
      drawFiles();
    }
    if ('preview' in b.dataset) dialog(`<h2>${esc(title.value || 'Sans titre')}</h2><div class="prose">${prose(body.value)}</div>${files.length ? `<ul class="files" style="margin-top:18px">${files.map((f) => `<li>${icon('file')}<span>${esc(f.name)}</span></li>`).join('')}</ul>` : ''}`, 'Aperçu', 'is-wide');
    if ('aiDraft' in b.dataset) openAiDraft();
    if ('del' in b.dataset && (await confirmBox('Supprimer cette enveloppe ?', 'Son contenu et ses pièces jointes disparaissent pour de bon.', 'Supprimer', true)))
      busy(b, async () => {
        await api.del(`/vault/envelopes/${e.id}`);
        dirty = false;
        location.hash = '#/enveloppes';
      });
  });
  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    busy(ev.submitter, async () => {
      const to = recipients();
      await saveEnvelope(e, { data: { title: title.value.trim(), body: body.value, files }, recipients: to, quorum: Number($('[name=quorum]', form)?.value || 1), delayHours: Number($('[name=delay]', form).value) });
      dirty = false;
      toast(to.length ? `Enveloppe scellée pour ${plural(to.length, 'proche')}.` : 'Enveloppe gardée, sans destinataire pour l’instant.');
      location.hash = '#/enveloppes';
    });
  });
  function openAiDraft() {
    if (!hasAi()) return needAiDialog();
    const ACTIONS = {
      write: 'Rédiger un brouillon à partir de ma consigne',
      structure: 'Structurer mes notes en sections claires',
      review: 'Repérer ce qui manque (relecture sans réécrire)',
      first48h: 'Construire une fiche « Les premières 48 heures »',
      tone_warm: 'Rendre le ton plus chaleureux et personnel',
      tone_clear: 'Rendre le texte plus clair et posé',
      tone_short: 'Raccourcir à l’essentiel',
    };
    const d = dialog(`<h2>Aide à la rédaction</h2>${PRIVACY_NOTE}
      <form>
        ${field('Action', select('action', ACTIONS, body.value.trim() ? 'review' : 'write'))}
        ${field('Consigne (facultatif si un brouillon existe déjà)', '<textarea name="instruction" rows="3" maxlength="1500" placeholder="Ex. écris une lettre simple et douce pour mon frère, ou liste les démarches pour mon appartement loué."></textarea>')}
        ${body.value.trim() ? check('includeBody', 'Envoyer le brouillon actuel à l’IA', true, { help: 'Vérifie qu’il ne contient aucun mot de passe ni code secret avant de l’envoyer.' }) : ''}
        <div class="actions"><button class="btn btn-main">${icon('spark')}Demander à l’IA</button><button type="button" class="btn" data-close>Fermer</button></div>
      </form>
      <div data-out style="margin-top:22px"></div>`, 'Aide à la rédaction', 'is-wide');
    onSubmit($('form', d), async (f) => {
      const action = f.get('action');
      const r = await api.post('/me/ai/assist', {
        task: 'draft',
        action,
        title: title.value.trim(),
        instruction: f.get('instruction'),
        body: f.has('includeBody') ? body.value : '',
      });
      const out = $('[data-out]', d);
      out.innerHTML = `<div class="sheet"><h3>Proposition</h3><div class="prose" style="max-height:45vh;overflow:auto">${prose(r.text)}</div>
        ${action === 'review' ? '' : `<div class="actions"><button type="button" class="btn btn-main" data-replace>Remplacer le texte</button><button type="button" class="btn" data-append>Ajouter à la suite</button></div>`}</div>`;
      $('[data-replace]', out)?.addEventListener('click', () => {
        body.value = r.text;
        dirty = true;
        d.close();
        toast('Texte mis à jour. Pense à sceller l’enveloppe.');
      });
      $('[data-append]', out)?.addEventListener('click', () => {
        body.value = body.value.trim() ? `${body.value.trim()}\n\n${r.text}` : r.text;
        dirty = true;
        d.close();
        toast('Proposition ajoutée. Pense à sceller l’enveloppe.');
      });
    });
  }
  const warn = (ev) => dirty && ev.preventDefault();
  addEventListener('beforeunload', warn);
  return () => {
    removeEventListener('beforeunload', warn);
    if (dirty) toast('Les modifications non scellées de l’enveloppe ont été abandonnées.', 'error');
  };
}
