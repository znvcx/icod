import { api } from '../api.js';
import { state } from '../vault.js';
import { $, $$, esc, icon, when, relative, span, plural, listWords, busy, dialog, field, input, onSubmit, toast, confirmBox } from '../ui.js';
import { mountSky, skyFrom } from '../sky.js';
import { redraw } from '../app.js';

/** Donne signe de vie, en demandant le code personnel s'il est exigé. */
async function checkin() {
  const { protocol } = state.me;
  let pin;
  if (protocol.config.requirePin && state.me.user.pin) {
    pin = await new Promise((resolve) => {
      const d = dialog(`<h2>Ton code personnel</h2><form>${field('Code', input('pin', '', 'type="password" inputmode="numeric" required maxlength="8" autocomplete="off" autofocus'))}<div class="actions"><button class="btn btn-main">Je vais bien</button></div></form>`, 'Code personnel');
      onSubmit($('form', d), (f) => (resolve(f.get('pin')), d.close()));
      d.addEventListener('close', () => resolve(null));
    });
    if (!pin) return;
  }
  await api.post('/me/checkin', { pin });
  state.risen = true;
  await redraw();
  toast(`C’est noté. Prochain signe de vie ${when(state.me.protocol.timeline.due)}.`);
}

const HEAD = {
  setup: () => ['Bonjour', 'La veille n’est pas encore démarrée. Prépare l’essentiel ci-dessous, puis lance-la quand tu es prêt.'],
  waiting: (t) => [`Prochain signe de vie ${relative(t.due)}`, `Attendu ${when(t.due)}. Tu peux le donner à tout moment, le compte repart de là.`],
  reminding: (t) => [t.sent ? `${plural(t.sent, 'rappel resté', 'rappels restés')} sans réponse` : 'Ton signe de vie est attendu', `Sans réponse, la suite de ton déroulé commence ${when(t.alert || t.release)}.`],
  alert: (t) => ['Tes proches te cherchent', `Tes personnes de confiance ont été consultées. Tes enveloppes partent ${when(t.release)}.`],
  released: (t) => ['Tes enveloppes sont parties', `Le déclenchement a eu lieu ${when(t.release)}. Si tu lis ceci, dis-le : elles se refermeront et tes proches seront rassurés.`],
  paused: () => ['La veille est en pause', `Elle reprendra d’elle-même ${when(state.me.protocol.pausedUntil)}. D’ici là, aucun rappel ne part.`],
};

