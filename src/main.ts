// The page: sliders -> worker -> three. This file is the left-hand panel and the wiring; the pieces are state (what the page knows),
// build (the worker), view (the scene), parts, kits (power setups) and caps.
import * as THREE from 'three';
import { DEFAULTS, HAND, OPTIONAL, PCB_FIXED, SLIDERS, SWITCHES, THUMB_CTRL, applyHand, canAddThumbs, hasThumbs, nearest, onPcb, settle, type Mesh, type Params } from './geom';
import { PCBS } from './pcbs';
import { LIDS, SHAPES as OUTLINES } from './box';
import { SCREWS, buy } from './screws';
import { PRESETS } from './boards';
import { ask, onBuilt, onCoupon, rebuild, syncLink, undo } from './build';
import { dress } from './caps';
import { fillKits, hasSetup, reseat } from './kits';
import { TACT_NAMES, button as tactile, select, source } from './parts';
import { bom, check, csv, flat, mirror, threeMf, type Check } from './pack';
import { $, S, UNKEYED, fromLink, parts, saved, waiting, whole } from './state';
import { save, stl } from './stl';
import { step } from './step';
import { draw, showBuilt, themed } from './view';
import { button, dropdown, segment } from './ui';
import { measureHand } from './hand';
import './viewbar';
import './press';
import './keyedit';
import './shelf';
import { qmkInfo } from './wiring';
import { zip } from './zip';
import { zmkShield, zmkTransform } from './zmk';
import { stopAt, unlocked, willUnlock, type Limit } from './limits';

// how far each layout slider goes before the keys stop working (limits.ts), worked out off the main thread after every change
const LIM: Record<string, Limit | undefined> = {}, held: ((l?: Limit) => void)[] = [], clearWhys: (() => void)[] = [];
const limiter = new Worker(new URL('./limitsWorker.ts', import.meta.url), { type: 'module' });
let asked = 0, limDone = 0;
limiter.onmessage = (e: MessageEvent<{ n: number; lim: Record<string, Limit> }>) => { if (e.data.n !== asked) return; limDone = e.data.n; for (const k in LIM) delete LIM[k]; Object.assign(LIM, e.data.lim); held.forEach(f => f()); };

const sameMesh = (a?: Mesh, b?: Mesh) => !!a && !!b && a.pos.length === b.pos.length && a.idx.length === b.idx.length && a.pos.every((v, i) => v === b.pos[i]);
onBuilt.push(showBuilt, dress, draw, r => {
  document.body.classList.toggle('hinged', !!(r.hinge || r.left?.hinge));
  const twoStands = !whole() && !!r.stand && !!r.left?.stand && !sameMesh(r.stand, r.left.stand);
  $('#standLeft').hidden = !twoStands;
  $('#standRight').textContent = twoStands ? 'Stand + pins, right' : 'Stand + pins';
}, () => { $('#empty').hidden = S.p.mode !== 'box' || parts.length > 0; });

const BOX_SCREWS = 4;
const sync: (() => void)[] = [() => { Object.assign(S.p, settle(S.p)); if (lockable()) Object.assign(S.p, counts(fromLink({ ...S.p, ...counts(nearest({ ...S.p, addThumbs: 0 })) }))); }];   // first: PCB-fixed values and the board's own key counts (never addThumbs) are set before anything shows them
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
  el.onchange = async () => {
    // a keyboard and an enclosure are different projects: switching with parts in starts a new one, after asking (and offering the zip)
    if (key === 'mode' && parts.length) {
      const to = el.value, choice = await fresh(to as 'kb' | 'box');
      if (choice === 'keep') { el.value = S.p.mode; sync.forEach(f => f()); return; }
      if (choice === 'save') { el.value = S.p.mode; await downloadAll(); el.value = to; }
      select();
      for (const q of [...parts]) q.drop();
    }
    (S.p[key] as string) = el.value;
    if (key === 'mode') {
      refit = false; S.p.lift = 0;
      S.reframe = true;
      // each its own number of screws: 7 hold a keyboard's long walls, 4 a box's corners. Swapped only while it is the other's default
      const [now, was] = S.p.mode === 'box' ? [BOX_SCREWS, DEFAULTS.screws] : [DEFAULTS.screws, BOX_SCREWS];
      if (S.p.screws === was) S.p.screws = now;
    }   // a keyboard's parts sat round its keys (some under the plate, below an enclosure's floor): laid out again in a row
    if (key === 'wired') refitLift();
    sync.forEach(f => f());
    if (key === 'wired' && hasSetup()) reseat(); else rebuild();                  // the controller and jack move onto (or off) the PCB; reseat() rebuilds while waiting holds undo/refit
  };
  sync.push(() => { el.value = S.p[key]; });
}
sync.push(() => document.body.classList.toggle('box', S.p.mode === 'box'));
fillKits();
// a board whose PCB file matched can be built on it (pcbs.ts)
sync.push(() => { $('#wiredBox').hidden = !PCBS[S.p.preset]; });
// what to buy for the bottom plate: said where the size is picked, and written into the zip
// each half's own: the left has its own screws when its keys or parts differ; one length, the shortest either takes
const plate = () => { const hs = !S.last ? [] : whole() ? [S.last] : [S.last, S.last.left ?? S.last], n = hs.reduce((s, h) => s + h.screws.length, 0), reach = Math.min(...hs.filter(h => h.screws.length && h.reach).map(h => h.reach!));
  return n && reach < Infinity ? `${n} × ${buy(SCREWS[S.p.screw], reach, !!S.p.insert)}` : ''; };
