// L'horizon : la seule grande image de l'application, et une vraie mesure.
// Un disque de lumière part haut après un signe de vie, touche l'horizon à l'échéance, puis avance sur la grille :
// les rappels, les personnes de confiance et le départ des enveloppes s'échelonnent sur la suite de sa course.
// L'anneau du disque se vide : temps restant avant l'échéance, puis avant le départ des enveloppes.
import { esc } from './ui.js';

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const ENVELOPE = '<path d="M-12-8h24V8h-24z"/><path d="m-12-7 12 8 12-8"/>';

/**
 * update({ t, scene, marks, due, end }) : t de 0 à 1 avant l'échéance, de 1 à 2 après.
 * marks : [{ t, kind: 'reminder' | 'alert' | 'release', done }]. due, end : textes des deux repères.
 */
export function mountSky(el) {
  el.innerHTML = `<svg class="sky-svg" aria-hidden="true"><defs>
    <linearGradient id="g-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="s1"/><stop offset=".55" class="s2"/><stop offset="1" class="s3"/></linearGradient>
    <linearGradient id="g-ground" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="w1"/><stop offset="1" class="w2"/></linearGradient>
    <radialGradient id="g-glow"><stop offset="0" class="glow"/><stop offset=".35" class="glow2"/><stop offset="1" class="l0"/></radialGradient>
    <radialGradient id="g-floor" gradientUnits="userSpaceOnUse"><stop offset="0" class="lit"/><stop offset="1" class="unlit"/></radialGradient>
    <linearGradient id="g-horizon" gradientUnits="userSpaceOnUse"><stop offset="0" class="unlit"/><stop offset=".5" class="l1"/><stop offset="1" class="unlit"/></linearGradient>
    <linearGradient id="g-trail" gradientUnits="userSpaceOnUse"><stop offset="0" class="l0"/><stop offset="1" class="l1"/></linearGradient>
    <linearGradient id="g-fade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000"/><stop offset=".5" stop-color="#fff"/></linearGradient>
    <mask id="m-floor" maskUnits="userSpaceOnUse"><rect id="r-fade" fill="url(#g-fade)"/></mask></defs>
    <rect id="r-sky" fill="url(#g-sky)"/><rect id="r-ground" fill="url(#g-ground)"/><g mask="url(#m-floor)"><path id="floor" class="floor"/></g>
    <circle id="glow" fill="url(#g-glow)"/><rect id="horizon" class="horizon" height="1.5"/>
    <path id="route" class="route"/><path id="trail" class="trail"/><g id="labels"></g>
    <g id="disc"><circle id="d-back" class="disc-back"/><circle id="d-rim" class="disc-rim"/><circle id="d-time" class="disc-time" pathLength="100" transform="rotate(-90)"/><circle id="d-hub" class="disc-hub"/></g>
    <g id="marks"></g></svg>`;
  const svg = el.firstElementChild;
  const at = (id) => svg.querySelector(`#${id}`);
  let W = 0;
  let H = 0;
  let now = null; // position affichée
  let state = null;
  let raf = 0;
  let G = null;

  const geo = () => {
    const wide = W > 820;
    // La course évite le texte : à sa droite sur grand écran, dessous sur téléphone.
    const box = el.getBoundingClientRect();
    const text = el.parentElement.querySelector('.sky-text')?.getBoundingClientRect();
    const scrub = el.parentElement.querySelector('.scrub')?.offsetHeight || 0;
    const sea = wide ? Math.max(130, H * 0.24) : scrub ? scrub + 104 : Math.max(120, H * 0.22);
    const hz = H - sea;
    const last = text && [...el.parentElement.querySelector('.sky-text').children].at(-1)?.getBoundingClientRect().bottom - box.top;
    return { wide, hz, sea, x0: wide ? Math.max(W * 0.54, (text?.right ?? 0) - box.left + 64) : W * 0.13, xd: wide ? W * 0.79 : W * 0.56, x1: wide ? Math.min(W * 0.95, W - 60) : W * 0.9, top: wide ? H * 0.15 : Math.min(hz - 80, (last || H * 0.5) + 46), deep: scrub && !wide ? 58 : sea * 0.42 };
  };
  const point = (t, g) =>
    t <= 1 ? [g.x0 + (g.xd - g.x0) * t, g.hz - (g.hz - g.top) * Math.cos((Math.PI / 2) * t)] : [g.xd + (g.x1 - g.xd) * (t - 1), g.hz + g.deep * Math.sin((Math.PI / 2) * (t - 1))];
  const line = (a, b, g) => Array.from({ length: 41 }, (_, i) => point(a + ((b - a) * i) / 40, g).map((v) => v.toFixed(1)).join(' ')).join('L');
  const set = (id, attrs) => Object.entries(attrs).forEach(([k, v]) => at(id).setAttribute(k, v));

  function placeDisc(t) {
    now = t;
    if (!G) return;
    const g = G;
    const [x, y] = point(t, g);
    // Sous l'horizon, le disque se resserre autour des repères qu'il franchit.
    const sink = Math.min(1, Math.max(0, (t - 1) / 0.08));
    const big = g.wide ? 36 : 25;
    const r = big + ((g.wide ? 15 : 13) - big) * sink;
    const width = r * 0.17;
    const left = Math.max(0, (t <= 1 ? 1 - t : 2 - t) * 100);
    at('disc').setAttribute('transform', `translate(${x} ${y})`);
    set('d-back', { r });
    set('d-rim', { r, 'stroke-width': width });
    set('d-time', { r, 'stroke-width': width, 'stroke-dasharray': `${left} 100`, 'stroke-opacity': left < 0.5 ? 0 : 1 });
    set('d-hub', { r: r * 0.56 });
    svg.classList.toggle('is-under', t > 1.0001);
    set('glow', { cx: x, cy: y, r: big * 5.5 });
    // La grille et la ligne d'horizon s'éclairent à l'aplomb du disque, davantage quand il est bas.
    const low = Math.min(1, Math.max(0, 1 - (g.hz - y) / (g.hz - g.top)));
    set('g-floor', { cx: x, cy: g.hz, r: g.sea * (1.6 + low * 1.4) });
    set('g-horizon', { x1: x - W * 0.5, x2: x + W * 0.5, y1: 0, y2: 0 });
    set('trail', { d: `M${line(0, t, g)}` });
    set('g-trail', { x1: g.x0, x2: Math.max(x, g.x0 + 1), y1: 0, y2: 0 });
  }
  function layout() {
    W = el.clientWidth;
    H = el.clientHeight;
    if (!W || !state) return;
    const g = (G = geo());
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    set('r-sky', { width: W, height: g.hz + 1 });
    for (const id of ['r-ground', 'r-fade']) set(id, { y: g.hz, width: W, height: H - g.hz });
    set('m-floor', { x: 0, y: g.hz, width: W, height: H - g.hz });
    set('horizon', { y: g.hz - 0.75, width: W });
    // Grille en perspective : les lignes fuient vers le point où le disque touche l'horizon.
    const step = g.wide ? 150 : 84;
    const rays = Array.from({ length: Math.ceil((W * 4) / step) * 2 + 1 }, (_, i) => `M${g.xd} ${g.hz}L${g.xd + (i - Math.ceil((W * 4) / step)) * step} ${H}`);
    const rungs = Array.from({ length: 11 }, (_, i) => `M0 ${(g.hz + g.sea / (1.12 + i * 0.42)).toFixed(1)}H${W}`);
    set('floor', { d: rays.concat(rungs).join('') });
    set('route', { d: `M${line(0, 2, g)}` });
    at('marks').innerHTML = state.marks.map((m) => {
      const [x, y] = point(m.t, g);
      const body = m.kind === 'release' ? ENVELOPE : m.kind === 'alert' ? '<circle r="8"/><circle r="3"/>' : '<circle r="5.500"/>';
      return `<g class="mark is-${m.kind} ${m.done ? 'is-done' : ''}" transform="translate(${x} ${y})">${body}</g>`;
    }).join('');
    const text = (x, y, s, anchor) => `<text x="${x}" y="${y}" text-anchor="${anchor}">${esc(s)}</text>`;
    const [ex, ey] = point(2, g);
    at('labels').innerHTML = (state.due ? `<path class="tick" d="M${g.xd} ${g.hz - 7}v14"/>${text(g.xd + (g.wide ? 12 : 8), g.hz - 14, state.due, 'start')}` : '') + (state.end ? text(ex + 14, ey + 34, state.end, 'end') : '');
    placeDisc(now ?? state.t);
  }
  function glide(to) {
    cancelAnimationFrame(raf);
    const from = now ?? to;
    if (from === to || reduced()) return placeDisc(to);
    const start = performance.now();
    const ms = 700 + Math.abs(to - from) * 900;
    const step = (n) => {
      const k = Math.min(1, (n - start) / ms);
      placeDisc(from + (to - from) * (1 - (1 - k) ** 4));
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
  }
  const ro = new ResizeObserver(layout);
  ro.observe(el);
  return {
    update(next, { animate = true } = {}) {
      state = next;
      el.closest('[data-sky]').dataset.sky = next.scene;
      if (now == null) now = next.t;
      layout();
      if (animate) glide(next.t);
      else placeDisc(next.t);
    },
    stop: () => (ro.disconnect(), cancelAnimationFrame(raf)),
  };
}

/** Position du disque d'après le déroulé réel. */
export function skyFrom(tl, phase, now = Date.now()) {
  const night = (x) => (tl.release > tl.due ? 1 + Math.min(1, Math.max(0, (x - tl.due) / (tl.release - tl.due))) : 2);
  const t = phase === 'released' ? 2 : now <= tl.due ? (tl.due > tl.checkin ? Math.max(0, (now - tl.checkin) / (tl.due - tl.checkin)) : 1) : night(now);
  return {
    t, scene: phase === 'released' ? 'night' : phase === 'alert' ? 'night' : t > 1 ? 'dusk' : t > 0.72 ? 'gold' : 'day',
    // Le premier rappel part à l'échéance : son repère est légèrement décalé pour rester lisible.
    marks: [...tl.reminders.map((r, i) => ({ t: Math.max(1.09, night(r)), kind: 'reminder', done: i < tl.sent })), ...(tl.alert ? [{ t: night(tl.alert), kind: 'alert', done: phase === 'alert' || phase === 'released' }] : []), { t: 2, kind: 'release', done: phase === 'released' }],
  };
}
