import { api } from '../api.js';
import { state } from '../vault.js';
import { $, $$, esc, icon, field, input, select, check, toast, dialog, onSubmit, span, plural, redraw } from '../ui.js';
import { proveIt } from '../vault.js';
import { hasAi, needAiDialog, PRIVACY_NOTE } from '../ai.js';

const HOURS = { hours: 1, days: 24 };
/** Durée saisie en heures ou en jours, stockée en heures. */
const duration = (name, hours, min = 1) => {
  const days = hours >= 48 && hours % 24 === 0;
  return `<span class="with-unit" data-duration="${name}">${input(name, days ? hours / 24 : hours, `type="number" min="${min}" required aria-label="Durée"`)}${select(`${name}-unit`, { hours: 'heures', days: 'jours' }, days ? 'days' : 'hours', 'aria-label="Unité"')}</span>`;
};
const readDuration = (box) => Number($('input', box).value) * HOURS[$('select', box).value];

export async function render(root) {
  const { protocol, user, contacts } = state.me;
  const c = structuredClone(protocol.config);
  const { channels } = await api.get('/connections');
  const guardians = contacts.filter((k) => k.guardian);
  const fixed = protocol.status === 'released';
  const zones = Intl.supportedValuesOf('timeZone');
  const local = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (protocol.status === 'setup' && !state.me.ready.tuned) c.tz = local;
  if (!zones.includes(c.tz)) zones.unshift(c.tz);

  root.innerHTML = `<div class="page is-narrow"><div class="head"><div><h1>Déroulé</h1><p>Ce qui se passe si tu ne réponds plus, du premier rappel au départ des enveloppes.</p></div>${fixed ? '' : `<button type="button" class="btn" data-ai-plan>${icon('spark')}Conseiller IA</button>`}</div>
    ${fixed ? `<div class="notice">${icon('lock')}<p>Le déclenchement a eu lieu : le déroulé ne se modifie plus. Donne signe de vie pour repartir.</p></div>` : ''}
    <div class="notice" id="sum">${icon('path')}<p></p></div>
    <form><fieldset ${fixed ? 'disabled' : ''} style="border:0;margin:0;padding:0;min-width:0">
    <section class="block"><h2>Signe de vie</h2><p>Choisis un rythme que tu tiendras sans y penser.</p><div class="pair">${field('Tous les', duration('every', c.everyHours))}${field('Vers', select('hour', Object.fromEntries(Array.from({ length: 24 }, (_, i) => [` ${i}`, `${i} h`])), ` ${c.hour}`), 'Utilisé à partir de 24 heures.')}${field('Fuseau horaire', select('tz', Object.fromEntries(zones.map((z) => [z, z.replaceAll('_', ' ')])), c.tz))}</div>
      ${check('loginCounts', 'Me connecter suffit', c.loginCounts, { help: 'Chaque connexion avec ton mot de passe vaut un signe de vie.' })}
      ${check('requirePin', 'Demander mon code personnel', c.requirePin, { help: user.pin ? 'Le lien d’un rappel ne suffit plus : il faut aussi ton code. Le code de détresse, lui, alerte tes proches sans que rien ne se voie.' : 'Choisis d’abord un code dans les <a href="#/reglages">réglages</a>.', attrs: user.pin ? '' : 'disabled' })}</section>
    <section class="block"><h2>Rappels</h2><p>Le premier part à l’échéance. Un rappel qui n’a pas pu partir ne compte pas.</p><div id="reminders"></div><div class="actions"><button type="button" class="btn btn-small" data-more>${icon('plus')}Ajouter un rappel</button></div>
      <div style="margin-top:24px">${field('Sursis après le dernier rappel', duration('grace', c.graceHours))}</div></section>
    <section class="block"><h2>Personnes de confiance</h2><p>${guardians.length ? `${esc(guardians.map((k) => k.name).join(', '))} : consultées avant tout envoi.` : 'Aucune pour l’instant. Tu peux en désigner parmi tes <a href="#/proches">proches</a> : elles évitent bien des fausses alertes.'}</p>
      <div class="pair">${field('Temps pour répondre', duration('guardian', c.guardianHours), 'Sans réponse, les enveloppes partent.')}${field('Report si on a de tes nouvelles', `<span class="with-unit">${input('postponeDays', c.postponeDays, 'type="number" min="1" max="365" required')} jours</span>`)}${field('Partir sans attendre', select('guardianQuorum', { 0: 'Jamais', ...Object.fromEntries(Array.from({ length: Math.max(guardians.length, c.guardianQuorum) }, (_, i) => [i + 1, `Si ${plural(i + 1, 'confirme', 'confirment')}`])) }, c.guardianQuorum), 'Quand assez de personnes confirment, avec leur code, qu’elles sont sans nouvelles.')}</div></section>
    <section class="block"><div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:8px"><h2 style="margin:0">Message d’accompagnement</h2>${fixed ? '' : `<button type="button" class="btn btn-small" data-ai-cover>${icon('spark')}Aide IA</button>`}</div><p style="color:var(--soft);margin-bottom:20px">Le texte de l’e-mail qui annonce tes enveloppes. Il n’est pas chiffré : n’y mets rien de confidentiel.</p>${field('Objet', input('coverSubject', c.coverSubject, 'maxlength="150"'))}${field('Texte', `<textarea name="cover" rows="9" maxlength="3000">${esc(c.cover)}</textarea>`, '{{proche}}, {{nom}} et {{de_nom}} sont remplacés à l’envoi.')}
      ${check('attachBackup', 'Joindre une copie chiffrée', c.attachBackup, { help: 'Tes proches pourront ouvrir leurs enveloppes même si ce serveur s’arrête un jour, faute de quelqu’un pour le payer.' })}${check('notifyReturn', 'Rassurer mes proches si je reviens', c.notifyReturn, { help: 'Après un déclenchement, ton signe de vie leur envoie un message de fausse alerte.' })}</section>
    ${fixed ? '' : `<div class="bar"><button class="btn btn-main">Enregistrer le déroulé</button>${protocol.status === 'setup' ? '' : '<button type="button" class="link is-danger" data-stop>Arrêter la veille</button>'}</div>`}</fieldset></form></div>`;
  const form = $('form', root);
  const list = $('#reminders', root);

  function drawReminders() {
    list.innerHTML = c.reminders.map((r, i) => `<div class="reminder" data-i="${i}"><b>${i + 1}</b><div class="reminder-via">${channels.filter((k) => k.enabled).map((k) => `<label class="check"><input type="checkbox" value="${k.id}" ${!r.channels.length || r.channels.includes(k.id) ? 'checked' : ''}><span>${esc(k.label)}</span></label>`).join('') || '<span class="soft">Tous tes canaux</span>'}</div>
      <span class="with-unit">${i ? `${duration(`r${i}`, r.after)}<span class="soft">après</span>` : '<span class="soft">à l’échéance</span>'}${c.reminders.length > 1 ? `<button type="button" class="icon-btn" data-less="${i}" aria-label="Retirer le rappel ${i + 1}">${icon('trash')}</button>` : ''}</span></div>`).join('');
  }
  function read() {
    const f = new FormData(form);
    const on = channels.filter((k) => k.enabled).length;
    return {
      tz: f.get('tz'), hour: Number(f.get('hour')), everyHours: readDuration($('[data-duration=every]', form)), graceHours: readDuration($('[data-duration=grace]', form)), guardianHours: readDuration($('[data-duration=guardian]', form)),
      guardianQuorum: Number(f.get('guardianQuorum')), postponeDays: Number(f.get('postponeDays')), coverSubject: f.get('coverSubject'), cover: f.get('cover'),
      loginCounts: f.has('loginCounts'), requirePin: f.has('requirePin'), attachBackup: f.has('attachBackup'), notifyReturn: f.has('notifyReturn'),
      reminders: $$('.reminder', list).map((el, i) => {
        const ids = $$('.reminder-via input:checked', el).map((x) => x.value);
        return { after: i ? readDuration($('[data-duration]', el)) : 0, channels: ids.length === on ? [] : ids };
      }),
    };
  }
  function summary() {
    const v = read();
    const silent = v.reminders.reduce((s, r) => s + r.after, 0) + v.graceHours + (guardians.length ? v.guardianHours : 0);
    $('#sum p', root).innerHTML = `Au pire, tes enveloppes partent <b>${span((v.everyHours + silent) * 3600000)}</b> après ton dernier signe de vie, dont <b>${span(silent * 3600000)}</b> pour réagir aux rappels.`;
  }
  drawReminders();
  summary();
  form.addEventListener('input', summary);
  form.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (b && ('more' in b.dataset || b.dataset.less)) {
      c.reminders = read().reminders;
      if (b.dataset.less) c.reminders.splice(Number(b.dataset.less), 1);
      else if (c.reminders.length < 10) c.reminders.push({ after: c.reminders.at(-1).after || 24, channels: [] });
      drawReminders();
      summary();
    }
    if (b && 'stop' in b.dataset) stopDialog();
  });
  onSubmit(form, async () => {
    await api.put('/me/protocol', read());
    await redraw();
    toast('Déroulé enregistré.');
  });
  const setDuration = (name, hours) => {
    const box = $(`[data-duration="${name}"]`, form);
    if (!box) return;
    const days = hours >= 48 && hours % 24 === 0;
    $('input', box).value = days ? hours / 24 : hours;
    $('select', box).value = days ? 'days' : 'hours';
  };
  $('[data-ai-plan]', root)?.addEventListener('click', () => {
    if (!hasAi()) return needAiDialog();
    const d = dialog(`<h2>Conseiller de planification</h2>${PRIVACY_NOTE}
      <form>
        ${field('Ton rythme de vie et tes contraintes', '<textarea name="situation" rows="3" maxlength="1500" required placeholder="Ex. je voyage souvent une semaine sans réseau, j’ai deux chats, j’ai deux personnes de confiance fiables."></textarea>', 'Seuls tes paramètres numériques sont envoyés (aucun nom de proche ni contenu d’enveloppe).')}
        <div class="actions"><button class="btn btn-main">${icon('spark')}Proposer un déroulé</button><button type="button" class="btn" data-close>Fermer</button></div>
      </form>
      <div data-out style="margin-top:22px"></div>`, 'Conseiller IA', 'is-wide');
    onSubmit($('form', d), async (f) => {
      const cur = read();
      const r = await api.post('/me/ai/assist', {
        task: 'plan',
        situation: f.get('situation'),
        current: {
          everyHours: cur.everyHours,
          reminderCount: cur.reminders.length,
          graceHours: cur.graceHours,
          guardianHours: cur.guardianHours,
          postponeDays: cur.postponeDays,
          guardians: guardians.length,
          envelopes: state.me.envelopes.length,
          minEveryHours: state.about.minEveryHours || 12,
        },
      });
      const out = $('[data-out]', d);
      out.innerHTML = `<div class="sheet"><h3>Proposition</h3><p>${esc(r.summary)}</p>
        <p class="soft">Signe de vie : tous les <b>${span(r.everyHours * 3600000)}</b> · <b>${plural(r.reminders.length, 'rappel')}</b> · Sursis : <b>${span(r.graceHours * 3600000)}</b>${guardians.length ? ` · Personnes de confiance : <b>${span(r.guardianHours * 3600000)}</b>` : ''} · Report : <b>${plural(r.postponeDays, 'jour')}</b>.</p>
        ${r.envelopeTips.length ? `<ul>${r.envelopeTips.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}
        <div class="actions"><button type="button" class="btn btn-main" data-apply>Appliquer au formulaire</button></div></div>`;
      $('[data-apply]', out).onclick = () => {
        setDuration('every', r.everyHours);
        setDuration('grace', r.graceHours);
        setDuration('guardian', r.guardianHours);
        $('[name=postponeDays]', form).value = r.postponeDays;
        $('[name=guardianQuorum]', form).value = String(r.guardianQuorum);
        c.reminders = r.reminders.map((x) => ({ after: x.after, channels: [] }));
        drawReminders();
        summary();
        d.close();
        toast('Réglages appliqués au formulaire. Vérifie puis enregistre.');
      };
    });
  });
  $('[data-ai-cover]', root)?.addEventListener('click', () => {
    if (!hasAi()) return needAiDialog();
    const d = dialog(`<h2>Message d’accompagnement</h2>${PRIVACY_NOTE}
      <form>
        ${field('Ton souhaité', select('tone', { 'calme, digne et rassurant': 'Calme, digne et rassurant', 'simple et direct': 'Simple et direct', 'chaleureux et personnel': 'Chaleureux et personnel' }, 'calme, digne et rassurant'))}
        ${field('Précisions (facultatif)', '<textarea name="note" rows="3" maxlength="800" placeholder="Ex. insister sur le fait de ne pas paniquer et de lire d’abord la première enveloppe."></textarea>')}
        <div class="actions"><button class="btn btn-main">${icon('spark')}Rédiger</button><button type="button" class="btn" data-close>Fermer</button></div>
      </form>
      <div data-out style="margin-top:22px"></div>`, 'Message d’accompagnement', 'is-wide');
    onSubmit($('form', d), async (f) => {
      const r = await api.post('/me/ai/assist', { task: 'cover', tone: f.get('tone'), note: f.get('note') });
      const out = $('[data-out]', d);
      out.innerHTML = `<div class="sheet"><h3>Proposition</h3><p><b>Objet :</b> ${esc(r.subject)}</p><p style="white-space:pre-wrap">${esc(r.text)}</p><div class="actions"><button type="button" class="btn btn-main" data-apply>Appliquer au formulaire</button></div></div>`;
      $('[data-apply]', out).onclick = () => {
        $('[name=coverSubject]', form).value = r.subject;
        $('[name=cover]', form).value = r.text;
        d.close();
        toast('Message appliqué. Pense à enregistrer le déroulé.');
      };
    });
  });
  function stopDialog() {
    const d = dialog(`<h2>Arrêter la veille ?</h2><p>Plus aucun rappel, plus aucun envoi. Tes enveloppes restent scellées. Pour une absence, préfère la pause : elle reprend d’elle-même.</p><form>${field('Ton mot de passe', input('password', '', 'type="password" required autocomplete="current-password"'))}<div class="actions"><button class="btn btn-danger">Arrêter la veille</button><button type="button" class="btn" data-close>Annuler</button></div></form>`, 'Arrêter la veille');
    onSubmit($('form', d), async (f) => {
      await api.post('/me/protocol/stop', { auth: await proveIt(f.get('password')) });
      d.close();
      location.hash = '#/';
    });
  }
}