// the boards' own screws, down through each mounting hole into its standoff: per size, the longest stock length the shortest standoff takes
const boards = () => (['m2', 'm25', 'm3'] as const).flatMap(size => {
  const ss = (S.last?.standoffs ?? []).filter(s => s.size === size);
  return ss.length ? [`${ss.length} × ${SCREWS[size].name} × ${[3, 4, 5, 6, 8, 10, 12].filter(l => l <= Math.min(...ss.map(s => s.reach))).pop()} mm pan head screws, down through the boards' mounting holes into their standoffs`] : [];
});
const hardware = () => [plate(), ...boards()].filter(Boolean).join('\n') || 'No screws.';
onBuilt.push(() => { $('#screwNote').textContent = hardware(); });                         // what the build found room for

// case style: Plain (soft = 0) or Classic / Organic / Poly (soft = 2..12). Each style keeps its own Flow: Organic starts at 8 (a full lip and wide swept sides), Classic and Poly at 2 (the least plastic). A new keyboard starts Organic when tented or bowled; an open design keeps its style
let styleLocked = location.hash.length >= 2, flows: Record<Params['finish'], number> = { organic: 8, classic: 2, poly: 2 };
if (S.p.soft > 0) flows[S.p.finish] = S.p.soft;
const caseStyle = $<HTMLSelectElement>('#caseStyle'), flowRow = $('#flowRow'), flowNum = $<HTMLInputElement>('#flowNum'), flowRange = $<HTMLInputElement>('#flowRange');
const wantsSoft = (p: Params) => p.mode !== 'box' && (p.tent !== 0 || p.bowl !== 0 || p.dish !== 0);
const applyStyleDefault = () => {
  if (styleLocked || parts.length || S.p.mode === 'box') return;
  if (wantsSoft(S.p)) {
    S.p.finish = 'organic'; S.p.soft = flows.organic;
  } else S.p.soft = 0;
};
caseStyle.onchange = () => {
  styleLocked = true;
  const v = caseStyle.value;
  if (v === 'plain') S.p.soft = 0;
  else { S.p.finish = v as Params['finish']; S.p.soft = flows[S.p.finish]; }
  sync.forEach(f => f());
  if (hasSetup()) reseat(); else rebuild();
};
const setFlow = (v: number) => {
  styleLocked = true;
  const clamped = Math.min(12, Math.max(2, Math.round(v) || 2));
  flowNum.value = flowRange.value = String(clamped);
  if (clamped !== S.p.soft) { S.p.soft = clamped; sync.forEach(f => f()); rebuild(); }
};
flowRange.oninput = () => setFlow(+flowRange.value);
flowNum.onchange = () => setFlow(+flowNum.value);
sync.push(() => {
  const on = S.p.soft > 0;
  if (on) flows[S.p.finish] = S.p.soft;
  caseStyle.value = on ? S.p.finish : 'plain';
  flowRow.hidden = !on;
  flowNum.value = flowRange.value = String(on ? S.p.soft : flows[S.p.finish]);
});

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
  // a board comes up as built: flat on the desk unless its body says otherwise, its thumb cluster where the board has it. A shape keeps a fitted layout's measured thumb (with its nudge zeroed); leaving a board gets the default thumb placing back
  const keep = !!shape && !S.p.preset && S.p.thumb.length === 3;
  const mine = keep ? { tent: DEFAULTS.tent, tilt: DEFAULTS.tilt, thumbX: 0, thumbY: 0, thumbRot: 0 }
    : (({ tent, tilt, thumbX, thumbY, thumbRot, thumb }) => ({ tent, tilt, thumbX, thumbY, thumbRot, thumb }))(DEFAULTS);
  // what the last board's body set (the typedeck's wrist rest, hinge and floor) goes back to the default first: it was that board's, not yours
  Object.assign(S.p, Object.fromEntries(Object.keys(BODY[S.p.preset] ?? {}).map(k => [k, DEFAULTS[k as keyof Params]])));
  Object.assign(S.p, v && !shape ? { bowl: 0, dish: 0, tent: 0, tilt: 0, thumb: [], thumbX: 0, thumbY: 0, thumbRot: 0, thumbFan: DEFAULTS.thumbFan, thumbDrop: 0, thumbTilt: 0, thumbRoll: 0, thumbRows: DEFAULTS.thumbRows, addThumbs: 0, inner: 0, ...BODY[v] } : mine, shape, { preset: shape ? '' : v, from: '', ...UNKEYED, ...(shape ? { addThumbs: 0, thumbRows: DEFAULTS.thumbRows, inner: 0 } : {}) });   // keys moved or removed by hand belong to the old keys
  delete S.p.goneL;
  applyStyleDefault();
  clearHand();
  clearWhys.forEach(f => f());
  refitLift();
  S.reframe = true;
  sync.forEach(f => f());
  if (seat && hasSetup()) reseat(); else rebuild();   // the power parts already in move to the new board's seats; none come in before the Parts step
}
preset.onchange = () => { if (!preset.value && lockable()) { unlock(); sync.forEach(f => f()); if (hasSetup()) reseat(); else rebuild(); } else choose(preset.value); };   // fitting a board to the hand keeps its body: flat stays flat
// the hand measured on the screen: a board sets its own keys, so measuring switches to the fitted layout first
// a split board's keys are locked to it until a hand or key setting is touched: then the layout becomes the person's own, started from the
// fitted layout nearest the board (geom.ts nearest). A one-piece board stays locked: the fitted layout is two hands
const lockable = () => !!S.p.preset && !PRESETS[S.p.preset].one;
const counts = ({ cols, rows, thumbs }: Partial<Params>) => ({ cols, rows, thumbs });
function unlock() {
  S.p = unlocked(S.p);
  clearHand();
  refitLift();
}
$('#relock').onclick = () => choose(S.p.from);
let refused: number[] | undefined;   // the thumb mark the design could not take: the measure reopens with it, so it can be moved
const clearHand = () => { $('#handNote').hidden = true; refused = undefined; };
$('#handOpen').onclick = () => measureHand(S.p.thumb.length ? S.p : { ...S.p, thumb: refused ?? [] }, (f, thumb) => {
  if (lockable()) unlock();
  Object.assign(S.p, applyHand(S.p, f, thumb, fromLink));
  sync.forEach(g => g()); rebuild();
  const lost = !!thumb && !S.p.thumb.length; $('#handNote').hidden = !lost;
  refused = lost ? [thumb.at[0], thumb.at[1], thumb.turn] : undefined;   // the thumb mark was out of range: the fingers applied, the thumb did not
});
$('#thumbForget').onclick = () => { const { thumb, thumbX, thumbY, thumbRot } = DEFAULTS; Object.assign(S.p, { thumb, thumbX, thumbY, thumbRot }); sync.forEach(f => f()); rebuild(); };
sync.push(() => { preset.value = S.p.preset; document.body.classList.toggle('one', whole()); });   // a one-piece board: the left-hand buttons and boxes go away (index.html)

