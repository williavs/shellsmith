// The bar over the model and the Display panel it opens: where to look from, projection, measure, every display setting, a picture of the
// view, the first-visit welcome. Keys: 1-7 looks, 0 fit, O ortho, M measure, D display, Esc out of measure.
import { $, S } from './state';
import { BACKDROPS, LIGHTS, MODES, V, apply, cut, pulled, reset } from './display';
import { LOOKS } from './camera';
import { BODIES, type Body, aim, bounds, canvas, draw, render } from './view';
import { clear, measuring } from './measure';
import { save } from './stl';

const main = $('main'), panel = $('#display'), open = $<HTMLButtonElement>('#displayBtn');
const pressed = (id: string, on: boolean) => $(id).setAttribute('aria-pressed', String(on));

// looks and fit
const looks = Object.keys(LOOKS);
for (const b of document.querySelectorAll<HTMLButtonElement>('[data-look]')) b.onclick = () => aim(LOOKS[b.dataset.look!]);
$('#fit').onclick = () => aim();
const ortho = () => { V.ortho = !V.ortho; pressed('#ortho', V.ortho); apply(); };
$('#ortho').onclick = ortho;

// measure: the canvas's clicks measure instead of picking parts up
function measure(on = !measuring.on) {
  measuring.on = on; pressed('#measure', on); main.classList.toggle('measuring', on); $('#hint').hidden = !on;
  if (!on) clear();
}
$('#measure').onclick = () => measure();

// the display panel
const toggle = (show = panel.hidden === true) => { panel.hidden = !show; main.classList.toggle('paneled', show); open.setAttribute('aria-expanded', String(show)); if (show) fill(); aim(); };
open.onclick = () => toggle();
$('#displayClose').onclick = () => toggle(false);
const options = (id: string, all: Record<string, string>, key: 'mode' | 'light' | 'backdrop') => {
  const el = $<HTMLSelectElement>(id);
  el.replaceChildren(...Object.entries(all).map(([k, v]) => new Option(v, k)));
  el.onchange = () => { (V[key] as string) = el.value; apply(); };
  return () => { el.value = V[key]; };
};
const range = (id: string, get: () => number, set: (v: number) => void) => {
  const el = $<HTMLInputElement>(id), out = el.nextElementSibling as HTMLOutputElement;
  el.oninput = () => { set(+el.value); out.value = el.value; apply(); };
  return () => { el.value = out.value = String(get()); };
};
const check = (id: string, key: 'grid' | 'spin') => { const el = $<HTMLInputElement>(id); el.onchange = () => { V[key] = el.checked; apply(); }; return () => { el.checked = V[key] as boolean; }; };
const fills = [options('#dMode', MODES, 'mode'), options('#dLight', LIGHTS, 'light'), options('#dBackdrop', BACKDROPS, 'backdrop'),
  range('#dBright', () => V.bright, v => { V.bright = v; }), range('#dExplode', () => pulled.mm, v => { pulled.mm = v; }), check('#dGrid', 'grid'), check('#dSpin', 'spin')];
// one row per body: shown or not, and how see-through
$('#dBodies').replaceChildren(...(Object.keys(BODIES) as Body[]).map(b => {
  const row = Object.assign(document.createElement('label'), { className: 'body' }), on = Object.assign(document.createElement('input'), { type: 'checkbox' });
  const alpha = Object.assign(document.createElement('input'), { type: 'range', min: '0.05', max: '1', step: '0.05', title: 'See-through' }), out = document.createElement('output');
  on.onchange = () => { V.show[b] = on.checked; apply(); };
  alpha.oninput = () => { V.alpha[b] = +alpha.value; out.value = `${Math.round(+alpha.value * 100)}%`; apply(); };
  alpha.setAttribute('aria-label', `${BODIES[b].label} opacity`);
  fills.push(() => { on.checked = V.show[b]; alpha.value = String(V.alpha[b]); out.value = `${Math.round(V.alpha[b] * 100)}%`; });
  row.append(on, BODIES[b].label, alpha, out);
  return row;
}));
// a section per axis: on, where (across the model as it is now), and which side stays
$('#dCut').replaceChildren(...(['x', 'y', 'z'] as const).map(k => {
  const row = Object.assign(document.createElement('label'), { className: 'cut' }), on = Object.assign(document.createElement('input'), { type: 'checkbox' });
  const at = Object.assign(document.createElement('input'), { type: 'range', step: '0.5' }), flip = Object.assign(document.createElement('button'), { textContent: 'Flip', title: 'Keep the other side' });
  at.setAttribute('aria-label', `Section along ${k}`);
  on.onchange = () => { cut[k].on = on.checked; apply(); };
  at.oninput = () => { cut[k].at = +at.value; cut[k].on = on.checked = true; apply(); };
  flip.onclick = e => { e.preventDefault(); cut[k].flip = !cut[k].flip; apply(); };
  fills.push(() => {
    const box = bounds();
    if (box.isEmpty()) return;
    Object.assign(at, { min: String(Math.floor(box.min[k])), max: String(Math.ceil(box.max[k])) });
    if (!cut[k].on) cut[k].at = +((box.min[k] + box.max[k]) / 2).toFixed(1);
    at.value = String(cut[k].at); on.checked = cut[k].on;
  });
  row.append(on, k.toUpperCase(), at, flip);
  return row;
}));
function fill() { fills.forEach(f => f()); pressed('#ortho', V.ortho); }
$('#dReset').onclick = () => { reset(); fill(); };

// a picture of the view, drawn now so the buffer still holds it when read
$('#snap').onclick = () => { render(); canvas.toBlob(b => b?.arrayBuffer().then(d => save(d, 'shellsmith_view.png')), 'image/png'); };

// first visit: a short welcome, skippable, never again once dismissed; the ? brings it back
const welcome = $('#welcome'), SEEN = 'kbgen.welcomed';
const greet = (show: boolean) => { welcome.hidden = !show; if (!show) localStorage.setItem(SEEN, '1'); };
$('#welcomeGo').onclick = () => greet(false);
$('#help').onclick = () => greet(welcome.hidden === true);
if (!localStorage.getItem(SEEN) && S.p.mode !== 'box') greet(true);

addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey || e.target instanceof Element && e.target.closest('input:not([type=range]):not([type=checkbox]), textarea, select')) return;
  if (e.key === 'Escape') { if (measuring.on) measure(false); else if (!panel.hidden) toggle(false); else if (!welcome.hidden) greet(false); return; }
  if (S.picked) return;                                                                   // a part in hand: its own keys (parts.ts)
  const i = '1234567'.indexOf(e.key);
  if (i >= 0) aim(LOOKS[looks[i]]); else if (e.key === '0') aim(); else if (e.key === 'o') ortho(); else if (e.key === 'm') measure(); else if (e.key === 'd') toggle(); else return;
  e.preventDefault();
});

apply(); pressed('#ortho', V.ortho); draw();

// a touch screen has no hover: a tapped control's title (what it does, in full) shows for a moment at the foot of the screen
const tip = $('#tip'); let tipFor = 0;
if (matchMedia('(pointer: coarse)').matches) addEventListener('click', e => {
  const t = e.target instanceof Element ? e.target.closest<HTMLElement>('[title]') : null;
  if (!t?.title) return;
  tip.textContent = t.title.replace(/ \([^)]{1,9}\)$/, '');   // its keyboard shortcut is no use here
   tip.hidden = false; clearTimeout(tipFor); tipFor = window.setTimeout(() => { tip.hidden = true; }, 4000);
});
