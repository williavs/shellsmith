// Measure a hand on the screen at true size. A bank card held to the glass sets how many pixels make a millimetre (kept in this
// browser); then the hand lies flat on the screen and two dots per finger go on the crease where it meets the palm and on its tip.
import { $ } from './state';
import { STAGGER_K } from './geom';

const CARD = [85.6, 53.98], KEY = 'kbgen.pxPerMm', NAMES = ['Index', 'Middle', 'Ring', 'Pinky', 'Thumb'];
export type Fingers = { index: number; middle: number; ring: number; pinky: number };
export type Thumb = { at: [number, number]; turn: number };
const dlg = $<HTMLDialogElement>('#handDlg'), svg = $('#handSvg'), scale = $<HTMLInputElement>('#handScale'), card = $('#handCard');
const el = (tag: string, at: Record<string, string | number> = {}) => { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const k in at) e.setAttribute(k, String(at[k])); return e; };
const saved = () => +(localStorage.getItem(KEY) ?? 0) || 96 / 25.4;   // CSS pixels per mm: this browser's card, else CSS's own 96 to the inch
let pxmm = saved(), placed = false, moved = false, start: Fingers & { thumb?: number[] }, use: (f: Fingers, thumb?: Thumb) => void;
const dots: number[][] = [], length = (i: number) => Math.round(Math.hypot(dots[2 * i][0] - dots[2 * i + 1][0], dots[2 * i][1] - dots[2 * i + 1][1]) / pxmm);

// per finger a line, its length, a crease dot and a tip dot, made once; moving a dot only moves what it touches
const fingers = NAMES.map((name, i) => {
  const line = el('line'), text = el('text', { 'text-anchor': 'middle' }), tag = el('text', { 'text-anchor': 'middle', class: 'name' }), ends = ['crease', 'tip'].map(end => el('circle', { r: 14, class: end, tabindex: 0, role: 'button', 'aria-roledescription': 'movable point', 'aria-label': `${name} ${i === 4 && end === 'crease' ? 'base' : end}: drag, or arrow keys` }));
  const show = () => {
    const [b, t] = [dots[2 * i], dots[2 * i + 1]];
    Object.entries({ x1: b[0], y1: b[1], x2: t[0], y2: t[1] }).forEach(([k, v]) => line.setAttribute(k, String(v)));
    ends.forEach((c, j) => { c.setAttribute('cx', String(dots[2 * i + j][0])); c.setAttribute('cy', String(dots[2 * i + j][1])); });
    text.setAttribute('x', String(t[0])); text.setAttribute('y', String(t[1] - 24)); text.textContent = `${length(i)} mm`;
    tag.setAttribute('x', String(b[0])); tag.setAttribute('y', String(b[1] + 36)); tag.textContent = name;
  };
  ends.forEach((c, j) => {
    const p = () => dots[2 * i + j];
    c.addEventListener('pointerdown', e => { c.setPointerCapture(e.pointerId); });
    c.addEventListener('pointermove', e => { if (c.hasPointerCapture(e.pointerId)) { p()[0] = e.clientX; p()[1] = e.clientY; if (i === 4) moved = true; show(); } });
    c.addEventListener('keydown', e => {
      const d = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[e.key];
      if (d) { e.preventDefault(); p()[0] += d[0] * pxmm; p()[1] += d[1] * pxmm; if (i === 4) moved = true; show(); }   // a millimetre a press
    });
  });
  svg.append(line, text, tag, ...ends);
  return show;
});
const sizeCard = () => { card.style.width = `${CARD[0] * pxmm}px`; card.style.height = `${CARD[1] * pxmm}px`; };
scale.oninput = () => { pxmm = +scale.value; sizeCard(); };

// thumb pad and direction in the hand's own frame (mm): +y along the middle finger, +x toward the pinky (screen y grows down)
function thumb(): Thumb {
  const [ic, it, mc, mt, tb, tt] = [dots[0], dots[1], dots[2], dots[3], dots[8], dots[9]];
  const mx = mt[0] - mc[0], my = mt[1] - mc[1], ml = Math.hypot(mx, my);
  const uy = ml > 1e-6 ? [mx / ml, my / ml] : [0, -1], ux = [-uy[1], uy[0]];
  const tx = tt[0] - tb[0], ty = tt[1] - tb[1], tl = Math.hypot(tx, ty);
  const pad = tl > 1e-6 ? [tt[0] - tx / tl * 10 * pxmm, tt[1] - ty / tl * 10 * pxmm] : [tt[0], tt[1]];   // ponytail: the pad's middle is taken 10 mm back from the tip, a guess; check against a printed plate
  const rest = [ic[0] + STAGGER_K * (it[0] - ic[0]), ic[1] + STAGGER_K * (it[1] - ic[1])];
  const dx = pad[0] - rest[0], dy = pad[1] - rest[1];
  return {
    at: [(dx * ux[0] + dy * ux[1]) / pxmm, (dx * uy[0] + dy * uy[1]) / pxmm],
    turn: Math.atan2(-(tx * ux[0] + ty * ux[1]), tx * uy[0] + ty * uy[1]) * 180 / Math.PI,
  };
}

