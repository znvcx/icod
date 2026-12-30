import { api } from '../api.js';
import { state } from '../vault.js';
import { mountTelemetryCard } from '../telemetry.js';
import { $, esc, icon, field, input, select, check, onSubmit, busy, confirmBox, toast, relative, size, plural, day, redraw } from '../ui.js';

const STATUS = { setup: 'Pas démarrée', active: 'En veille', paused: 'En pause', released: 'Déclenchée' };

export async function render(root) {
  if (state.me.user.role !== 'admin') return void (location.hash = '#/');
  const { groups, fields, health, users } = await api.get('/admin');
  const control = (f) => {
    const label = esc(f.label);
    const help = esc(f.help);
    if (f.type === 'bool') return check(f.key, label, f.value, { help });
    if (f.type === 'multi') return `<div class="field is-wide"><span class="field-label">${label}</span><div class="to-pick">${Object.entries(f.options).map(([k, l]) => check(f.key, esc(l), f.value.includes(k), { value: k })).join('')}</div><span class="field-help">${help}</span></div>`;
    if (f.type === 'select') return field(label, select(f.key, f.options, f.value), help);
    if (f.type === 'textarea') return field(label, `<textarea name="${f.key}" maxlength="${f.max}" rows="2" style="min-height:80px">${esc(f.value)}</textarea>`, help);
    return field(label, input(f.key, f.value, f.type === 'number' ? `type="number" min="${f.min}" max="${f.max}" required` : `type="${f.type}" ${f.required ? 'required' : ''}`), help);
  };
  const late = !health.lastTick || Date.now() - health.lastTick > 180_000;
  root.innerHTML = `<div class="page is-narrow"><div class="head"><div><h1>Administration</h1><p>Tu règles l’instance et tu veilles sur elle. Les coffres restent illisibles pour toi aussi.</p></div></div>
    <div class="notice ${late ? 'is-bad' : 'is-ok'}">${icon(late ? 'alert' : 'check')}<p>${late ? `La veille n’est pas passée depuis ${health.lastTick ? relative(health.lastTick).replace('il y a ', '') : 'le démarrage'}. Vérifie le serveur.` : `La veille tourne, dernier passage ${relative(health.lastTick)}.`} ${plural(health.jobs.n, 'envoi en attente', 'envois en attente')}${health.jobs.late ? `, dont ${health.jobs.late} en nouvel essai` : ''}. ${size(health.storage)} de pièces jointes.</p></div>
    <form>${groups.map(([id, title, text]) => `<section class="block"><h2>${title}</h2><p>${text}</p><div class="${id === 'network' || id === 'identity' ? '' : 'pair'}">${fields.filter((f) => f.group === id).map(control).join('')}</div></section>`).join('')}<div class="bar"><button class="btn btn-main">Enregistrer les réglages</button></div></form>
    <section class="block"><h2>Membres</h2><p>Suspendre un membre arrête aussi sa veille : plus de rappels, plus d’envois. Aucun mot de passe ne peut être rétabli d’ici, seul son code de secours le peut.</p><ul class="rows">${users.map((u) => `<li><div class="row"><span class="face">${esc(u.name[0].toUpperCase())}</span><span class="row-main"><b>${esc(u.name)}</b><small>${esc(u.email)}<br>Depuis le ${day(u.createdAt)}, ${plural(u.envelopes, 'enveloppe')}, ${size(u.storage)}</small></span><span class="row-side">${u.disabled ? '<span class="tag is-bad">Suspendu</span>' : `<span class="tag">${STATUS[u.status]}</span>`}${u.role === 'admin' ? '<span class="tag">Admin</span>' : ''}
      ${u.me ? '' : `<button type="button" class="btn btn-small" data-user="${u.id}" data-act="${u.disabled ? 'on' : 'off'}">${u.disabled ? 'Rétablir' : 'Suspendre'}</button><button type="button" class="btn btn-small" data-user="${u.id}" data-act="${u.role === 'admin' ? 'member' : 'admin'}">${u.role === 'admin' ? 'Retirer admin' : 'Nommer admin'}</button><button type="button" class="link is-danger" data-user="${u.id}" data-act="delete">Supprimer</button>`}</span></div></li>`).join('')}</ul></section>
    <section class="block"><h2>Sauvegardes</h2><p>Copie ensemble, mais dans deux endroits séparés, la base et le secret du serveur. L’un sans l’autre ne sert à rien : c’est voulu.</p></section>
    <section class="block"><h2>Participation</h2><p>Compter les instances, pour savoir si le projet sert et quelles versions sont installées.</p><div data-telemetry></div></section></div>`;
  mountTelemetryCard($('[data-telemetry]', root));
  onSubmit($('form', root), async (f) => {
    const values = Object.fromEntries(fields.map((x) => [x.key, x.type === 'bool' ? f.has(x.key) : x.type === 'multi' ? f.getAll(x.key) : f.get(x.key)]));
    await api.put('/admin/settings', values);
    state.about = await api.get('/about');
    await redraw();
    toast('Réglages enregistrés.');
  });
  root.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-user]');
    if (!b) return;
    const u = users.find((x) => x.id === Number(b.dataset.user));
    const act = b.dataset.act;
    if (act === 'off' && !(await confirmBox(`Suspendre ${u.name} ?`, 'Sa veille s’arrête : ses proches ne recevront rien tant que le compte est suspendu.', 'Suspendre', true))) return;
    if (act === 'delete' && !(await confirmBox(`Supprimer ${u.name} ?`, 'Son coffre disparaît pour de bon et ses proches ne recevront jamais rien.', 'Supprimer', true))) return;
    busy(b, async () => {
      if (act === 'delete') await api.del(`/admin/users/${u.id}`);
      else await api.patch(`/admin/users/${u.id}`, act === 'on' || act === 'off' ? { disabled: act === 'off' } : { role: act });
      await redraw();
    });
  });
}
