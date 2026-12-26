// Page du lien « Je vais bien ». La lecture ne valide rien : il faut toucher le bouton.
import { api } from '../api.js';
import { state } from '../vault.js';
import { $, esc, icon, field, input, onSubmit, when } from '../ui.js';
import { mountSky } from '../sky.js';

export async function render(root, _page, token) {
  const headers = { 'x-token': token };
  const frame = (h, p, extra = '') => `<h1>${h}</h1><p>${p}</p>${extra}`;
  root.innerHTML = '<main class="sky today" data-sky="dusk" style="min-height:100dvh"><div id="sky" style="position:absolute;inset:0"></div><div class="sky-text"></div></main>';
  const box = $('.sky-text', root);
  const sky = mountSky($('#sky', root));
  const draw = (t, scene, animate) => sky.update({ t, scene, marks: [], due: '', end: '' }, { animate });
  draw(1.35, 'dusk', false);
  try {
    const info = await api.get('/portal/checkin', { headers });
    box.innerHTML = frame(`Bonjour ${esc(info.name)}, tout va bien ?`, 'Un appui suffit. Le compte repart de zéro.', `<form>${info.pin ? field('Ton code personnel', input('pin', '', 'type="password" inputmode="numeric" required maxlength="8" autocomplete="off"')) : ''}<button class="btn alive">${icon('disc')}Je vais bien</button></form>`);
    onSubmit($('form', box), async (f) => {
      const r = await api.post('/portal/checkin', { pin: f.get('pin') || undefined }, { headers });
      draw(0.12, 'day', true);
      box.innerHTML = frame('C’est noté', `Prochain signe de vie attendu ${when(r.nextDue)}.`, `<a class="btn" href="#/">Ouvrir ${esc(state.about.instanceName)}</a>`);
    });
  } catch (err) {
    box.innerHTML = frame('Ce lien ne sert plus', esc(err.message), '<a class="btn alive" href="#/">Ouvrir l’application</a>');
  }
  return sky.stop;
}
