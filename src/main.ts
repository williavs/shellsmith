// The page: sliders -> worker -> three. This file is the left-hand panel and the wiring; the pieces are state (what the page knows),
// build (the worker), view (the scene), parts, kits (power setups) and caps.
import { DEFAULTS, HAND, OPTIONAL, PCB_FIXED, SLIDERS, SWITCHES, nearest, onPcb, settle, type Params } from './geom';
import { PCBS } from './pcbs';
import { LIDS, SHAPES as OUTLINES } from './box';
import { SCREWS, buy } from './screws';
import { PRESETS } from './boards';
import { ask, onBuilt, onCoupon, rebuild, settled, undo } from './build';
import { spot } from './spot';
import { dress } from './caps';
import { fillKits, hasSetup, reseat } from './kits';
import './parts';
import { $, S, fromLink, parts, whole } from './state';
import { save, stl } from './stl';
import { step } from './step';
import { draw, showBuilt } from './view';
import { button, dropdown, segment } from './ui';
import { measureHand } from './hand';
import './viewbar';
import './press';
import './keyedit';
import './shelf';
import { qmkInfo } from './wiring';
import { zip } from './zip';
import { zmkShield, zmkTransform } from './zmk';

onBuilt.push(showBuilt, dress, draw, r => document.body.classList.toggle('hinged', !!r.hinge), () => { $('#empty').hidden = S.p.mode !== 'box' || parts.length > 0; });

const BOX_SCREWS = 4;
const sync: (() => void)[] = [() => Object.assign(S.p, settle(S.p))];   // first: what a PCB fixes (flat, its pitch, MX) is set before anything shows it
const sw = $<HTMLSelectElement>('#sw');
for (const [k, v] of Object.entries(SWITCHES)) sw.add(new Option(v.label, k));
sw.onchange = () => { S.p.sw = sw.value as Params['sw']; rebuild(); };
sync.push(() => { sw.value = S.p.sw; sw.disabled = onPcb(S.p); });

// what is being made: a keyboard, or an enclosure round parts (box.ts). Each hides the other's controls (data-only in index.html)
const pickers: [string, Record<string, string>, 'mode' | 'shape' | 'lid' | 'screw' | 'wired'][] = [['#kind', {}, 'mode'], ['#shape', OUTLINES, 'shape'], ['#lid', LIDS, 'lid'],
  ['#wired', { hand: 'Hand-wired', pcb: 'On its own PCB' }, 'wired'],
  ['#screw', Object.fromEntries(Object.entries(SCREWS).map(([k, s]) => [k, `${s.name} screws`])), 'screw']];
for (const [id, options, key] of pickers) {
  const el = $<HTMLSelectElement>(id);
  for (const [k, v] of Object.entries(options)) el.add(new Option(v, k));
  el.onchange = () => {
    (S.p[key] as string) = el.value;
    if (key === 'mode') {
      S.reframe = true; if (S.p.mode === 'box') respot();
      // each its own number of screws: 7 hold a keyboard's long walls, 4 a box's corners. Swapped only while it is the other's default
      const [now, was] = S.p.mode === 'box' ? [BOX_SCREWS, DEFAULTS.screws] : [DEFAULTS.screws, BOX_SCREWS];
      if (S.p.screws === was) S.p.screws = now;
    }   // a keyboard's parts sat round its keys (some under the plate, below an enclosure's floor): laid out again in a row
    sync.forEach(f => f()); rebuild();
    if (key === 'wired' && (S.p.preset || hasSetup())) reseat();                                  // the controller and jack move onto (or off) the PCB
    if (key === 'mode' && S.p.mode !== 'box') settled().then(() => { respot(); rebuild(); if (S.p.preset || hasSetup()) reseat(); });   // and back round the keys, once there are keys
  };
  sync.push(() => { el.value = S.p[key]; });
}
sync.push(() => document.body.classList.toggle('box', S.p.mode === 'box'));
fillKits();
// a board whose PCB file matched can be built on it (pcbs.ts)
sync.push(() => { $('#wiredBox').hidden = !PCBS[S.p.preset]; });
// what to buy for the bottom plate: said where the size is picked, and written into the zip
const hardware = () => S.last?.screws.length && S.last.reach ? `${S.last.screws.length * (whole() ? 1 : 2)} × ${buy(SCREWS[S.p.screw], S.last.reach, !!S.p.insert)}` : 'No screws.';
onBuilt.push(() => { $('#screwNote').textContent = hardware(); });                         // what the build found room for

