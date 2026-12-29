// Keycaps: Joe Scotto's printable blanks (CC BY-NC-SA 4.0) in three shapes, legends in any Google font as 0.6 mm two-colour inlays.
// Each hand has its own legends; a legend lies on the cap's top, dished or not.
import * as THREE from 'three';
import { Font } from 'three/addons/loaders/FontLoader.js';
import { TTFLoader } from 'three/addons/loaders/TTFLoader.js';
import { SWITCHES, type Key } from './geom';
import { ask, onPrinted } from './build';
import { $, S, ownKeys } from './state';
import { save, stl } from './stl';
import { caps, draw, inkLeft, inkRight, paint, themed } from './view';

type Blank = { pos: number[]; idx: number[] };
/** A blank ready to draw, with its top measured: the legend area's width and depth, and the top's height anywhere on it. */
type Top = { geo: THREE.BufferGeometry; wide: number; deep: number; z: (x: number, y: number) => number };
type Legend = { geo: THREE.BufferGeometry; polys: number[][][] };

const PROFILES = { flat: 'Flat', scooped: 'Scooped (1u caps only)', sculpted: 'Sculpted R3 (tall)' };
// skirt height over the plate (view only): MX measured on sophie_kb with the Flat cap, low profile my estimate; the other shapes are assumed to
// seat the same. Choc has none: its stem is not MX's, and these caps are MX-stem blanks, so a Choc board shows stand-ins
const SEAT: Partial<Record<keyof typeof SWITCHES, number>> = { mx: 5.75, low: 1.65 };
const DOWN = new THREE.Vector3(0, 0, -1), N = 33;
const on = $<HTMLInputElement>('#scotto'), profile = $<HTMLSelectElement>('#profile'), fontBox = $<HTMLInputElement>('#font');
const words = [$<HTMLTextAreaElement>('#legends'), $<HTMLTextAreaElement>('#legendsLeft')], tints = [$<HTMLInputElement>('#capColor'), $<HTMLInputElement>('#inkColor')];
const standIn = new THREE.BoxGeometry(1, 1, 1), ghost = paint(themed('--cap'), { transparent: true, opacity: 0.85 }), solid = paint(themed('--cap'));
const tops = new Map<string, Top>(), drawn = new Map<string, Legend[]>(), fonts = new Map<string, { id: string; weights: number[]; defSubset: string }>();
let blanks: Record<string, Record<string, Blank>> | undefined, font: Font | undefined;
// the blanks are Joe Scotto's, non-commercial share-alike: they are not on the hosted site, only in a copy you run yourself. Without them the
// caps stay grey stand-ins and the switch for the real ones is off, saying why
const CAPS = import.meta.env.BASE_URL + 'caps.json', HERE = (r?: Response) => !!r?.ok && !!r.headers.get('content-type')?.includes('json');
let missing = false;
async function getBlanks() {
  if (blanks || missing) return;
  const r = await fetch(CAPS).catch(() => undefined);
  if (HERE(r)) blanks = await r!.json(); else { missing = true; dress(); }
}
fetch(CAPS, { method: 'HEAD' }).then(r => { if (!HERE(r)) { missing = true; dress(); } }, () => { missing = true; dress(); });

/** The widest blank this shape comes in that the key can take. A key taller than it is wide (a 1 x 1.5 or 1 x 2 thumb key) takes the wide blank, turned a quarter. */
const fit = (k: Key) => Object.keys(blanks![profile.value]).map(Number).sort((a, b) => b - a).find(w => Math.max(k.w ?? 1, k.h ?? 1) >= w) ?? 1;
const turned = (k: Key) => (k.h ?? 1) > (k.w ?? 1);

