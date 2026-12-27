// Fragments partagés entre plusieurs vues qui interagissent avec le coffre.
import { state, unlock } from './vault.js';
import { utf8 } from './crypto.js';
import { $, esc, icon, field, input, check, code, onSubmit, copyText, saveAs } from './ui.js';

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

/** À la place d'une page qui a besoin du coffre : demande le mot de passe. */
export function lockedPage(root) {
  root.innerHTML = `<div class="page is-narrow"><h1>Ton coffre est verrouillé</h1><p class="soft" style="margin:12px 0 26px">Ton mot de passe le déchiffre sur cet appareil. Il ne quitte pas ton navigateur.</p><form class="sheet" style="max-width:460px"><input type="hidden" name="email" value="${esc(state.me.user.email)}" autocomplete="username">${field('Mot de passe', input('password', '', 'type="password" required autocomplete="current-password" autofocus'))}<div class="actions"><button class="btn btn-main">${icon('key')}Déverrouiller</button></div></form></div>`;
  onSubmit($('form', root), async (f) => {
    await unlock(f.get('password'));
    dispatchEvent(new Event('hashchange'));
  });
}