const preset = $<HTMLSelectElement>('#preset');
preset.add(new Option('Fitted to my hand', ''));
for (const [k, v] of Object.entries(PRESETS).sort((a, b) => a[1].name.localeCompare(b[1].name))) preset.add(new Option(v.name.replace(' (flattened)', ''), k));
// shapes are starting points for the generated layout: they set sliders, then every slider is yours
const SHAPES: Record<string, Partial<Params>> = {
  'Dactyl-style bowl': { cols: 6, rows: 4, thumbs: 4, bowl: 15, dish: 5, splay: 0, tent: 15, tilt: 0, thumbDrop: 6, thumbTilt: 8, thumbRoll: 15 },
  'Shallow bowl, splayed': { cols: 6, rows: 3, thumbs: 3, bowl: 9, dish: 3, splay: 4, tent: 14, tilt: 0, thumbDrop: 3, thumbTilt: 5, thumbRoll: 8 },
};
for (const k of Object.keys(SHAPES)) preset.add(new Option(k, 'shape:' + k), 1);
// what the real board's body does that its flat key map does not say: the sculpted ones get their wells back. ponytail: eyeballed from the Dactyl numbers, not measured off the boards
const WELL = { bowl: 15, dish: 5 };
const BODY: Record<string, Partial<Params>> = { 'bastardkb/charybdis/3x5/elitec': { ...WELL, tent: 15 }, 'kinesis/kint41': WELL, 'zmk/glove80': WELL, 'willyv3/typedeck': { rest: 60, hinge: 1, floor: 3 }, dz60: { sw: 'mx' }, 'shellsmith/deck': { sw: 'mx' } };   // typedeck as printed: a wrist rest, tented on its hinge
function choose(v: string, seat = true) {
  const shape = SHAPES[v.slice(6)];
  // a board comes up as built: flat on the desk unless its body says otherwise, its thumb cluster where the board has it. The fitted layout gets its own tent and thumb placing back
  const mine = (({ tent, tilt, thumbX, thumbY, thumbRot }) => ({ tent, tilt, thumbX, thumbY, thumbRot }))(DEFAULTS);
  Object.assign(S.p, v && !shape ? { bowl: 0, dish: 0, tent: 0, tilt: 0, thumbX: 0, thumbY: 0, thumbRot: 0, ...BODY[v] } : mine, shape, { preset: shape ? '' : v, from: '', edits: [] });   // keys moved by hand belong to the old keys
  if (lockable()) S.p = fromLink({ ...S.p, ...counts(nearest(S.p)) });   // the count controls show the board's own
  S.reframe = true;
  sync.forEach(f => f()); rebuild();
  if (seat && (S.p.preset || hasSetup())) reseat();   // a board comes with what it needs to run, seated where the board has it
}
preset.onchange = () => { if (!preset.value && lockable()) { unlock(); sync.forEach(f => f()); rebuild(); } else choose(preset.value); };   // fitting a board to the hand keeps its body: flat stays flat
// the hand measured on the screen: a board sets its own keys, so measuring switches to the fitted layout first
// a split board's keys are locked to it until a hand or key setting is touched: then the layout becomes the person's own, started from the
// fitted layout nearest the board (geom.ts nearest). A one-piece board stays locked: the fitted layout is two hands
const lockable = () => !!S.p.preset && !PRESETS[S.p.preset].one;
const counts = ({ cols, rows, thumbs }: Partial<Params>) => ({ cols, rows, thumbs });
function unlock() {
  const { thumbX, thumbY, thumbRot } = DEFAULTS;
  S.p = fromLink({ ...S.p, ...nearest(S.p), preset: '', from: S.p.preset, edits: [], splay: 0, thumbX, thumbY, thumbRot });
}
if (lockable()) S.p = fromLink({ ...S.p, ...counts(nearest(S.p)) });   // a link from before the counts followed the board
$('#relock').onclick = () => choose(S.p.from);
$('#handOpen').onclick = () => measureHand(S.p, f => { if (lockable()) unlock(); Object.assign(S.p, fromLink({ ...S.p, ...f })); sync.forEach(g => g()); rebuild(); });
const respot = () => parts.forEach(q => spot(q.mesh, { top: q.top, port: q.port, stem: q.stem }));
sync.push(() => { preset.value = S.p.preset; document.body.classList.toggle('one', whole()); });   // a one-piece board: the left-hand buttons and boxes go away (index.html)