function top(w: number): Top {
  const id = `${profile.value}|${w}`;
  if (tops.has(id)) return tops.get(id)!;
  const b = blanks![profile.value][w], geo = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3)).setIndex(b.idx);
  geo.computeBoundingBox();
  // heights on a 33 x 33 grid, by dropping a ray on each point once
  const { min, max } = geo.boundingBox!, probe = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide })), ray = new THREE.Raycaster();
  const dx = (max.x - min.x) / (N - 1), dy = (max.y - min.y) / (N - 1), mid = (N - 1) / 2;
  const h = Float32Array.from({ length: N * N }, (_, n) => (ray.set(new THREE.Vector3(min.x + (n % N) * dx, min.y + Math.floor(n / N) * dy, 99), DOWN), ray.intersectObject(probe)[0]?.point.z ?? 0));
  const high = Math.max(...h) - 1.3, count = (cell: (i: number) => number) => [...Array(N).keys()].filter(i => h[cell(i)] > high).length;   // the legend area: within 1.3 of the highest point (a scoop is 1.0 deep)
  const cell = (v: number, lo: number, d: number) => Math.min(N - 1, Math.max(0, Math.round((v - lo) / d)));
  const t: Top = { geo, wide: count(i => mid * N + i) * dx, deep: count(i => i * N + mid) * dy, z: (x, y) => h[cell(y, min.y, dy) * N + cell(x, min.x, dx)] };
  tops.set(id, t);
  return t;
}

/** One key's legends (centre, top right, bottom right), scaled to the cap's top and lying on it. left: drawn mirrored, for the mirrored hand. */
function legend(line: string, w: number, left = false): Legend[] {
  const id = `${profile.value}|${w}|${left}|${line}`;
  if (drawn.has(id)) return drawn.get(id)!;
  const t = top(w), k = t.deep / 16.7, tokens = line.trim().split(/\s+/).filter(Boolean).slice(0, 3), edge = t.wide / 2 - 3.4 * k;      // 16.7: the Flat cap's top, which these sizes were drawn for
  const spots = [[tokens.length > 1 ? -edge / 2 - k : 0, 0, 5.6 * k, tokens.length > 1 ? t.wide / 2 : t.wide - 3 * k], [edge, 4.6 * k, 2.8 * k, 5 * k], [edge, -4.6 * k, 2.8 * k, 5 * k]];
  const out = tokens.map((text, i) => {
    const [x, y, size, room] = spots[i], shapes = font!.generateShapes(text, size), geo = new THREE.ShapeGeometry(shapes);
    geo.computeBoundingBox();
    const c = geo.boundingBox!.getCenter(new THREE.Vector3()), s = Math.min(1, room / (geo.boundingBox!.max.x - geo.boundingBox!.min.x || 1));
    const move = (v: THREE.Vector2) => [(v.x - c.x) * s + x, (v.y - c.y) * s + y];
    geo.translate(-c.x, -c.y, 0).scale(s, s, 1).translate(x, y, 0);
    const at = geo.attributes.position;
    for (let n = 0; n < at.count; n++) at.setZ(n, t.z(at.getX(n), at.getY(n)) + 0.15);
    if (left) geo.scale(-1, 1, 1);
    return { geo, polys: shapes.flatMap(sh => { const o = sh.extractPoints(6); return [o.shape, ...o.holes].map(ring => ring.map(move)); }) };
  });
  drawn.set(id, out);
  return out;
}

