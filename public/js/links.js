// Dossiers des applications reliées : la section correspondante de la page Connexions.
import { api } from './api.js';
import { $, esc, icon, field, input, check, dialog, onSubmit, busy, confirmBox, toast, relative, listWords, saveAs, size, span, copyText } from './ui.js';

const POLL = 4000;

const HOW = `<details class="fold"><summary>Comment ça marche</summary><div><ol style="padding-left:1.3em">
  <li>Dans l’autre application, crée un lien de liaison et colle-le ici. Dans <a href="https://tribumanager.com" target="_blank" rel="noopener noreferrer">TribuManager</a>, il se trouve dans Administration, puis Transmission.</li>
  <li>Choisis les proches, le contenu et le délai.</li>
  <li>Fais un essai : tu télécharges le dossier que tes proches recevraient. Eux ne reçoivent rien.</li>
  <li>Après un déclenchement, ICOD attend le délai choisi, puis demande le dossier. Chaque proche choisi reçoit un message et le télécharge sur sa page, avec le code de sa carte.</li>
  <li>Si tu reviens, ICOD efface le dossier et ses copies. Ce qu’un proche a déjà téléchargé reste chez lui.</li></ol>
  <p>Tant que rien n’est déclenché, ICOD vérifie seulement que l’application répond, et t’écrit si ce n’est plus le cas.</p>
  <p>Le dossier n’est pas scellé comme tes enveloppes : le serveur d’ICOD peut le lire une fois qu’il l’a reçu. Toute application qui suit le <a href="https://github.com/znvcx/icod/blob/main/docs/TRANSMISSION.md" target="_blank" rel="noopener noreferrer">protocole ouvert</a> peut être reliée.</p></div></details>`;