// the slider groups that only one mode uses; the rest (the case, its bottom, screws, seats, grills) serve both
const ONLY: Record<string, string> = { 'Your hand (mm)': 'kb', Keys: 'kb', 'Shape (degrees)': 'kb', 'Thumb cluster': 'kb', 'Key plate': 'kb', 'Wrist rest': 'kb', 'Hinged tenting base': 'kb', Enclosure: 'box' };
/** Set one number of the shape and redraw everything that shows it. The hinge's stand grooves are cut into the bottom plate: it takes 3 mm of plate */
const set = (k: keyof Params, v: number) => { if (lockable() && HAND.includes(k)) unlock(); if (k === 'cols' || k === 'rows' || k === 'thumbs') S.p.edits = [];   // the keys are counted anew: a hand move would land on another key
  (S.p[k] as number) = v; if (k === 'hinge' && v) S.p.floor = Math.max(S.p.floor, 3); sync.forEach(f => f()); rebuild(); };
// which step each group lives in (index.html's sections); the rest are the case's. Open on arrival: the one group a step is about
const STEP: Record<string, string> = { 'Your hand (mm)': 'hand', Keys: 'layout', 'Shape (degrees)': 'layout', 'Thumb cluster': 'layout' };
const OPEN = new Set(['Your hand (mm)', 'Keys', 'Case and bottom', 'Enclosure']);
const home = (s: string) => $('#sl-' + (STEP[s] ?? 'case'));
let group = '', feature: keyof Params | undefined, fold: HTMLElement = home('');
const folds: Record<string, HTMLDetailsElement> = {}, notes: (() => void)[] = [];
for (const s of SLIDERS) {
  if (typeof s === 'string') {                                       // a group: a fold, closed until wanted
    group = ONLY[s] ?? ''; feature = OPTIONAL[s]?.[0];
    fold = folds[s] = Object.assign(document.createElement('details'), { className: 'group', open: OPEN.has(s) });
    const head = Object.assign(document.createElement('summary'), { textContent: s }), note = document.createElement('small');
    head.append(note); fold.append(head); home(s).append(fold);
    const mine = folds[s];
    notes.push(() => { const all = [...mine.querySelectorAll('input')]; note.textContent = all.length && all.every(i => i.disabled) ? 'set by the layout' : ''; });
    if (feature) {                                                   // a feature added as a whole: '+ name' while it is off; on, its fold and a x to take it off again
      const [k, on] = OPTIONAL[s], add = button(`+ ${s}`, 'add', `Add a ${s.toLowerCase()}`), x = button('Remove', 'x', `Remove the ${s.toLowerCase()}`);
      add.onclick = () => { set(k, on); mine.open = true; }; x.onclick = e => { e.preventDefault(); set(k, 0); };
      head.append(x); home(s).append(add);
      if (group) add.dataset.only = group;
      sync.push(() => { mine.hidden = !S.p[k]; add.hidden = !!S.p[k]; });
    }
    if (group) fold.dataset.only = group;
    continue;
  }
  const [k, text, min, max, step] = s, own = feature;
  if (own === k && max === 1) continue;                              // a pure on / off: the fold's + and x are its switch
  // one control per kind of value: on / off is a switch, a small whole number a − n + count, a length or angle a slider with its number typed
  const flag = min === 0 && max === 1, count = !flag && step === 1 && max - min <= 10;
  const row = document.createElement(count ? 'div' : 'label'), input = document.createElement('input');   // a count is a div: a label would pass a click on its text to the − button
  let show: () => void;
  if (flag) {
    Object.assign(input, { type: 'checkbox' }); input.setAttribute('role', 'switch');
    input.onchange = () => set(k, input.checked ? 1 : 0);
    row.append(text, input);
    show = () => { input.checked = !!S.p[k]; };
  } else if (count) {
    Object.assign(input, { type: 'number', min, max, step }); input.setAttribute('aria-label', text);
    const box = Object.assign(document.createElement('span'), { className: 'count' }), less = button('−', '', `Fewer ${text.toLowerCase()}`), more = button('+', '', `More ${text.toLowerCase()}`);
    const by = (d: number) => { const v = Math.min(max, Math.max(min, Math.round(+input.value) + d)); input.value = String(v); if (v !== S.p[k]) set(k, v); };
    less.onclick = () => by(-1); more.onclick = () => by(1); input.onchange = () => by(0);
    box.append(less, input, more); row.append(text, box);
    show = () => { input.value = String(S.p[k]); less.disabled = more.disabled = input.disabled; };
  } else {
    const range = Object.assign(document.createElement('input'), { type: 'range', min, max, step });
    Object.assign(input, { type: 'number', min, max, step }); input.setAttribute('aria-label', `${text}, typed`);
    range.oninput = () => { input.value = range.value; set(k, +range.value); };
    input.onchange = () => { const v = Math.min(max, Math.max(min, +input.value || 0)); input.value = range.value = String(v); set(k, v); };
    row.append(text, input, range); row.classList.add('slide');
    show = () => { input.value = range.value = String(S.p[k]); range.disabled = input.disabled; };
  }
  row.classList.add('set');
  sync.push(() => { input.disabled = !!S.p.preset && !lockable() && HAND.includes(k) || k === 'tent' && !!S.p.hinge && !whole() || onPcb(S.p) && PCB_FIXED.includes(k); show(); row.hidden = !!own && !S.p[own]; });   // the hinged base sets the tent
  fold.append(row);
}
folds['Case and bottom'].querySelector('summary')!.after($('#screwBox'));
sync.push(...notes);                                                 // after the sliders: a fold whose every slider is off says so
// why some sliders are off: a board's keys sit where the board has them
sync.push(() => {
  const name = (k: string) => PRESETS[k]?.name.replace(' (flattened)', ''), on = name(S.p.preset), was = !S.p.preset && name(S.p.from);
  for (const el of document.querySelectorAll<HTMLElement>('.locked')) { el.hidden = !on && !was; el.querySelector('span')!.textContent = on ? lockable() ? `Keys follow the ${on}. Change any hand or key setting and the layout becomes your own, starting from the ${on}.` : `The ${on} is one piece, so its keys stay where it has them; the fitted layout is two halves.` : `Your own layout, started from the ${was}.`; }
  $<HTMLButtonElement>('#handOpen').disabled = !!S.p.preset && !lockable();
  $('#relock').hidden = !was; $('#relock').textContent = `Back to the ${was}`;
});
// a choice among a few: a row of buttons over the select, which stays the truth (hidden in index.html) so every onchange above still runs
sync.push(...(['#kind', '#shape', '#wired', '#sw', '#screw'].map(id => segment($<HTMLSelectElement>(id)))));
// every other select: its own soft chrome over it, the same way
sync.push(...(['#lid', '#preset', '#build', '#power', '#profile', '#fontPick', '#pose', '#dMode', '#dLight', '#dBackdrop'].map(id => dropdown($<HTMLSelectElement>(id)))));
segment($<HTMLSelectElement>('#format'))();

