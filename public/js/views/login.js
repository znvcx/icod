import { state, register, login, recover, unlock } from '../vault.js';
import { cleanCode } from '../crypto.js';
import { $, esc, logo, icon, field, input, check, code, onSubmit, copyText, saveAs } from '../ui.js';
import { utf8 } from '../crypto.js';

const card = (html, wide = '') => `<div class="sky gate" data-sky="day" style="background:linear-gradient(var(--s1),var(--s2) 55%,var(--s3) 76%,var(--w1) 76%,var(--w2))"><main class="gate-card ${wide}"><a class="brand" href="#/">${logo}${esc(state.about.instanceName)}</a>${html}</main></div>`;
const go = (hash) => {
  if (location.hash === hash) dispatchEvent(new Event('hashchange'));
  else location.hash = hash;
};
const PASS = 'type="password" required minlength="12" maxlength="200" autocomplete="new-password"';

/** Force approximative : la longueur compte plus que les symboles. */
export function strength(p) {
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(p)).length;
  const variety = new Set(p).size;
  return Math.min(100, Math.max(p ? 5 : 0, Math.min(p.length, variety * 1.6) * 3.6 + kinds * 5));
}
export function wireStrength(form) {
  const bar = $('.meter i', form);
  $('[name=password]', form).addEventListener('input', (e) => {
    const s = strength(e.target.value);
    bar.style.width = `${s}%`;
    bar.classList.toggle('is-good', s >= 70);
  });
}
export const passwordFields = (label = 'Mot de passe') =>
  field(label, `${input('password', '', PASS)}<div class="meter"><i style="width:0"></i></div>`, 'Au moins 12 caractères. Quatre ou cinq mots sans rapport entre eux font un très bon mot de passe.') + field('Le même, encore une fois', input('again', '', PASS));
export function samePassword(f) {
  if (f.get('password') !== f.get('again')) throw new Error('Les deux mots de passe sont différents.');
  if (strength(f.get('password')) < 45) throw new Error('Ce mot de passe est trop simple. Allonge-le de quelques mots.');
  return f.get('password');
}

/** Montre un code de secours, à garder avant de continuer. */
export function recoverySheet(root, value, done) {
  root.innerHTML = `<h1>Garde ce code de secours</h1><p>C’est la seule façon de retrouver ton coffre si tu oublies ton mot de passe. Personne ne pourra t’aider sans lui, pas même l’administrateur.</p>
    <p class="sample" style="white-space:normal">${code(value)}</p>
    <div class="actions"><button type="button" class="btn" data-copy>${icon('copy')}Copier</button><button type="button" class="btn" data-save>${icon('download')}Enregistrer</button></div>
    <form style="margin-top:22px">${check('ok', 'Je l’ai gardé en lieu sûr', false, { help: 'Sur papier ou dans un gestionnaire de mots de passe, pas sur cet appareil seulement.', attrs: 'required' })}<div class="actions"><button class="btn btn-main">Continuer</button></div></form>`;
  $('[data-copy]', root).onclick = () => copyText(value, 'Code copié');
  $('[data-save]', root).onclick = () => saveAs(utf8(`Code de secours ${state.about.instanceName}\n${location.origin}${location.pathname}\n\n${value}\n`), 'code-de-secours.txt', 'text/plain');
  onSubmit($('form', root), done);
}

export function render(root, page) {
  if (page === 'inscription') return signup(root);
  if (page === 'secours') return rescue(root);
  root.innerHTML = card(`<h1>Bon retour</h1><form>${field('Adresse e-mail', input('email', '', 'type="email" required autocomplete="username"'))}${field('Mot de passe', input('password', '', 'type="password" required autocomplete="current-password"'))}
    <div data-totp hidden>${field('Code à six chiffres', input('totp', '', 'inputmode="numeric" autocomplete="one-time-code" maxlength="7"'), 'Dans ton application d’authentification.')}</div>
    <div class="actions"><button class="btn btn-main">Se connecter</button><a href="#/secours">Mot de passe oublié</a></div></form>${state.about.registration === 'closed' && !state.about.setup ? '' : '<p style="margin:26px 0 0">Pas encore de compte ? <a href="#/inscription">En créer un</a></p>'}`);
  onSubmit($('form', root), async (f) => {
    try {
      await login({ email: f.get('email'), password: f.get('password'), totp: f.get('totp') });
    } catch (err) {
      if (err.code !== 'TOTP') throw err;
      const box = $('[data-totp]', root);
      const first = box.hidden;
      box.hidden = false;
      $('input', box).focus();
      if (!first) throw err;
      return;
    }
    go('#/');
  });
}