export function render(root) {
  const { protocol: p, ready, contacts, envelopes, user } = state.me;
  const [title, text] = HEAD[p.phase](p.timeline);
  const running = !['setup', 'paused'].includes(p.phase);
  root.innerHTML = `<section class="sky today" data-sky="day"><div id="sky" style="position:absolute;inset:0"></div><div class="sky-text"><h1>${esc(p.phase === 'setup' ? `Bonjour ${user.name}` : title)}</h1><p>${esc(text)}</p>
    ${running ? `<button type="button" class="btn alive" data-alive>${icon('disc')}Je vais bien</button>` : p.phase === 'paused' ? `<button type="button" class="btn alive" data-act="resume">${icon('play')}Reprendre maintenant</button>` : ''}</div></section>
    <div class="page">${p.failing ? `<div class="notice is-bad">${icon('alert')}<p>Le dernier rappel n’a pas pu partir : aucun canal ne répond. <a href="#/connexions">Vérifie tes canaux</a>.</p></div>` : ''}${p.phase === 'setup' ? checklist(ready) : status()}</div>`;

  const sky = mountSky($('#sky', root));
  const draw = () => {
    if (p.phase === 'setup' || p.phase === 'paused') return sky.update({ t: 0.35, scene: 'day', marks: [], due: '', end: '' }, { animate: false });
    const s = skyFrom(p.timeline, p.phase);
    const extra = { due: when(p.timeline.due, { short: true }), end: p.phase === 'released' ? 'Déclenchement' : when(p.timeline.release, { short: true }) };
    if (state.risen) {
      state.risen = false;
      sky.update({ ...s, ...extra, t: 0.999 }, { animate: false });
    }
    sky.update({ ...s, ...extra });
  };
  draw();
  const timer = setInterval(draw, 60_000);

  $('[data-alive]', root)?.addEventListener('click', (e) => busy(e.currentTarget, checkin));
  for (const b of $$('[data-act]', root)) b.onclick = () => busy(b, () => act(b.dataset.act));
  return () => (clearInterval(timer), sky.stop());

  function checklist(r) {
    const items = [
      [r.channel && r.reach, '#/connexions', 'Un canal pour te joindre', 'Mailgun ou un autre service d’e-mail, avec ta propre clé. Il servira aussi à écrire à tes proches.'],
      [r.contact, '#/proches', 'Un proche au moins', 'Chacun reçoit un code personnel, à lui remettre en main propre.'],
      [r.envelope, '#/enveloppes', 'Une enveloppe', 'Une lettre, des instructions, des documents. Tu choisis qui l’ouvre et quand.'],
      [r.tuned, '#/deroule', 'Ton déroulé', `Rythme, rappels, personnes de confiance. Des valeurs prudentes sont déjà en place.`],
    ];
    const can = r.channel && r.reach && r.contact;
    return `<h2 style="margin-bottom:18px">Avant de commencer</h2><ul class="rows">${items.map(([ok, href, t, d]) => `<li><a class="row" href="${href}"><span class="face">${icon(ok ? 'check' : 'plus')}</span><span class="row-main"><b>${t}</b><small>${d}</small></span>${ok ? '<span class="tag is-ok">Prêt</span>' : ''}${icon('right')}</a></li>`).join('')}</ul>
      <div class="actions"><button type="button" class="btn btn-main" data-act="start" ${can ? '' : 'disabled hidden'}>${icon('disc')}Démarrer la veille</button>${can ? '' : '<span class="soft">Le bouton de démarrage apparaît quand un canal et un proche sont prêts.</span>'}</div>`;
  }
  function status() {
    const t = p.timeline;
    const now = Date.now();
    const c = p.config;
    const steps = [];
    if (p.phase !== 'paused') {
      steps.push([t.checkin, 'Dernier signe de vie', '', true]);
      t.reminders.forEach((at, i) => steps.push([at, i ? `Rappel ${i + 1}` : t.reminders.length > 1 ? 'Échéance et premier rappel' : 'Échéance et rappel', c.reminders[i].channels.length ? '' : 'Par tous tes canaux', i < t.sent]));
      if (t.alert) steps.push([t.alert, 'Personnes de confiance consultées', `${listWords(contacts.filter((k) => k.guardian).map((k) => esc(k.name)))} : ${span(c.guardianHours * 3600000)} pour répondre`, ['alert', 'released'].includes(p.phase)]);
      const groups = Map.groupBy(envelopes.filter((e) => e.recipients.length), (e) => e.delayHours);
      if (!groups.has(0)) steps.push([t.release, 'Déclenchement', 'Tes proches sont prévenus', p.phase === 'released']);
      for (const [h, list] of [...groups].sort((a, b) => a[0] - b[0])) steps.push([t.release + h * 3600000, h ? `${plural(list.length, 'autre enveloppe')}` : `Déclenchement, ${plural(list.length, 'enveloppe')}`, `Pour ${listWords([...new Set(list.flatMap((e) => e.recipients.map((r) => esc(contacts.find((k) => k.id === r.id)?.name))))])}`, list.every((e) => e.releasedAt)]);
    }
    const next = steps.findIndex((s) => !s[3]);
    const untested = contacts.filter((k) => !k.testedAt);
    const orphans = envelopes.filter((e) => !e.recipients.length).length;
    return `<div class="columns"><section>${steps.length ? `<h2>${p.phase === 'released' ? 'Ce qui s’est passé' : 'Si tu ne réponds pas'}</h2><ol class="steps">${steps.map(([at, a, b, done], i) => `<li class="${done ? 'is-done' : i === next ? 'is-now' : ''}"><span><b>${a}</b><small>${when(at)}${at > now ? `, ${relative(at)}` : ''}${b ? `<br>${b}` : ''}</small></span></li>`).join('')}</ol>` : '<h2>En pause</h2><p>À la reprise, un compte complet repart de zéro.</p>'}</section>
      <section><h2>À vérifier</h2>${[
        ready.channel ? '' : `<div class="notice is-bad">${icon('alert')}<p>Plus aucun canal n’est actif : tes rappels ne peuvent pas partir. <a href="#/connexions">Ajouter un canal</a></p></div>`,
        orphans ? `<div class="notice">${icon('mail')}<p>${plural(orphans, 'enveloppe n’a', 'enveloppes n’ont')} pas de destinataire. <a href="#/enveloppes">Les compléter</a></p></div>` : '',
        untested.length ? `<div class="notice">${icon('users')}<p>${listWords(untested.map((k) => esc(k.name)))} n’${untested.length > 1 ? 'ont' : 'a'} pas encore essayé ${untested.length > 1 ? 'leur' : 'son'} code. <a href="#/proches">Voir les cartes</a></p></div>` : '',
        !untested.length && ready.channel && !orphans ? `<p>${icon('check')} Tes canaux répondent et chaque proche a vérifié son code.</p>` : '',
      ].join('')}<div class="actions"><button type="button" class="btn" data-act="rehearse">${icon('mail')}Répétition générale</button>${p.phase === 'waiting' ? `<button type="button" class="btn" data-act="pause">${icon('pause')}Mettre en pause</button>` : ''}</div>
      <p class="soft" style="margin-top:14px">La répétition t’envoie, à toi seul, les messages que chaque proche recevrait.</p>
      ${state.about.demo && running ? `<div class="actions"><button type="button" class="btn btn-small" data-act="skip">Démo : avancer d’un jour</button></div>` : ''}</section></div>`;
  }
  async function act(what) {
    if (what === 'pause') return pauseDialog();
    if (what === 'rehearse') {
      if (!(await confirmBox('Lancer une répétition ?', `Tu recevras ${plural(contacts.length, 'message')} à ${user.email}, marqués « Répétition ». Tes proches ne reçoivent rien.`, 'Envoyer'))) return;
      const { sent } = await api.post('/me/protocol/rehearse');
      return toast(`${plural(sent, 'message envoyé', 'messages envoyés')} à ${user.email}.`);
    }
    if (what === 'skip') await api.post('/me/demo/skip', { hours: 24 });
    else await api.post(`/me/protocol/${what}`);
    await redraw();
    if (what === 'start') toast(`La veille tourne. Prochain signe de vie ${when(state.me.protocol.timeline.due)}.`);
  }
  function pauseDialog() {
    const d = dialog(`<h2>Mettre la veille en pause</h2><p>Pour un voyage sans réseau ou une hospitalisation. Aucun rappel ne part, puis la veille reprend d’elle-même.</p><form>${field('Durée', `<span class="with-unit">${input('days', 14, 'type="number" min="1" max="366" required')} jours</span>`)}<div class="actions"><button class="btn btn-main">Mettre en pause</button><button type="button" class="btn" data-close>Annuler</button></div></form>`, 'Pause');
    onSubmit($('form', d), async (f) => {
      await api.post('/me/protocol/pause', { days: Number(f.get('days')) });
      d.close();
      await redraw();
    });
  }
}
