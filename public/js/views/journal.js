import { api } from '../api.js';
import { $, esc, icon, when, busy } from '../ui.js';

export async function render(root) {
  const line = (j) => `<li><div class="row"><span class="row-main"><b>${esc(j.label)}</b>${j.detail ? `<small>${esc(j.detail)}</small>` : ''}</span><small class="soft">${when(j.at, { short: true })}</small></div></li>`;
  let list = await api.get('/me/journal');
  root.innerHTML = `<div class="page is-narrow"><div class="head"><div><h1>Journal</h1><p>Ce que la veille a fait, et ce que tes proches ont ouvert. Les mille dernières lignes sont gardées.</p></div></div>${list.length ? `<ul class="rows">${list.map(line).join('')}</ul><div class="actions"><button type="button" class="btn" ${list.length < 60 ? 'hidden' : ''}>${icon('down')}Voir plus loin</button></div>` : '<div class="empty"><h2>Rien à raconter</h2><p>Les rappels, les signes de vie et les envois apparaîtront ici.</p></div>'}</div>`;
  $('.actions button', root)?.addEventListener('click', (e) => {
    const b = e.currentTarget;
    busy(b, async () => {
      list = await api.get(`/me/journal?before=${list.at(-1).id}`);
      $('.rows', root).insertAdjacentHTML('beforeend', list.map(line).join(''));
      b.hidden = list.length < 60;
    });
  });
}
