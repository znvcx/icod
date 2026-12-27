// Outils d'interface : échappement, français, icônes, fenêtres, messages.
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export const plural = (n, one, many = `${one}s`) => `${n} ${n > 1 ? many : one}`;
export const listWords = (a) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} et ${a.at(-1)}`);
export const de = (name) => (/^[aeiouyhàâäéèêëîïôöùûü]/i.test(name) ? `d’${name}` : `de ${name}`);
export const size = (n) => (n < 1048576 ? `${Math.max(1, Math.round(n / 1024))} Ko` : `${(n / 1048576).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} Mo`);

const clock = (d) => `${d.getHours()} h${d.getMinutes() ? ` ${String(d.getMinutes()).padStart(2, '0')}` : ''}`;
/** « dimanche 3 janvier à 9 h ». L'année ne s'affiche que si elle change. */
export function when(ms, { short = false } = {}) {
  const d = new Date(ms);
  const year = d.getFullYear() !== new Date().getFullYear() && Math.abs(ms - Date.now()) > 180 * 86400000 ? { year: 'numeric' } : {};
  return `${d.toLocaleDateString('fr-FR', { weekday: short ? 'short' : 'long', day: 'numeric', month: short ? 'short' : 'long', ...year })}${short ? ', ' : ' à '}${clock(d)}`;
}
export const day = (ms) => new Date(ms).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
/** Durée lisible : « 6 jours », « 5 heures », « 1 an ». */
export function span(ms) {
  const h = Math.round(Math.abs(ms) / 3600000);
  if (h < 1) return plural(Math.max(1, Math.round(Math.abs(ms) / 60000)), 'minute');
  if (h < 48) return plural(h, 'heure');
  const d = Math.round(h / 24);
  return d >= 365 && d % 365 < 7 ? plural(Math.floor(d / 365), 'an') : plural(d, 'jour');
}
export const relative = (ms) => (ms > Date.now() ? `dans ${span(ms - Date.now())}` : `il y a ${span(ms - Date.now())}`);

// ---------------------------------------------------------------- icônes (traits, 24×24)
const P = {
  disc: '<circle cx="12" cy="12" r="8.800"/><circle cx="12" cy="12" r="3.800"/>',
  mail: '<rect x="3" y="5.500" width="18" height="13.500" rx="1.500"/><path d="m3.500 7 8.500 6.500L20.500 7"/>',
  users: '<circle cx="9" cy="8.500" r="3.500"/><path d="M2.500 20c1-3.300 3.500-4.800 6.500-4.800s5.500 1.500 6.500 4.800M16 5.300a3.200 3.200 0 0 1 0 6.200M18 15.600c1.800.600 3 2 3.600 4.200"/>',
  path: '<circle cx="5" cy="18.500" r="2"/><circle cx="19" cy="5.500" r="2"/><path d="M7 18.500h8.500a3.300 3.300 0 0 0 0-6.600h-7a3.200 3.200 0 0 1 0-6.400H17"/>',
  plug: '<path d="M9 3v5M15 3v5M6.500 8h11v3.500a5.500 5.500 0 0 1-11 0zM12 17v4"/>',
  user: '<circle cx="12" cy="8.500" r="4"/><path d="M4.500 20.500c1.200-3.800 4-5.500 7.500-5.500s6.300 1.700 7.500 5.500"/>',
  gear: '<path d="M4 7h9m4 0h3M4 17h3m4 0h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  shield: '<path d="M12 3 4.500 6v5.500c0 4.600 3.200 8.200 7.500 9.500 4.300-1.300 7.500-4.900 7.500-9.500V6z"/>',
  book: '<path d="M5 4h11.500A2.500 2.500 0 0 1 19 6.500V20H7.500A2.500 2.500 0 0 1 5 17.500zM5 17.500A2.500 2.500 0 0 1 7.500 15H19M9 8h6"/>',
  lock: '<rect x="5" y="11" width="14" height="9.500" rx="1.500"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  key: '<circle cx="8" cy="15" r="4.500"/><path d="m11.300 11.700 8.200-8.200M16 7l3 3"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>', check: '<path d="m5 12.500 4.500 4.500L19 7.500"/>', plus: '<path d="M12 5v14M5 12h14"/>',
  back: '<path d="M19 12H5m6-6-6 6 6 6"/>', down: '<path d="m6 9 6 6 6-6"/>', right: '<path d="m9 5 7 7-7 7"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3m-8 0 1 13h8l1-13"/>', copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V4H4v12h4"/>',
  print: '<path d="M7 9V3.500h10V9M7 17H4V9h16v8h-3M7 14h10v6.500H7z"/>', clip: '<path d="m20 11.500-8.300 8.200a5.300 5.300 0 0 1-7.500-7.500l8.500-8.400a3.500 3.500 0 0 1 5 5l-8.500 8.300a1.800 1.800 0 0 1-2.500-2.500l7.800-7.700"/>',
  file: '<path d="M6 3h8l4.500 4.500V21H6zM14 3v5h4.500"/>', download: '<path d="M12 4v11m-4.500-4.500L12 15l4.500-4.500M4.500 20h15"/>', out: '<path d="M14 4h5v16h-5M10 8l-4 4 4 4M6 12h10"/>',
  pause: '<path d="M9 5v14M15 5v14"/>', play: '<path d="M7 4.500 19 12 7 19.500z"/>', alert: '<path d="M12 4 2.500 20h19zM12 10v4.500M12 17.300h.01"/>', eye: '<path d="M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12z"/><circle cx="12" cy="12" r="2.800"/>',
  bell: '<path d="M6 16.500V11a6 6 0 0 1 12 0v5.500l1.500 1.500h-15zM10 21h4"/>', bolt: '<path d="M13 3 5 13.500h6L10.500 21 19 10.500h-6z"/>', moon: '<path d="M20 14.500A8.500 8.500 0 1 1 9.500 4a7 7 0 0 0 10.500 10.500z"/>',
  spark: '<path d="M12 3.5 14.2 9.8 20.5 12l-6.3 2.2L12 20.5l-2.2-6.3L3.5 12l6.3-2.2z"/>',
};
export const icon = (name) => `<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.800" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] || ''}</svg>`;
export const logo = `<svg class="logo" viewBox="0 0 40 28" aria-hidden="true"><path class="logo-ring" d="M13.200 16.600a8.500 8.500 0 1 1 13.600 0"/><path class="logo-fold" d="M2.500 16.500 20 25.500l17.500-9"/></svg>`;

