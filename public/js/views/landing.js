import { state } from '../vault.js';
import { esc, logo, $ } from '../ui.js';
import { mountSky } from '../sky.js';

const MARKS = [1.16, 1.36, 1.56].map((t) => ({ t, kind: 'reminder' })).concat({ t: 1.78, kind: 'alert' }, { t: 2, kind: 'release' });
const STORY = [
  [0.5, 'day', 'Tu viens de donner signe de vie', 'Tes enveloppes sont scellées. Personne ne peut les lire, pas même ce serveur.'],
  [0.98, 'gold', 'L’échéance approche', 'Un appui sur « Je vais bien » et le soleil remonte.'],
  [1.3, 'dusk', 'Premier rappel manqué', 'Par e-mail, SMS ou notification. Un seul bouton à toucher.'],
  [1.5, 'dusk', 'Deuxième rappel', 'Tu choisis combien il y en a, à quel intervalle et par où ils passent.'],
  [1.7, 'dusk', 'Dernier rappel', 'Il annonce clairement ce qui va suivre, et quand.'],
  [1.95, 'night', 'Tes personnes de confiance sont consultées', 'L’une d’elles a de tes nouvelles ? Elle le dit, et tout s’arrête.'],
  [2, 'night', 'Tes enveloppes partent', 'Chaque proche ouvre la sienne avec le code que tu lui as remis.'],
];

export function render(root) {
  const { about } = state;
  root.innerHTML = `<div class="sky landing" data-sky="day"><div id="sky"></div>
    <header class="top"><a class="brand" href="#/">${logo}${esc(about.instanceName)}</a><a class="btn btn-ghost btn-small" href="#/connexion">Se connecter</a></header>
    <main class="landing-text sky-text"><h1>Tant que tu donnes signe de vie, rien ne part.</h1>
      <p>Le jour où tu ne réponds plus, tes proches reçoivent les instructions que tu as préparées pour eux. Chiffrées dans ton navigateur, lisibles par eux seuls.</p>
      <div class="actions">${about.registration === 'closed' && !about.setup ? '' : '<a class="btn alive" href="#/inscription">Préparer mes enveloppes</a>'}<a class="btn btn-ghost" href="#/securite">Comment c’est protégé</a></div></main>
    <div class="scrub"><output for="scrub" aria-live="polite"></output><label class="sr" for="scrub">Avancer dans le temps</label><input id="scrub" type="range" min="0.12" max="2" step="0.01" value="0.3"></div></div>`;
  const el = $('#sky', root);
  el.style.cssText = 'position:absolute;inset:0';
  const sky = mountSky(el);
  const range = $('#scrub', root);
  const draw = (animate) => {
    const t = Number(range.value);
    const [, scene, title, text] = STORY.find(([max]) => t <= max) || STORY.at(-1);
    $('output', root).innerHTML = `<b>${title}</b>${text}`;
    sky.update({ t, scene, marks: MARKS.map((m) => ({ ...m, done: t >= m.t - 0.001 })), due: 'Échéance', end: '' }, { animate });
  };
  range.addEventListener('input', () => draw(false));
  draw(false);
  return sky.stop;
}