// held case height (lift): keeps the plate off the floor while parts move; changing the board's own tilt/bowl/plate/preset refits it
const REFIT = new Set<keyof Params>(['tent', 'tilt', 'bowl', 'dish', 'plate', 'hinge']);
const liftHold = $<HTMLInputElement>('#liftHold'), liftNote = $('#liftNote'), liftFit = $<HTMLButtonElement>('#liftFit');
const roundUp = (v: number) => Math.ceil(v * 100) / 100;
const needOf = (r = S.last) => {
  if (!r || r.need === undefined) return undefined;
  return r.left?.need !== undefined && r.left.need > r.need ? { need: r.left.need, by: r.left.needBy } : { need: r.need, by: r.needBy };
};
let refit = false;
function refitLift() { if (S.p.lift > 0 || refit) { refit = true; S.p.lift = 0; } }
function showLift() {
  const held = S.p.mode !== 'box' && (S.p.lift > 0 || refit), n = needOf();
  liftHold.checked = held;
  liftHold.disabled = !n;
  const settling = refit || waiting.size > 0;   // do not flash a height note while parts are still coming in or refit is waiting on them
  const low = !settling && S.p.mode !== 'box' && S.p.lift > 0 && !!n && S.p.lift < n.need - 0.02;
  const high = !settling && S.p.mode !== 'box' && S.p.lift > 0 && !!n && S.p.lift > n.need + 0.05;
  liftNote.textContent = low ? `The case is ${Math.max(0.1, +(n!.need - S.p.lift).toFixed(1))} mm taller than the height you kept, to make room for ${n!.by || 'the parts'}.` : '';
  liftNote.hidden = !low;
  liftFit.hidden = !low && !high;
}
liftHold.onchange = () => {
  refit = false;
  if (liftHold.checked) { const cur = Math.max(S.last?.plate?.[14] ?? 0, S.last?.left?.plate?.[14] ?? 0); S.p.lift = cur > 0 ? roundUp(cur) : 0; }
  else S.p.lift = 0;
  sync.forEach(f => f()); rebuild();
};
liftFit.onclick = () => {
  const n = needOf();
  if (!n) return;
  refit = false; S.p.lift = roundUp(n.need);
  sync.forEach(f => f()); rebuild();
};
sync.push(showLift);
onBuilt.push(r => {
  if (refit && !waiting.size && !document.body.classList.contains('building')) {
    refit = false;
    const n = needOf(r);
    if (n && S.p.mode !== 'box') { S.p.lift = roundUp(n.need); syncLink(); }
  }
  showLift();
});