/** Open the measure, its dots at the lengths the design has now; `then` gets the measured fingers (and thumb if moved) when the person keeps them. */
export function measureHand(now: Fingers & { thumb?: number[] }, then: (f: Fingers, thumb?: Thumb) => void) {
  start = now; use = then; placed = moved = false; pxmm = saved(); phase('card'); scale.value = String(pxmm); sizeCard();
  dlg.showModal();
}
$('#handCardOk').onclick = () => {
  localStorage.setItem(KEY, String(pxmm));
  // a right hand palm down on the glass: index on the left, the pinky's crease a little lower, a finger apart; thumb further left and lower, up-left ~40 deg.
  // Sized again, the dots stay where they were put: they mark the hand on the glass, only the millimetres they read change
  if (!placed) {
    const M = 24, gap = 22 * pxmm, x0 = innerWidth / 2 - 1.5 * gap, y0 = innerHeight * 0.8;
    [start.index, start.middle, start.ring, start.pinky].forEach((len, i) => { const y = y0 + (i === 3 ? 12 * pxmm : 0); dots[2 * i] = [x0 + i * gap, y]; dots[2 * i + 1] = [x0 + i * gap, y - len * pxmm]; });
    let hasThumb = false;
    if (start.thumb?.length === 3) {                                 // reopen where the design's thumb measure puts it, unless it cannot fit on screen with 20 mm between dots
      const [atX, atY, turn] = start.thumb, a = turn * Math.PI / 180, dx = -Math.sin(a), dy = -Math.cos(a);
      const padX = dots[0][0] + atX * pxmm, padY = dots[0][1] - (STAGGER_K * start.index + atY) * pxmm;
      const tx = padX + dx * 10 * pxmm, ty = padY + dy * 10 * pxmm;
      const fit = (v: number, d: number, hi: number) => d > 1e-6 ? (v - M) / d : d < -1e-6 ? (hi - M - v) / -d : Infinity;
      const tl = Math.min(58 * pxmm, fit(tx, dx, innerWidth), fit(ty, dy, innerHeight));
      if (tx >= M && tx <= innerWidth - M && ty >= M && ty <= innerHeight - M && tl >= 20 * pxmm) {
        dots[8] = [tx - dx * tl, ty - dy * tl]; dots[9] = [tx, ty]; hasThumb = true;
      }
    }
    if (!hasThumb) {
      let bx = x0 - 26 * pxmm, by = Math.min(innerHeight - 48, y0 + 28 * pxmm), tl = 58 * pxmm, a = 40 * Math.PI / 180;
      const room = Math.min(innerWidth - M, Math.max(x0, M + 40));   // narrow screen: shift and shorten the thumb default so its dots start on screen
      bx = Math.min(room, bx + Math.max(0, M - (bx - Math.sin(a) * tl)));
      tl = Math.max(0, Math.min(tl, (bx - M) / Math.sin(a), (by - M) / Math.cos(a)));
      dots[8] = [bx, by]; dots[9] = [bx - Math.sin(a) * tl, by - Math.cos(a) * tl];
    }
    const clamp = (v: number, hi: number) => Math.max(M, Math.min(Math.max(M, hi - M), v));
    for (const d of dots) { d[0] = clamp(d[0], innerWidth); d[1] = clamp(d[1], innerHeight); }
    placed = true; moved = false;
  }
  phase('fingers'); fingers.forEach(f => f());
};
$('#handRecal').onclick = () => phase('card');
$('#handFull').onclick = () => document.fullscreenElement ? document.exitFullscreen() : dlg.requestFullscreen();
$('#handUse').onclick = () => { use({ index: length(0), middle: length(1), ring: length(2), pinky: length(3) }, moved ? thumb() : undefined); dlg.close(); };
for (const b of dlg.querySelectorAll<HTMLButtonElement>('.cancel')) b.onclick = () => dlg.close();
dlg.onclose = () => { pxmm = saved(); if (document.fullscreenElement) document.exitFullscreen(); };   // a size moved and not kept is not kept
/** Which half of the measure shows; the dialog is named by its heading. */
function phase(p: 'card' | 'fingers') { dlg.dataset.phase = p; dlg.setAttribute('aria-labelledby', p === 'card' ? 'handTitle' : 'handTitle2'); }