// ---------------------------------------------------------------- messages et fenêtres
export function toast(message, kind = 'ok') {
  const box = document.getElementById('toasts');
  ($$('dialog[open]').at(-1) || document.body).append(box);
  const el = document.createElement('div');
  el.className = `toast is-${kind}`;
  el.innerHTML = `${icon(kind === 'error' ? 'alert' : 'check')}<span>${esc(message)}</span>`;
  box.replaceChildren(el);
  setTimeout(() => el.remove(), kind === 'error' ? 8000 : 4500);
}
export const fail = (err) => {
  if (!err?.status && !(err instanceof Error)) console.error(err);
  toast(err?.message || 'Une erreur est survenue.', 'error');
};

/** Lance une action liée à un bouton : bloqué pendant l'attente, erreur affichée. Renvoie undefined si elle échoue. */
export async function busy(btn, fn) {
  if (btn?.getAttribute('aria-disabled') === 'true') return undefined;
  btn?.setAttribute('aria-disabled', 'true');
  try {
    return await fn();
  } catch (err) {
    fail(err);
    return undefined;
  } finally {
    btn?.removeAttribute('aria-disabled');
  }
}
/** Relie un formulaire à une action. fn reçoit les champs ; les cases cochées de même nom forment une liste. */
export function onSubmit(form, fn) {
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const btn = e.submitter || $('[type=submit], button:not([type])', form);
    busy(btn, () => fn(new FormData(form), btn));
  });
}