// the slider groups that only one mode uses; the rest (the case, its bottom, screws, seats, grills) serve both
const ONLY: Record<string, string> = { 'Your hand (mm)': 'kb', Keys: 'kb', 'Shape (degrees)': 'kb', 'Thumb cluster': 'kb', 'Key plate': 'kb', 'Wrist rest': 'kb', 'Hinged tenting base': 'kb', Enclosure: 'box' };
/** Set one number of the shape and redraw everything that shows it. The hinge's stand grooves are cut into the bottom plate: it takes 3 mm of plate */
const COUNTS = new Set<keyof Params>(['cols', 'rows', 'inner', 'thumbs', 'addThumbs', 'thumbRows']);
const set = (k: keyof Params, v: number) => { styleLocked = true; if (willUnlock(S.p, k)) unlock(); if (COUNTS.has(k)) { Object.assign(S.p, UNKEYED); delete S.p.goneL; }   // the keys are counted anew: a hand move or removal would land on another key
  (S.p[k] as number) = v; if (k === 'hinge' && v) S.p.floor = Math.max(S.p.floor, 3); if (REFIT.has(k)) refitLift(); sync.forEach(f => f()); rebuild(); };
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
  } else {
    // past its limit it stops, and says why; when the background limits worker is catching up, stopAt() checks the layout directly
    const why = Object.assign(document.createElement('small'), { className: 'why' });
    let whyAt: [number, string, number] | undefined;
    const showWhy = (c: number, w?: string, dir = 1) => { whyAt = w ? [c, w, dir] : undefined; why.textContent = w ? `Stops at ${c}: ${w}.` : ''; };
    clearWhys.push(() => showWhy(0));
    const hold = (v: number) => {
      const l = limDone === asked ? LIM[k] : undefined;
      if (l) { const c = Math.min(l.hi, Math.max(l.lo, v)); showWhy(c, c === v ? undefined : c < v ? l.high : l.low, c < v ? 1 : -1); return c; }
      const [c, w] = stopAt(S.p, k, v);
      showWhy(c, w, v > c ? 1 : -1);
      return c;
    };
    const checkWhy = () => {
      if (!whyAt) return;
      const l = LIM[k], [c, w, dir] = whyAt;
      const still = S.p[k] === c && (l ? c === l.hi && l.high === w || c === l.lo && l.low === w
        : willUnlock(S.p, k) && (() => { const [sc, sw] = stopAt(S.p, k, +(c + dir * step).toFixed(4)); return sc === c && sw === w; })());
      if (!still) showWhy(0);
    };
    if (count) {
      Object.assign(input, { type: 'number', min, max, step }); input.setAttribute('aria-label', text);
      const box = Object.assign(document.createElement('span'), { className: 'count' }), less = button('−', '', `Fewer ${text.toLowerCase()}`), more = button('+', '', `More ${text.toLowerCase()}`);
      held.push(checkWhy);
      const top = () => k === 'inner' ? S.p.rows : max;
      const by = (d: number) => { const v = hold(Math.min(top(), Math.max(min, Math.round(+input.value) + d))); input.value = String(v); if (v !== S.p[k]) set(k, v); };
      less.onclick = () => by(-1); more.onclick = () => by(1); input.onchange = () => by(0);
      box.append(less, input, more); row.append(text, box, why);
      show = () => { input.max = String(top()); input.value = String(S.p[k]); less.disabled = input.disabled; more.disabled = input.disabled || k === 'inner' && S.p.inner >= S.p.rows; if (input.disabled || whyAt && S.p[k] !== whyAt[0]) showWhy(0); };
    } else {
      const range = Object.assign(document.createElement('input'), { type: 'range', min, max, step });
      Object.assign(input, { type: 'number', min, max, step }); input.setAttribute('aria-label', `${text}, typed`);
      const go = (v: number) => { v = hold(v); input.value = range.value = String(v); if (v !== S.p[k]) set(k, v); };
      range.oninput = () => go(+range.value);
      input.onchange = () => go(Math.min(max, Math.max(min, +input.value || 0)));
      held.push(() => {
        const l = LIM[k], at = (v: number) => `${(v - min) / (max - min) * 100}%`;
        range.style.setProperty('--lo', at(l?.lo ?? min)); range.style.setProperty('--hi', at(l?.hi ?? max));
        checkWhy();
      });
      row.append(text, input, range, why); row.classList.add('slide');
      show = () => { input.value = range.value = String(S.p[k]); range.disabled = input.disabled; if (input.disabled || whyAt && S.p[k] !== whyAt[0]) showWhy(0); };
    }
  }
  row.classList.add('set');
  sync.push(() => {
    const add = canAddThumbs(S.p);
    input.disabled = !!S.p.preset && !lockable() && HAND.includes(k) || k === 'tent' && !!S.p.hinge && !whole() || onPcb(S.p) && PCB_FIXED.includes(k) || !hasThumbs(S.p) && THUMB_CTRL.includes(k); show();
    row.hidden = !!own && !S.p[own] || (k === 'addThumbs' ? !add : k === 'thumbs' ? add : false);
  });   // the hinged base sets the tent
  fold.append(row);
}
folds['Case and bottom'].querySelector('summary')!.after($('#screwBox'));
folds['Shape (degrees)'].append(Object.assign(document.createElement('p'), { textContent: 'Below 0 arches the keys up.' }));
sync.push(...notes);
sync.push(() => { if (S.p.mode !== 'box') limiter.postMessage({ n: ++asked, p: S.p }); });                                                 // after the sliders: a fold whose every slider is off says so
// why some sliders are off: a board's keys sit where the board has them
sync.push(() => {
  const name = (k: string) => PRESETS[k]?.name.replace(' (flattened)', ''), on = name(S.p.preset), was = !S.p.preset && name(S.p.from);
  for (const el of document.querySelectorAll<HTMLElement>('.locked')) { el.hidden = !on && !was; el.querySelector('span')!.textContent = on ? lockable() ? `Keys follow the ${on}. Change any hand or key setting and the layout becomes your own, starting from the ${on}.` : `The ${on} is one piece, so its keys stay where it has them; the fitted layout is two halves.` : `Your own layout, started from the ${was}.`; }
  $<HTMLButtonElement>('#handOpen').disabled = !!S.p.preset && !lockable();
  thumbNote();
  $('#relock').hidden = !was; $('#relock').textContent = `Back to the ${was}`;
});
const thumbNote = () => { $('#thumbNote').hidden = S.p.thumb.length !== 3 || !!S.p.preset || !S.p.thumbs || !!S.last && ![S.last, S.last.left ?? S.last].some(h => h.keys.some(k => k.thumb)); };   // either half's thumbs
onBuilt.push(thumbNote);
// a choice among a few: a row of buttons over the select, which stays the truth (hidden in index.html) so every onchange above still runs
sync.push(...(['#kind', '#shape', '#wired', '#sw', '#screw', '#caseStyle'].map(id => segment($<HTMLSelectElement>(id)))));
caseStyle.nextElementSibling?.addEventListener('click', () => { styleLocked = true; });
// every other select: its own soft chrome over it, the same way
// a tactile button straight in, the sizes the assortment kits carry: one per pick, standing up through the top like any knob
const tact = $<HTMLSelectElement>('#tact');
tact.replaceChildren(new Option('Add a tactile button…'), ...TACT_NAMES.map(n => new Option(n.replace('Tactile switch ', ''), n)));
tact.onchange = () => { const n = tact.value; tact.selectedIndex = 0; if (TACT_NAMES.includes(n)) tactile(n); };
sync.push(...(['#lid', '#preset', '#build', '#tact', '#power', '#profile', '#fontPick', '#dMode', '#dLight', '#dBackdrop'].map(id => dropdown($<HTMLSelectElement>(id)))));
onBuilt.push(dropdown($<HTMLSelectElement>('#pose')));                          // its tent steps, and whether there are any, come with each build
segment($<HTMLSelectElement>('#format'))();