// the steps: the rail picks one, Back / Next walk them. An enclosure has no layout or hand
const rail = [...document.querySelectorAll<HTMLButtonElement>('#rail [data-go]')], shown = () => [...document.querySelectorAll<HTMLButtonElement>('#rail [data-go]')].filter(b => getComputedStyle(b).display !== 'none');
// an enclosure is shaped round what goes in it: its parts come first, then the case. A keyboard's case comes from its keys, its parts after
const railBtn = (k: string) => rail.find(b => b.dataset.go === k)!;
sync.push(() => { const box = S.p.mode === 'box'; if ((railBtn('parts').nextElementSibling === railBtn('case')) !== box) railBtn(box ? 'case' : 'export').before(railBtn('parts')); });
function go(step: string) {
  if (document.body.dataset.step !== step) $('aside').scrollTop = 0;          // a new step opens at its top; a sync on the same step leaves the scroll alone
  document.body.dataset.step = step;
  for (const b of rail) if (b.dataset.go === step) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current');
  const on = shown(), i = on.findIndex(b => b.dataset.go === step), next = on[i + 1];
  $<HTMLButtonElement>('#prev').disabled = i <= 0;
  Object.assign($<HTMLButtonElement>('#next'), { disabled: !next, textContent: next ? `Next: ${next.textContent}` : 'Next' });
}
for (const b of rail) b.onclick = () => go(b.dataset.go!);
const walk = (d: number) => { const on = shown(), i = on.findIndex(b => b.dataset.go === document.body.dataset.step); if (on[i + d]) go(on[i + d].dataset.go!); };
$('#prev').onclick = () => walk(-1); $('#next').onclick = () => walk(1);
sync.push(() => { const b = rail.find(b => b.dataset.go === document.body.dataset.step); go(b && getComputedStyle(b).display !== 'none' ? b.dataset.go! : 'make'); });
sync.forEach(f => f());
// the fit coupon (coupon.ts): print it first, and set Printer (fit) by how the peg goes into its holes
$('#coupon').onclick = () => ask({ coupon: S.p.tol });
onCoupon.push(m => save(stl(m, false), 'shellsmith_fit_coupon.stl'));
$('#reset').onclick = () => { S.p = { ...DEFAULTS }; sync.forEach(f => f()); rebuild(); };
// undo: the shape goes back in place; when the parts differ too the page reopens that link, which brings its shelf parts back (a STEP you dropped in is not in a link)
function back() {
  const was = undo();
  if (!was) return;
  const o = JSON.parse(was), now = JSON.parse(decodeURIComponent(location.hash.slice(1)));
  if (JSON.stringify(o.parts) !== JSON.stringify(now.parts)) { location.hash = encodeURIComponent(was); location.reload(); return; }
  S.p = fromLink(o); S.reframe = S.p.preset !== now.preset; sync.forEach(f => f()); rebuild();
}
$('#undo').onclick = back;
addEventListener('keydown', e => { if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key === 'z' && !(e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement && e.target.type !== 'range')) { e.preventDefault(); back(); } });

