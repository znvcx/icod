import { state, register, login, recover } from '../vault.js';
import { cleanCode } from '../crypto.js';
import { $, esc, logo, field, input, check, onSubmit, passwordFields, samePassword, wireStrength } from '../ui.js';
import { recoverySheet } from '../shared.js';

const card = (html, wide = '') => `<div class="sky gate" data-sky="day"><main class="gate-card ${wide}"><a class="brand" href="#/">${logo}${esc(state.about.instanceName)}</a>${html}</main></div>`;
const go = (hash) => {
  if (location.hash === hash) dispatchEvent(new Event('hashchange'));
  else location.hash = hash;
};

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
  root.innerHTML = card(`<h1>Retrouver ton coffre</h1><p>Ton code de secours ouvre le coffre et te laisse choisir un nouveau mot de passe. La double authentification sera désactivée et tes autres appareils déconnectés.</p><form>${field('Adresse e-mail', input('email', '', 'type="email" required autocomplete="username"'))}${field('Code de secours', input('code', '', 'required class="input-code" autocomplete="off" spellcheck="false" placeholder="XXXXX-XXXXX-…"'), 'Trente caractères. Les tirets et les majuscules sont facultatifs.')}${passwordFields('Nouveau mot de passe')}${check('revokeTokens', 'Révoquer aussi mes jetons d’API. Les raccourcis et scripts qui les utilisent ne donneront plus signe de vie.')}
    <div class="actions"><button class="btn btn-main">Retrouver mon coffre</button><a href="#/connexion">Annuler</a></div></form>`);
  wireStrength($('form', root));
  onSubmit($('form', root), async (f) => {
    if (!cleanCode(f.get('code'))) throw new Error('Ce code est incomplet : il compte 30 caractères.');
    await recover({ email: f.get('email'), code: f.get('code'), password: samePassword(f), revokeTokens: f.has('revokeTokens') });
    go('#/');
  });
}
