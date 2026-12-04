// Measure a hand on the screen at true size. A bank card held to the glass sets how many pixels make a millimetre (kept in this
// browser); then the hand lies flat on the screen and two dots per finger go on the crease where it meets the palm and on its tip.
import { $ } from './state';

const CARD = [85.6, 53.98], KEY = 'kbgen.pxPerMm', NAMES = ['Index', 'Middle', 'Ring', 'Pinky'];
export type Fingers = { index: number; middle: number; ring: number; pinky: number };
const dlg = $<HTMLDialogElement>('#handDlg'), svg = $('#handSvg'), scale = $<HTMLInputElement>('#handScale'), card = $('#handCard');
const el = (tag: string, at: Record<string, string | number> = {}) => { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const k in at) e.setAttribute(k, String(at[k])); return e; };
const saved = () => +(localStorage.getItem(KEY) ?? 0) || 96 / 25.4;   // CSS pixels per mm: this browser's card, else CSS's own 96 to the inch
let pxmm = saved(), placed = false, start: Fingers, use: (f: Fingers) => void;
const dots: number[][] = [], length = (i: number) => Math.round(Math.hypot(dots[2 * i][0] - dots[2 * i + 1][0], dots[2 * i][1] - dots[2 * i + 1][1]) / pxmm);

// per finger a line, its length, a crease dot and a tip dot, made once; moving a dot only moves what it touches
const fingers = NAMES.map((name, i) => {
  const line = el('line'), text = el('text', { 'text-anchor': 'middle' }), tag = el('text', { 'text-anchor': 'middle', class: 'name' }), ends = ['crease', 'tip'].map(end => el('circle', { r: 14, class: end, tabindex: 0, role: 'button', 'aria-roledescription': 'movable point', 'aria-label': `${name} ${end}: drag, or arrow keys` }));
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
    c.addEventListener('pointermove', e => { if (c.hasPointerCapture(e.pointerId)) { p()[0] = e.clientX; p()[1] = e.clientY; show(); } });
    c.addEventListener('keydown', e => {
      const d = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[e.key];
      if (d) { e.preventDefault(); p()[0] += d[0] * pxmm; p()[1] += d[1] * pxmm; show(); }   // a millimetre a press
    });
  });
  svg.append(line, text, tag, ...ends);
  return show;
});
const sizeCard = () => { card.style.width = `${CARD[0] * pxmm}px`; card.style.height = `${CARD[1] * pxmm}px`; };
scale.oninput = () => { pxmm = +scale.value; sizeCard(); };

/** Open the measure, its dots at the lengths the design has now; `then` gets the measured fingers when the person keeps them. */
export function measureHand(now: Fingers, then: (f: Fingers) => void) {
  start = now; use = then; placed = false; pxmm = saved(); phase('card'); scale.value = String(pxmm); sizeCard();
  dlg.showModal();
}
$('#handCardOk').onclick = () => {
  localStorage.setItem(KEY, String(pxmm));
  // a right hand palm down on the glass: index on the left, the pinky's crease a little lower, a finger apart. Sized again, the dots stay
  // where they were put: they mark the hand on the glass, only the millimetres they read change
  if (!placed) {
    const gap = 22 * pxmm, x0 = innerWidth / 2 - 1.5 * gap, y0 = innerHeight * 0.8;
    [start.index, start.middle, start.ring, start.pinky].forEach((len, i) => { const y = y0 + (i === 3 ? 12 * pxmm : 0); dots[2 * i] = [x0 + i * gap, y]; dots[2 * i + 1] = [x0 + i * gap, y - len * pxmm]; });
    placed = true;
  }
  phase('fingers'); fingers.forEach(f => f());
};
$('#handRecal').onclick = () => phase('card');
$('#handFull').onclick = () => document.fullscreenElement ? document.exitFullscreen() : dlg.requestFullscreen();
$('#handUse').onclick = () => { use({ index: length(0), middle: length(1), ring: length(2), pinky: length(3) }); dlg.close(); };
for (const b of dlg.querySelectorAll<HTMLButtonElement>('.cancel')) b.onclick = () => dlg.close();
dlg.onclose = () => { pxmm = saved(); if (document.fullscreenElement) document.exitFullscreen(); };   // a size moved and not kept is not kept
/** Which half of the measure shows; the dialog is named by its heading. */
function phase(p: 'card' | 'fingers') { dlg.dataset.phase = p; dlg.setAttribute('aria-labelledby', p === 'card' ? 'handTitle' : 'handTitle2'); }