/** Caps on the keys: grey stand-ins, or the real blanks with both hands' legends when the box is ticked. */
export function dress() {
  caps.clear();
  const seat = SEAT[S.p.sw];
  for (const el of [on, ...document.querySelectorAll<HTMLButtonElement>('[data-caps]')]) Object.assign(el, { disabled: seat === undefined || missing, title: missing ? 'The keycap models are not on this site: run your own copy to use them' : seat === undefined ? 'These caps are MX-stem: they do not fit this switch' : '' });
  $('#capsMissing').hidden = !missing;
  if (missing) on.checked = false;
  const real = on.checked && !!blanks && seat !== undefined, lines = words.map(t => t.value.split('\n')), { cap: tall, keycap: [cw, ch] } = SWITCHES[S.p.sw];
  // a key removed from one half only: each half gets its own caps, tagged with its hand (view.ts shows each in its own pass, press.ts picks it there)
  const R = S.last?.keys ?? [];
  for (const [keys, side] of S.last && ownKeys(S.last) ? [[R, false], [S.last.left!.keys, true]] as const : [[R, undefined]] as const) keys.forEach(k => {
    if (k.knob) return;                                                                                // an encoder: its knob is bought, not drawn
    const c = new THREE.Mesh(standIn, ghost);
    if (real) {
      const w = fit(k);
      Object.assign(c, { geometry: top(w).geo, material: solid });
      if (font) [inkRight, inkLeft].forEach((ink, hand) => { for (const l of legend(lines[hand][k.id] ?? '', w, hand === 1)) { const mark = new THREE.Mesh(l.geo, ink); if (turned(k)) mark.rotation.z = -Math.PI / 2; c.add(mark); } });   // the cap turns, its legend stays upright
    }
    c.userData.key = k.id; c.userData.left = side;                                                     // which key (pre-removal index): a click on the model edits or removes it (keyedit.ts)
    c.matrixAutoUpdate = false;                                                                        // each cap rides its key's own frame, so it follows a bowl
    c.matrix.fromArray(k.m).multiply(new THREE.Matrix4().makeTranslation(0, 0, real ? seat : 3 + tall / 2)).multiply(new THREE.Matrix4().makeRotationZ(real && turned(k) ? Math.PI / 2 : 0))
      .scale(real ? new THREE.Vector3(1, 1, 1) : new THREE.Vector3(cw - 0.5 + ((k.w ?? 1) - 1) * S.p.pitch, ch - 0.5 + ((k.h ?? 1) - 1) * S.p.pitch, tall));   // a stand-in is the key's own size, 0.5 shy of its cap: the switch's 1u cap plus a pitch per extra key width
    c.matrixWorldNeedsUpdate = true;
    caps.add(c);
  });
  draw();
}

/** Any Google font by name, as plain TTF from Fontsource: bold if the family has it, regular if not. */
async function loadFont(family: string) {
  const f = fonts.get(family) ?? { id: family.toLowerCase().replace(/\s+/g, '-'), weights: [700, 400], defSubset: 'latin' };
  const tries = [700, 400, f.weights[0]].filter((w, i, all) => f.weights.includes(w) && all.indexOf(w) === i);
  let got: Font | undefined;
  for (const weight of tries) {
    try { got = new Font(await new TTFLoader().loadAsync(`https://cdn.jsdelivr.net/fontsource/fonts/${f.id}@latest/${f.defSubset}-${weight}-normal.ttf`) as never); break; } catch { /* the next weight */ }
  }
  if (!got) { $('#warn').textContent = `The font ${family} did not load.`; return; }
  try { localStorage.kbgenFont = family; } catch { /* private window */ }
  use(got);
}
function use(next: Font) {
  font = next;
  drawn.forEach(set => set.forEach(l => l.geo.dispose())); drawn.clear();
  dress();
}
async function load() {
  await getBlanks();
  if (!font) await loadFont(fontBox.value || 'Roboto');
  dress();
}