// the steps: the rail picks one, Back / Next walk them. An enclosure has no layout or hand
const rail = [...document.querySelectorAll<HTMLButtonElement>('#rail [data-go]')], shown = () => [...document.querySelectorAll<HTMLButtonElement>('#rail [data-go]')].filter(b => getComputedStyle(b).display !== 'none');
// an enclosure is shaped round what goes in it: its parts come first, then the case. A keyboard's case comes from its keys, its parts after
const railBtn = (k: string) => rail.find(b => b.dataset.go === k)!;
sync.push(() => { const box = S.p.mode === 'box'; if ((railBtn('parts').nextElementSibling === railBtn('case')) !== box) railBtn(box ? 'case' : 'export').before(railBtn('parts')); });
let offered = false;
function go(step: string) {
  if (document.body.dataset.step !== step) $('aside').scrollTop = 0;          // a new step opens at its top; a sync on the same step leaves the scroll alone
  document.body.dataset.step = step;
  // a keyboard's parts come in at the Parts step, not before: the board's usual power setup, once, so taking it out sticks
  if (step === 'parts' && S.p.mode !== 'box' && !parts.length && !saved.length && !offered) { offered = true; reseat(); }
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
$('#reset').onclick = () => { const { soft, finish } = S.p; clearHand(); clearWhys.forEach(f => f()); refit = false; S.p = { ...DEFAULTS, mode: S.p.mode, soft, finish }; S.reframe = true; sync.forEach(f => f()); rebuild(); };   // the settings start over; what you are making (and its parts and case style) stays: switching that is Make's, with its own ask
// undo: the shape goes back in place; when the parts differ too the page reopens that link, which brings its shelf parts back (a STEP you dropped in is not in a link)
function back() {
  const was = undo();
  if (!was) return;
  clearHand();
  clearWhys.forEach(f => f());
  refit = false;
  styleLocked = true;
  const o = JSON.parse(was), now = JSON.parse(decodeURIComponent(location.hash.slice(1)));
  if (JSON.stringify(o.parts) !== JSON.stringify(now.parts)) { location.hash = encodeURIComponent(was); location.reload(); return; }
  S.p = fromLink(o); S.reframe = S.p.preset !== now.preset; sync.forEach(f => f()); rebuild();
}
$('#undo').onclick = back;
addEventListener('keydown', e => { if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key === 'z' && !(e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement && e.target.type !== 'range')) { e.preventDefault(); back(); } });