for (const b of document.querySelectorAll<HTMLButtonElement>('[data-stl]')) b.onclick = () => {
  if (!S.last) return;
  const which = b.dataset.stl as 'body' | 'bottom' | 'tentBase' | 'stand', left = 'left' in b.dataset, m = (left && S.last.left || S.last)[which];
  const name = `shellsmith_${which}${whole() || which === 'stand' ? '' : left ? '_left' : '_right'}`, asStep = $<HTMLSelectElement>('#format').value === 'step';
  if (m) save(asStep ? step(m, left, name) : stl(m, left), `${name}.${asStep ? 'step' : 'stl'}`);
};

// the wiring map: one row and one column wire per key, as a QMK info.json. With a KB2040 placed the pins are filled in; otherwise they are left for you
$('#wiring').onclick = () => { if (S.last) save(new TextEncoder().encode(JSON.stringify(qmkInfo(S.last.keys, S.p.pitch, parts.some(q => q.name.includes('KB2040')), whole()), null, 2)).buffer as ArrayBuffer, 'shellsmith_info.json'); };
$('#wiringZmk').onclick = () => { if (S.last) save(new TextEncoder().encode(zmkTransform(S.last.keys)).buffer as ArrayBuffer, 'shellsmith_transform.dtsi'); };
// everything for this design as one zip: both halves' cases and bottoms, the QMK wiring map, a ZMK shield for the wireless kits, and the link that reopens it
$('#all').onclick = () => {
  if (!S.last) return;
  const text = (s: string) => new TextEncoder().encode(s), lines = (id: string) => $<HTMLTextAreaElement>(id).value.split('\n'), L = S.last.left ?? S.last, kb = parts.some(q => q.name.includes('KB2040'));
  // each piece twice: the STL to print, and a STEP of it in step/ to keep working on in CAD
  const file = (name: string, m: Parameters<typeof stl>[0], left = false) => [{ name, data: new Uint8Array(stl(m, left)) }, { name: `step/${name.replace(/\.stl$/, '.step')}`, data: new Uint8Array(step(m, left, name.replace(/\.stl$/, ''))) }], one = whole();
  const extras = [{ name: 'hardware.txt', data: text(hardware() + '\n') }, { name: 'design_link.txt', data: text(location.href + '\n') }];
  if (S.p.mode === 'box') return save(zip([...file('case.stl', S.last.body), ...file(S.p.lid === 'slide' ? 'lid.stl' : 'bottom.stl', S.last.bottom), ...extras]).buffer as ArrayBuffer, 'enclosure.zip');
  save(zip([
    ...(one ? [file('case.stl', S.last.body), file('bottom.stl', S.last.bottom)] : [file('case_right.stl', S.last.body), file('case_left.stl', L.body, true), file('bottom_right.stl', S.last.bottom), file('bottom_left.stl', L.bottom, true)]).flat(),
    ...(S.last.tentBase ? [file(one ? 'tent_base.stl' : 'tent_base_right.stl', S.last.tentBase), ...(one ? [] : [file('tent_base_left.stl', L.tentBase ?? S.last.tentBase, true)]), file(one ? 'stand_and_pins.stl' : 'stand_and_pins_print_two.stl', S.last.stand!)].flat() : []),
    { name: 'wiring_qmk_info.json', data: text(JSON.stringify(qmkInfo(S.last.keys, S.p.pitch, kb, one), null, 2)) },
    ...(one ? [] : zmkShield(S.last.keys, [lines('#legends'), lines('#legendsLeft')], parts.some(q => q.name.includes('ItsyBitsy')) ? 'itsybitsy' : 'feather').map(f => ({ name: 'zmk/' + f.name, data: text(f.text) }))),   // ponytail: the ZMK shield is written for two halves; a one-piece one when someone asks
    ...extras,
  ]).buffer as ArrayBuffer, 'shellsmith.zip');
};

// a first visit with no design in its link opens on a board people know, not a blank fitted layout (no parts: they are fetched only when asked for)
if (location.hash.length < 2) choose('crkbd/rev1', false); else rebuild();
