import { renderSVG } from '../../vendor/uqr.js';
import { api } from '../api.js';
import { state, proveIt, changePassword, newRecovery, lockMinutes, logout, forget } from '../vault.js';
import { $, esc, field, input, select, dialog, onSubmit, busy, toast, relative, redraw, passwordFields, samePassword, wireStrength } from '../ui.js';
import { recoverySheet } from '../shared.js';
import { mountAiEngines } from '../ai.js';

const current = field('Mot de passe actuel', input('current', '', 'type="password" required autocomplete="current-password"'));

export async function render(root) {
  const { user } = state.me;
  const sessions = await api.get('/me/sessions');
  const row = (title, text, action, tag = '') => `<li><div class="row"><span class="row-main"><b>${title}</b><small>${text}</small></span><span class="row-side">${tag}${action}</span></div></li>`;
  const btn = (k, l) => `<button type="button" class="btn btn-small" data-do="${k}">${l}</button>`;
  root.innerHTML = `<div class="page is-narrow"><div class="head"><h1>Réglages</h1></div>
    <form class="sheet" id="me"><h2>Toi</h2><div class="pair">${field('Nom', input('name', user.name, 'required maxlength="60"'), 'Affiché à tes proches.')}${field('Adresse e-mail', input('email', user.email, 'type="email" required'), 'Tes rappels y arrivent.')}</div><div class="actions" style="margin-top:0"><button class="btn">Enregistrer</button></div></form>
    <section class="block"><h2>Sécurité</h2><ul class="rows">
      ${row('Mot de passe', 'Il chiffre ton coffre. Le changer déconnecte tes autres appareils.', btn('password', 'Changer'))}
      ${row('Code de secours', 'La seule issue si tu oublies ton mot de passe.', btn('recovery', 'Remplacer'))}
      ${row('Double authentification', 'Un code de ton téléphone à chaque connexion.', btn(user.totp ? 'totp-off' : 'totp', user.totp ? 'Désactiver' : 'Activer'), user.totp ? '<span class="tag is-ok">Active</span>' : '')}
      ${row('Code personnel et code de détresse', 'Le premier confirme que c’est bien toi. Le second fait semblant, et alerte tes personnes de confiance.', btn('pin', user.pin ? 'Modifier' : 'Choisir'), user.pin ? `<span class="tag is-ok">Choisi</span>` : '')}
      <li><div class="row"><span class="row-main"><b>Verrouillage du coffre</b><small>Sur cet appareil, après une période sans activité.</small></span><span class="row-side" style="min-width:190px">${select('lock', { 0: 'À chaque visite', 5: 'Après 5 minutes', 30: 'Après 30 minutes', 240: 'Après 4 heures', 1440: 'Après un jour' }, lockMinutes(), 'aria-label="Verrouillage du coffre"')}</span></div></li></ul></section>
    <section class="block"><h2>Moteurs IA</h2><p>Facultatif. Connecte ta propre clé API (Anthropic, OpenAI, Gemini, Mistral, OpenRouter, Groq, DeepSeek, Grok) ou un serveur local compatible OpenAI (Ollama, LM Studio) pour t’aider à planifier et rédiger. Rien ne part sans ton action explicite.</p><div id="ai-engines"></div></section>
    <section class="block"><h2>Appareils connectés</h2><ul class="rows">${sessions.map((s) => `<li><div class="row"><span class="row-main"><b>${esc(s.device)}</b><small>${s.current ? 'Cet appareil' : `Utilisé ${relative(s.usedAt)}`}</small></span></div></li>`).join('')}</ul>${sessions.length > 1 ? `<div class="actions">${btn('others', 'Déconnecter les autres')}</div>` : ''}</section>
    <section class="block"><h2>Supprimer le compte</h2><p>Tes enveloppes, tes proches et ta veille disparaissent pour de bon.</p><button type="button" class="link is-danger" data-do="delete">Supprimer mon compte</button></section></div>`;

  onSubmit($('#me', root), async (f) => {
    const body = { name: f.get('name'), email: f.get('email') };
    if (body.email.trim().toLowerCase() !== user.email) return ask('Confirmer la nouvelle adresse', '', async (g) => save({ ...body, auth: await proveIt(g.get('current')) }));
    await save(body);
  });
  const save = async (body) => {
    await api.patch('/me', body);
    await redraw();
    toast('Enregistré.');
  };
  $('[name=lock]', root).onchange = async (e) => {
    localStorage.setItem('icod.lock', e.target.value);
    if (e.target.value === '0') await forget();
    toast('Réglage gardé sur cet appareil.');
  };
  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-do]');
    if (b) DO[b.dataset.do](b);
  });
  mountAiEngines($('#ai-engines', root));
}