function signup(root) {
  const { setup, registration } = state.about;
  if (registration === 'closed' && !setup) {
    root.innerHTML = card('<h1>Inscriptions fermées</h1><p>Demande à l’administrateur de cette instance de les ouvrir.</p><a class="btn" href="#/connexion">Se connecter</a>');
    return;
  }
  const needCode = setup ? setup.code : registration === 'code';
  root.innerHTML = card(`<h1>${setup ? 'Installer cette instance' : 'Créer un compte'}</h1>${setup ? '<p>Ce premier compte sera administrateur.</p>' : ''}<form>
    ${field('Ton nom', input('name', '', 'required maxlength="60" autocomplete="name"'), 'Celui que tes proches connaissent : il figurera dans leurs messages.')}${field('Adresse e-mail', input('email', '', 'type="email" required autocomplete="username"'), 'Tes rappels y arriveront.')}
    ${passwordFields()}${needCode ? field(setup ? 'Code d’installation' : 'Code d’invitation', input('code', '', 'required')) : ''}
    <div class="actions"><button class="btn btn-main">Créer mon compte</button><a href="#/connexion">J’ai déjà un compte</a></div></form>`);
  wireStrength($('form', root));
  onSubmit($('form', root), async (f) => {
    const recovery = await register({ name: f.get('name'), email: f.get('email'), code: f.get('code'), password: samePassword(f) });
    state.about.setup = null;
    recoverySheet($('.gate-card', root), recovery, () => go('#/'));
  });
}

function rescue(root) {
  root.innerHTML = card(`<h1>Retrouver ton coffre</h1><p>Ton code de secours ouvre le coffre et te laisse choisir un nouveau mot de passe. La double authentification sera désactivée et tes autres appareils déconnectés.</p><form>${field('Adresse e-mail', input('email', '', 'type="email" required autocomplete="username"'))}${field('Code de secours', input('code', '', 'required class="input-code" autocomplete="off" spellcheck="false" placeholder="XXXXX-XXXXX-…"'), 'Trente caractères. Les tirets et les majuscules sont facultatifs.')}${passwordFields('Nouveau mot de passe')}
    <div class="actions"><button class="btn btn-main">Retrouver mon coffre</button><a href="#/connexion">Annuler</a></div></form>`);
  wireStrength($('form', root));
  onSubmit($('form', root), async (f) => {
    if (!cleanCode(f.get('code'))) throw new Error('Ce code est incomplet : il compte 30 caractères.');
    await recover({ email: f.get('email'), code: f.get('code'), password: samePassword(f) });
    go('#/');
  });
}

/** À la place d'une page qui a besoin du coffre : demande le mot de passe. */
export function lockedPage(root) {
  root.innerHTML = `<div class="page is-narrow"><h1>Ton coffre est verrouillé</h1><p class="soft" style="margin:12px 0 26px">Ton mot de passe le déchiffre sur cet appareil. Il ne quitte pas ton navigateur.</p><form class="sheet" style="max-width:460px"><input type="hidden" name="email" value="${esc(state.me.user.email)}" autocomplete="username">${field('Mot de passe', input('password', '', 'type="password" required autocomplete="current-password" autofocus'))}<div class="actions"><button class="btn btn-main">${icon('key')}Déverrouiller</button></div></form></div>`;
  onSubmit($('form', root), async (f) => {
    await unlock(f.get('password'));
    dispatchEvent(new Event('hashchange'));
  });
}
