import { api } from './api.js';
import { state, refresh, logout, forget, watchIdle, unlocked } from './vault.js';
import { $, $$, esc, icon, logo, fail } from './ui.js';

const PAGES = { '': 'home', enveloppes: 'envelopes', enveloppe: 'envelope', proches: 'contacts', deroule: 'plan', connexions: 'connections', reglages: 'settings', journal: 'journal', admin: 'admin' };
const OPEN = { connexion: 'login', inscription: 'login', secours: 'login', vie: 'alive', p: 'portal', securite: 'security' };
const NAV = [['', 'sun', 'Aujourd’hui'], ['enveloppes', 'mail', 'Enveloppes'], ['proches', 'users', 'Proches'], ['deroule', 'path', 'Déroulé'], ['connexions', 'plug', 'Connexions']];
const app = $('#app');
let cleanup = null;
let turn = 0;

const shell = (page) => {
  const { user } = state.me;
  const group = page === 'enveloppe' ? 'enveloppes' : page;
  return `${state.about.announcement ? `<p class="announce">${esc(state.about.announcement)}</p>` : ''}
  <header class="top"><a class="brand" href="#/">${logo}${esc(state.about.instanceName)}</a>
    <nav class="nav" aria-label="Navigation principale">${NAV.map(([k, i, l]) => `<a href="#/${k}" ${k === group ? 'aria-current="page"' : ''}>${icon(i)}${l}</a>`).join('')}</nav>
    <details class="menu"><summary aria-label="Menu du compte">${icon('user')}</summary><div class="menu-pop">
      <a href="#/reglages">${icon('gear')}Réglages</a><a href="#/journal">${icon('book')}Journal</a><a href="#/securite">${icon('shield')}Comment c’est protégé</a>
      ${user.role === 'admin' ? `<a href="#/admin">${icon('key')}Administration</a>` : ''}<hr>
      <button type="button" data-theme-toggle>${icon('moon')}Clair ou sombre</button>${unlocked() ? `<button type="button" data-lock>${icon('lock')}Verrouiller le coffre</button>` : ''}
      <button type="button" data-logout>${icon('out')}Se déconnecter</button></div></details></header><main id="main"></main>`;
};

export async function route() {
  const mine = ++turn;
  const [page = '', ...args] = location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);
  cleanup?.();
  cleanup = null;
  $$('dialog[open]').forEach((d) => d.close());
  try {
    let name = Object.hasOwn(OPEN, page) ? OPEN[page] : Object.hasOwn(PAGES, page) ? PAGES[page] : null;
    if (!name) return void location.replace('#/');
    let root = app;
    if (Object.hasOwn(PAGES, page) || (page === 'securite' && state.me)) {
      if (!state.me) name = 'landing';
      else {
        await refresh();
        if (mine !== turn) return;
        app.innerHTML = shell(page);
        root = $('#main');
      }
    } else if (OPEN[page] === 'login' && state.me) return void location.replace('#/');
    const view = await import(`./views/${name}.js`);
    if (mine !== turn) return;
    if (root === app) app.replaceChildren();
    const stop = await view.render(root, page, ...args);
    if (mine !== turn) stop?.();
    else cleanup = stop;
    const h1 = $('h1', app)?.textContent;
    document.title = page && h1 ? `${h1} · ${state.about.instanceName}` : state.about.instanceName;
    scrollTo(0, 0);
  } catch (err) {
    if (err.status !== 401) fail(err);
  }
}
/** Redessine la page en cours, sans remonter en haut. */
export async function redraw() {
  const y = scrollY;
  await route();
  scrollTo(0, y);
}

document.addEventListener('click', async (e) => {
  const open = $('.menu[open]');
  if (open && (!open.contains(e.target) || e.target.closest('.menu-pop a, .menu-pop button'))) open.open = false;
  if (e.target.closest('[data-theme-toggle]')) {
    const el = document.documentElement;
    const dark = (el.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')) === 'dark';
    localStorage.setItem('icod.theme', (el.dataset.theme = dark ? 'light' : 'dark'));
  }
  if (e.target.closest('[data-lock]')) forget().then(route);
  if (e.target.closest('[data-logout]')) {
    await logout();
    location.hash = '#/';
    route();
  }
});
addEventListener('hashchange', route);
addEventListener('icod:signed-out', () => {
  if (!state.me) return;
  forget();
  state.me = null;
  location.hash = '#/connexion';
});
watchIdle(route);

state.about = await api.get('/about').catch((err) => {
  app.innerHTML = `<main class="page is-narrow"><h1>ICOD ne répond pas</h1><p>${esc(err.message)}</p><a class="btn" href="">Réessayer</a></main>`;
  throw err;
});
await api.get('/me').then((me) => (state.me = me), () => {});
route();