export function dialog(html, label, cls = '') {
  const d = document.createElement('dialog');
  d.className = `dialog ${cls}`;
  d.setAttribute('aria-label', label);
  d.innerHTML = `<button type="button" class="icon-btn dialog-x" data-close aria-label="Fermer">${icon('x')}</button>${html}`;
  d.addEventListener('click', (e) => e.target.closest('[data-close]') && d.close());
  d.addEventListener('close', () => {
    const box = $('#toasts', d);
    if (box) document.body.append(box);
    d.remove();
  });
  document.body.append(d);
  d.showModal();
  return d;
}
export const confirmBox = (title, text, yes, danger = false) =>
  new Promise((resolve) => {
    const d = dialog(`<h2>${esc(title)}</h2><p>${esc(text)}</p><div class="actions"><button type="button" class="btn ${danger ? 'btn-danger' : 'btn-main'}" data-yes>${esc(yes)}</button><button type="button" class="btn" data-close>Annuler</button></div>`, title);
    $('[data-yes]', d).onclick = () => (resolve(true), d.close());
    d.addEventListener('close', () => resolve(false));
  });

export async function copyText(text, what = 'Copié') {
  try {
    await navigator.clipboard.writeText(text);
    toast(what);
  } catch {
    toast('La copie est bloquée par le navigateur. Sélectionne le texte à la main.', 'error');
  }
}
export function saveAs(bytes, name, type = 'application/octet-stream') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([bytes], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}

// ---------------------------------------------------------------- champs
export const field = (label, control, help = '') => `<label class="field"><span class="field-label">${label}</span>${control}${help ? `<span class="field-help">${help}</span>` : ''}</label>`;
export const input = (name, value = '', attrs = '') => `<input name="${name}" value="${esc(value)}" ${attrs}>`;
export const select = (name, options, value, attrs = '') => `<span class="select"><select name="${name}" ${attrs}>${Object.entries(options).map(([k, v]) => `<option value="${esc(k)}" ${String(k) === String(value) ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>${icon('down')}</span>`;
export const check = (name, label, on, { help = '', value = 'on', attrs = '' } = {}) => `<label class="check"><input type="checkbox" name="${name}" value="${esc(value)}" ${on ? 'checked' : ''} ${attrs}><span><b>${label}</b>${help ? `<small>${help}</small>` : ''}</span></label>`;
export const code = (c) => `<span class="code">${String(c).split('-').map((g) => `<span>${esc(g)}</span>`).join('')}</span>`;
/** Texte d'une enveloppe : sauts de ligne gardés, adresses web cliquables. */
export const prose = (text) => esc(text).replace(/https?:\/\/[^\s<]+[^\s<.,;:!?)]/g, (u) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`);

/** Demande au routeur de redessiner la vue courante sans remonter la page. */
export const redraw = () => dispatchEvent(new CustomEvent('icod:redraw'));

/** Libellé lisible du délai d'ouverture d'une enveloppe. */
export const delayLabel = (h) => (h ? `Après ${span(h * 3600000)}` : 'Au départ');

const PASS_ATTRS = 'type="password" required minlength="12" maxlength="200" autocomplete="new-password"';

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
  field(label, `${input('password', '', PASS_ATTRS)}<div class="meter"><i style="width:0"></i></div>`, 'Au moins 12 caractères. Quatre ou cinq mots sans rapport entre eux font un très bon mot de passe.') + field('Le même, encore une fois', input('again', '', PASS_ATTRS));
export function samePassword(f) {
  if (f.get('password') !== f.get('again')) throw new Error('Les deux mots de passe sont différents.');
  if (strength(f.get('password')) < 45) throw new Error('Ce mot de passe est trop simple. Allonge-le de quelques mots.');
  return f.get('password');
}