for (const b of document.querySelectorAll<HTMLButtonElement>('[data-stl]')) b.onclick = () => {
  if (!S.last) return;
  const which = b.dataset.stl as 'body' | 'bottom' | 'tentBase' | 'stand', left = 'left' in b.dataset, m = (left && S.last.left || S.last)[which];
  const flip = left && which !== 'stand', twoStands = which === 'stand' && !$('#standLeft').hidden;
  const name = `shellsmith_${which}${whole() || which === 'stand' && !twoStands ? '' : left ? '_left' : '_right'}`, asStep = $<HTMLSelectElement>('#format').value === 'step';
  if (!m) return;
  try { save(asStep ? step(m, flip, name) : stl(m, flip), `${name}.${asStep ? 'step' : 'stl'}`); }
  catch (err) { $('#warn').textContent = `Could not export ${name}.${asStep ? 'step' : 'stl'} (${err})${asStep ? '; use STL' : ''}.`; }
};

// the wiring map: one row and one column wire per key, as a QMK info.json. With a KB2040 placed the pins are filled in; otherwise they are left for you
$('#wiring').onclick = () => { if (S.last) save(new TextEncoder().encode(JSON.stringify(qmkInfo(S.last.keys, S.p.pitch, parts.some(q => q.name.includes('KB2040')), whole(), S.last.left?.keys), null, 2)).buffer as ArrayBuffer, 'shellsmith_info.json'); };
$('#wiringZmk').onclick = () => { if (S.last) save(new TextEncoder().encode(zmkTransform(S.last.keys, S.last.left?.keys)).buffer as ArrayBuffer, 'shellsmith_transform.dtsi'); };
// every printed piece of this design, named for the download: both halves' cases and bottoms (the left mirrored), the tenting base and stand
function pieces(): { name: string; mesh: Mesh; left?: boolean }[] {
  if (!S.last) return [];
  const L = S.last.left ?? S.last, one = whole(), twoStands = !one && !!S.last.stand && !!L.stand && !sameMesh(S.last.stand, L.stand);
  if (S.p.mode === 'box') return [{ name: 'case', mesh: S.last.body }, { name: S.p.lid === 'slide' ? 'lid' : 'bottom', mesh: S.last.bottom }, ...(S.last.caps ? [{ name: 'button_caps', mesh: flat(S.last.caps) }] : [])];
  return [
    ...(one ? [{ name: 'case', mesh: S.last.body }, { name: 'bottom', mesh: S.last.bottom }] : [{ name: 'case_right', mesh: S.last.body }, { name: 'case_left', mesh: L.body, left: true }, { name: 'bottom_right', mesh: S.last.bottom }, { name: 'bottom_left', mesh: L.bottom, left: true }]),
    ...(S.last.tentBase || !one && L.tentBase ? [
      ...(S.last.tentBase ? [{ name: one ? 'tent_base' : 'tent_base_right', mesh: S.last.tentBase }] : []),
      ...(!one && (L.tentBase ?? S.last.tentBase) ? [{ name: 'tent_base_left', mesh: (L.tentBase ?? S.last.tentBase)!, left: true }] : []),
      ...(twoStands ? [{ name: 'stand_and_pins_right', mesh: S.last.stand! }, { name: 'stand_and_pins_left', mesh: L.stand! }] : [{ name: one ? 'stand_and_pins' : 'stand_and_pins_print_two', mesh: (S.last.stand ?? L.stand)! }]),
    ] : []),
  ];
}
// each piece's STL read back and checked (pack.ts), shown in the export step: only while it is open, a keyboard's case is 50k faces
const checksEl = $('#checks'), exporting = () => document.body.dataset.step === 'export';
let checked: Check[] = [];
function inspect() {
  checked = pieces().map(p => check(`${p.name}.stl`, stl(p.mesh, !!p.left)));
  checksEl.replaceChildren(...checked.map(c => {
    const li = Object.assign(document.createElement('li'), { className: c.ok ? '' : 'bad' });
    li.append(`${c.name}: ${c.ok ? 'closed and facing out' : c.issues.join('; ')}`, Object.assign(document.createElement('small'), { textContent: `${c.size.join(' × ')} mm, ${c.tris.toLocaleString()} faces, ${(c.volume / 1000).toFixed(1)} cm³` }));
    return li;
  }));
}
// the bill of materials: the parts as placed, counted, with where each comes from; the screws
async function billed() { return bom(await Promise.all(parts.map(async q => ({ name: q.name, ...await source(q.src) }))), hardware()); }
async function showBom() {
  const rows = await billed();
  $('#bom tbody').replaceChildren(...rows.map(l => {
    const tr = document.createElement('tr'), part = l.link ? Object.assign(document.createElement('a'), { href: l.link, target: '_blank', rel: 'noopener', textContent: l.part }) : l.part;
    for (const c of [String(l.qty), part, l.source]) { const td = document.createElement('td'); td.append(c); tr.append(td); }
    return tr;
  }));
}
const report = () => { if (!exporting()) return; inspect(); if (S.p.mode === 'box') showBom(); };
onBuilt.push(report);
new MutationObserver(report).observe(document.body, { attributes: true, attributeFilter: ['data-step'] });
const text = (s: string) => new TextEncoder().encode(s);
$('#bomCsv').onclick = async () => save(text(csv(await billed())).buffer as ArrayBuffer, 'bill_of_materials.csv');
// the whole thing put together, case, bottom and every part where it sits, in their colours: a GLB for a renderer
async function assembly() {
  const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js');
  const g = new THREE.Group(), mesh = (m: Mesh, color: number, name: string) => Object.assign(new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(m.pos, 3)).setIndex(new THREE.BufferAttribute(m.idx, 1)), new THREE.MeshStandardMaterial({ color, roughness: 0.6 })), { name });
  for (const p of pieces()) { const m = mesh(p.name === 'button_caps' ? S.last!.caps! : p.mesh, p.name === 'case' ? themed('--case') : p.name === 'button_caps' ? themed('--accent-deep') : themed('--bottom'), p.name); m.geometry.computeVertexNormals(); g.add(m); }
  for (const q of parts) { q.mesh.updateMatrix(); const m = new THREE.Mesh(q.mesh.geometry, q.mesh.material); m.name = q.name; m.applyMatrix4(q.mesh.matrix); g.add(m); }
  g.rotation.x = -Math.PI / 2;                                                     // glTF is y-up; the design is z-up
  return await new GLTFExporter().parseAsync(g, { binary: true }) as ArrayBuffer;
}
$('#glb').onclick = async () => save(await assembly(), 'assembly.glb');
// everything for this design as one zip, what the switches keep: STL, a 3MF of every piece, STEP; an enclosure's GLB and bill of materials;
// a keyboard's QMK wiring map and ZMK shield; the checks; the link that reopens it
async function downloadAll() {
  if (!S.last) return;
  const want = (k: string) => document.querySelector<HTMLInputElement>(`[data-pack="${k}"]`)!.checked, ps = pieces(), one = whole(), box = S.p.mode === 'box';
  const lines = (id: string) => $<HTMLTextAreaElement>(id).value.split('\n'), kb = parts.some(q => q.name.includes('KB2040'));
  inspect();
  const stepErrs: string[] = [];
  const stepFiles = want('step') ? ps.flatMap(p => {
    try { return [{ name: `step/${p.name}.step`, data: new Uint8Array(step(p.mesh, !!p.left, p.name)) }]; }
    catch (err) { stepErrs.push(`BAD  step/${p.name}.step  ${err}`); return []; }
  }) : [];
  if (stepErrs.length) $('#warn').textContent = `${stepErrs.join('; ')}; the STL and 3MF files are in the zip.`;
  const report = [...checked.map(c => `${c.ok ? 'ok  ' : 'BAD '} ${c.name}  ${c.size.join(' x ')} mm  ${c.tris} faces  ${c.volume} mm3${c.issues.length ? '\n     ' + c.issues.join('\n     ') : ''}`), ...stepErrs].join('\n');
  const rows = box && want('bom') ? await billed() : [], note = $('#powerNote').textContent?.trim();
  const readme = [`# ${box ? 'Enclosure' : 'Keyboard case'} from shellsmith`, '', `Open it again: ${location.href}`, '',
    ...(note && box ? ['## How it goes together', '', note, ''] : []),
    ...(rows.length ? ['## Bill of materials', '', '| Qty | Part | From |', '| ---: | --- | --- |', ...rows.map(l => `| ${l.qty} | ${l.link ? `[${l.part}](${l.link})` : l.part} | ${l.source} |`), ''] : []),
    '## Hardware', '', hardware(), '', '## Checked', '', 'Every STL read back: closed (each edge on two faces), facing out, no empty faces, fits a 256 mm bed.', '', '```', report, '```', ''].join('\n');
  const files = [
    ...(want('stl') ? ps.map(p => ({ name: `${p.name}.stl`, data: new Uint8Array(stl(p.mesh, !!p.left)) })) : []),
    ...(want('3mf') ? [{ name: `${box ? 'enclosure' : 'shellsmith'}.3mf`, data: threeMf(ps.map(p => ({ name: p.name, mesh: p.left ? mirror(p.mesh) : p.mesh }))) }] : []),
    ...stepFiles,
    ...(box && want('glb') ? [{ name: 'assembly.glb', data: new Uint8Array(await assembly()) }] : []),
    ...(rows.length ? [{ name: 'bill_of_materials.csv', data: text(csv(rows)) }] : []),
    ...(box ? [] : [{ name: 'wiring_qmk_info.json', data: text(JSON.stringify(qmkInfo(S.last.keys, S.p.pitch, kb, one, S.last.left?.keys), null, 2)) },
      ...(one ? [] : zmkShield(S.last.keys, [lines('#legends'), lines('#legendsLeft')], parts.some(q => q.name.includes('ItsyBitsy')) ? 'itsybitsy' : 'feather', S.last.left?.keys).map(f => ({ name: 'zmk/' + f.name, data: text(f.text) })))]),   // ponytail: the ZMK shield is written for two halves; a one-piece one when someone asks
    { name: 'README.md', data: text(readme) }, { name: 'checks.txt', data: text(report + '\n') }, { name: 'hardware.txt', data: text(hardware() + '\n') }, { name: 'design_link.txt', data: text(location.href + '\n') },
  ];
  save(zip(files).buffer as ArrayBuffer, box ? 'enclosure.zip' : 'shellsmith.zip');
}
$('#all').onclick = downloadAll;
// switching between a keyboard and an enclosure with parts in: keep working, download this one first, or start the new one
const freshDlg = $<HTMLDialogElement>('#freshDlg');
function fresh(to: 'kb' | 'box'): Promise<'keep' | 'save' | 'go'> {
  $('#freshTitle').textContent = `Start a new ${to === 'box' ? 'enclosure' : 'keyboard'}?`;
  $('#freshText').textContent = `${parts.length === 1 ? 'The part' : `The ${parts.length} parts`} in this ${S.p.mode === 'box' ? 'enclosure' : 'keyboard'} ${parts.length === 1 ? 'comes' : 'come'} out. Download it first to keep it: the zip has its link, which opens it again.`;
  freshDlg.returnValue = ''; freshDlg.showModal();
  return new Promise(done => { freshDlg.onclose = () => done((freshDlg.returnValue || 'keep') as 'keep' | 'save' | 'go'); });
}
for (const [id, v] of [['#freshKeep', 'keep'], ['#freshSave', 'save'], ['#freshGo', 'go']]) $(id).onclick = () => freshDlg.close(v);

// a first visit starts at the first step (Make), with a board people know on screen rather than the bare fitted layout (no parts: they are fetched only when asked for)
if (location.hash.length < 2) choose('crkbd/rev1', false); else rebuild();
