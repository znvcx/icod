// Nouveautés : l'historique des évolutions, version par version, tiré de public/changelog.json.
// Accessible avec ou sans compte, comme « Comment c'est protégé ».
import { state } from '../vault.js';
import { esc, icon, logo } from '../ui.js';

const day = (d) => new Date(`${d}T12:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });

export async function render(root) {
  const res = await fetch('changelog.json').catch(() => null);
  const releases = res?.ok ? await res.json().catch(() => null) : null;
  const list = Array.isArray(releases) && releases.length
    ? `<div class="changelog-list">${releases
        .map(
          (r) => `<section class="log${r.version ? '' : ' is-pending'}">
            <header class="log-head">
              <h2>${r.version ? `Version ${esc(r.version)}` : 'En cours'}</h2>
              <time datetime="${esc(r.date)}">${esc(day(r.date))}</time>
            </header>
            <ul class="log-list">${r.changes.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>
          </section>`
        )
        .join('')}</div>`
    : '<div class="notice"><p>Impossible de charger les nouveautés pour le moment.</p></div>';

  const body = `<div class="head"><div><h1>Nouveautés</h1><p>Les évolutions d’${esc(state.about.instanceName)}, version par version.</p></div>${state.about.version ? `<span class="tag">v${esc(state.about.version)}</span>` : ''}</div>${list}`;
  if (state.me) {
    root.innerHTML = `<div class="page is-narrow changelog">${body}</div>`;
    return;
  }
  root.innerHTML = `<header class="top"><a class="brand" href="#/">${logo}${esc(state.about.instanceName)}</a><a class="btn btn-small" href="#/">${icon('back')}Accueil</a></header><main class="page is-narrow changelog">${body}</main>`;
}
