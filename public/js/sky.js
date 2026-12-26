// Le ciel : la seule grande image de l'application, et une vraie mesure.
// Le soleil part haut après un signe de vie, touche l'horizon à l'échéance, puis passe sous l'eau :
// les rappels, les personnes de confiance et le départ des enveloppes s'échelonnent sur la suite de sa course.
import { esc } from './ui.js';

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const STARS = Array.from({ length: 70 }, (_, i) => [(i * 0.6180339) % 1, ((i * 0.7548776) % 1) * 0.86, 0.6 + ((i * 7) % 5) / 4]);
const ENVELOPE = '<path d="M-12-8h24V8h-24z"/><path d="m-12-7 12 8 12-8"/>';

/**
 * update({ t, scene, marks, due, end }) : t de 0 à 1 avant l'échéance, de 1 à 2 après.
 * marks : [{ t, kind: 'reminder' | 'alert' | 'release', done }]. due, end : textes des deux repères.
 */
export function mountSky(el) {
  el.innerHTML = `<svg class="sky-svg" aria-hidden="true"><defs>
    <linearGradient id="g-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="s1"/><stop offset=".62" class="s2"/><stop offset="1" class="s3"/></linearGradient>
    <linearGradient id="g-sea" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="w1"/><stop offset="1" class="w2"/></linearGradient>
    <radialGradient id="g-glow"><stop offset="0" class="h1"/><stop offset="1" class="h2"/></radialGradient>
    <clipPath id="c-sky"><rect id="r-clip"/></clipPath></defs>
    <rect id="r-sky" fill="url(#g-sky)"/><g id="stars"></g><g clip-path="url(#c-sky)"><circle id="glow" fill="url(#g-glow)"/></g>
    <path id="p-day" class="p-day"/><g clip-path="url(#c-sky)"><circle id="sun" class="sun"/></g>
    <rect id="r-sea" fill="url(#g-sea)"/><g id="shine" class="shine"></g><path id="p-night" class="p-night"/><circle id="under" class="under"/>
    <g id="marks"></g><g id="labels"></g></svg>`;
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

  function placeSun(t) {
    now = t;
    if (!G) return;
    const g = G;
    const [x, y] = point(t, g);
    const r = g.wide ? 34 : 25;
    set('sun', { cx: x, cy: y, r });
    set('glow', { cx: x, cy: Math.min(y, g.hz), r: r * (g.wide ? 7 : 6) });
    set('under', { cx: x, cy: y, r: r * 0.36 });
    svg.classList.toggle('is-under', t > 1.0001);
    // Reflet : des traits posés sur l'eau, plus serrés et plus vifs quand le soleil est bas.
    const low = Math.max(0, 1 - (g.hz - y) / (g.hz - g.top));
    at('shine').style.opacity = t > 1 ? 0 : 0.25 + low * 0.6;
    at('shine').innerHTML = t > 1 ? '' : Array.from({ length: 6 }, (_, i) => {
      const w = r * (1.9 - low * 0.5) * (1 - i * 0.12) * (i % 2 ? 0.72 : 1);
      return `<path d="M${x - w + (i % 3) * 5} ${g.hz + 7 + i * g.sea * 0.085}h${w * 2}"/>`;
    }).join('');
  }
  function layout() {
    W = el.clientWidth;
    H = el.clientHeight;
    if (!W || !state) return;
    const g = (G = geo());
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    set('r-sky', { width: W, height: g.hz + 1 });
    set('r-clip', { width: W, height: g.hz });
    set('r-sea', { y: g.hz, width: W, height: H - g.hz });
    set('p-day', { d: `M${line(0, 1, g)}` });
    set('p-night', { d: `M${line(1, 2, g)}` });
    at('stars').innerHTML = STARS.map(([x, y, r]) => `<circle cx="${x * W}" cy="${y * g.hz}" r="${r}"/>`).join('');
    at('marks').innerHTML = state.marks.map((m) => {
      const [x, y] = point(m.t, g);
      const body = m.kind === 'release' ? ENVELOPE : m.kind === 'alert' ? '<circle r="8"/><circle r="3"/>' : '<circle r="5.500"/>';
      return `<g class="mark is-${m.kind} ${m.done ? 'is-done' : ''}" transform="translate(${x} ${y})">${body}</g>`;
    }).join('');
    const text = (x, y, s, anchor) => `<text x="${x}" y="${y}" text-anchor="${anchor}">${esc(s)}</text>`;
    const [ex, ey] = point(2, g);
    at('labels').innerHTML = (state.due ? `<path class="tick" d="M${g.xd} ${g.hz - 7}v14"/>${text(g.xd + (g.wide ? 12 : 8), g.hz - 13, state.due, 'start')}` : '') + (state.end ? text(ex + 14, ey + 32, state.end, 'end').replace('<text', '<text class="on-sea"') : '');
    placeSun(now ?? state.t);
  }
  function glide(to) {
    cancelAnimationFrame(raf);
    const from = now ?? to;
    if (from === to || reduced()) return placeSun(to);
    const start = performance.now();
    const ms = 700 + Math.abs(to - from) * 900;
    const step = (n) => {
      const k = Math.min(1, (n - start) / ms);
      placeSun(from + (to - from) * (1 - (1 - k) ** 4));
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
      else placeSun(next.t);
    },
    stop: () => (ro.disconnect(), cancelAnimationFrame(raf)),
  };
}

/** Position du soleil d'après le déroulé réel. */
export function skyFrom(tl, phase, now = Date.now()) {
  const night = (x) => 1 + Math.min(1, Math.max(0, (x - tl.due) / (tl.release - tl.due)));
  const t = phase === 'released' ? 2 : now <= tl.due ? Math.max(0, (now - tl.checkin) / (tl.due - tl.checkin)) : night(now);
  return {
    t, scene: phase === 'released' ? 'night' : phase === 'alert' ? 'night' : t > 1 ? 'dusk' : t > 0.72 ? 'gold' : 'day',
    // Le premier rappel part à l'échéance : son repère est légèrement décalé pour rester lisible.
    marks: [...tl.reminders.map((r, i) => ({ t: Math.max(1.09, night(r)), kind: 'reminder', done: i < tl.sent })), ...(tl.alert ? [{ t: night(tl.alert), kind: 'alert', done: phase === 'alert' || phase === 'released' }] : []), { t: 2, kind: 'release', done: phase === 'released' }],
  };
}