/** Monte la section dans `box`. Renvoie une fonction d'arrêt. */
export async function mountLinks(box) {
  let data;
  let timer;
  const nameOf = (id) => data.contacts.find((k) => k.id === id)?.name;

  const state = (x, ok) => (!x.enabled ? '<span class="tag">En pause</span>' : x.error ? '<span class="tag is-bad">En panne</span>' : `<span class="tag is-ok">${ok}</span>`);
  const trouble = (x) => (x.error ? `<br><span style="color:var(--madder)">${esc(x.error)}</span>` : '');
  function trialLine({ trial: t, id }) {
    if (!t) return '';
    if (t.status === 'ready') return `<br>Essai prêt, ${size(t.size)}. <button type="button" class="link" data-l-get="${id}">Télécharger</button>`;
    return t.status === 'failed' ? `<br><span style="color:var(--madder)">Essai impossible : ${esc(t.error)}</span>` : '<br>Essai en préparation, d’ici une minute ou deux.';
  }
  const linkRow = (l) => {
    const who = l.contacts.map(nameOf).filter(Boolean);
    return `<li><div class="row"><span class="face">${icon('file')}</span><span class="row-main"><b>${esc(l.label)}</b><small>${esc([l.account, l.host].filter(Boolean).join(', '))}<br>${who.length ? `Pour ${esc(listWords(who))}, ${l.delayHours ? `${span(l.delayHours * 3600000)} après le déclenchement` : 'dès le déclenchement'}` : '<span style="color:var(--madder)">Aucun proche choisi : ce dossier ne partira pas.</span>'}${trouble(l)}${trialLine(l)}</small></span>
      <span class="row-side">${state(l, 'Relié')}<button type="button" class="btn btn-small" data-l-try="${l.id}">Faire un essai</button><button type="button" class="btn btn-small" data-l-edit="${l.id}">Modifier</button></span></div></li>`;
  };
  const placeRow = (d) => `<li><div class="row"><span class="face">${icon('download')}</span><span class="row-main"><b>${esc(d.label)}</b><small>${esc(d.name)}${d.ready ? (d.checkedAt && !d.error ? `<br>Vérifié ${relative(d.checkedAt)}` : '') : '<br>Il manque ton autorisation.'}${trouble(d)}</small></span>
      <span class="row-side">${d.ready ? state(d, 'Prêt') : `<button type="button" class="btn btn-small btn-main" data-l-allow="${d.id}">Autoriser</button>`}${d.ready ? `<button type="button" class="btn btn-small" data-l-check="${d.id}">Essayer</button>` : ''}<button type="button" class="btn btn-small" data-l-place="${d.id}">Modifier</button></span></div></li>`;

  async function paint() {
    clearTimeout(timer);
    data = await api.get('/links');
    if (!box.isConnected) return;
    const { links, destinations } = data;
    box.innerHTML = `<div class="head" style="margin-bottom:16px"><div><h2>Dossiers de tes applications</h2><p>Relie une application qui garde une partie de ta vie. Après un déclenchement, ICOD lui demande un dossier lisible et le remet aux proches que tu choisis.</p></div>${links.length ? `<button type="button" class="btn btn-small" data-l-new>${icon('plus')}Relier</button>` : ''}</div>
      ${links.length ? `<ul class="rows">${links.map(linkRow).join('')}</ul>
        <p class="soft" style="margin:14px 0 28px">Ces dossiers ne sont pas scellés comme tes enveloppes : ce serveur peut les lire une fois demandés. Ton retour les efface, copies comprises.</p>
        ${HOW}
        <div class="head" style="margin-bottom:16px"><div><h3>Copies ailleurs</h3><p>Facultatif : tes proches trouvent déjà le dossier sur leur page. Une copie dans Google Drive ou en WebDAV leur reste accessible si ce serveur tombe en panne. Elle vaut pour toutes tes applications reliées.</p></div><button type="button" class="btn btn-small" data-l-add>${icon('plus')}Ajouter</button></div>
        ${destinations.length ? `<ul class="rows">${destinations.map(placeRow).join('')}</ul>` : ''}`
      : `<button type="button" class="btn" data-l-new>${icon('plus')}Relier une application</button><div style="margin-top:20px">${HOW}</div>`}`;
    if (links.some((l) => ['waiting', 'building'].includes(l.trial?.status))) timer = setTimeout(() => paint().catch(() => {}), POLL);
  }
  const done = async (d, text) => {
    d.close();
    await paint();
    if (text) toast(text);
  };

  function newLink() {
    const d = dialog(`<h2>Relier une application</h2><p>Dans l’autre application, crée un lien de liaison, puis colle-le ici en entier. Dans <a href="https://tribumanager.com" target="_blank" rel="noopener noreferrer">TribuManager</a> : Administration, puis Transmission.</p><form>${field('Lien de liaison', input('link', '', 'required autocomplete="off" spellcheck="false" placeholder="https://…#…"'), 'Il contient un secret. Il est chiffré sur ce serveur et ne se réaffiche jamais.')}<div class="actions"><button class="btn btn-main">Relier</button></div></form>`, 'Relier une application');
    onSubmit($('form', d), async (f) => {
      const { id } = await api.post('/links', { link: f.get('link') });
      await done(d);
      editLink(data.links.find((l) => l.id === id), true);
    });
  }
  function editLink(l, fresh = false) {
    const all = !l.chosen.length;
    const d = dialog(`<h2>${esc(l.label)}</h2>${fresh ? `<p>${icon('check')} L’application répond. Choisis maintenant ce que tes proches recevront.</p>` : ''}${l.notes.map((n) => `<div class="notice">${icon('alert')}<p>${esc(n)}</p></div>`).join('')}<form>
      <p class="field-label">Pour qui</p>${data.contacts.length ? `<div class="to-pick" style="margin-bottom:18px">${data.contacts.map((k) => check('contacts', esc(k.name), l.contacts.includes(k.id), { value: k.id })).join('')}</div>` : '<p class="soft">Ajoute d’abord un proche : sans lui, ce dossier ne partira pas.</p>'}
      ${l.sections.length ? `<p class="field-label">Contenu</p><div class="to-pick" style="margin-bottom:18px">${l.sections.map((s) => check('sections', esc(s.label), all || l.chosen.includes(s.id), { value: s.id, help: esc(s.about) })).join('')}</div><p class="field-help" style="margin:-8px 0 18px">Si tout est coché, les contenus ajoutés plus tard par l’application suivront aussi.</p>` : ''}
      ${field('Attendre après le déclenchement', `<span class="with-unit">${input('delayHours', l.delayHours, 'type="number" min="0" max="8784" required')} heures</span>`, 'Un dossier lisible ne se rattrape pas une fois téléchargé. Ce délai te laisse le temps de revenir.')}
      ${field('Nom', input('label', l.label, 'required maxlength="60"'), 'Affiché à tes proches.')}
      ${fresh ? '' : `${check('enabled', 'Transmission active', l.enabled)}${field('Remplacer le lien de liaison', input('link', '', 'autocomplete="off" spellcheck="false" placeholder="Laisse vide pour garder l’actuel"'))}`}
      <div class="actions"><button class="btn btn-main">Enregistrer</button>${fresh ? '' : '<button type="button" class="btn" data-test>Vérifier la liaison</button><button type="button" class="link is-danger" data-del>Supprimer</button>'}</div></form>`, 'Dossier d’une application', 'is-wide');
    onSubmit($('form', d), async (f) => {
      await api.patch(`/links/${l.id}`, { label: f.get('label'), delayHours: Number(f.get('delayHours')), contacts: f.getAll('contacts'), ...(l.sections.length && { sections: f.getAll('sections') }), ...(!fresh && { enabled: f.has('enabled') }), ...(f.get('link') && { link: f.get('link') }) });
      await done(d, fresh ? 'Application reliée. Fais un essai pour voir ce que tes proches recevront.' : 'Transmission enregistrée.');
    });
    $('[data-test]', d)?.addEventListener('click', (e) => busy(e.currentTarget, () => api.post(`/links/${l.id}/test`).then(() => done(d, 'La liaison fonctionne.'), async (err) => (await done(d), Promise.reject(err)))));
    $('[data-del]', d)?.addEventListener('click', async (e) => {
      const b = e.currentTarget;
      if (await confirmBox('Supprimer cette liaison ?', 'Tes proches ne recevront pas ce dossier. Pense aussi à révoquer le lien dans l’application.', 'Supprimer', true)) busy(b, async () => (await api.del(`/links/${l.id}`), done(d)));
    });
  }

  function pickPlace() {
    const d = dialog(`<h2>Où déposer une copie ?</h2><div class="drivers">${data.places.map((p) => `<button type="button" data-place="${p.id}"><b>${esc(p.name)}</b><small>${esc(p.about)}</small></button>`).join('')}</div>`, 'Nouvelle copie', 'is-wide');
    d.addEventListener('click', (e) => {
      const b = e.target.closest('[data-place]');
      if (!b) return;
      d.close();
      placeForm(data.places.find((p) => p.id === b.dataset.place));
    });
  }
  function placeForm(p, x) {
    const control = (f) => {
      const kept = f.type === 'secret' && x?.config[f.key];
      return input(f.key, f.type === 'secret' ? '' : x?.config[f.key], `type="${{ secret: 'password', url: 'url' }[f.type] || 'text'}" autocomplete="off" ${f.required && !kept ? 'required' : ''} placeholder="${esc(kept ? 'Enregistré. Laisse vide pour le garder.' : f.placeholder || '')}"`);
    };
    const steps = p.steps ? `<ol style="padding-left:1.3em;margin-bottom:20px">${p.steps.map((s) => `<li style="margin-bottom:8px">${esc(s)}</li>`).join('')}</ol>` : '';
    const site = p.site ? `<p><a href="${esc(p.site)}" target="_blank" rel="noopener noreferrer">Ouvrir ${esc(new URL(p.site).hostname)}</a></p>` : '';
    const d = dialog(`<h2>${esc(p.name)}</h2>${x ? (steps ? `<details class="fold"><summary>Comment obtenir ces valeurs</summary><div>${steps}${site}</div></details>` : '') : steps + site}<form>${field('Nom', input('_label', x?.label || p.name, 'required maxlength="60"'), 'Affiché à tes proches.')}${p.fields.map((f) => field(esc(f.label), control(f), esc(f.help || ''))).join('')}${x ? check('_enabled', 'Copie active', x.enabled) : ''}
      <div class="actions"><button class="btn btn-main">${x ? 'Enregistrer' : p.authorize ? 'Continuer' : 'Vérifier et ajouter'}</button>${x ? '<button type="button" class="link is-danger" data-del>Supprimer</button>' : ''}</div></form>`, p.name, 'is-wide');
    onSubmit($('form', d), async (f) => {
      const body = { label: f.get('_label'), config: Object.fromEntries(p.fields.map((k) => [k.key, f.get(k.key)])) };
      if (x) {
        await api.patch(`/links/destinations/${x.id}`, { ...body, enabled: f.has('_enabled') });
        return done(d, 'Destination enregistrée.');
      }
      const { id } = await api.post('/links/destinations', { driver: p.id, ...body });
      await done(d, p.authorize ? '' : 'Destination prête : ICOD a pu y écrire.');
      if (p.authorize) await allow(id);
    });
    $('[data-del]', d)?.addEventListener('click', async (e) => {
      const b = e.currentTarget;
      if (await confirmBox('Supprimer cette destination ?', 'Les prochains dossiers n’y seront plus déposés.', 'Supprimer', true)) busy(b, async () => (await api.del(`/links/destinations/${x.id}`), done(d)));
    });
  }
  /** Parcours « appareil » : un code à saisir chez le fournisseur, pendant qu'ICOD attend la réponse. */
  async function allow(id) {
    const a = await api.post(`/links/destinations/${id}/authorize`);
    const d = dialog(`<h2>Autorise ICOD</h2><p>Ouvre la page ci-dessous, connecte-toi, puis saisis ce code. ICOD ne verra que les fichiers qu’il crée.</p><p class="sample" style="font-size:1.6rem;text-align:center">${esc(a.code)}</p><div class="actions"><a class="btn btn-main" href="${esc(a.url)}" target="_blank" rel="noopener noreferrer">Ouvrir la page</a><button type="button" class="btn" data-copy>${icon('copy')}Copier le code</button></div><p class="soft" role="status" style="margin-top:18px">En attente de ta réponse…</p>`, 'Autorisation');
    $('[data-copy]', d).onclick = () => copyText(a.code, 'Code copié');
    const wait = async () => {
      if (!d.open) return;
      try {
        if ((await api.post(`/links/destinations/${id}/authorized`)).done) return await done(d, 'Autorisation reçue. La destination est prête.');
        setTimeout(wait, a.wait * 1000);
      } catch (err) {
        await done(d);
        toast(err.message, 'error');
      }
    };
    setTimeout(wait, a.wait * 1000);
  }

  box.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const d = b.dataset;
    const link = (id) => data.links.find((l) => l.id === id);
    if ('lNew' in d) newLink();
    if (d.lEdit) editLink(link(d.lEdit));
    if (d.lTry) busy(b, async () => (await api.post(`/links/${d.lTry}/rehearse`), paint()));
    if (d.lGet) busy(b, async () => {
      const l = link(d.lGet);
      saveAs(await api.get(`/links/trials/${l.trial.id}`, { raw: true }), `Essai ${l.label}.zip`);
    });
    if ('lAdd' in d) pickPlace();
    if (d.lPlace) {
      const x = data.destinations.find((p) => p.id === d.lPlace);
      const p = data.places.find((y) => y.id === x.driver);
      if (p) placeForm(p, x);
    }
    if (d.lCheck) busy(b, async () => {
      try {
        await api.post(`/links/destinations/${d.lCheck}/test`);
        toast('ICOD peut y déposer un dossier.');
      } finally {
        await paint();
      }
    });
    if (d.lAllow) busy(b, () => allow(d.lAllow));
  });
  await paint();
  return () => clearTimeout(timer);
}
