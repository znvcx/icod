import { api } from './api.js';
import { state, refresh, logout, forget, watchIdle, unlocked } from './vault.js';
import { $, $$, esc, icon, logo, fail } from './ui.js';
import { mountTelemetryAsk } from './telemetry.js';

const PAGES = { '': 'home', enveloppes: 'envelopes', enveloppe: 'envelope', proches: 'contacts', deroule: 'plan', connexions: 'connections', reglages: 'settings', journal: 'journal', admin: 'admin' };
const OPEN = { connexion: 'login', inscription: 'login', secours: 'login', vie: 'alive', p: 'portal', securite: 'security', changelog: 'changelog' };
const NAV = [['', 'disc', 'Aujourd’hui'], ['enveloppes', 'mail', 'Enveloppes'], ['proches', 'users', 'Proches'], ['deroule', 'path', 'Déroulé'], ['connexions', 'plug', 'Connexions']];

const shell = (page) => {
  const { user } = state.me;
  const group = page === 'enveloppe' ? 'enveloppes' : page;
  return `${state.about.announcement ? `<p class="announce">${esc(state.about.announcement)}</p>` : ''}
  <header class="top"><a class="brand" href="#/">${logo}${esc(state.about.instanceName)}</a>
    <nav class="nav" aria-label="Navigation principale">${NAV.map(([k, i, l]) => `<a href="#/${k}" ${k === group ? 'aria-current="page"' : ''}>${icon(i)}${l}</a>`).join('')}</nav>
    <details class="menu"><summary aria-label="Menu du compte">${icon('user')}</summary><div class="menu-pop">
      <a href="#/reglages">${icon('gear')}Réglages</a><a href="#/journal">${icon('book')}Journal</a><a href="#/changelog">${icon('spark')}Nouveautés</a><a href="#/securite">${icon('shield')}Comment c’est protégé</a>
      ${user.role === 'admin' ? `<a href="#/admin">${icon('key')}Administration</a>` : ''}<hr>
      <button type="button" data-theme-toggle>${icon('moon')}Thème clair ou sombre</button>${unlocked() ? `<button type="button" data-lock>${icon('lock')}Verrouiller le coffre</button>` : ''}
      <button type="button" data-logout>${icon('out')}Se déconnecter</button></div></details></header><main id="main"></main>`;
};

let askLater = false; // question reportée jusqu'au prochain chargement, si le serveur n'a pas pu enregistrer la réponse
let activeApp = null;
export const route = () => activeApp?.route();
export const redraw = () => activeApp?.redraw();

/** Initialise l'interface, charge l'état initial et retourne une fonction de nettoyage. */
export async function initApp(app = $('#app')) {
  let cleanup = null;
  let turn = 0;

  async function runRoute() {
    const mine = ++turn;
    const [page = '', ...args] = location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);
    cleanup?.();
    cleanup = null;
    $$('dialog[open]').forEach((d) => d.close());
    try {
      let name = Object.hasOwn(OPEN, page) ? OPEN[page] : Object.hasOwn(PAGES, page) ? PAGES[page] : null;
      if (!name) return void location.replace('#/');
      let root = app;
      if (Object.hasOwn(PAGES, page) || ((page === 'securite' || page === 'changelog') && state.me)) {
        if (!state.me) name = 'landing';
        else {
          await refresh();
          if (mine !== turn) return;
          // Question à l'administrateur, seule à l'écran. Elle ne retient jamais un signe de vie ni la page d'un proche.
          if (state.me.telemetryAsk && !askLater) {
            document.title = state.about.instanceName;
            return void (await mountTelemetryAsk(app, (answered) => {
              askLater = !answered;
              runRoute();
            }));
          }
          app.innerHTML = shell(page);
          root = $('#main', app);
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
  async function runRedraw() {
    const y = scrollY;
    await runRoute();
    scrollTo(0, y);
  }

  const onClick = async (e) => {
    const open = $('.menu[open]', app);
    if (open && (!open.contains(e.target) || e.target.closest('.menu-pop a, .menu-pop button'))) open.open = false;
    if (e.target.closest('[data-theme-toggle]')) {
      const el = document.documentElement;
      localStorage.setItem('icod.theme', (el.dataset.theme = el.dataset.theme === 'light' ? 'dark' : 'light'));
    }
    if (e.target.closest('[data-lock]')) forget().then(runRoute);
    if (e.target.closest('[data-logout]')) {
      await logout();
      location.hash = '#/';
      runRoute();
    }
  };
  const onSignedOut = () => {
    if (!state.me) return;
    forget();
    state.me = null;
    location.hash = '#/connexion';
  };

  document.addEventListener('click', onClick);
  addEventListener('hashchange', runRoute);
  addEventListener('icod:redraw', runRedraw);
  addEventListener('icod:signed-out', onSignedOut);
  const stopIdle = watchIdle(runRoute);

  activeApp = { route: runRoute, redraw: runRedraw };
  const dispose = () => {
    turn++;
    cleanup?.();
    cleanup = null;
    stopIdle();
    document.removeEventListener('click', onClick);
    removeEventListener('hashchange', runRoute);
    removeEventListener('icod:redraw', runRedraw);
    removeEventListener('icod:signed-out', onSignedOut);
    if (activeApp?.route === runRoute) activeApp = null;
  };

  try {
    state.about = await api.get('/about');
  } catch (err) {
    app.innerHTML = `<main class="page is-narrow"><h1>ICOD ne répond pas</h1><p>${esc(err.message)}</p><a class="btn" href="">Réessayer</a></main>`;
    dispose();
    throw err;
  }
  await api.get('/me').then((me) => (state.me = me), () => {});
  await runRoute();
  return dispose;
}