// ---- the panel: every choice is remembered in this browser -----------------------------------------------------------
const keep = (el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, key: string, fallback: string, changed: () => void) => {
  try { el.value = localStorage[key] ?? fallback; } catch { el.value = fallback; }
  if (!el.value) el.value = fallback;
  el.addEventListener('input', () => { try { localStorage[key] = el.value; } catch { /* private window */ } changed(); });
};
for (const [k, text] of Object.entries(PROFILES)) profile.add(new Option(text, k));
keep(profile, 'kbgenCaps', 'flat', dress);
// the fitted layout runs column by column from the index finger, bottom row first
keep(words[0], 'kbgenLegends', 'N\nH\nY\nM\nJ\nU\n, <\nK\nI\n. >\nL\nO\n/ ?\n; :\nP', dress);
keep(words[1], 'kbgenLegendsLeft', 'B\nG\nT\nV\nF\nR\nC\nD\nE\nX\nS\nW\nZ\nA\nQ', dress);
const tint = () => { solid.color.set(tints[0].value); inkRight.color.set(tints[1].value); inkLeft.color.set(tints[1].value); draw(); };
keep(tints[0], 'kbgenCapColor', '#' + themed('--cap').toString(16).padStart(6, '0'), tint);
keep(tints[1], 'kbgenInkColor', '#' + themed('--legend').toString(16).padStart(6, '0'), tint);
tint();
try { fontBox.value = localStorage.kbgenFont ?? ''; } catch { /* private window */ }
on.onchange = () => on.checked ? load() : dress();
fontBox.onfocus = async () => {                                                                       // every Google font, served as plain TTF by Fontsource
  if (fonts.size) return;
  for (const f of await (await fetch('https://api.fontsource.org/v1/fonts?type=google')).json()) fonts.set(f.family, f);
  $('#fonts').append(...[...fonts.keys()].map(name => new Option(name)));
  fontBox.placeholder = `Search ${fonts.size} fonts…`;
};
fontBox.onchange = () => { if (fonts.has(fontBox.value)) pickFont(fontBox.value); };
// a short shelf of faces that read well on a keycap, always in view; the box under it searches every Google font; or bring your own file
const SHELF: Record<string, string[]> = {
  Clean: ['Roboto', 'Inter', 'Montserrat', 'Poppins', 'Oswald', 'Bebas Neue', 'Archivo Black'],
  Rounded: ['Nunito', 'Quicksand', 'Comfortaa', 'Fredoka', 'Baloo 2', 'Varela Round'],
  Technical: ['Orbitron', 'Audiowide', 'Russo One', 'Share Tech Mono', 'Space Mono', 'JetBrains Mono', 'Major Mono Display'],
  Retro: ['Press Start 2P', 'VT323', 'Silkscreen', 'Bungee', 'Righteous', 'Rubik Mono One'],
  'Hand and script': ['Pacifico', 'Lobster', 'Permanent Marker', 'Caveat', 'Playfair Display'],
};
const shelf = $<HTMLSelectElement>('#fontPick'), own = $<HTMLInputElement>('#fontFile');
for (const [group, names] of Object.entries(SHELF)) { const g = document.createElement('optgroup'); g.label = group; g.append(...names.map(n => new Option(n))); shelf.append(g); }
/** Choosing a font shows it: the caps come on if they were off. */
async function pickFont(family: string) {
  fontBox.value = family;
  shelf.value = family; if (shelf.value !== family) shelf.selectedIndex = 0;
  if (!on.checked) { await getBlanks(); on.checked = !!blanks; }
  await loadFont(family);
}
shelf.onchange = () => { if (shelf.selectedIndex) pickFont(shelf.value); };
shelf.value = fontBox.value; if (shelf.value !== fontBox.value) shelf.selectedIndex = 0;
$('#fontOwn').onclick = () => own.click();
own.onchange = async () => {                                                                          // your own .ttf / .otf, read here in the browser and never sent anywhere
  const file = own.files?.[0];
  if (!file) return;
  try {
    const next = new Font(new TTFLoader().parse(await file.arrayBuffer()) as never);
    if (!on.checked) { await getBlanks(); on.checked = !!blanks; }
    fontBox.value = ''; fontBox.placeholder = file.name; shelf.selectedIndex = 0;
    use(next);
  } catch { $('#warn').textContent = `${file.name} did not read as a font.`; }
  own.value = '';
};

// ---- print: a hand's caps and its legends, as two STLs for two colours. Printed caps are never mirrored, only their places are
let wanted = { ink: false, hand: 'right' };
onPrinted.push(r => save(stl(wanted.ink ? r.ink : r.body, false), `shellsmith_caps_${wanted.hand}_${wanted.ink ? 'legends' : 'bodies'}.stl`));
for (const b of document.querySelectorAll<HTMLButtonElement>('[data-caps]')) b.onclick = async () => {
  if (!S.last) return;
  if (!on.checked) { on.checked = true; await load(); }
  const left = 'left' in b.dataset, lines = words[+left].value.split('\n');
  wanted = { ink: b.dataset.caps === 'ink', hand: left ? 'left' : 'right' };
  const keys = (left && S.last.left || S.last).keys;                                                  // a key removed from one half only: that hand's own caps
  ask({ blanks: blanks![profile.value], caps: keys.filter(k => !k.knob).map(k => { const w = fit(k), polys = font ? legend(lines[k.id] ?? '', w).flatMap(l => l.polys) : []; return { w, polys: turned(k) ? polys.map(ring => ring.map(([x, y]) => [y, -x])) : polys }; }) });
};