/** Fenêtre avec formulaire : demande toujours le mot de passe actuel. */
function ask(title, html, fn, { yes = 'Confirmer', danger = false } = {}) {
  const d = dialog(`<h2>${title}</h2><form>${html}${current}<div class="actions"><button class="btn ${danger ? 'btn-danger' : 'btn-main'}">${yes}</button><button type="button" class="btn" data-close>Annuler</button></div></form>`, title);
  onSubmit($('form', d), async (f) => {
    await fn(f, d);
    if (!d.dataset.stay) d.close();
  });
  return d;
}
const DO = {
  password() {
    const d = ask('Changer de mot de passe', passwordFields('Nouveau mot de passe'), async (f) => {
      await changePassword(f.get('current'), samePassword(f));
      toast('Mot de passe changé.');
    });
    wireStrength($('form', d));
  },
  recovery: () =>
    ask('Remplacer le code de secours', '<p>L’ancien code cessera de fonctionner.</p>', async (f, d) => {
      const code = await newRecovery(f.get('current'));
      d.dataset.stay = '1';
      const box = document.createElement('div');
      d.replaceChildren(box);
      recoverySheet(box, code, () => d.close());
    }),
  totp: () =>
    ask('Activer la double authentification', '<p>Il te faut une application comme Aegis, Ente Auth ou celle de ton gestionnaire de mots de passe.</p>', async (f, d) => {
      const { secret, uri } = await api.post('/me/totp/start', { auth: await proveIt(f.get('current')) });
      d.dataset.stay = '1';
      d.innerHTML = `<h2>Scanne ce code</h2><div style="width:210px;margin:0 0 14px">${renderSVG(uri, { border: 2 })}</div><p class="soft">Ou saisis cette clé : <span class="code" style="font-size:1rem">${esc(secret.match(/.{4}/g).join(' '))}</span></p><form>${field('Code affiché par l’application', input('code', '', 'inputmode="numeric" required maxlength="7" autocomplete="one-time-code"'))}<div class="actions"><button class="btn btn-main">Activer</button><button type="button" class="btn" data-close>Annuler</button></div></form>`;
      onSubmit($('form', d), async (g) => {
        await api.post('/me/totp/confirm', { code: g.get('code') });
        d.close();
        await redraw();
        toast('Double authentification active.');
      });
    }),
  'totp-off': () => ask('Désactiver la double authentification', '', async (f) => (await api.post('/me/totp/disable', { auth: await proveIt(f.get('current')) }), redraw()), { yes: 'Désactiver', danger: true }),
  pin() {
    const pin = 'type="password" inputmode="numeric" pattern="[0-9]{4,8}" maxlength="8" autocomplete="off"';
    ask('Codes personnels', `<p>De 4 à 8 chiffres. Laisse vide pour retirer un code.</p>${field('Code personnel', input('pin', '', pin))}${field('Code de détresse', input('duress', '', pin), 'Si quelqu’un te force à répondre, saisis celui-ci. L’écran réagit comme d’habitude, tes personnes de confiance reçoivent une alerte et rien n’apparaît dans ton journal.')}`, async (f) => {
      await api.put('/me/pin', { auth: await proveIt(f.get('current')), pin: f.get('pin'), duress: f.get('duress') });
      await redraw();
      toast(f.get('pin') ? 'Codes enregistrés. Active « Demander mon code personnel » dans le déroulé.' : 'Codes retirés.');
    }, { yes: 'Enregistrer' });
  },
  others: (b) => busy(b, async () => (await api.post('/me/sessions/close-others'), redraw())),
  delete: () =>
    ask('Supprimer ton compte ?', '<p>Cette action est définitive. Les cartes déjà remises à tes proches ne vaudront plus rien.</p>', async (f) => {
      await api.del('/me', { auth: await proveIt(f.get('current')) });
      await logout();
      location.hash = '#/';
      location.reload();
    }, { yes: 'Supprimer', danger: true }),
};
