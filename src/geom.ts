// The whole case, as a pure function of (params, parts). No DOM, no three: runs in the worker and in `node test.ts`.
// Frames: the PLATE frame has the plate's top face on z = 0 and the keys on it; `plate` (column-major 4x4) carries it to the
// WORLD frame, where the desk is z = 0. Parts are placed in the plate frame, so they ride with the plate when it tents.
import type { CrossSection, Manifold, ManifoldToplevel } from 'manifold-3d';
import { PRESETS } from './boards.ts';
import { CLIP, clip, clipSpots } from './clips.ts';
import { seat } from './seats.ts';
import { SCREWS, into, screw, screwSpots, spread, throughPcb, within } from './screws.ts';
import { rest } from './rest.ts';
import { hinge } from './hinge.ts';
import { PCBS } from './pcbs.ts';
import { BIG, CLEAR, faceUp, openings, piecesOf } from './openings.ts';
import { bounds, GAP, PILLAR } from './mount.ts';
import { kept, mark, release } from './gc.ts';

/** hole: the plate's cutout. lip: the plate thickness its clips catch under. below: how deep it reaches under the plate's top, pins and all.
 *  cap: a stand-in cap's height. top: the cap's top over the plate's top. keycap: a 1u cap's footprint. pcb: its PCB's top under the plate's top.
 *  travel: how far a key goes down, for the press on the model only (press.ts). ponytail: from memory of the makers' sheets, not checked against them.
 *  KS-33 and MX hole / lip / below are velvet_fold's (params.KEYSWS); the MX hole and lip are unproven until its seat coupon is printed. MX top
 *  measured on sophie_kb with ScottoCaps, KS-33 estimated. MX pcb (5.0) and every Choc number but its cap are off the vendored
 *  keyswitch-kicad-library STEPs (cad-lab references/): flange at 2.25 over the PCB, 13.8 body, clips under 1.2, pins 2.95 under the PCB,
 *  stem 5.93 over the plate. Choc caps (17.5 x 16.5, MBK-style) are a different stem from MX: a Choc cap's top is estimated. */
type Switch = { label: string; hole: number; lip: number; below: number; cap: number; top: number; keycap: [number, number]; travel: number; pcb?: number };
export const SWITCHES: Record<'low' | 'mx' | 'choc', Switch> = {
  low: { label: 'Low profile (Gateron KS-33)', hole: 13.8, lip: 1.2, below: 5.8, cap: 4, top: 8.35, keycap: [18, 18], travel: 3.5 },
  mx: { label: 'MX', hole: 14.0, lip: 1.5, below: 8.15, cap: 8, top: 12.45, keycap: [18, 18], travel: 4, pcb: 5 },
  choc: { label: 'Choc v1 (Kailh PG1350)', hole: 13.8, lip: 1.2, below: 5.15, cap: 3, top: 8, keycap: [17.5, 16.5], travel: 3, pcb: 2.2 },
};

/** A board built on its own PCB (pcbs.ts) is 1.6 thick, its top the switch's `pcb` under the plate's top; hot-swap sockets and switch pins
 *  reach `under` it. Its screws go through its own mounting holes (screws.ts throughPcb). */
export const PCB = { thick: 1.6, under: 2 };
/** A part's name as people read it: no shop number in front ("5666 Iot Button NeoPixel BFF" is "Iot Button NeoPixel BFF"), a capital first. The name itself stays the key (kits, links, the BOM's product link) */
export const label = (name: string) => { const s = name.replace(/^\d{3,5}[-\s]+/, ''); return s[0].toUpperCase() + s.slice(1); };

export const DEFAULTS = {
  mode: 'kb' as 'kb' | 'box',                           // a keyboard, or an enclosure round parts (box.ts)
  shape: 'hug' as 'hug' | 'box', lid: 'screws' as 'screws' | 'snap' | 'press' | 'slide',   // the enclosure's outline and how it closes
  headroom: 3, radius: 4, tol: 0,                       // enclosure: air over the tallest part, outer corner radius, the printer's error (fit.ts)
  finish: 'organic' as 'organic' | 'classic' | 'poly',   // how a soft case is finished: flowing, straight-walled with a small radius, or flat facets
  sw: 'low' as keyof typeof SWITCHES,
  screw: 'm2' as keyof typeof SCREWS,                   // the bottom plate's screw size (screws.ts)
  preset: '',                                           // a key of PRESETS, or '' for the layout generated from the hand
  wired: 'hand' as 'hand' | 'pcb',                      // hand-wired, or on the board's own PCB (pcbs.ts)
  index: 72, middle: 80, ring: 74, pinky: 58,           // finger lengths, crease to tip: placeholders, measure yours
  cols: 6, rows: 3, inner: 0, thumbs: 3, thumbRows: 1, addThumbs: 0, pitch: 19.05,
  splay: 4, tent: 14, tilt: 0, bowl: 0, dish: 0,        // bowl / dish: degrees each row / column turns toward the fingers (a Dactyl is 15 / 5)
                           // tent 14 / tilt 0: Rempel 2007
  thumbX: -6, thumbY: -3, thumbRot: 10, thumbFan: 12, thumbDrop: 0, thumbTilt: 0, thumbRoll: 0,
  thumb: [] as number[],                                // measured thumb [atX, atY, turn] (mm from index home, deg CCW from +y): empty = default place
  plate: 3, rim: 0, gap: 1,                             // plate thickness, how deep the keys sit in a well, air between keys and wall
  wall: 2.4, floor: 2, lip: 2, fit: 0.25, cradle: 1, screws: 7, insert: 0, grill: 2, clips: 3,               // the bottom plate, the lip that locates it, the lip's slack per side
  rest: 0, restDrop: 3,                                 // wrist rest: how far it runs in front of the lowest key (0 = none), its top under the lowest cap top
  edits: [] as number[][],                              // keys moved by hand on the model: [key, across, up (mm, in the key's own frame), turn (deg)]
  gone: [] as number[],                                 // keys removed on the model: indices in the layout before removal (same numbering as edits)
  from: '',                                             // the board a fitted layout was started from (main.ts unlock), for its way back
  hinge: 0, tentLo: 14, tentHi: 22, tentSteps: 3,       // the hinged tenting base and its stand's steps, degrees (under ~14 the stand lies too flat for three seats: hinge.ts)
  soft: 0,                                              // how far the case flows out past the keys (mm): a smooth outline, a rolled top edge, walls that flare up from a narrower foot; 0 = plain
  lift: 0,                                              // 0 = automatic height; above 0 = hold the plate origin this many mm off the floor
};
export type Params = typeof DEFAULTS;
type Num = { [K in keyof Params]: Params[K] extends number ? K : never }[keyof Params];
export const SLIDERS: (string | [Num, string, number, number, number])[] = [
  'Your hand (mm)',
  ['index', 'Index finger', 50, 100, 1], ['middle', 'Middle finger', 50, 110, 1], ['ring', 'Ring finger', 50, 100, 1], ['pinky', 'Pinky', 35, 90, 1],
  'Keys',
  ['cols', 'Columns', 3, 8, 1], ['rows', 'Rows', 2, 4, 1], ['inner', 'Inner keys', 0, 4, 1], ['thumbs', 'Thumb keys', 0, 5, 1], ['addThumbs', 'Thumb keys', 0, 5, 1], ['thumbRows', 'Thumb rows', 1, 3, 1], ['pitch', 'Key spacing', 17, 22, 0.05],
  'Shape (degrees)',
  ['splay', 'Splay', 0, 15, 0.5], ['tent', 'Tent', 0, 40, 1], ['tilt', 'Tilt', -15, 25, 1],
  ['bowl', 'Bowl, rows', -25, 25, 1], ['dish', 'Bowl, columns', -12, 12, 0.5],
  'Thumb cluster',
  ['thumbX', 'Across', -30, 30, 0.5], ['thumbY', 'Up / down', -30, 15, 0.5], ['thumbRot', 'Turn', -30, 45, 1], ['thumbFan', 'Fan', 0, 30, 1],
  ['thumbDrop', 'Drop', -10, 25, 0.5], ['thumbTilt', 'Lean to you', -25, 25, 1], ['thumbRoll', 'Lean inward', -25, 25, 1],
  'Key plate',
  ['plate', 'Thickness', 2, 6, 0.2], ['rim', 'Well depth', 0, 10, 0.5], ['gap', 'Key to wall', 0.5, 5, 0.25],
  'Case and bottom',
  ['wall', 'Wall', 1.6, 4, 0.2], ['floor', 'Bottom plate', 1.2, 4, 0.2], ['lip', 'Lip height', 0, 6, 0.5], ['fit', 'Lip slack', 0.1, 0.6, 0.05], ['cradle', 'Part seats', 0, 1, 1], ['screws', 'Screws', 0, 8, 1], ['insert', 'Heat-set inserts', 0, 1, 1], ['grill', 'Grill holes', 1.2, 5, 0.2], ['clips', 'Wire clips', 0, 8, 1],
  'Wrist rest',
  ['rest', 'Depth', 20, 100, 10], ['restDrop', 'Under the caps', 0, 8, 0.5],
  'Enclosure',
  ['headroom', 'Air over parts', 0, 20, 0.5], ['radius', 'Corner radius', 0, 15, 0.5], ['tol', 'Printer (fit)', -0.2, 0.3, 0.05],
  'Hinged tenting base',
  ['hinge', 'Hinged base', 0, 1, 1], ['tentLo', 'Lowest tent', 3, 30, 1], ['tentHi', 'Highest tent', 5, 40, 1], ['tentSteps', 'Steps', 1, 5, 1],
];

/** Features that are added and removed as a whole: heading -> [the param that switches it, its value when added]. Off, the param is 0. */
export const OPTIONAL: Record<string, [Num, number]> = { 'Wrist rest': ['rest', 60], 'Hinged tenting base': ['hinge', 1] };

/** Is this board built on its own PCB? Only the boards whose KiCad file matched (pcbs.ts). */
export const onPcb = (p: Params) => p.wired === 'pcb' && !!PCBS[p.preset];
/** What a PCB fixes: its keys are where its footprints are, at its own spacing, on its own switch. It is built flat, so its screws run
 *  square through it (the hinged base tents it), and the plate stops 0.5 short of it (a Choc PCB is only 2.2 under the plate's top). */
export const PCB_FIXED: string[] = ['bowl', 'dish', 'thumbX', 'thumbY', 'thumbRot', 'pitch', 'tent', 'tilt', 'plate'];
function boardHasThumbs(preset: string): boolean {
  const pre = PRESETS[preset];
  if (!pre) return false;
  const pc = PCBS[preset], u = pc?.pitch, ks = pc ? pre.keys.map((k, i) => [pc.keys[i][0] / u[0], pc.keys[i][1] / u[1], k[2], k[3], k[4]]) : pre.keys;
  const colX: number[] = [], colOf = ks.map(([x]) => { const c = colX.findIndex(v => Math.abs(v - x) < 0.3); return c < 0 ? colX.push(x) - 1 : c; });
  const tall = colX.map((_, c) => colOf.filter(v => v === c).length), most = Math.max(...tall);
  const floor = Math.min(...colX.flatMap((_, c) => tall[c] >= most - 1 ? [Math.min(...ks.filter((_, i) => colOf[i] === c).map(k => k[1]))] : []));
  return ks.some(([, y, , , flagged]) => !!flagged || y < floor - 0.45);
}
/** Split boards with no thumb keys of their own (Let's Split, Helix): `addThumbs` adds a thumb arc without leaving the board. */
export const thumbless = (preset: string) => !!PRESETS[preset] && !PRESETS[preset].one && !boardHasThumbs(preset);
export const canAddThumbs = (p: Params) => !!p.preset && !onPcb(p) && thumbless(p.preset);
/** Thumb-arc controls that work on a thumbless board with `addThumbs` without unlocking it into a fitted layout. */
export const THUMB_ARC: string[] = ['addThumbs', 'thumbRows', 'thumbFan', 'thumbDrop', 'thumbTilt', 'thumbRoll'];
/** Thumb controls that do nothing when there are no thumb keys to act on (Thumb rows and the thumb cluster sliders). */
export const THUMB_CTRL: string[] = ['thumbRows', 'thumbX', 'thumbY', 'thumbRot', 'thumbFan', 'thumbDrop', 'thumbTilt', 'thumbRoll'];
/** Does this design have thumb keys (its own, added, or generated) for the thumb controls to act on? */
export const hasThumbs = (p: Params) => !p.preset ? p.thumbs > 0 : canAddThumbs(p) ? p.addThumbs > 0 : boardHasThumbs(p.preset);
export function settle(p: Params): Params {
  if (onPcb(p)) {
    const b = PCBS[p.preset], sw = SWITCHES[b.sw];
    return { ...p, addThumbs: 0, inner: 0, sw: b.sw, bowl: 0, dish: 0, thumbX: 0, thumbY: 0, thumbRot: 0, tent: 0, tilt: 0, pitch: b.pitch[0], plate: Math.min(DEFAULTS.plate, Math.round((sw.pcb! - 0.5) * 10) / 10) };     // pcbs.ts only names switches that have a pcb depth
  }
  const addThumbs = p.addThumbs && !canAddThumbs(p) ? 0 : p.addThumbs;
  const inner = p.preset ? 0 : Math.min(Math.max(0, Math.round(p.inner)), p.rows);
  if (addThumbs !== p.addThumbs || inner !== p.inner) return { ...p, addThumbs, inner };
  return p;
}

/** Where a key's two stabilizer housings sit, along its width from its centre (mm); none for a key that takes none. */
export const stabsOf = (k: Key, sw: string) => sw !== 'mx' || k.thumb || (k.w ?? 1) < 2 ? [] : [-1, 1].map(s => s * (k.w! >= 7 ? 57.15 : k.w! >= 6 ? 50 : 11.938));
/** id: index in the layout before any key is removed (what edits and gone use). m: the key's own frame in the plate frame (column-major 4x4; z out of the plate). x / y / r: its flat footprint. up / side: the index of the key above it / beside it toward the pinky, when one is close enough to bridge to. */
export type Key = { id: number; x: number; y: number; r: number; m: number[]; thumb?: boolean; w?: number; h?: number; up?: number; side?: number; knob?: boolean };
/** The sliders a preset replaces. */
/** The sliders that shape the fitted layout only: a board preset has its own key positions (its thumb cluster still takes Across / Up-down / Turn). */
export const HAND: string[] = ['index', 'middle', 'ring', 'pinky', 'cols', 'rows', 'inner', 'thumbs', 'thumbRows', 'splay', 'thumbFan', 'thumbDrop', 'thumbTilt', 'thumbRoll'];
/** port: an opening out of the case. Along the part's own +z: a round hole that many mm across, or -1 for a window 1 mm inside its outline.
 *  -4 / -5 / -6: that window as a grill of slots / round holes / honeycomb (a speaker, a fan, a vent); a part flipped face down opens through the bottom plate.
 *  -2 / -3: out past one end or the other of its long side, -7 / -8: past one side or the other; the part's own outline seen from there
 *  plus 1.5, so a plug's body gets in (a USB socket, a jack, a switch lever). loose: no seat. mount: a panel-mount part's [thread diameter, thread length to its shoulder], so its wall hole is the thread's and the nut has wall to clamp. side: 1 = the right half only, 2 = the left only (the worker's business: build() takes the parts it is given). */
/** An extra opening found on a part beyond its main `port`: a button, socket, switch, LED, mic, sensor, buzzer or card slot.
 *  plan: its outline seen from above (x, y pairs, part frame). lo / hi: its z range (part frame). wall: opens through that wall (same codes as port; omitted = straight out the top). */
export type Bit = { kind: 'button' | 'socket' | 'switch' | 'light' | 'mic' | 'sensor' | 'sound' | 'card'; plan: number[]; lo: number; hi: number; wall?: -2 | -3 | -7 | -8; past?: number; down?: true; what?: string; on: boolean };   // what: a socket's type when its STEP name says (USB-C, microSD ...). past: how far a wall bit stands past its board's edge. down: on the board's back, it opens through the floor
export type Part = { id: number; name: string; points: Float32Array; glass?: Float32Array; holes?: Float32Array; bits?: Bit[]; matrix: number[]; port?: number; loose?: boolean; side?: number; mount?: number[]; stem?: number; under?: number; low?: Float32Array; hull?: Manifold };
export type Mesh = { pos: Float32Array; idx: Uint32Array };

/** Which finger works each column of the fitted layout, inner column first. */
export const FINGERS = ['index', 'index', 'middle', 'ring', 'pinky', 'pinky', 'pinky', 'pinky'] as const;
export const STAGGER_K = 0.6;      // ponytail: column stagger = 0.6 x (finger - middle finger). A guess, no study behind it; tune against a printed plate
const CLOSE = 6;
export const KNOB = 14;            // ponytail: an EC11 knob's diameter, typical (12 to 15); a key marked knob (an encoder's place on its PCB) gets this, not a cap

type M4 = number[];
type V3 = [number, number, number];
const rad = (d: number) => d * Math.PI / 180;
const mul = (a: M4, b: M4): M4 => [
  a[0] * b[0] + a[4] * b[1] + a[8] * b[2] + a[12] * b[3],
  a[1] * b[0] + a[5] * b[1] + a[9] * b[2] + a[13] * b[3],
  a[2] * b[0] + a[6] * b[1] + a[10] * b[2] + a[14] * b[3],
  a[3] * b[0] + a[7] * b[1] + a[11] * b[2] + a[15] * b[3],
  a[0] * b[4] + a[4] * b[5] + a[8] * b[6] + a[12] * b[7],
  a[1] * b[4] + a[5] * b[5] + a[9] * b[6] + a[13] * b[7],
  a[2] * b[4] + a[6] * b[5] + a[10] * b[6] + a[14] * b[7],
  a[3] * b[4] + a[7] * b[5] + a[11] * b[6] + a[15] * b[7],
  a[0] * b[8] + a[4] * b[9] + a[8] * b[10] + a[12] * b[11],
  a[1] * b[8] + a[5] * b[9] + a[9] * b[10] + a[13] * b[11],
  a[2] * b[8] + a[6] * b[9] + a[10] * b[10] + a[14] * b[11],
  a[3] * b[8] + a[7] * b[9] + a[11] * b[10] + a[15] * b[11],
  a[0] * b[12] + a[4] * b[13] + a[8] * b[14] + a[12] * b[15],
  a[1] * b[12] + a[5] * b[13] + a[9] * b[14] + a[13] * b[15],
  a[2] * b[12] + a[6] * b[13] + a[10] * b[14] + a[14] * b[15],
  a[3] * b[12] + a[7] * b[13] + a[11] * b[14] + a[15] * b[15],
];
const chain = (...ms: M4[]) => ms.reduce(mul);
const rx = (d: number): M4 => [1, 0, 0, 0, 0, Math.cos(rad(d)), Math.sin(rad(d)), 0, 0, -Math.sin(rad(d)), Math.cos(rad(d)), 0, 0, 0, 0, 1];
const ry = (d: number): M4 => [Math.cos(rad(d)), 0, -Math.sin(rad(d)), 0, 0, 1, 0, 0, Math.sin(rad(d)), 0, Math.cos(rad(d)), 0, 0, 0, 0, 1];
const rz = (d: number): M4 => [Math.cos(rad(d)), Math.sin(rad(d)), 0, 0, -Math.sin(rad(d)), Math.cos(rad(d)), 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const move = (x: number, y: number, z: number): M4 => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
const pt = (m: M4, x: number, y: number, z: number): V3 => [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];
const framed = (m: M4, r: number, more: Partial<Key> = {}): Key => ({ id: 0, x: m[12], y: m[13], r, m, ...more });

function laidAll(m: ManifoldToplevel | undefined, given: Params): Key[] {
  const keys = laid(m, given);
  keys.forEach((k, i) => { k.id = i; });
  if (onPcb(given)) return keys;                                     // on its own PCB the board puts every key; hand moves and removals wait for hand-wiring
  for (const [i, dx, dy, dr] of given.edits) {                       // a key moved by hand: along its own rows and columns, so up stays up in a bowl
    const k = keys[i];
    if (!k) continue;                                                // an edit left from a bigger layout
    k.m = chain(k.m, move(dx, dy, 0), rz(dr)); k.x = k.m[12]; k.y = k.m[13]; k.r += dr;
  }
  return keys;
}
/** Drop removed keys, keeping a blank tile of plate for any removed key at least half inside the kept keys' closed region so the case has
 *  no hole or notch. If removing the whole set leaves no finger key or splits the kept keys' region into more pieces than the full board,
 *  put back keys from the end of `gone` until it holds together. */
function prune(m: ManifoldToplevel | undefined, all: Key[], given: Params): { keys: Key[]; tiles: Key[] } {
  if (onPcb(given) || !given.gone.length) return { keys: all, tiles: all };
  const p = settle(given), n = all.length, order = [...new Set(given.gone)].filter(i => Number.isInteger(i) && i >= 0 && i < n);
  if (!order.length) return { keys: all, tiles: all };
  const drop = new Set(order), blanks = new Set<number>(), allIds = all.map((_, i) => i);
  if (m) {
    const from = mark();
    try {
      const sq = all.map(k => m.CrossSection.square([(k.w ?? 1) * p.pitch, (k.h ?? 1) * p.pitch], true).rotate(k.r).translate([k.x, k.y]));
      const sa = (r: [number, number][]) => r.reduce((s, a, i) => s + a[0] * r[(i + 1) % r.length][1] - r[(i + 1) % r.length][0] * a[1], 0);
      const region = (ids: number[]) => {
        // outer contours have positive signed area (CCW in manifold); unioning only those fills every hole inside the 24 mm closing
        const outer = (m.CrossSection.union(ids.map(i => sq[i])).offset(24, 'Round').offset(-24, 'Round').toPolygons() as [number, number][][]).filter(r => sa(r) > 0);
        return m.CrossSection.union(outer.map(r => new m.CrossSection([r], 'Positive')));
      };
      const base = region(allIds).decompose().length;
      let reg: CrossSection | undefined;
      while (order.length) {
        const kept = allIds.filter(i => !drop.has(i));
        if (kept.some(i => !all[i].thumb)) {
          reg = region(kept);
          if (reg.decompose().length <= base) break;
        }
        drop.delete(order.pop()!); reg = undefined;
      }
      if (reg) for (const i of drop) if (sq[i].intersect(reg).area() >= 0.5 * sq[i].area()) blanks.add(i);
    } finally { release(from); }
  } else {
    while (order.length && !allIds.some(i => !drop.has(i) && !all[i].thumb)) drop.delete(order.pop()!);
  }
  const relink = (pick: (i: number) => boolean, bridge = false) => {
    const list = all.filter((_, i) => pick(i)), to = new Map(list.map((k, j) => [k.id, j]));
    const up = (i?: number) => { while (i !== undefined && !to.has(i)) i = all[i].up; return i === undefined ? undefined : to.get(i); };
    return list.map(k => ({ ...k, up: bridge ? up(k.up) : k.up === undefined ? undefined : to.get(k.up), side: k.side === undefined ? undefined : to.get(k.side) }));
  };
  return { keys: relink(i => !drop.has(i), true), tiles: relink(i => !drop.has(i) || blanks.has(i)) };
}
/** Right hand, x toward the pinky. Columns fan about their home key and are pushed apart until the caps clear by 1 mm. With bowl / dish
 *  the rows and columns sit on arcs whose centres are above the caps, so the cap tops stay a key apart (the Dactyl construction). */
export function layout(m: ManifoldToplevel | undefined, given: Params): Key[] { return prune(m, laidAll(m, given), given).keys; }
/** The fitted layout nearest a board's keys, what "Fitted to my hand" starts from when it leaves the board: its full columns inner to outer
 *  (a stray key beside them is not a column; past 8, the outer 8: a board's extra inner columns are more index keys), its tallest column's
 *  rows, its thumbs, and each finger's length worked back from its column's stagger (top key to top key). A split board's only: the fitted layout is two hands.
 *  A board's keys need no manifold (only the fitted layout packs caps), so this runs on the page. */
export function nearest(p: Params): Partial<Params> {
  const keys = layout(undefined as never, { ...p, edits: [], gone: [], addThumbs: 0 }), fingers = keys.filter(k => !k.thumb).sort((a, b) => a.x - b.x), all: Key[][] = [];
  for (const k of fingers) { const c = all.at(-1); if (c && k.x - c.at(-1)!.x < p.pitch / 2) c.push(k); else all.push([k]); }
  const most = Math.max(...all.map(c => c.length)), cols = all.filter(c => c.length >= most - 1).slice(-8);
  const top = cols.map(c => Math.max(...c.map(k => k.y))), mid = Math.min(2, cols.length - 1);   // from the top key: a short column is short at the bottom (Redox)
  const len = (f: 'index' | 'ring' | 'pinky') => { const dy = top.flatMap((y, c) => FINGERS[c] === f ? [y - top[mid]] : []); return dy.length ? Math.round(p.middle + dy.reduce((a, b) => a + b) / dy.length / STAGGER_K) : p[f]; };
  return { cols: cols.length, rows: most, thumbs: canAddThumbs(p) && p.addThumbs ? p.addThumbs : keys.length - fingers.length, index: len('index'), ring: len('ring'), pinky: len('pinky') };
}
/** Apply a hand measurement through `sanitize` (state.ts fromLink), zeroing thumbX/Y/Rot only when the thumb measure survived. */
export function applyHand(now: Params, f: Partial<Params>, thumb: { at: [number, number]; turn: number } | undefined, sanitize: (o: Record<string, unknown>) => Params): Params {
  const r = (v: number) => Math.round(v * 10) / 10 + 0;
  const next = sanitize({ ...now, ...f, ...(thumb ? { thumb: [r(thumb.at[0]), r(thumb.at[1]), r(thumb.turn)] } : {}) });
  return thumb && next.thumb.length ? { ...next, thumbX: 0, thumbY: 0, thumbRot: 0 } : next;
}
// an arc from under the inner column (or from a measured thumb, its resting key at home + at), stepping toward the other hand on its own plane.
// Further thumbRows step one pitch toward the wrist along each key's own -y (concentric arcs); row 0's chord widens so the innermost row keeps 1 mm cap clearance.
function thumbArc(a: Key, home: Key, p: Params, down: number, count = p.thumbs, base = 0): Key[] {
  if (!count) return [];
  const rows = Math.max(1, Math.round(p.thumbRows));
  const [cw] = SWITCHES[p.sw].keycap, step = p.pitch + cw * Math.tan(rad(p.thumbFan) / 2) + 2 * (rows - 1) * p.pitch * Math.sin(rad(p.thumbFan) / 2);
  const arc = (x: number, y: number, r0: number): Key[] => {
    const row0: { x: number; y: number; r: number }[] = [];
    let t = { x, y, r: r0 };
    const own = chain(move(x, y, a.m[14] - p.thumbDrop), rz(r0), rx(p.thumbTilt), ry(-p.thumbRoll), rz(-r0), move(-x, -y, 0));
    for (let i = 0; i < count; i++) {
      row0.push(t);
      const r = t.r + p.thumbFan, d = rad((t.r + r) / 2);
      t = { x: t.x - Math.cos(d) * step, y: t.y - Math.sin(d) * step, r };
    }
    if (rows === 1) return row0.map(q => framed(chain(own, move(q.x, q.y, 0), rz(q.r)), q.r, { thumb: true }));
    const out: Key[] = [];
    for (let r = 0; r < rows; r++) for (let i = 0; i < count; i++) {
      const q = row0[i];
      out.push(framed(chain(own, move(q.x, q.y, 0), rz(q.r), move(0, -r * p.pitch, 0)), q.r, {
        thumb: true,
        ...(r > 0 ? { up: base + (r - 1) * count + i } : {}),
        ...(i > 0 ? { side: base + r * count + i - 1 } : {}),
      }));
    }
    return out;
  };
  let bx = a.x, by = a.y - p.pitch, br = a.r;
  if (!p.preset && p.thumb?.length === 3) {                          // derive the first key from the turned arc so Turn pivots about the resting key
    const rest = Math.floor((count - 1) / 2);
    br = p.thumb[2] - rest * p.thumbFan;
    const off = arc(0, 0, br + p.thumbRot)[rest];
    bx = home.x + p.thumb[0] - off.x; by = home.y + p.thumb[1] - off.y;
  }
  return arc(bx + p.thumbX, by + p.thumbY - down, br + p.thumbRot);
}
function obb2Hit(a: Key, b: Key, cw: number, ch: number, pitch: number, grow: number): boolean {
  const ahw = (cw + grow + ((a.w ?? 1) - 1) * pitch) / 2, ahh = (ch + grow + ((a.h ?? 1) - 1) * pitch) / 2;
  const bhw = (cw + grow + ((b.w ?? 1) - 1) * pitch) / 2, bhh = (ch + grow + ((b.h ?? 1) - 1) * pitch) / 2;
  const dx = b.x - a.x, dy = b.y - a.y, rSum = Math.hypot(ahw, ahh) + Math.hypot(bhw, bhh);
  if (dx * dx + dy * dy >= rSum * rSum) return false;
  const ca = Math.cos(rad(a.r)), sa = Math.sin(rad(a.r)), cb = Math.cos(rad(b.r)), sb = Math.sin(rad(b.r));
  const c = Math.abs(ca * cb + sa * sb), s = Math.abs(-sa * cb + ca * sb);
  if (Math.abs(dx * ca + dy * sa) >= ahw + bhw * c + bhh * s - 1e-9) return false;
  if (Math.abs(-dx * sa + dy * ca) >= ahh + bhw * s + bhh * c - 1e-9) return false;
  if (Math.abs(dx * cb + dy * sb) >= bhw + ahw * c + ahh * s - 1e-9) return false;
  if (Math.abs(-dx * sb + dy * cb) >= bhh + ahw * s + ahh * c - 1e-9) return false;
  return true;
}
function capsHit(as: Key[], bs: Key[], cw: number, ch: number, pitch: number, grow = 1): boolean {
  for (let i = 0; i < as.length; i++) for (let j = 0; j < bs.length; j++) if (obb2Hit(as[i], bs[j], cw, ch, pitch, grow)) return true;
  return false;
}
function boxesOf(keys: Key[], p: Params) {
  const sw = SWITCHES[p.sw], size = (k: Key, one: number) => sizeOf(k, p, one), cap = (k: Key, grow: number) => capFoot(k, p, grow);
  return {
    caps: keys.map(k => capOf(k, p)),
    room: keys.map(k => boxIn(k.m, ...cap(k, 1) as [number, number], 0.01, 40)),
    ring: keys.map(k => boxIn(k.m, ...size(k, sw.hole + 2) as [number, number], -p.plate, 0)),
    bodies: p.bowl < -0.5 || p.dish < -0.5 ? keys.map(k => bodyOf(k, p)) : undefined,
  };
}
function pairHit(a: ReturnType<typeof boxesOf>, b: ReturnType<typeof boxesOf>): boolean {
  for (let i = 0; i < a.caps.length; i++) for (let j = 0; j < b.caps.length; j++) {
    if (overlap(a.caps[i], b.caps[j])) return true;
    if (overlap(a.room[i], b.ring[j]) || overlap(b.room[j], a.ring[i])) return true;
    if (a.bodies && b.bodies && overlap(a.bodies[i], b.bodies[j])) return true;
  }
  return false;
}
function laid(_m: ManifoldToplevel | undefined, given: Params): Key[] {
  const p = settle(given);
  const sw = SWITCHES[p.sw], capTop = sw.top;
  // concave (on > 0): centre above the caps so cap tops stay a pitch apart; convex (on < 0): centre below the keys, far enough that keys
  // stay a pitch apart at the plate and switch bottoms (z = -plate - sw.below, width sw.hole + 2) never cross the bisecting plane
  const arc = (deg: number, turn: (d: number) => M4, flat: M4, on: number) => {
    if (on > 0.5) return chain(move(0, 0, p.pitch / 2 / Math.sin(rad(on) / 2) + capTop), turn(deg), move(0, 0, -p.pitch / 2 / Math.sin(rad(on) / 2) - capTop));
    if (on < -0.5) {
      const a = rad(-on) / 2, r = p.plate + sw.below + Math.max(p.pitch / 2 / Math.sin(a), (sw.hole + 2) / 2 / Math.tan(a));
      return chain(move(0, 0, -r), turn(deg), move(0, 0, r));
    }
    return flat;
  };
  const pre = PRESETS[p.preset];
  if (pre) {                                                         // a board's own key positions (key units), wrapped onto the same bowl about their middle
    // a board with a PCB file is laid out off it, hand-wired or not: each key where its footprint is (in key units at the PCB's spacing),
    // turned as it is. QMK's own map is a drawing for its configurator (Cantor's: 0.125 u stagger steps, no pinky drop, thumbs straight)
    // (hand-wired, each way at its own spacing: a Choc board's 17 mm rows are a key apart, and a key is the spacing picked here)
    const pc = PCBS[p.preset], u = pc && (onPcb(p) ? [p.pitch, p.pitch] : pc.pitch);
    const ks = pc ? pre.keys.map((k, i) => [pc.keys[i][0] / u[0], pc.keys[i][1] / u[1], k[2], k[3], k[4], pc.keys[i][2], pc.keys[i][3]]) : pre.keys, cx = ks.reduce((s, k) => s + k[0], 0) / ks.length, cy = ks.reduce((s, k) => s + k[1], 0) / ks.length, colX: number[] = [];
    const colOf = ks.map(([x]) => { const c = colX.findIndex(v => Math.abs(v - x) < 0.3); return c < 0 ? colX.push(x) - 1 : c; });
    const nearest = (i: number, pool: number[], far: (j: number) => number) => pool.filter(j => j !== i).sort((a, b) => far(a) - far(b))[0];
    // a tall board (Kinesis, 8 rows) would curl its far rows upright: past 40 degrees a row goes on along the curve's last tangent, a key apart
    const bend = (deg: number, turn: (d: number) => M4, along: (d: number) => M4, units: number, on: number) => {
      const lim = Math.max(-40, Math.min(40, deg)), past = deg === lim ? 0 : (deg - lim) / deg * units * p.pitch;
      return chain(arc(lim, turn, along(units * p.pitch), on), along(past));
    };
    const links = ks.map(([x, y, w, h], i) => {
      const above = nearest(i, ks.map((_, j) => j).filter(j => colOf[j] === colOf[i] && ks[j][1] > y), j => ks[j][1]);
      const next = Math.min(...colX.filter(v => v > colX[colOf[i]] + 0.3)), beside = nearest(i, ks.map((_, j) => j).filter(j => Math.abs(ks[j][0] - next) < 0.3), j => Math.abs(ks[j][1] - y));
      return {
        up: above !== undefined && ks[above][1] - y < (h + ks[above][3]) / 2 + 0.3 ? above : undefined,
        side: beside !== undefined && Math.abs(ks[beside][1] - y) < 0.6 && ks[beside][0] - x < (w + ks[beside][2]) / 2 + 0.3 ? beside : undefined,
      };
    });
    // which keys are thumbs comes with the board (tools/presets.mjs reads it off QMK's matrix rows), plus anything under the bottom of every full column.
    // Thumbs stay flat when the fingers take a bowl. QMK has no key rotation (every key sits square); a PCB turns any key (pcbs.ts), fingers too
    const tall = colX.map((_, c) => colOf.filter(v => v === c).length), most = Math.max(...tall);
    const floor = Math.min(...colX.flatMap((_, c) => tall[c] >= most - 1 ? [Math.min(...ks.filter((_, i) => colOf[i] === c).map(k => k[1]))] : []));
    const isThumb = ks.map(([, y, , , flagged]) => !!flagged || y < floor - 0.45), nT = Math.max(1, isThumb.filter(Boolean).length);
    // the thumb cluster moves and turns as one, about its own middle (Across / Up-down / Turn): how a board's angled cluster is put back
    const tx = ks.reduce((s, k, i) => s + (isThumb[i] ? k[0] : 0), 0) / nT * p.pitch, ty = ks.reduce((s, k, i) => s + (isThumb[i] ? k[1] : 0), 0) / nT * p.pitch;
    const putOne = (i: number, out: number[], down = 0) => {
      const [x, y, w, h, , turn = 0, knob] = ks[i], thumb = isThumb[i];
      return framed(thumb ? chain(move(tx + p.thumbX, ty + p.thumbY - down, 0), rz(p.thumbRot), move(x * p.pitch - tx, y * p.pitch - ty, 0), rz(turn)) : chain(move(cx * p.pitch + out[colOf[i]], cy * p.pitch, 0), bend(-p.dish * (x - cx), ry, d => move(d, 0, 0), x - cx, p.dish), bend(p.bowl * (y - cy), rx, d => move(0, d, 0), y - cy, p.bowl), rz(turn)), thumb ? p.thumbRot + turn : turn,
        { w, h, ...(knob ? { knob: true } : {}), ...(thumb ? { thumb } : links[i]) });
    };
    const put = (out: number[], down = 0) => ks.map((_, i) => putOne(i, out, down));
    // a bowl or dish turns each column on arcs of its own, and a staggered neighbour's close their cap tops together (a Glove80's to 17.6 mm
    // apart, under its 18 mm caps): each column steps out from the middle one, as the fitted layout's do, until its caps clear the one before
    const out = colX.map(() => 0), convex = p.bowl < -0.5 || p.dish < -0.5;
    if (Math.abs(p.bowl) > 0.5 || Math.abs(p.dish) > 0.5) {
      const order = colX.map((_, c) => c).filter(c => ks.some((_, i) => colOf[i] === c && !isThumb[i])).sort((a, b) => colX[a] - colX[b]), mid = order.reduce((a, c) => Math.abs(colX[c] - cx) < Math.abs(colX[a] - cx) ? c : a);
      const colIds = colX.map((_, c) => ks.flatMap((_, i) => colOf[i] === c && !isThumb[i] ? [i] : []));
      const colCaps = (c: number) => colIds[c].map(i => capOf(putOne(i, out), p));
      const colBodies = (c: number) => colIds[c].map(i => bodyOf(putOne(i, out), p));
      const doneCaps: Box[][] = [], doneBodies: Box[][] = [];
      for (const c of order) { doneCaps[c] = colCaps(c); if (convex) doneBodies[c] = colBodies(c); }
      for (const dir of [-1, 1]) for (let o = order.indexOf(mid) + dir; o >= 0 && o < order.length; o += dir) {
        const c = order[o], placed = order.slice(dir < 0 ? o + 1 : 0, dir < 0 ? undefined : o);   // the middle and every column out to this one (a wide key reaches past its neighbour)
        out[c] = out[order[o - dir]];
        for (;;) {
          const cs = colCaps(c), bs = convex ? colBodies(c) : undefined;
          if (!cs.some(a => placed.some(d => doneCaps[d].some(b => overlap(a, b)))) && !(bs && bs.some(a => placed.some(d => doneBodies[d].some(b => overlap(a, b)))))) {
            doneCaps[c] = cs; if (bs) doneBodies[c] = bs; break;
          }
          out[c] += dir * 0.25;
        }
      }
    }
    // the thumbs stay flat under bowled fingers, so they step down, as the fitted layout's do, until nothing of theirs is in the fingers' way
    let down = 0;
    const own = (keys: Key[], t: boolean) => keys.filter((_, i) => isThumb[i] === t);
    if (Math.abs(p.bowl) > 0.5 || Math.abs(p.dish) > 0.5) {
      const k0 = put(out, 0), fKeys = own(k0, false), t0 = own(k0, true), thumbIds = ks.flatMap((_, i) => isThumb[i] ? [i] : []);
      if (t0.length && !broken(fKeys, p) && !broken(t0, p)) {
        const fBoxes = boxesOf(fKeys, p);
        while (down < 30 && pairHit(fBoxes, boxesOf(thumbIds.map(i => putOne(i, out, down)), p))) down += 0.25;
      }
    }
    const base = put(out, down);
    if (!p.addThumbs) return base;
    // a split board with no thumbs of its own: put the fitted layout's thumb arc under the bottom key of its inner column, keeping every board key in place
    const minX = Math.min(...base.map(k => k.x));
    const anchor = base.filter(k => k.x - minX < p.pitch / 2).reduce((lo, k) => k.y < lo.y ? k : lo);
    const [cw, ch] = SWITCHES[p.sw].keycap;
    const thumbs = (d: number) => thumbArc(anchor, anchor, p, d, p.addThumbs, base.length);
    let td = 0;
    while (capsHit(thumbs(td), base, cw, ch, p.pitch, 1)) td += 0.25;
    if (Math.abs(p.bowl) > 0.5 || Math.abs(p.dish) > 0.5) {
      if (!broken(base, p) && !broken(thumbs(td), p)) {
        const bBoxes = boxesOf(base, p);
        while (td < 30 && pairHit(bBoxes, boxesOf(thumbs(td), p))) td += 0.25;
      }
    }
    return [...base, ...thumbs(td)];
  }
  const [cw, ch] = SWITCHES[p.sw].keycap;
  const mid = Math.min(2, p.cols - 1), home = Math.min(1, p.rows - 1), convex = p.bowl < -0.5 || p.dish < -0.5;
  const col = (i: number, x: number): Key[] => {
    // past 40 deg (cols 7-8 at steep dish) continue along the tangent, as presets' bend() does, so outer columns never tip past vertical under tent
    const deg = -p.dish * (i - mid), lim = Math.max(-40, Math.min(40, deg));
    const dishM = deg === lim ? arc(deg, ry, move(x, 0, 0), p.dish) : chain(arc(lim, ry, move(x, 0, 0), p.dish), move((deg - lim) / deg * (i - mid) * p.pitch, 0, 0));
    const r = -p.splay * (i - 2), across = chain(move(Math.abs(p.dish) > 0.5 ? x - (i - mid) * p.pitch : 0, STAGGER_K * (p[FINGERS[i]] - p.middle), 0), dishM, rz(r));
    return Array.from({ length: p.rows }, (_, j) => framed(mul(across, arc(p.bowl * (j - home), rx, move(0, (j - home) * p.pitch, 0), p.bowl)), r, { up: j + 1 < p.rows ? i * p.rows + j + 1 : undefined, side: i + 1 < p.cols ? (i + 1) * p.rows + j : undefined }));
  };
  const xs: number[] = [], cols: Key[][] = [];
  cols[mid] = col(mid, xs[mid] = 0);
  for (const dir of [-1, 1]) for (let i = mid + dir; i >= 0 && i < p.cols; i += dir) {
    let x = xs[i - dir] + dir * p.pitch;
    const hit = (ks: Key[]) => capsHit(ks, cols[i - dir], cw, ch, p.pitch, 1)
      || convex && ks.some(a => cols[i - dir].some(b => overlap(bodyOf(a, p), bodyOf(b, p))));
    while (hit(col(i, x))) x += dir * 0.25;
    cols[i] = col(i, xs[i] = x);
  }
  const keys = cols.flat(), nIn = Math.min(Math.max(0, Math.round(p.inner)), p.rows);
  // optional partial inner column beside col 0 on the index finger, level with the top rows; its ids come after all thumbs
  let innerPos: Key[] = [];
  if (nIn) {
    const fromRow = p.rows - nIn;
    const mkInner = (x: number): Key[] => {
      const dishM = arc(-p.dish * (-1 - mid), ry, move(x, 0, 0), p.dish);   // |-dish * (-1 - mid)| <= 36 < 40, never hits the tangent cap
      const r = -p.splay * (-1 - 2), across = chain(move(Math.abs(p.dish) > 0.5 ? x - (-1 - mid) * p.pitch : 0, STAGGER_K * (p.index - p.middle), 0), dishM, rz(r));
      return Array.from({ length: nIn }, (_, k) => {
        const j = fromRow + k;
        return framed(mul(across, arc(p.bowl * (j - home), rx, move(0, (j - home) * p.pitch, 0), p.bowl)), r, { side: j });
      });
    };
    let x = xs[0] - p.pitch;
    const hit = (ks: Key[]) => capsHit(ks, keys, cw, ch, p.pitch, 1)
      || convex && ks.some(a => keys.some(b => overlap(bodyOf(a, p), bodyOf(b, p))));
    while (hit(mkInner(x))) x -= 0.25;
    innerPos = mkInner(x);
  }
  const fingers = nIn ? [...keys, ...innerPos] : keys;
  const a = keys[0], thumbs = (down: number) => thumbArc(a, cols[Math.min(1, p.cols - 1)][home], p, down, p.thumbs, keys.length);
  let down = 0;
  while (p.thumbs && capsHit(thumbs(down), fingers, cw, ch, p.pitch, 1)) down += 0.25;
  if (p.thumbs && convex && !broken(fingers, p) && !broken(thumbs(down), p)) {
    const fBoxes = boxesOf(fingers, p);
    while (down < 30 && pairHit(fBoxes, boxesOf(thumbs(down), p))) down += 0.25;
  }
  const ts = thumbs(down);
  if (!nIn) return [...keys, ...ts];
  const inBase = keys.length + ts.length;
  innerPos.forEach((k, i) => { if (i + 1 < nIn) k.up = inBase + i + 1; });
  return [...keys, ...ts, ...innerPos];
}

// ---- keys that stop working: caps, at rest or pressed, into each other, or the room the case clears over a cap (a column straight up its own
// axis) into another key's plate round its switch. True 3D boxes in each key's frame, so a leaning cap is not taken for its square
type Box = { c: number[]; u: number[][]; e: number[] };
/** A box `w` x `h` from z lo to hi in a key's frame */
export const boxIn = (m: number[], w: number, h: number, lo: number, hi: number): Box => {
  const z = (lo + hi) / 2;
  return { c: [m[8] * z + m[12], m[9] * z + m[13], m[10] * z + m[14]], u: [[m[0], m[1], m[2]], [m[4], m[5], m[6]], [m[8], m[9], m[10]]], e: [w / 2, h / 2, (hi - lo) / 2] };
};
const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function sepAxis(a0: number[], a1: number[], a2: number[], ae: number[], b0: number[], b1: number[], b2: number[], be: number[], dx: number, dy: number, dz: number, by: number, nx: number, ny: number, nz: number) {
  const len = Math.hypot(nx, ny, nz);
  if (len < 1e-6) return false;                                           // parallel edges: a face axis covers it
  const ra = (ae[0] * Math.abs(a0[0] * nx + a0[1] * ny + a0[2] * nz) + ae[1] * Math.abs(a1[0] * nx + a1[1] * ny + a1[2] * nz) + ae[2] * Math.abs(a2[0] * nx + a2[1] * ny + a2[2] * nz)) / len;
  const rb = (be[0] * Math.abs(b0[0] * nx + b0[1] * ny + b0[2] * nz) + be[1] * Math.abs(b1[0] * nx + b1[1] * ny + b1[2] * nz) + be[2] * Math.abs(b2[0] * nx + b2[1] * ny + b2[2] * nz)) / len;
  return Math.abs(dx * nx + dy * ny + dz * nz) / len > ra + rb - by;
}
/** Do two boxes overlap by more than `by` (mm)? The separating axis test: their 3 + 3 faces and 9 edge pairs. */
export function overlap(a: Box, b: Box, by = 0.1) {
  const dx = b.c[0] - a.c[0], dy = b.c[1] - a.c[1], dz = b.c[2] - a.c[2];
  const ae = a.e, be = b.e;
  const rSum = Math.hypot(ae[0], ae[1], ae[2]) + Math.hypot(be[0], be[1], be[2]) + Math.max(0, -by) + 1e-6;
  if (dx * dx + dy * dy + dz * dz > rSum * rSum) return false;
  const a0 = a.u[0], a1 = a.u[1], a2 = a.u[2], b0 = b.u[0], b1 = b.u[1], b2 = b.u[2];
  if (sepAxis(a0, a1, a2, ae, b0, b1, b2, be, dx, dy, dz, by, a0[0], a0[1], a0[2])) return false;
  if (sepAxis(a0, a1, a2, ae, b0, b1, b2, be, dx, dy, dz, by, a1[0], a1[1], a1[2])) return false;
  if (sepAxis(a0, a1, a2, ae, b0, b1, b2, be, dx, dy, dz, by, a2[0], a2[1], a2[2])) return false;
  if (sepAxis(a0, a1, a2, ae, b0, b1, b2, be, dx, dy, dz, by, b0[0], b0[1], b0[2])) return false;
  if (sepAxis(a0, a1, a2, ae, b0, b1, b2, be, dx, dy, dz, by, b1[0], b1[1], b1[2])) return false;
  if (sepAxis(a0, a1, a2, ae, b0, b1, b2, be, dx, dy, dz, by, b2[0], b2[1], b2[2])) return false;
  if (sepAxis(a0, a1, a2, ae, b0, b1, b2, be, dx, dy, dz, by, a0[1] * b0[2] - a0[2] * b0[1], a0[2] * b0[0] - a0[0] * b0[2], a0[0] * b0[1] - a0[1] * b0[0])) return false;
  if (sepAxis(a0, a1, a2, ae, b0, b1, b2, be, dx, dy, dz, by, a0[1] * b1[2] - a0[2] * b1[1], a0[2] * b1[0] - a0[0] * b1[2], a0[0] * b1[1] - a0[1] * b1[0])) return false;
  if (sepAxis(a0, a1, a2, ae, b0, b1, b2, be, dx, dy, dz, by, a0[1] * b2[2] - a0[2] * b2[1], a0[2] * b2[0] - a0[0] * b2[2], a0[0] * b2[1] - a0[1] * b2[0])) return false;
  if (sepAxis(a0, a1, a2, ae, b0, b1, b2, be, dx, dy, dz, by, a1[1] * b0[2] - a1[2] * b0[1], a1[2] * b0[0] - a1[0] * b0[2], a1[0] * b0[1] - a1[1] * b0[0])) return false;
  if (sepAxis(a0, a1, a2, ae, b0, b1, b2, be, dx, dy, dz, by, a1[1] * b1[2] - a1[2] * b1[1], a1[2] * b1[0] - a1[0] * b1[2], a1[0] * b1[1] - a1[1] * b1[0])) return false;
  if (sepAxis(a0, a1, a2, ae, b0, b1, b2, be, dx, dy, dz, by, a1[1] * b2[2] - a1[2] * b2[1], a1[2] * b2[0] - a1[0] * b2[2], a1[0] * b2[1] - a1[1] * b2[0])) return false;
  if (sepAxis(a0, a1, a2, ae, b0, b1, b2, be, dx, dy, dz, by, a2[1] * b0[2] - a2[2] * b0[1], a2[2] * b0[0] - a2[0] * b0[2], a2[0] * b0[1] - a2[1] * b0[0])) return false;
  if (sepAxis(a0, a1, a2, ae, b0, b1, b2, be, dx, dy, dz, by, a2[1] * b1[2] - a2[2] * b1[1], a2[2] * b1[0] - a2[0] * b1[2], a2[0] * b1[1] - a2[1] * b1[0])) return false;
  if (sepAxis(a0, a1, a2, ae, b0, b1, b2, be, dx, dy, dz, by, a2[1] * b2[2] - a2[2] * b2[1], a2[2] * b2[0] - a2[0] * b2[2], a2[0] * b2[1] - a2[1] * b2[0])) return false;
  return true;
}

const who = (k: Key) => k.thumb ? 'a thumb key' : 'a finger key';
/** What stops these keys working, or nothing */
const sizeOf = (k: Key, p: Params, one: number) => [((k.w ?? 1) - 1) * p.pitch + one, ((k.h ?? 1) - 1) * p.pitch + one] as [number, number];
const capFoot = (k: Key, p: Params, grow: number) => k.knob ? [KNOB + grow, KNOB + grow] as [number, number] : sizeOf(k, p, 0).map((v, i) => v + SWITCHES[p.sw].keycap[i] + grow) as [number, number];
/** A key's cap, at rest and pressed */
const capOf = (k: Key, p: Params) => { const sw = SWITCHES[p.sw]; return boxIn(k.m, ...capFoot(k, p, 0), sw.top - sw.cap - sw.travel, sw.top); };
/** A key's switch body under the plate, pins and all */
const bodyOf = (k: Key, p: Params) => { const sw = SWITCHES[p.sw]; return boxIn(k.m, sw.hole + 2, sw.hole + 2, -p.plate - sw.below, -p.plate); };
/** World-frame tent and tilt applied to the plate (a hinged split base tents externally, so the case builds flat). */
const turnOf = (p: Params) => mul(ry(p.hinge && !PRESETS[p.preset]?.one ? 0 : p.tent), rx(p.tilt));
/** Smallest world-z component of a key's up axis (~88.9 deg): overlaps/jams start at up <= 0, flat faces at up = 0.001. */
const MIN_UP = 0.02;
/** Does any key tip near or past upright under the plate's tent and tilt? Needs no manifold or pairwise boxes. */
export function tipped(keys: Key[], p: Params): string | undefined {
  const turn = turnOf(p), t2 = turn[2], t6 = turn[6], t10 = turn[10];
  for (const k of keys) if (t2 * k.m[8] + t6 * k.m[9] + t10 * k.m[10] < MIN_UP) return `${who(k)} would tip past upright`;
}
export function broken(keys: Key[], p: Params): string | undefined {
  const tip = tipped(keys, p);
  if (tip) return tip;
  const sw = SWITCHES[p.sw], size = (k: Key, one: number) => sizeOf(k, p, one), cap = (k: Key, grow: number) => capFoot(k, p, grow);
  const caps = keys.map(k => capOf(k, p));
  const room = keys.map(k => boxIn(k.m, ...cap(k, 1) as [number, number], 0.01, 40));                           // what the case clears over it (geom.ts)
  const ring = keys.map(k => boxIn(k.m, ...size(k, sw.hole + 2) as [number, number], -p.plate, 0));              // the plate its switch clips into
  const bodies = p.bowl < -0.5 || p.dish < -0.5 ? keys.map(k => bodyOf(k, p)) : undefined;                       // convex arcs converge underneath; positive/flat results stay unchanged
  for (let i = 0; i < keys.length; i++) for (let j = 0; j < keys.length; j++) {
    if (i === j) continue;
    if (j > i && overlap(caps[i], caps[j])) return `${who(keys[i])}'s cap would hit ${who(keys[j])}'s`;
    if (overlap(room[i], ring[j])) return `${who(keys[i])}'s cap would cut away the plate ${who(keys[j])}'s switch clips into`;
    if (bodies && j > i && overlap(bodies[i], bodies[j])) return `${who(keys[i])}'s switch would hit ${who(keys[j])}'s underneath`;
  }
}

const f32Buf = new ArrayBuffer(4), f32View = new Float32Array(f32Buf), u32View = new Uint32Array(f32Buf);
/** Next representable float32 from `x` in direction `dir` (±1), at least 2 µm away when float32 ULP < 1 µm (|x| < 8.4) so STEP WELD (1e-6) cannot re-merge it. */
function stepF32(x: number, dir: number, steps = 1): number {
  f32View[0] = x;
  if (Math.abs(f32View[0]) < 8.4) return Math.fround(f32View[0] + dir * steps * 2e-6);
  u32View[0] += (dir > 0) !== ((u32View[0] >>> 31) !== 0) ? steps : -steps;
  return f32View[0];
}

let lastCleanSep = false;
/** Collapse exact-equal float32 vertices, separate any remaining un-weldable duplicate coordinates by 1 ULP, and flip collinear needles only where 2-manifold topology (2 faces per edge) holds. */
function cleanF32(posIn: Float32Array, idx: Uint32Array, sepSign = -1): Mesh {
  lastCleanSep = false;
  let pos = posIn;
  const nVert = pos.length / 3, keyToId = new Map<string, number>(), groups = new Map<string, number[]>(), remap = new Uint32Array(nVert);
  let hasDup = false;
  for (let v = 0; v < nVert; v++) {
    const key = `${pos[v * 3]},${pos[v * 3 + 1]},${pos[v * 3 + 2]}`;
    let id = keyToId.get(key);
    if (id === undefined) { id = v; keyToId.set(key, id); }
    else { hasDup = true; let g = groups.get(key); if (!g) groups.set(key, g = [id]); g.push(v); }
    remap[v] = id;
  }
  const dist2 = (a: number, b: number) => (pos[a * 3] - pos[b * 3]) ** 2 + (pos[a * 3 + 1] - pos[b * 3 + 1]) ** 2 + (pos[a * 3 + 2] - pos[b * 3 + 2]) ** 2;
  const crossLen = (a: number, b: number, c: number) => {
    const ux = pos[b * 3] - pos[a * 3], uy = pos[b * 3 + 1] - pos[a * 3 + 1], uz = pos[b * 3 + 2] - pos[a * 3 + 2];
    const vx = pos[c * 3] - pos[a * 3], vy = pos[c * 3 + 1] - pos[a * 3 + 1], vz = pos[c * 3 + 2] - pos[a * 3 + 2];
    return Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
  };
  let hasFlat = false;
  for (let t = 0; t < idx.length && !hasFlat; t += 3) if (crossLen(idx[t], idx[t + 1], idx[t + 2]) < 1e-9) hasFlat = true;
  if (!hasDup && !hasFlat) {
    const used = new Uint8Array(nVert);
    let nUsed = 0;
    for (let i = 0; i < idx.length; i++) if (!used[idx[i]]) { used[idx[i]] = 1; nUsed++; }
    if (nUsed === nVert) return { pos: pos.slice(), idx: idx.slice() };
  }
  let tris: [number, number, number][] = [];
  for (let t = 0; t < idx.length; t += 3) tris.push([idx[t], idx[t + 1], idx[t + 2]]);
  const turn = ([a, b, c]: [number, number, number]) => a < b && a < c ? `${a},${b},${c}` : b < c ? `${b},${c},${a}` : `${c},${a},${b}`;
  const whole = (ts: [number, number, number][]) => {
    const of = new Map<number, number>();
    for (let t = 0; t < ts.length; t++) for (let k = 0; k < 3; k++) {
      const e = ts[t][k] * nVert + ts[t][(k + 1) % 3];
      if (of.has(e)) return;
      of.set(e, t);
    }
    for (const e of of.keys()) { const b = e % nVert, a = (e - b) / nVert; if (!of.has(b * nVert + a)) return; }
    return of;
  };
  const applyMap = (ts: [number, number, number][], fn: (v: number) => number) => {
    const out: [number, number, number][] = [], touched: number[] = [];
    for (let i = 0; i < ts.length; i++) {
      const c = ts[i], a = fn(c[0]), b = fn(c[1]), d = fn(c[2]);
      if (a === b || b === d || a === d) continue;
      const idxOut = out.push([a, b, d]) - 1;
      if (a !== c[0] || b !== c[1] || d !== c[2]) touched.push(idxOut);
    }
    if (!touched.length) return out;
    const tVerts = new Uint8Array(nVert);
    for (const i of touched) { const c = out[i]; tVerts[c[0]] = 1; tVerts[c[1]] = 1; tVerts[c[2]] = 1; }
    const at = new Map<string, number[]>(), gone = new Set<number>();
    for (let i = 0; i < out.length; i++) {
      const tri = out[i];
      if (!tVerts[tri[0]] || !tVerts[tri[1]] || !tVerts[tri[2]]) continue;
      const list = at.get(turn([tri[0], tri[2], tri[1]]));
      if (list?.length) { gone.add(list.pop()!); gone.add(i); }
      else { const k = turn(tri); let l = at.get(k); if (!l) at.set(k, l = []); l.push(i); }
    }
    return gone.size ? out.filter((_, i) => !gone.has(i)) : out;
  };
  if (hasDup) {
    const allWelded = applyMap(tris, v => remap[v]);
    if (whole(allWelded)) {
      tris = allWelded;
    } else {
      const dupVerts = new Uint8Array(nVert);
      for (const vs of groups.values()) for (const v of vs) dupVerts[v] = 1;
      for (let pass = 0; pass < 12; pass++) {
        const round = new Map<number, Set<number>>(), moved = new Map<number, number>(), stale = new Set<number>();
        for (const c of tris) for (let k = 0; k < 3; k++) {
          const v = c[k];
          if (!dupVerts[v]) continue;
          let s = round.get(v); if (!s) round.set(v, s = new Set()); s.add(c[(k + 1) % 3]);
        }
        for (const c of tris) for (let k = 0; k < 3; k++) {
          const a = c[k], b = c[(k + 1) % 3];
          if (!dupVerts[a] || !dupVerts[b] || stale.has(a) || stale.has(b) || dist2(a, b) > 0 || [...round.get(a)!].filter(v => round.get(b)!.has(v)).length !== 2) continue;
          moved.set(a, b);
          for (const v of [a, b, ...round.get(a)!, ...round.get(b)!]) stale.add(v);
        }
        if (!moved.size) break;
        const cand = applyMap(tris, v => moved.get(v) ?? v);
        if (!whole(cand)) break;
        tris = cand;
      }
      // Linear-time group merge: test each duplicate-coordinate pair locally on incident triangles of (a, b).
      if (whole(tris)) {
        const inc: number[][] = Array.from({ length: nVert }, () => []);
        for (let t = 0; t < tris.length; t++) { inc[tris[t][0]].push(t); inc[tris[t][1]].push(t); inc[tris[t][2]].push(t); }
        const dead = new Set<number>();
        for (const vs of groups.values()) {
          const live = vs.filter(v => inc[v].some(t => !dead.has(t)));
          for (let i = 1; i < live.length; i++) {
            const a = live[i], b = live[0], patch = new Set<number>();
            for (const t of inc[a]) if (!dead.has(t)) patch.add(t);
            for (const t of inc[b]) if (!dead.has(t)) patch.add(t);
            const oldE = new Map<number, number>(), oldT: [number, number, number][] = [];
            for (const t of patch) {
              const c = tris[t]; oldT.push(c);
              for (let k = 0; k < 3; k++) { const e = c[k] * nVert + c[(k + 1) % 3]; oldE.set(e, (oldE.get(e) ?? 0) + 1); }
            }
            const nextT = applyMap(oldT, v => v === a ? b : v), newE = new Map<number, number>();
            for (const c of nextT) for (let k = 0; k < 3; k++) { const e = c[k] * nVert + c[(k + 1) % 3]; newE.set(e, (newE.get(e) ?? 0) + 1); }
            const touches = (u: number, v: number) => u === a || v === a || u === b || v === b;
            const glob = (e: number, rev: number, u: number, v: number) => ((oldE.has(e) || touches(u, v) || !oldE.has(rev)) ? 0 : 1) + (newE.get(e) ?? 0);
            let ok = true;
            for (const e of new Set([...oldE.keys(), ...newE.keys()])) {
              const v = e % nVert, u = (e - v) / nVert, rev = v * nVert + u;
              const g1 = glob(e, rev, u, v), g2 = glob(rev, e, v, u);
              if ((g1 !== 0 && g1 !== 1) || g1 !== g2) { ok = false; break; }
            }
            if (ok) {
              for (const t of patch) dead.add(t);
              for (const c of nextT) {
                const nt = tris.push(c) - 1;
                inc[c[0]].push(nt); inc[c[1]].push(nt); inc[c[2]].push(nt);
              }
            }
          }
        }
        if (dead.size) tris = tris.filter((_, t) => !dead.has(t));
      }
      // Any remaining live duplicate coordinates cannot be welded without creating 4-face non-manifold edges: separate by 1 float32 ULP along vertex normal.
      const live = new Uint8Array(nVert);
      for (const c of tris) { live[c[0]] = 1; live[c[1]] = 1; live[c[2]] = 1; }
      const rem: number[][] = [], taken = new Set<string>(), dupSet = new Set<number>();
      for (let v = 0; v < nVert; v++) if (live[v]) taken.add(`${pos[v * 3]},${pos[v * 3 + 1]},${pos[v * 3 + 2]}`);
      for (const vs of groups.values()) { const lv = vs.filter(v => live[v]); if (lv.length > 1) { rem.push(lv); lv.forEach(v => dupSet.add(v)); } }
      if (rem.length) {
        lastCleanSep = true;
        pos = posIn.slice();
        const nx = new Float64Array(nVert), ny = new Float64Array(nVert), nz = new Float64Array(nVert);
        for (const c of tris) {
          const [a, b, d] = c;
          if (!dupSet.has(a) && !dupSet.has(b) && !dupSet.has(d)) continue;
          const ux = pos[b * 3] - pos[a * 3], uy = pos[b * 3 + 1] - pos[a * 3 + 1], uz = pos[b * 3 + 2] - pos[a * 3 + 2];
          const vx = pos[d * 3] - pos[a * 3], vy = pos[d * 3 + 1] - pos[a * 3 + 1], vz = pos[d * 3 + 2] - pos[a * 3 + 2];
          const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
          for (const v of c) if (dupSet.has(v)) { nx[v] += cx; ny[v] += cy; nz[v] += cz; }
        }
        for (const lv of rem) for (let i = 1; i < lv.length; i++) {
          const v = lv[i], n = [nx[v], ny[v], nz[v]], axes = [0, 1, 2].sort((a, b) => Math.abs(n[b]) - Math.abs(n[a]));
          outer: for (let steps = 1; steps <= 4; steps++) for (const ax of axes) {
            const val = stepF32(pos[v * 3 + ax], (n[ax] >= 0 ? 1 : -1) * sepSign, steps);
            const p3 = [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]]; p3[ax] = val;
            const k = `${p3[0]},${p3[1]},${p3[2]}`;
            if (!taken.has(k)) { pos[v * 3 + ax] = val; taken.add(k); break outer; }
          }
        }
      }
    }
  }
  for (let pass = 0; pass < 12; pass++) {
    const of = whole(tris);
    if (!of) break;
    const gone = new Set<number>(), added: [number, number, number][] = [];
    for (let t = 0; t < tris.length; t++) {
      if (gone.has(t)) continue;
      const c = tris[t];
      if (crossLen(c[0], c[1], c[2]) >= 1e-9) continue;
      const ds = [dist2(c[0], c[1]), dist2(c[1], c[2]), dist2(c[2], c[0])], maxD = Math.max(ds[0], ds[1], ds[2]);
      const order = [0, 1, 2].filter(k => ds[k] >= maxD * 0.99).sort((i, j) => ds[j] - ds[i]);
      for (const k of order) {
        const a = c[k], b = c[(k + 1) % 3], p = c[(k + 2) % 3], u = of.get(b * nVert + a);
        if (u === undefined || u === t || gone.has(u)) continue;
        const q = tris[u].find(v => v !== a && v !== b);
        if (q === undefined || q === p || dist2(p, q) <= 1e-12 || of.has(p * nVert + q) || of.has(q * nVert + p)) continue;
        if (crossLen(a, q, p) < 1e-9 || crossLen(q, b, p) < 1e-9) continue;
        gone.add(t); gone.add(u); added.push([a, q, p], [q, b, p]);
        of.set(p * nVert + q, -1); of.set(q * nVert + p, -1);
        break;
      }
    }
    if (!gone.size) break;
    tris = [...tris.filter((_, i) => !gone.has(i)), ...added];
  }
  const outId = new Int32Array(nVert).fill(-1);
  let nOut = 0;
  for (let i = 0; i < tris.length; i++) for (let k = 0; k < 3; k++) { const v = tris[i][k]; if (outId[v] < 0) outId[v] = nOut++; }
  const outPos = new Float32Array(nOut * 3), outIdx = new Uint32Array(tris.length * 3);
  for (let v = 0; v < nVert; v++) if (outId[v] >= 0) {
    const o = outId[v] * 3;
    outPos[o] = pos[v * 3]; outPos[o + 1] = pos[v * 3 + 1]; outPos[o + 2] = pos[v * 3 + 2];
  }
  for (let i = 0; i < tris.length; i++) {
    outIdx[i * 3] = outId[tris[i][0]]; outIdx[i * 3 + 1] = outId[tris[i][1]]; outIdx[i * 3 + 2] = outId[tris[i][2]];
  }
  return { pos: outPos, idx: outIdx };
}

/** Check a Mesh exactly as a slicer reading binary STL sees it (vertices merged by exact float32 coordinate), plus STEP's 1 µm edge-weld guard. */
function slicerCheck({ pos, idx }: Mesh) {
  const nVert = pos.length / 3, coordId = new Uint32Array(nVert), ids = new Map<string, number>();
  for (let v = 0; v < nVert; v++) {
    const k = `${pos[v * 3]},${pos[v * 3 + 1]},${pos[v * 3 + 2]}`;
    let id = ids.get(k);
    if (id === undefined) { id = ids.size; ids.set(k, id); }
    coordId[v] = id;
  }
  const nC = ids.size, edges = new Map<number, number>();
  let flat = 0, vol = 0, hasShort = false;
  for (let t = 0; t < idx.length; t += 3) {
    const ia = idx[t], ib = idx[t + 1], ic = idx[t + 2];
    const ax = pos[ia * 3], ay = pos[ia * 3 + 1], az = pos[ia * 3 + 2];
    const bx = pos[ib * 3], by = pos[ib * 3 + 1], bz = pos[ib * 3 + 2];
    const cx = pos[ic * 3], cy = pos[ic * 3 + 1], cz = pos[ic * 3 + 2];
    const ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx - ax, vy = cy - ay, vz = cz - az;
    const da = coordId[ia], db = coordId[ib], dc = coordId[ic];
    if (Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) < 1e-9 || da === db || db === dc || dc === da) flat++;
    vol += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
    const e1 = da * nC + db, e2 = db * nC + dc, e3 = dc * nC + da;
    edges.set(e1, (edges.get(e1) ?? 0) + 1); edges.set(e2, (edges.get(e2) ?? 0) + 1); edges.set(e3, (edges.get(e3) ?? 0) + 1);
    if (!hasShort) {
      const wx = cx - bx, wy = cy - by, wz = cz - bz;
      if (ux * ux + uy * uy + uz * uz < 1e-12 || vx * vx + vy * vy + vz * vz < 1e-12 || wx * wx + wy * wy + wz * wz < 1e-12) hasShort = true;
    }
  }
  let open = 0, doubled = 0;
  for (const [e, count] of edges) {
    if (count > 1) doubled++;
    else { const b = e % nC, a = (e - b) / nC; if ((edges.get(b * nC + a) ?? 0) !== 1) open++; }
  }
  let stepBad = false;
  if (hasShort) {
    const same = new Map<number, number>(), find = (v: number): number => { const r = same.get(v); return r === undefined || r === v ? v : find(r); };
    const short = (a: number, b: number) => (pos[a * 3] - pos[b * 3]) ** 2 + (pos[a * 3 + 1] - pos[b * 3 + 1]) ** 2 + (pos[a * 3 + 2] - pos[b * 3 + 2]) ** 2 < 1e-12;
    for (let t = 0; t < idx.length; t += 3) for (let k = 0; k < 3; k++) { const a = idx[t + k], b = idx[t + (k + 1) % 3]; if (short(a, b)) same.set(find(a), find(b)); }
    if (same.size) {
      const turn = (a: number, b: number, c: number) => a < b && a < c ? `${a},${b},${c}` : b < c ? `${b},${c},${a}` : `${c},${a},${b}`;
      const raw: [number, number, number][] = [];
      for (let t = 0; t < idx.length; t += 3) { const a = find(idx[t]), b = find(idx[t + 1]), c = find(idx[t + 2]); if (a !== b && b !== c && a !== c) raw.push([a, b, c]); }
      const at = new Map<string, number>(), gone = new Set<number>();
      raw.forEach(([a, b, c], t) => { const twin = at.get(turn(a, c, b)); if (twin !== undefined && !gone.has(twin)) { gone.add(twin); gone.add(t); } else at.set(turn(a, b, c), t); });
      const use = new Map<number, number>();
      raw.forEach((c, t) => { if (!gone.has(t)) for (let k = 0; k < 3; k++) { const e = c[k] * nVert + c[(k + 1) % 3]; use.set(e, (use.get(e) ?? 0) + 1); } });
      for (const [e, n] of use) { const b = e % nVert, a = (e - b) / nVert; if (n !== 1 || use.get(b * nVert + a) !== 1) { stepBad = true; break; } }
    }
  }
  return { open, doubled, flat, vol, stepBad };
}

/** Signed volume and first volume moment (∫ x dV): catches opposite-sign volume errors that cancel out in scalar volume. */
function meshMoments(pos: Float32Array, idx: Uint32Array): [number, number, number, number] {
  let v = 0, mx = 0, my = 0, mz = 0;
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
    const ax = pos[a], ay = pos[a + 1], az = pos[a + 2];
    const bx = pos[b], by = pos[b + 1], bz = pos[b + 2];
    const cx = pos[c], cy = pos[c + 1], cz = pos[c + 2];
    const vt = (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
    v += vt; mx += vt * (ax + bx + cx) * 0.25; my += vt * (ay + by + cy) * 0.25; mz += vt * (az + bz + cz) * 0.25;
  }
  return [v, mx, my, mz];
}

/** Count of volume-guard fallback trips in mesh(), for automated gates/tests (not shown to users). */
export let meshGuardTrips = 0;

/** A solid's triangles, read back as a slicer or CAD reads them: sub-float32 slivers are collapsed in float64 first, loose fins
 *  (under 0.05 mm average thickness, preserving real interior voids) are dropped, and float32-collapsed edges/needles are cleaned.
 *  Candidates are ranked purely by zero-boolean checks (slicerCheck, volume, centred 1st moment, area, piece count) in a strict total order. */
export const mesh = (s: Manifold): Mesh => {
  const C = s.constructor as new (m: unknown) => Manifold, junk: Manifold[] = [];
  const v0 = s.volume(), maxDV = 0.5;
  const bb = s.boundingBox(), scale = Math.max(...bb.min.map(Math.abs), ...bb.max.map(Math.abs), 1);
  const tol = Math.max(1e-4, scale * 1e-6);                                  // ~8.4 x float32 ULP (scale * 2^-23), floor 0.1 µm
  const orig = s.asOriginal();
  junk.push(orig);
  let pre = s;
  const ladder: [Manifold, number][] = tol > 1e-4 ? [[orig, tol], [orig, 1e-4], [s, tol], [orig, 0]] : [[orig, tol], [s, tol], [orig, 0]];
  for (const [base, e] of ladder) {
    const c = e ? base.setTolerance(e) : base.simplify(0);
    junk.push(c);
    if (Math.abs(c.volume() - v0) <= maxDV) { pre = c; break; }
  }
  let g = pre.getMesh();
  const Mesh = g.constructor as new (o: object) => typeof g;
  const keepPieces = (pieces: Manifold[]) => pieces.filter(p => 2 * Math.abs(p.volume()) > 0.05 * p.surfaceArea());
  const joinPieces = (pieces: Manifold[], t?: number): Manifold => {
    if (pieces.length === 1) return pieces[0];
    if (pieces.every(p => p.volume() > 0)) return pieces.reduce((a, b) => { const c = a.add(b); junk.push(c); return c; });
    const ms = pieces.map(p => p.getMesh());
    let nV = 0, nT = 0;
    for (const gm of ms) { nV += gm.vertProperties.length; nT += gm.triVerts.length; }
    const vp = new Float32Array(nV), tv = new Uint32Array(nT);
    for (let vo = 0, to = 0, vBase = 0, j = 0; j < ms.length; j++) {
      const gm = ms[j]; vp.set(gm.vertProperties, vo);
      for (let i = 0; i < gm.triVerts.length; i++) tv[to + i] = gm.triVerts[i] + vBase;
      vo += gm.vertProperties.length; to += gm.triVerts.length; vBase += gm.vertProperties.length / 3;
    }
    const c = new C(new Mesh({ numProp: 3, vertProperties: vp, triVerts: tv, ...(t ? { tolerance: t } : {}) }));
    junk.push(c);
    return c;
  };
  let guarded = true, lastMan = pre, trippedRead: Manifold | undefined;
  for (let pass = 0; pass < 4; pass++) {
    const read = new C(new Mesh({ numProp: g.numProp, vertProperties: g.vertProperties, triVerts: g.triVerts, tolerance: tol }));
    junk.push(read);
    if (Math.abs(read.volume() - v0) > maxDV) { guarded = false; if (pass === 0 && read.status() === 'NoError') trippedRead = read; break; }
    const pieces = read.decompose(), keep = keepPieces(pieces);
    junk.push(...pieces);
    if (keep.length === pieces.length) { lastMan = read; g = read.getMesh(); if (pass) break; }
    else if (keep.length) {
      const next = joinPieces(keep, tol);
      if (Math.abs(next.volume() - v0) > maxDV) { guarded = false; break; }
      lastMan = next; g = next.getMesh();
    } else { guarded = false; break; }
  }
  if (guarded) {
    const tidy = lastMan.simplify(tol);
    junk.push(tidy);
    if (Math.abs(tidy.volume() - v0) <= maxDV) g = tidy.getMesh();
  }
  const sRaw = s.getMesh(), sArea = s.surfaceArea();
  const mS = meshMoments(sRaw.vertProperties, sRaw.triVerts);
  const c0x = v0 ? mS[1] / v0 : 0, c0y = v0 ? mS[2] / v0 : 0, c0z = v0 ? mS[3] / v0 : 0;
  let sKeptPos: number | undefined;
  const extraPosOf = (o: Manifold) => {
    const ps = o.decompose(); junk.push(...ps);
    const nPos = ps.filter(p => p.volume() > 0).length;
    if (nPos <= 1) return 0;
    if (sKeptPos === undefined) { const sp = s.decompose(); junk.push(...sp); sKeptPos = keepPieces(sp).filter(p => p.volume() > 0).length; }
    return Math.max(0, nPos - sKeptPos);
  };
  type Scored = { mesh: Mesh; o: Manifold; badEdge: number; stepBad: boolean; valid: boolean; extraPos: number; flat: number; sep: boolean; dv: number; dm: number; da: number; err: number };
  const evalCand = (cand: Mesh, checkPos: boolean, sep: boolean): Scored => {
    const chk = slicerCheck(cand);
    const me = new Mesh({ numProp: 3, vertProperties: cand.pos, triVerts: cand.idx });
    me.merge();
    const o = new C(me);
    junk.push(o);
    const valid = o.status() === 'NoError' && chk.vol > 0;
    let dv = Infinity, dm = Infinity, da = Infinity, extraPos = 999, cv = Infinity;
    if (valid) {
      dv = Math.abs(o.volume() - v0);
      cv = Math.abs(chk.vol - v0);
      da = Math.abs(o.surfaceArea() - sArea);
      const og = o.getMesh(), mO = meshMoments(og.vertProperties, og.triVerts);
      dm = Math.hypot(mO[1] - mO[0] * c0x, mO[2] - mO[0] * c0y, mO[3] - mO[0] * c0z) / scale;
      extraPos = checkPos ? extraPosOf(o) : 0;
    }
    return { mesh: cand, o, badEdge: chk.open + chk.doubled, stepBad: chk.stepBad, valid, extraPos, flat: chk.flat, sep, dv, dm, da, err: dv + dm + cv };
  };
  const done = (out: Mesh) => { for (const p of new Set(junk)) p.delete(); return out; };
  const fastOk = (sc: Scored) => sc.valid && !sc.badEdge && !sc.stepBad && !sc.flat && sc.dv <= 0.25 && sc.dm <= 0.25 && sc.da <= 200;
  const sc1 = guarded ? evalCand(cleanF32(g.vertProperties, g.triVerts, -1), false, lastCleanSep) : undefined;
  if (sc1 && fastOk(sc1)) return done(sc1.mesh);
  if (!guarded) meshGuardTrips++;
  const scRaw = evalCand(cleanF32(sRaw.vertProperties, sRaw.triVerts, -1), true, lastCleanSep);
  if (!scRaw.sep && !scRaw.extraPos && fastOk(scRaw)) return done(scRaw.mesh);
  // Strict lexicographic total order: topology clean > STEP clean > valid > no loose fins > no flat tris > error + sep penalty.
  const rank = (c: Scored) => [c.badEdge, +c.stepBad, +!c.valid, c.extraPos, c.flat, c.err + (c.sep ? 0.5 : 0)];
  let best = scRaw, bestR = rank(scRaw);
  const take = (sc: Scored) => {
    const r = rank(sc);
    for (let i = 0; i < r.length; i++) if (r[i] !== bestR[i]) { if (r[i] < bestR[i]) { best = sc; bestR = r; } return; }
  };
  if (scRaw.sep) take(evalCand(cleanF32(sRaw.vertProperties, sRaw.triVerts, 1), true, lastCleanSep));
  if (sc1) {
    if (sc1.valid) sc1.extraPos = extraPosOf(sc1.o);
    take(sc1);
  } else if (trippedRead) {
    const trS = trippedRead.simplify(tol); junk.push(trS);
    const trg = trS.getMesh();
    take(evalCand(cleanF32(trg.vertProperties, trg.triVerts, -1), true, lastCleanSep));
  }
  // 06d66fb-style read (preserving interior voids via keepPieces/joinPieces), cleaned.
  let g06 = sRaw;
  for (let pass = 0; pass < 4; pass++) {
    const read = new C(new Mesh({ numProp: g06.numProp, vertProperties: g06.vertProperties, triVerts: g06.triVerts })), pieces = read.decompose(), keep = keepPieces(pieces);
    junk.push(read, ...pieces);
    if (pass && keep.length === pieces.length) break;
    g06 = (keep.length === pieces.length || !keep.length ? read : joinPieces(keep)).getMesh();
  }
  const m06 = new C(new Mesh({ numProp: g06.numProp, vertProperties: g06.vertProperties, triVerts: g06.triVerts })), tidy06 = m06.simplify(1e-4);
  junk.push(m06, tidy06); g06 = tidy06.getMesh();
  take(evalCand(cleanF32(g06.vertProperties, g06.triVerts, -1), true, lastCleanSep));
  if (scRaw.valid) {
    const ps = scRaw.o.decompose(), kp = keepPieces(ps); junk.push(...ps);
    const oSimp = (kp.length === ps.length || !kp.length ? scRaw.o : joinPieces(kp)).simplify(1e-4);
    junk.push(oSimp);
    const og = oSimp.getMesh();
    take(evalCand(cleanF32(og.vertProperties, og.triVerts, -1), true, scRaw.sep || lastCleanSep));
  }
  return done(best.mesh);
};

/** The case. Where the screws go is decided before the walls exist: a spot whose boss turns out to have no wall to hold on to (under a
 *  bowled skin, say) is struck off and the case built again, twice at most. */
export function build(m: ManifoldToplevel, given: Params, parts: Part[]) {
  const p = settle(given), off: [number, number][] = [];
  for (let tries = 0; ; tries++) {
    const r = once(m, p, parts, off);
    if (!r.lost.length || tries === 2) return { ...r, passes: tries + 1 };   // passes: how many times the case was built (a test holds it to one)
    off.push(...r.lost);
  }
}
let shell: { key: string; skin: Manifold; underTop: Manifold; underSkin: Manifold; overBot: Manifold } | undefined;
function once(m: ManifoldToplevel, p: Params, parts: Part[], off: [number, number][]) {
  const { Manifold, CrossSection } = m, sw = SWITCHES[p.sw], warn: string[] = [], TOP = p.plate;
  const all = laidAll(m, p), { keys, tiles } = prune(m, all, p);
  const size = (k: Key, one: number): [number, number] => [((k.w ?? 1) - 1) * p.pitch + one, ((k.h ?? 1) - 1) * p.pitch + one];
  const cap = (k: Key, grow = 0): [number, number] => k.knob ? [KNOB + grow, KNOB + grow] : size(k, 0).map((v, i) => v + sw.keycap[i] + grow) as [number, number];   // the key's cap footprint
  const box = (k: Key, wide: [number, number], lo: number, hi: number) => Manifold.cube([...wide, hi - lo], true).translate([0, 0, (lo + hi) / 2]).transform(k.m as never);
  // Cherry plate-mount stabilizers under every key 2u and wider: the two housings' cutout (6.75 x 12.3, 0.62 toward the front) and how far each
  // sits from the key's centre, off the vendored keyswitch-kicad-library footprints (Stabilizer_Cherry_MX_*.kicad_mod, its plate layer). MX only.
  // Thumb keys run without, as the split boards that have 2u ones do.
  // ponytail: 2u to 2.75u, 6.25u and 7u, what a 60% takes; 3u to 6u have their own spacings, add them when a board has one. The housing is
  // given the switch's own depth under the plate; unproven until printed
  const stabs = (k: Key) => stabsOf(k, p.sw);
  const stab = (k: Key, x: number, grow: number, lo: number, hi: number) => Manifold.cube([6.75 + grow, 12.3 + grow, hi - lo], true).translate([x, -0.62, (lo + hi) / 2]).transform(k.m as never);
  if (p.sw !== 'mx' && keys.some(k => !k.thumb && (k.w ?? 1) >= 2)) warn.push('Keys 2u and wider need stabilizers: their cutouts are made for MX switches only.');
  const stuck = broken(keys, p);                                     // limits.ts: true 3D boxes, so a leaning cap is not taken for its square
  if (stuck) warn.push(`The keys do not work: ${stuck}. ${stuck.includes('upright') ? 'Use less tent, tilt or bowl.' : 'Move the thumb cluster, or the keys you moved, apart.'}`);

  // ---- plate frame: the switches, and every part as its convex hull and its opening (openings.ts)
  const { hulls, grown, ports, shy, rod, threaded, none, tall } = openings(m, parts, p);
  // on its own PCB: the board's real outline at its depth, and the room its sockets and pins take under it, count as switch body
  const board = onPcb(p) ? new CrossSection([PCBS[p.preset].outline as [number, number][]], 'EvenOdd') : undefined;
  const pcbHi = -(sw.pcb ?? 0), pcbLo = pcbHi - PCB.thick, slab = (cs: CrossSection, lo: number, hi: number) => cs.extrude(hi - lo).translate([0, 0, lo]);
  const pcb = board && slab(board, pcbLo, pcbHi);
  const bodies = Manifold.union([...keys.flatMap(k => [box(k, [sw.hole + 2, sw.hole + 2], -TOP - sw.below, -TOP), ...stabs(k).map(x => stab(k, x, 2, -TOP - sw.below, -TOP))]), ...(board ? [pcb!, slab(board.offset(-0.5), pcbLo - PCB.under, pcbLo)] : [])]);
  parts.forEach((q, i) => { if (hulls[i].intersect(bodies).volume() > 1) warn.push(`${label(q.name)} is inside the switches.`); });

  // ---- world frame: tent and tilt, lifted until the lowest switch or part is 1 mm off the floor. Walls are VERTICAL here, so the case
  // lowers straight over the parts and the bottom plate.
  const turn = turnOf(p);
  // how far a tile's free edge stands out past its key: air, plus the sideways swing of a leaning switch body, so it clears the vertical wall
  const margin = (k: Key) => { const up = mul(turn, k.m)[10]; return p.gap + 0.6 + Math.min(15, (TOP + sw.below) * Math.sqrt(1 - up * up) / up); };
  const convex = p.bowl < 0 || p.dish < 0;
  // convex (negative) bowls lean the lowest outer keys, so divide by the key's world-z cosine to keep the full lip + 0.5 clearance straight down; positive/flat stays byte-identical
  const overLip = tiles.map(k => box(k, size(k, p.pitch + 2 * (margin(k) + p.wall)), -TOP - (convex || p.soft > 0 ? (p.lip + 0.5) / mul(turn, k.m)[10] : p.lip + 0.5), -TOP));   // the plate's underside, wall strip included (the lip runs under it where a notch is closed), clears the bottom plate's lip
  const lipNeed = -Manifold.union(overLip).transform(turn as never).boundingBox().min[2];
  const needLift = Math.max(1 - Manifold.union([bodies, ...hulls]).transform(turn as never).boundingBox().min[2], lipNeed);
  // held too low would send a switch or part through the floor: build at needLift and report what drove it
  let needBy: string | undefined;
  if (p.lift > 0 && p.lift < needLift) {
    let best = 1 - bodies.transform(turn as never).boundingBox().min[2];
    needBy = 'the switches';
    if (lipNeed > best) { best = lipNeed; needBy = 'the plate'; }
    parts.forEach((q, i) => { const v = 1 - hulls[i].transform(turn as never).boundingBox().min[2]; if (v > best) { best = v; needBy = label(q.name); } });
  }
  const plate = mul(move(0, 0, p.lift > 0 ? Math.max(p.lift, needLift) : needLift), turn);
  const W = (s: Manifold) => s.transform(plate as never);
  const grownW = grown.map(W), n = [plate[8], plate[9], plate[10]], at = n[0] * plate[12] + n[1] * plate[13] + n[2] * plate[14];
  const under = (cs: CrossSection, z: number) => cs.isEmpty() ? none : tall(cs).trimByPlane([-n[0], -n[1], -n[2]], -at - z);   // the column, up to plate level z

  // the SKIN: a plate tile under every kept or blank key, in the key's own frame, and webs hulled between neighbours' edges, so it follows a bowl.
  // Tiles reach past the keys on the layout's outer sides by the margin plus the wall, which that strip carries.
  const frames = tiles.map(k => mul(plate, k.m)), reach = (k: Key) => margin(k) + p.wall;
  const free = tiles.map((k, i) => [!tiles.some(q => q.side === i), k.side === undefined, !tiles.some(q => q.up === i), k.up === undefined]);   // left, right, bottom, top
  const corner = (i: number, sx: number, sy: number): [number, number, number] => {
    const k = tiles[i], out = (side: number) => free[i][side] ? reach(k) : 0.02;   // 0.02 into a neighbour: tiles that only TOUCH (a flat grid) do not fuse into one solid
    return [i, sx * ((k.w ?? 1) * p.pitch / 2 + out(sx < 0 ? 0 : 1)), sy * ((k.h ?? 1) * p.pitch / 2 + out(sy < 0 ? 2 : 3))];
  };
  const pieces = tiles.map((_, i) => [corner(i, -1, -1), corner(i, 1, -1), corner(i, 1, 1), corner(i, -1, 1)]);
  tiles.forEach((k, i) => {
    const { up, side } = k, far = side === undefined ? undefined : tiles[side].up;
    if (up !== undefined) pieces.push([corner(i, -1, 1), corner(i, 1, 1), corner(up, 1, -1), corner(up, -1, -1)]);
    if (side !== undefined) pieces.push([corner(i, 1, -1), corner(i, 1, 1), corner(side, -1, 1), corner(side, -1, -1)]);
    if (up !== undefined && side !== undefined && far !== undefined && tiles[up].side === far) pieces.push([corner(i, 1, 1), corner(up, 1, -1), corner(far, -1, -1), corner(side, -1, 1)]);
  });
  const drop = (v: V3): V3 => [v[0], v[1], v[2] - BIG], rise = (v: V3): V3 => [v[0], v[1], v[2] + BIG];
  const tops = pieces.map(c => c.map(([i, x, y]) => pt(frames[i], x, y, 0))), bots = pieces.map(c => c.map(([i, x, y]) => pt(frames[i], x, y, -TOP)));
  // the thumb cluster sits on its own plane: where its tiles and the fingers' overlap in plan, fill from the lower underside to the higher top, so the step between them is closed
  const col = (thumb: boolean, face: V3[][], far: number) => Manifold.union(pieces.flatMap((c, i) => !!tiles[c[0][0]].thumb === thumb ? [Manifold.hull([...face[i], ...face[i].map(v => [v[0], v[1], v[2] + far] as V3)])] : []));
  // the skin and what is under it are a third of a build, and most sliders (floor, lip, screws, grills, seats) leave them as they were:
  // kept from the last build while their corners are the same, to the last digit
  const shellKey = JSON.stringify([tops, bots, pieces.map(c => !!tiles[c[0][0]].thumb)]);
  if (shell?.key !== shellKey) {
    if (shell) for (const s of [shell.skin, shell.underTop, shell.underSkin, shell.overBot]) { kept.delete(s); s.delete(); }
    const step = tiles.some(k => k.thumb) ? [col(false, tops, -BIG).intersect(col(true, bots, BIG)), col(true, tops, -BIG).intersect(col(false, bots, BIG))] : [];
    const skin = Manifold.union([...pieces.map((_, i) => Manifold.hull([...tops[i], ...bots[i]])), ...step]);
    const underTop = Manifold.union(pieces.map((_, i) => Manifold.hull([...tops[i], ...bots[i], ...tops[i].map(drop), ...bots[i].map(drop)])));   // everything below the skin's top
    const overBot = Manifold.union([...pieces.map((_, i) => Manifold.hull([...tops[i], ...bots[i], ...tops[i].map(rise), ...bots[i].map(rise)])), ...step]);    // skin and everything above its underside
    shell = { key: shellKey, skin, underTop, underSkin: underTop.subtract(skin), overBot };                                                        // and below its underside
    for (const s of [skin, underTop, shell.underSkin, overBot]) kept.add(s);
  }
  const { skin, underTop, underSkin, overBot } = shell;

  // plan: the roof is the skin seen from above (closing any sub-10nm 180-deg projection hairpin slit), the window is the roof less the wall; round them a flat DECK at plate level covers the parts
  const hasHairpin = (cs: CrossSection) => (cs.toPolygons() as [number, number][][]).some(r => r.some((b, i) => {
    const a = r[(i - 1 + r.length) % r.length], c = r[(i + 1) % r.length], ux = b[0] - a[0], uy = b[1] - a[1], vx = c[0] - b[0], vy = c[1] - b[1];
    const lu = Math.hypot(ux, uy), lv = Math.hypot(vx, vy);
    return lu > 0.01 && lv > 0.01 && (ux * vx + uy * vy) / (lu * lv) < -0.9999 && Math.abs(ux * vy - uy * vx) / Math.max(lu, lv) < 1e-5;
  }));
  const rawRoof = skin.project(), roofW = hasHairpin(rawRoof) ? rawRoof.offset(1e-3, 'Miter', 10).offset(-1e-3, 'Miter', 10) : rawRoof, windowW = roofW.offset(-p.wall, 'Round');
  // a button or knob gets a wall and 1 mm round it, so the hollow under the deck reaches under it and its post has room
  const partNeeds = [
    ...shy.map((g, i) => parts[i].stem !== undefined && parts[i].matrix[10] > 0.999 ? W(g).project().offset(p.wall + 1, 'Round') : W(g).project()),
    ...(board ? [W(slab(board.offset(0.5), pcbLo, pcbHi)).project()] : []),
  ];
  const round = CrossSection.union([windowW, ...partNeeds]);   // the case goes round the PCB too
  const need = PRESETS[p.preset]?.slab ? round.hull() : round;      // a slab (a typing deck): one straight-sided case round keys and parts, no bays between the parts
  // under each nose the wall is left out of the case, from the floor up, and belongs to the bottom plate instead: the case still lifts straight off
  const noses = grown.flatMap((g, i) => {
    if (shy[i] === g) return [];
    const q = parts[i], raw = threaded(q) ? g.subtract(shy[i]).add(rod(q, q.mount![1] + 0.5).transform(q.matrix as never)) : g.subtract(shy[i]), n = W(raw);
    return n.isEmpty() ? [] : [{ plan: n.project(), top: n.boundingBox().max[2], plateTop: raw.boundingBox().max[2] }];
  });
  // close wider until a detached cluster joins the rest. Closing can shut an inlet's narrow mouth and leave its wide inside as a hole in
  // the outline (Draculad, between its thumbs and the grid): a hole there gets no skin, deck or wall, so it is filled, and decked
  const filled = (c: CrossSection) => new CrossSection((c.toPolygons() as [number, number][][]).filter(r => r.reduce((s, a, i) => s + a[0] * r[(i + 1) % r.length][1] - r[(i + 1) % r.length][0] * a[1], 0) > 0), 'Positive');
  // a soft case: the fingers and the thumbs each wrapped in one clean line (one-piece boards: one hull, no thumb sweep),
  // the notch between them drawn as a wide sweep, and the whole let out by `soft`. A hinged base needs a straight outer wall (`tuck = 0`).
  const one = !!PRESETS[p.preset]?.one;                          // a one-piece board has no outer edge to tent on: it would tip over sideways
  const facet = p.soft > 0 && p.finish === 'poly', classic = p.finish === 'classic';
  const soft = p.soft, roll = classic ? 2 : Math.min(soft * 0.6, 5), tuck = p.hinge && !one || classic ? 0 : soft * 0.6, SWEEP = classic ? 12 : 30;
  const softReach = (tuck > 0 ? tuck : roll) + p.wall, polyInset = facet && tuck > 0 ? 0.15 * tuck : 0;   // straight hinge/classic wall stays wall + roll thick; poly's inward crease reaches 1.15*tuck
  const innerReach = !facet && tuck === 0 && roll <= TOP ? Math.max(p.wall, roll + 0.15) : softReach;   // classic's 2 mm top roll stays >= wall thick over a wall-thick straight shaft (corner R >= roll + 0.15)
  const wrapped = (thumb: boolean) => tiles.flatMap((k, i) => !!k.thumb === thumb ? [...tops[i], ...bots[i]].map(([x, y]): [number, number] => [x, y]) : []);
  const close = (need: CrossSection, extra: CrossSection[] = []) => {
    if (soft) {
      const extras = [...partNeeds, ...extra], pad = (facet ? softReach + polyInset + 2 : innerReach) - soft + 0.35;
      const toIn = (o: CrossSection, seg = 32) => facet
        ? filled(o).simplify(4).offset(2, 'Miter', 2).offset(-softReach, 'Miter', 2)
        : filled(o).simplify(0.02).offset(-innerReach, 'Round', 2, seg);
      const hasT = tiles.some(k => k.thumb), hasF = tiles.some(k => !k.thumb);
      if (one || PRESETS[p.preset]?.slab || !hasT || !hasF) {
        let H = CrossSection.hull([tiles.flatMap((_, i) => [...tops[i], ...bots[i]].map(([x, y]): [number, number] => [x, y]))]);
        let curIn = toIn(H.offset(soft, 'Round', 2, 24), 24);
        for (const fp of extras) {
          if (fp.subtract(curIn).area() < 1e-3) continue;
          H = CrossSection.hull([H, pad > 0 ? fp.offset(pad, 'Round', 2, 16) : fp]);
          curIn = toIn(H.offset(soft, 'Round', 2, 24), 24);
        }
        const fSeg = facet ? 48 : 32;
        let fin = toIn(H.offset(soft, 'Round', 2, fSeg), fSeg);
        if (facet && extras.length && need.subtract(fin).area() >= 1e-3) {
          H = CrossSection.hull([H, need.subtract(fin).offset(Math.max(1.5, pad), 'Round', 2, 16)]);
          fin = toIn(H.offset(soft, 'Round', 2, fSeg), fSeg);
        }
        return fin.add(need).simplify(facet ? 0.05 : 0.02);
      }
      const baseR = classic ? SWEEP : Math.max(SWEEP, soft + 20.5);
      const makeO = (hf: CrossSection, ht: CrossSection, R: number, seg = facet ? 64 : 32) => {
        const u = CrossSection.union([roofW, hf, ht]);
        for (let r = R; r <= 400; r += 30) {
          const c = filled(u.offset(r, 'Round', 2, seg).offset(soft - r, 'Round', 2, seg));
          if (c.decompose().length === 1) return c;
        }
        return filled(CrossSection.hull([hf, ht]).offset(soft, 'Round', 2, Math.min(seg, 48)));
      };
      let Hf = CrossSection.hull([wrapped(false)]), Ht = CrossSection.hull([wrapped(true)]), sweepR = baseR;
      if (extras.length) {
        let o = makeO(Hf, Ht, sweepR, 24), curIn = toIn(o, 24);
        for (const fp of extras) {
          if (fp.subtract(curIn).area() < 1e-3) continue;
          const fpH = pad > 0 ? fp.offset(pad, 'Round', 2, 16) : fp;
          const HfA = CrossSection.hull([Hf, fpH]), oA = makeO(HfA, Ht, sweepR, 24);
          const HtB = CrossSection.hull([Ht, fpH]), oB = makeO(Hf, HtB, sweepR, 24);
          // forbid a cluster hull from tunneling across the other cluster and poking out its far side as a lump
          const crossA = HfA.subtract(Ht).decompose().length > 1, crossB = HtB.subtract(Hf).decompose().length > 1;
          const growA = crossA && !crossB ? Infinity : oA.area() - o.area();
          const growB = crossB && !crossA ? Infinity : oB.area() - o.area();
          let oC: CrossSection | undefined, bestR = sweepR, growC = Infinity;
          const fullO = CrossSection.hull([Hf, Ht]).offset(soft, 'Round', 2, 24);
          if (fp.subtract(toIn(fullO, 24)).area() < 1e-3) {
            let lo = sweepR, hi = 0;
            for (const cand of [sweepR + 10, sweepR + 25, sweepR + 45, sweepR + 75, sweepR + 120, sweepR + 200, 400]) {
              const c = makeO(Hf, Ht, cand, 24);
              if (fp.subtract(toIn(c, 24)).area() < 1e-3) { hi = cand; oC = c; break; }
              lo = cand;
            }
            if (hi > 0) {
              bestR = hi;
              for (let it = 0; it < 3 && hi - lo > 4; it++) {
                const mid = (lo + hi) / 2, c = makeO(Hf, Ht, mid, 24);
                if (fp.subtract(toIn(c, 24)).area() < 1e-3) { hi = mid; bestR = mid; oC = c; } else lo = mid;
              }
              growC = oC!.area() - o.area();
            }
          }
          if (oC && growC <= Math.min(growA, growB) * 1.15) { sweepR = bestR; o = oC; }
          else if (growA <= growB) { Hf = HfA; o = oA; }
          else { Ht = HtB; o = oB; }
          curIn = toIn(o, 24);
        }
      }
      let fin = toIn(makeO(Hf, Ht, sweepR, 64), 48);
      if (facet && extras.length && need.subtract(fin).area() >= 1e-3) {
        const leak = need.subtract(fin).offset(Math.max(1.5, pad), 'Round', 2, 16);
        const HfA = CrossSection.hull([Hf, leak]), HtB = CrossSection.hull([Ht, leak]);
        const fA = toIn(makeO(HfA, Ht, sweepR, 64), 48), fB = toIn(makeO(Hf, HtB, sweepR, 64), 48);
        fin = (HtB.subtract(Hf).decompose().length > 1 || fA.area() <= fB.area()) ? fA : fB;
      }
      return fin.add(need).simplify(facet ? 0.05 : 0.02);
    }
    for (const r of [CLOSE, 10, 16]) { const c = need.offset(r, 'Round').offset(-r, 'Round'); if (c.decompose().length === 1) return filled(c); }
    return filled(need.offset(24, 'Round').offset(-24, 'Round'));
  };
  // a soft case's top: one smooth surface over the key plate, a parabola fitted through the fingers' plate corners (a bowl's arcs are near enough
  // one) and a plane through the thumbs', melted into each other by distance, and lifted to clear them all by the well depth
  const topOf = () => {
    const rim = Math.max(p.rim, 1), solve = (A: number[][], b: number[]) => { const k = b.length; for (let i = 0; i < k; i++) { let q = i; for (let r = i; r < k; r++) if (Math.abs(A[r][i]) > Math.abs(A[q][i])) q = r; [A[i], A[q]] = [A[q], A[i]]; [b[i], b[q]] = [b[q], b[i]]; for (let r = 0; r < k; r++) if (r !== i) { const f = A[r][i] / A[i][i]; for (let c = i; c < k; c++) A[r][c] -= f * A[i][c]; b[r] -= f * b[i]; } } return b.map((v, i) => v / A[i][i]); };
    const allCorners: [number, number, number][] = [];
    const fits = [false, true].flatMap(thumb => {
      const ks = keys.filter(k => !!k.thumb === thumb); if (!ks.length) return [];
      const at3 = ks.flatMap(k => { const [w, h] = cap(k, 1.6), M = mul(plate, k.m); return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => pt(M, a * w / 2, b * h / 2, 0)); });
      allCorners.push(...at3);
      const cx = at3.reduce((t, v) => t + v[0], 0) / at3.length, cy = at3.reduce((t, v) => t + v[1], 0) / at3.length, S = 40;
      const row = (x: number, y: number) => { const u = (x - cx) / S, v = (y - cy) / S; return thumb ? [1, u, v] : [1, u, v, u * u, u * v, v * v]; }, k = thumb ? 3 : 6;
      const A = Array.from({ length: k }, () => Array(k).fill(0) as number[]), b = Array(k).fill(0) as number[];
      for (const v of at3) { const r = row(v[0], v[1]); for (let i = 0; i < k; i++) { b[i] += r[i] * v[2]; for (let j = 0; j < k; j++) A[i][j] += r[i] * r[j]; } }
      for (let i = 0; i < k; i++) A[i][i] += 1e-6;
      const c = solve(A, b);
      const fn = thumb
        ? (x: number, y: number) => c[0] + c[1] * (x - cx) / S + c[2] * (y - cy) / S
        : (x: number, y: number) => { const u = (x - cx) / S, v = (y - cy) / S; return c[0] + c[1] * u + c[2] * v + c[3] * u * u + c[4] * u * v + c[5] * v * v; };
      let up = 0;
      for (const v of at3) { const d = v[2] - fn(v[0], v[1]); if (d > up) up = d; }
      const ctrs = ks.map(q => pt(mul(plate, q.m), 0, 0, 0));
      const xs = new Float64Array(ctrs.map(v => v[0])), ys = new Float64Array(ctrs.map(v => v[1]));
      return [{ f: (x: number, y: number) => fn(x, y) + up, xs, ys }];
    });
    const lean = rim / n[2], floorZ = p.lip + 3.5;
    const smin = (xs: Float64Array, ys: Float64Array, x: number, y: number, tau = 2.2) => {
      let lo = Infinity;
      for (let i = 0; i < xs.length; i++) { const d = Math.hypot(xs[i] - x, ys[i] - y, 1); if (d < lo) lo = d; }
      let s = 0;
      for (let i = 0; i < xs.length; i++) { const d = Math.hypot(xs[i] - x, ys[i] - y, 1); s += Math.exp((lo - d) / tau); }
      return lo - tau * Math.log(s);
    };
    const rawUnclamped = fits.length === 1
      ? (x: number, y: number) => fits[0].f(x, y) + lean
      : (x: number, y: number) => {
          const f0 = fits[0], f1 = fits[1];
          const d0 = smin(f0.xs, f0.ys, x, y), d1 = smin(f1.xs, f1.ys, x, y);
          const lo = d0 < d1 ? d0 : d1, w0 = Math.exp((lo - d0) / 9), w1 = Math.exp((lo - d1) / 9);
          return (f0.f(x, y) * w0 + f1.f(x, y) * w1) / (w0 + w1) + lean;
        };
    const raw = (x: number, y: number) => Math.max(floorZ, rawUnclamped(x, y));
    // ensure the blended surface never dips under any key's plate corner (can happen at the finger/thumb seam on deep bowls like Glove80)
    const bumps: [number, number, number][] = [];
    for (const [cx, cy, cz] of allCorners) {
      const def = cz + 0.15 - raw(cx, cy);
      if (def > 0) bumps.push([cx, cy, def]);
    }
    const bumped = !bumps.length ? raw : (x: number, y: number) => {
      let z = raw(x, y), add = 0;
      for (let i = 0; i < bumps.length; i++) {
        const dx = x - bumps[i][0], dy = y - bumps[i][1], d2 = dx * dx + dy * dy;
        if (d2 < 3200) { const v = bumps[i][2] * Math.exp(-d2 / 200); if (v > add) add = v; }
      }
      return z + add;
    };
    // on steep negative bowls or 40-deg tents, keep the deck's underside strictly above the bottom plate's lip (and >= 2.2 mm off the bed so flare/roll never collapse to a < 1 mm wing)
    const lipCheck = Math.max(p.lip, 1.4) + TOP * 2.5 + 3;
    return (x: number, y: number) => {
      const z = bumped(x, y);
      if (z >= lipCheck) return z;
      const gx = rawUnclamped(x + 0.5, y) - rawUnclamped(x - 0.5, y), gy = rawUnclamped(x, y + 0.5) - rawUnclamped(x, y - 0.5);
      return Math.max(z, Math.max(p.lip + 0.8, 2.2) + (TOP + 0.3) * Math.hypot(1, gx, gy));
    };
  };
  const smoothTop = soft ? topOf() : () => 0;
  // poly: the same top as flat triangles, read off a coarse grid laid a little high so it still clears every key
  const PG = 17, gridZ = new Map<string, number>(), gz = (i: number, j: number) => { const k = `${i},${j}`; let v = gridZ.get(k); if (v === undefined) gridZ.set(k, v = smoothTop(i * PG, j * PG) + 0.6); return v; };
  const topAt = !facet ? smoothTop : (x: number, y: number) => { const i = Math.floor(x / PG), j = Math.floor(y / PG), u = x / PG - i, v = y / PG - j; return u > v ? gz(i, j) + u * (gz(i + 1, j) - gz(i, j)) + v * (gz(i + 1, j + 1) - gz(i + 1, j)) : gz(i, j) + v * (gz(i, j + 1) - gz(i, j)) + u * (gz(i + 1, j + 1) - gz(i, j + 1)); };
  // the bottom plate's screws: bosses against the wall, wherever nothing hangs within their height of the floor
  // (switches and openings only count where they hang that low; a part counts at any height, since the case has to lift off over it).
  // Where a boss found room only outside the outline (a flat case), the outline grows an ear round it
  const hung = Manifold.union([W(bodies), ...ports.map(W)]).trimByPlane([0, 0, -1], -SCREWS[p.screw].tall - 1);
  // screws through the PCB's own holes (as many as asked for, as far apart as they go, less any struck off), or along the wall
  const pcbHoles = board ? PCBS[p.preset].holes.map(([x, y]): [number, number] => [x, y]) : [];
  const holed = pcbHoles.length ? spread(pcbHoles.filter(h => !off.some(o => Math.hypot(o[0] - h[0], o[1] - h[1]) < 0.01)), p.screws, 0) : undefined;
  const closedNeed = soft ? close(need) : undefined;
  const wallPorts = soft ? ports.filter((_, i) => [-2, -3, -7, -8].includes(parts.filter(q => q.port)[i].port!)).map(q => W(q).project()) : [];
  const pick = (allowEar = !soft, base = closedNeed ?? close(need)) => holed ? [] : screwSpots(base, CrossSection.union([...(hung.isEmpty() ? [] : [hung.project()]), ...grownW.map(g => g.project()), ...wallPorts, ...off.map(at => CrossSection.circle(SCREWS[p.screw].r, 16).translate(at)),
    ...(board ? [W(pcb!).project()] : [])]), p.screws, SCREWS[p.screw], p.wall, allowEar ? (board ? SCREWS[p.screw].r + 0.6 : undefined) : -into(SCREWS[p.screw], p.wall));
  // an ear is the hull of the boss's ring and the outline round it, so it squares the corner out instead of standing on it as a lump
  const ear = (at: [number, number]) => CrossSection.hull([CrossSection.circle(into(SCREWS[p.screw], p.wall), 32).translate(at), need.intersect(CrossSection.circle(3 * SCREWS[p.screw].r, 32).translate(at))]);
  // only a boss that stands out of the outline gets one: an ear on a boss already in from the wall (an outside corner's) grew the outline
  // over it, and it was struck for want of wall, and the case built again
  const deep = (closedNeed ?? close(need)).offset(0.01 - into(SCREWS[p.screw], p.wall), 'Round').toPolygons() as [number, number][][], eared = ([x, y]: [number, number]) => !within(deep, x, y);
  // and an ear in a notch closes round its own boss (the outline on both sides of it is in the hull): under 0.15 of the boss left out of
  // it, the most a wall could hold, it is struck here, in plan, instead of after a whole case is built round it. ponytail: the held check
  // below still has the last word; this only spares it the cases the plan already decides
  const boss = (at: [number, number]) => CrossSection.circle(SCREWS[p.screw].r, 32).translate(at);
  const lowSpot = ([x, y]: [number, number]) => {
    if (!soft) return false;
    const r = SCREWS[p.screw].r, needZ = SCREWS[p.screw].tall + 1.5;
    return topAt(x, y) < needZ || topAt(x + r, y) < needZ || topAt(x - r, y) < needZ || topAt(x, y + r) < needZ || topAt(x, y - r) < needZ;
  };
  let innerSoft = closedNeed;
  const pickSoft = () => {
    if (!soft) return pick(true);
    let s = pick(false, innerSoft!);
    if (s.length < p.screws && !holed) {
      const es = pick(true, innerSoft!).filter(eared);
      if (es.length) {
        innerSoft = close(need, es.map(ear));
        s = pick(false, innerSoft);
      }
      if (s.length < p.screws) s = pick(true, innerSoft!);
    }
    return s;
  };
  let spots = pickSoft();
  for (let k = 0; k < (soft ? 4 : 2); k++) {
    const shut = spots.filter(at => (eared(at) && boss(at).subtract(need.add(ear(at))).area() < 0.15 * boss(at).area()) || lowSpot(at));
    if (!shut.length) break;
    off.push(...shut); spots = pickSoft();
  }
  const out = spots.filter(eared);
  const ears = CrossSection.union(out.map(at => ear(at).offset(p.wall + 1, 'Round')));
  let innerW = soft
    ? innerSoft!
    : close(CrossSection.union([need, ...out.map(ear)]));
  const level0 = tiles.every(k => Math.abs(k.m[14]) < 1e-6 && k.m[10] > 0.999999);
  const mendHole = (c: CrossSection) => level0
    ? under(c.offset(0.05), 0).subtract(under(c.offset(0.05), -TOP))                               // every key in one plane: a piece of that plate
    : Manifold.hull([skin.intersect(tall(c.offset(1.2)))]).intersect(tall(c.offset(0.05)));       // ponytail: in a bowl, the hull of the skin either side. Its edges can ramp; patch per tile pair if a bowled board shows it

  let outerW: CrossSection, footW: CrossSection, holesW: CrossSection, mends: Manifold[], roofM: CrossSection, level = p.rim;
  let plainParts: Manifold[] = [];
  let softRings: { ring: [number, number][]; dir: [number, number][]; foot: [number, number][] }[] = [];

  if (!soft) {
    // the deck: only where the outline runs past the roof (round parts, across notches). It sits at the rim's level, raised if need be so
    // its underside clears the bottom plate's lip at its own lowest point
    // crumbs of deck under 1.6 mm wide (the closing rounds the roof's inside corners) are dropped, outline and all: each one stood a fin of wall up to deck level
    // drop sub-1e-3 mm² subtraction crumbs before eroding: a ~1e-7 mm² crumb in gapsW makes Clipper2 offset(-0.8) return empty and drop real deck bridges
    const gapsW = innerW.offset(p.wall, 'Round').subtract(roofW), deckW = CrossSection.union([...gapsW.decompose().filter(c => c.area() > 1e-3).map(c => c.offset(-0.8).offset(0.8)), gapsW.intersect(ears)]);
    // a slit or pinhole THROUGH the plate (between tiles that stop just short of each other) is an interior hole of roof + deck, never
    // a bay on the perimeter. Filling holes closes every pinhole (including zero-width slits) in outerW so outerW.offset(-p.wall) cannot
    // grow a pillar in the cavity; holes over 0.02 mm² are bridged with skin, and roofM excludes them from deck and ring's wall collar
    const baseW = roofW.add(deckW.offset(0.02));
    outerW = filled(baseW); footW = outerW; holesW = outerW.subtract(baseW);   // 0.02 over the roof: a deck that only touches it can come out as its own island
    mends = holesW.decompose().filter(c => c.area() > 0.02).map(mendHole);
    roofM = holesW.isEmpty() ? roofW : roofW.add(holesW.offset(0.05));
    innerW = innerW.intersect(outerW.offset(-p.wall, 'Round'));
    if (outerW.decompose().length > 1) warn.push('Something is off on its own island: move it against the case.');
    const low = Math.min(...deckW.toPolygons().flat().map(([x, y]) => (at - TOP - n[0] * x - n[1] * y) / n[2]));
    level = Math.max(p.rim, (p.lip + 1.5 - low) * n[2]);
    // into the wall beside it by 0.4 (the wall stands that high there anyway): a deck cut off at the wall's face only touches it, and whether
    // a touch joins is the arithmetic's luck (a light's pod behind the keys came off when an ear 15 mm away moved the numbers)
    const deck = under(outerW, level).subtract(under(innerW, level - TOP)).subtract(tall(roofM.subtract(deckW.offset(0.4, 'Round'))));
    // the wall under the skin's edge. Its top FOLLOWS THE SKIN; it only rises to the deck beside a deck, or to the rim when one is asked for
    const beside = deckW.offset(p.wall + 0.2, 'Round');
    const crown = Manifold.union([underTop, under(beside, level), ...(p.rim > 0 ? [under(outerW, p.rim)] : [])]);
    const ring = tall(roofW.subtract(roofM.offset(-p.wall, 'Round'))).intersect(crown)
      .subtract(level > TOP && !deckW.isEmpty()
        ? underSkin.intersect(tall(innerW.subtract(beside))).add(under(innerW.intersect(beside), level - TOP).subtract(overBot))
        : underSkin.intersect(tall(innerW)).subtract(tall(beside).subtract(under(beside, level - TOP))).add(under(innerW, level - TOP).subtract(underTop)));   // hollow under the skin inside the outline; when level > TOP beside a deck, overBot keeps the step wall above the skin's underside
    plainParts = [deck, skin, ring, ...mends];
  } else {
    // soft outline: outerW is innerW dilated by softReach. Every point on outerW has a unique shortest segment to ∂innerW,
    // so moving inward along that segment by any d in [0, tuck] (or roll) is guaranteed simple (non-crossing) and at least `wall` outside innerW.
    const roofFilled = filled(roofW);
    holesW = roofFilled.subtract(roofW);
    mends = holesW.decompose().filter(c => c.area() > 0.02).map(mendHole);
    roofM = holesW.isEmpty() ? roofW : roofW.add(holesW.offset(0.05));
    outerW = facet ? filled(innerW.offset(softReach, 'Miter', 2)).simplify(0.3) : filled(innerW.offset(innerReach, 'Round', 2, 32)).simplify(0.04);
    // poly with parts: keep straight sides >= 8.5 mm by merging short miter-clip/part-made edges into sharp corners (never shrinks into innerW)
    if (facet && parts.length) {
      const minIn = innerW.offset(softReach - 0.3, 'Round', 2, 16);
      const cleanPolySides = (raw: [number, number][]) => {
        let P = raw.map((q): [number, number] => [q[0], q[1]]);
        for (let iter = 0; iter < 60 && P.length > 4; iter++) {
          // first merge collinear vertices (< 3 deg) so true side lengths are measured
          for (let i = 0; i < P.length && P.length > 4; ) {
            const a = P[(i + P.length - 1) % P.length], b = P[i], c = P[(i + 1) % P.length];
            const ux = b[0] - a[0], uy = b[1] - a[1], vx = c[0] - b[0], vy = c[1] - b[1], l = Math.hypot(ux, uy) * Math.hypot(vx, vy);
            if (l < 1e-9 || Math.abs(Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy)) < 0.05) P.splice(i, 1); else i++;
          }
          let si = -1, sLen = 9.0;
          for (let i = 0; i < P.length; i++) {
            const l = Math.hypot(P[(i + 1) % P.length][0] - P[i][0], P[(i + 1) % P.length][1] - P[i][1]);
            if (l < sLen) { sLen = l; si = i; }
          }
          if (si < 0) break;
          const nP = P.length, p0 = P[(si + nP - 1) % nP], p1 = P[si], p2 = P[(si + 1) % nP], p3 = P[(si + 2) % nP];
          const d1x = p1[0] - p0[0], d1y = p1[1] - p0[1], d2x = p3[0] - p2[0], d2y = p3[1] - p2[1];
          const det = d1x * d2y - d1y * d2x;
          let replaced = false;
          if (Math.abs(det) > 1e-6) {
            const t = ((p2[0] - p1[0]) * d2y - (p2[1] - p1[1]) * d2x) / det;
            const u = ((p2[0] - p1[0]) * d1y - (p2[1] - p1[1]) * d1x) / det;
            const qx = p1[0] + t * d1x, qy = p1[1] + t * d1y;
            if (t >= -0.05 && u <= 0.05 && Math.hypot(qx - (p1[0] + p2[0]) / 2, qy - (p1[1] + p2[1]) / 2) < 16) {
              const cand = [...P];
              if (si + 1 < nP) cand.splice(si, 2, [qx, qy]); else { cand[si] = [qx, qy]; cand.shift(); }
              const cs = new CrossSection([cand], 'Positive');
              if (cs.decompose().length === 1 && minIn.subtract(cs).area() < 0.2) { P = cand; replaced = true; }
            }
          }
          if (!replaced) {
            // fallback: drop whichever endpoint keeps minIn covered (preferring larger area)
            const c1 = P.filter((_, k) => k !== si), c2 = P.filter((_, k) => k !== (si + 1) % nP);
            const s1 = new CrossSection([c1], 'Positive'), s2 = new CrossSection([c2], 'Positive');
            const ok1 = s1.decompose().length === 1 && minIn.subtract(s1).area() < 0.5;
            const ok2 = s2.decompose().length === 1 && minIn.subtract(s2).area() < 0.5;
            if (ok1 && ok2) P = s1.area() >= s2.area() ? c1 : c2;
            else if (ok1) P = c1;
            else if (ok2) P = c2;
            else break;
          }
        }
        return P;
      };
      const cleaned = (outerW.toPolygons() as [number, number][][]).map(cleanPolySides);
      const candOut = filled(new CrossSection(cleaned, 'Positive'));
      if (candOut.decompose().length === 1 && minIn.subtract(candOut).area() < 0.5) outerW = candOut;
    }
    if (outerW.decompose().length > 1) warn.push('Something is off on its own island: move it against the case.');
    const inPolys = innerW.toPolygons() as [number, number][][];
    const inSegs: [number, number, number, number][] = [];
    for (const poly of inPolys) for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      inSegs.push([a[0], a[1], b[0] - a[0], b[1] - a[1]]);
    }
    const closestDir = (px: number, py: number): [number, number] => {
      let bestD2 = Infinity, qx = px, qy = py;
      for (let i = 0; i < inSegs.length; i++) {
        const [ax, ay, dx, dy] = inSegs[i], l2 = dx * dx + dy * dy;
        let t = l2 > 1e-12 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
        if (t < 0) t = 0; else if (t > 1) t = 1;
        const cx = ax + t * dx, cy = ay + t * dy, d2 = (px - cx) * (px - cx) + (py - cy) * (py - cy);
        if (d2 < bestD2) { bestD2 = d2; qx = cx; qy = cy; }
      }
      const d = Math.sqrt(bestD2) || 1;
      return [(qx - px) / d, (qy - py) / d];
    };
    softRings = (outerW.toPolygons() as [number, number][][]).map(poly => {
      // resample long runs at <= 3 mm so curved top and flare stay smooth, and drop tiny < 0.12 mm edges
      const clean: [number, number][] = [];
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i];
        if (!clean.length || Math.hypot(a[0] - clean[clean.length - 1][0], a[1] - clean[clean.length - 1][1]) >= 0.12) clean.push(a);
      }
      if (clean.length > 2 && Math.hypot(clean[0][0] - clean[clean.length - 1][0], clean[0][1] - clean[clean.length - 1][1]) < 0.12) clean.pop();
      const stepL = facet ? 30 : (p.bowl === 0 && p.dish === 0 ? 24 : 6);
      const ring: [number, number][] = [];
      for (let i = 0; i < clean.length; i++) {
        const a = clean[i], b = clean[(i + 1) % clean.length], k = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / stepL));
        for (let j = 0; j < k; j++) ring.push([a[0] + (b[0] - a[0]) * j / k, a[1] + (b[1] - a[1]) * j / k]);
      }
      const N = ring.length, dir = ring.map(([x, y], i): [number, number] => {
        if (!facet) return closestDir(x, y);
        const a = ring[(i + N - 1) % N], b = ring[(i + 1) % N], lu = Math.hypot(x - a[0], y - a[1]), lv = Math.hypot(b[0] - x, b[1] - y);     // the corner's own miter, so a flat stays flat all the way down
        const mx = -(y - a[1]) / lu - (b[1] - y) / lv, my = (x - a[0]) / lu + (b[0] - x) / lv, k = 2 / Math.max(0.6, mx * mx + my * my);
        return [mx * k, my * k];
      });
      const foot: [number, number][] = tuck > 0 ? ring.map(([x, y], i) => [x + tuck * dir[i][0], y + tuck * dir[i][1]]) : ring;
      return { ring, dir, foot };
    });
    footW = new CrossSection(softRings.map(s => s.foot), 'Positive');
    innerW = footW.offset(tuck > 0 ? -(p.wall + (facet ? 0.15 * tuck : 0)) : -innerReach, 'Round', 2, 32).simplify(0.03);
  }

  // soft pocket: close finger and thumb clusters separately so deep bowls (Glove80) do not grow a stray slot between them,
  // close only tiny < 2.4 mm slivers between clusters, and clip to roofM so a bridge never punches a see-through hole outside the skin
  const pocket = soft ? (() => {
    const kPolys = keys.map(k => {
      const M = mul(plate, k.m), [w, h] = cap(k, 1.6);
      const pts: [number, number][] = [[-1, -1], [1, -1], [1, 1], [-1, 1]].flatMap(([a, b]) => [0, 1].map((z): [number, number] => { const v = pt(M, a * w / 2, b * h / 2, z); return [v[0], v[1]]; }));
      return CrossSection.hull([pts]);
    });
    const partsP = [false, true].flatMap(t => {
      const ps = kPolys.filter((_, i) => !!keys[i].thumb === t);
      return ps.length ? [CrossSection.union(ps).offset(3, 'Round', 2, 24).offset(-3, 'Round', 2, 24)] : [];
    });
    const roofIn = roofM.offset(-0.1);
    const merged = (partsP.length > 1 ? CrossSection.union(partsP).offset(1.2, 'Round', 2, 16).offset(-1.2, 'Round', 2, 16) : partsP[0]).intersect(roofIn);
    return merged.offset(-0.8, 'Round', 2, 16).offset(0.8, 'Round', 2, 16).add(CrossSection.union(kPolys).intersect(roofIn)).offset(facet ? 0 : 0.8, 'Round', 2, 16).intersect(roofIn).simplify(0.05);
  })() : undefined;

  // the wrist rest, part of the case: its top set from the lowest cap top over the desk
  const rested = p.rest ? rest(m, soft ? footW.offset(-0.05) : outerW, Math.min(...keys.map(k => pt(mul(plate, k.m), 0, 0, sw.top)[2])), p.rest, p.restDrop, p.wall) : undefined;
  const lift = plate[14], fixings = holed ? holed.map(at => {
    const topZ = soft && !within(pocket!.toPolygons() as [number, number][][], at[0], at[1]) ? Math.max(lift, topAt(at[0], at[1])) : lift;
    return { at, ...throughPcb(m, at, p.floor, SCREWS[p.screw], [pcbLo + lift, pcbHi + lift, -TOP + lift, topZ]) };
  }) : spots.map(at => ({ at, ...screw(m, at, p.floor, !!p.insert, SCREWS[p.screw]) }));
  // the key plate stays whole: an opening out of a part's top that would go through the plate under a key or blank tile is not cut, and a part
  // sitting in that plate is said (the strip round the keys that carries the wall is fair game: lights live there)
  const keyPlate = W(Manifold.union(tiles.map(k => box(k, cap(k), -TOP, 0)))), opening = parts.filter(q => q.port), plateSafe = ports.filter((port, i) => {
    const through = faceUp(opening[i].port) && W(port).intersect(keyPlate).volume() > 0.5;
    if (through) warn.push(`${opening[i].name}: its opening would go through the key plate, so it is not cut. Move it clear of the keys.`);
    return !through;
  });
  parts.forEach((q, i) => { if (grownW[i].intersect(keyPlate).volume() > 1) warn.push(`${label(q.name)} sits in the key plate: move it clear of the keys.`); });
  // soft: build ONE closed outer solid (curved top cap + tangent quarter-round roll + band + inward flare + flat foot cap at z = 0),
  // then hollow it by at least TOP perpendicularly under the deck and below the skin under the keys, and open the pocket down to the skin
  // only build a vertical cap-clearance column for keys where the top surface reaches near or above the cap's underside at rest
  const capCols = soft ? keys.flatMap(k => {
    const M = mul(plate, k.m), [w, h] = cap(k, 0.5), capLo = sw.top - sw.cap;
    const pts = [[-1, -1], [1, -1], [1, 1], [-1, 1]].flatMap(([a, b]) => [pt(M, a * w / 2, b * h / 2, capLo), pt(M, a * w / 2, b * h / 2, sw.top)]);
    if (!pts.some(([x, y, z]) => topAt(x, y) > z - 0.5)) return [];
    return [Manifold.hull([...pts, ...pts.map(([x, y, z]): V3 => [x, y, z + 40])])];
  }) : [];
  let softOuterRef: Manifold | undefined;
  let softBelowDeck: Manifold | undefined;
  let softSafeIn: CrossSection | undefined;
  let softLowClip = false;
  const softShell = () => {
    const ROLL_N = facet ? 1 : classic ? 5 : 8, FLARE_N = tuck > 0 ? (facet ? 2 : 7) : 1, NK = ROLL_N + 3 + FLARE_N;
    // check whether topAt is flat (single plane) over outerW: if so, no dense interior grid is needed
    const ob = outerW.bounds(), ox0 = ob.min[0], oy0 = ob.min[1], ox1 = ob.max[0], oy1 = ob.max[1], omx = (ox0 + ox1) / 2, omy = (oy0 + oy1) / 2;
    const z00 = topAt(omx, omy), gx0 = (topAt(omx + 10, omy) - topAt(omx - 10, omy)) / 20, gy0 = (topAt(omx, omy + 10) - topAt(omx, omy - 10)) / 20;
    const sc0 = Math.hypot(1, gx0, gy0);
    let planarTop = true;
    for (let j = 0; j <= 4 && planarTop; j++) for (let i = 0; i <= 4; i++) {
      const x = ox0 + (ox1 - ox0) * i / 4, y = oy0 + (oy1 - oy0) * j / 4;
      const pz = z00 + gx0 * (x - omx) + gy0 * (y - omy);
      if (Math.abs(topAt(x, y) - pz) > 0.02 || (p.lip > 0 && pz - TOP * sc0 < p.lip + 0.5)) { planarTop = false; break; }
    }
    const ib = innerW.bounds();
    softLowClip = convex || p.tent >= 25 || p.rim > sw.top - sw.cap + TOP - 0.5;
    for (let j = 0; j <= 4 && !softLowClip; j++) for (let i = 0; i <= 4; i++) {
      const x = ib.min[0] + (ib.max[0] - ib.min[0]) * i / 4, y = ib.min[1] + (ib.max[1] - ib.min[1]) * j / 4;
      if (topAt(x, y) - (TOP + 0.5) * 1.6 < CLIP.tall + 1.5) { softLowClip = true; break; }
    }
    // triangulate a 2D polygon-with-holes via Manifold's CrossSection.extrude(1) and map each vertex back to its exact index
    const tri2D = (polys: [number, number][][], ptIdx: [number, number, number][], topFace: boolean) => {
      const em = new CrossSection(polys, 'Positive').extrude(1).getMesh();
      const vp = em.vertProperties, tv = em.triVerts, np = em.numProp;
      const cell = new Map<string, number[]>();
      for (let i = 0; i < ptIdx.length; i++) {
        const cx = Math.round(ptIdx[i][0] * 10), cy = Math.round(ptIdx[i][1] * 10);
        for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
          const k = `${cx + dx},${cy + dy}`;
          let arr = cell.get(k); if (!arr) { arr = []; cell.set(k, arr); }
          arr.push(i);
        }
      }
      const match = (x: number, y: number) => {
        const arr = cell.get(`${Math.round(x * 10)},${Math.round(y * 10)}`);
        let best = -1, bd = Infinity;
        if (arr) for (let i = 0; i < arr.length; i++) { const q = ptIdx[arr[i]], d = (q[0] - x) * (q[0] - x) + (q[1] - y) * (q[1] - y); if (d < bd) { bd = d; best = q[2]; } }
        if (best >= 0 && bd < 1e-4) return best;
        for (let i = 0; i < ptIdx.length; i++) { const q = ptIdx[i], d = (q[0] - x) * (q[0] - x) + (q[1] - y) * (q[1] - y); if (d < bd) { bd = d; best = q[2]; } }
        return best;
      };
      const out: number[] = [];
      for (let t = 0; t < tv.length; t += 3) {
        const a = tv[t], b = tv[t + 1], c = tv[t + 2];
        const za = vp[a * np + 2], zb = vp[b * np + 2], zc = vp[c * np + 2];
        if (topFace ? (za > 0.5 && zb > 0.5 && zc > 0.5) : (za < 0.5 && zb < 0.5 && zc < 0.5)) {
          const ia = match(vp[a * np], vp[a * np + 1]), ib = match(vp[b * np], vp[b * np + 1]), ic = match(vp[c * np], vp[c * np + 1]);
          if (ia !== ib && ib !== ic && ic !== ia) out.push(ia, ib, ic);
        }
      }
      return out;
    };
    const outerPieces = softRings.map(({ ring, dir, foot }) => {
      const N = ring.length, pos: number[] = [], tri: number[] = [];
      const topRing: [number, number][] = [];
      // poly: where the wall's crease stands at each point: a true corner keeps to the middle, the points along a side swing out and in by turns
      const turnAt = (i: number) => { const a = ring[(i + N - 1) % N], b = ring[i], c = ring[(i + 1) % N]; return Math.abs(Math.atan2((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]), (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]))); };
      let flip = 0; const swing = ring.map((_, i) => turnAt(i) > 0.12 ? (flip = 0, 0.6) : (flip++ % 2 ? 0.1 : 1.15));
      for (let i = 0; i < N; i++) {
        const [bx, by] = ring[i], [ux, uy] = dir[i], h = topAt(bx, by);
        const band = Math.min(1.5, h * 0.1), rLoc = Math.min(roll, Math.max(0.5, h - band - (h < 6 ? Math.min(1.5, h * 0.3) : 0.2))), zBand = Math.max(0.2, h - rLoc - band);
        for (let s = 0; s <= ROLL_N; s++) {
          const a = (s / ROLL_N) * (Math.PI / 2), d = rLoc * (1 - Math.sin(a));
          const x = bx + ux * d, y = by + uy * d;
          if (s === 0) topRing.push([x, y]);
          pos.push(x, y, topAt(x, y) - rLoc * (1 - Math.cos(a)));
        }
        pos.push(bx, by, zBand);
        if (tuck > 0) {
          const hFoot = topAt(foot[i][0], foot[i][1]), zEnd = Math.min(Math.max(0.02, zBand - 0.1), Math.max(0.02, hFoot - h));
          const span = facet ? 2 : zEnd > 0.05 ? FLARE_N - 1 : FLARE_N;
          const run = hFoot - rLoc - band - zEnd;
          let prevZ = zBand;
          for (let s = 1; s <= FLARE_N; s++) {
            if (s === FLARE_N) { pos.push(foot[i][0], foot[i][1], 0.02); continue; }
            // poly: the crease wanders in and out, so the wall is triangles
            const f = s / span, d = facet ? tuck * swing[i] : tuck * Math.sin(f * Math.PI / 2);
            const x = bx + ux * d, y = by + uy * d;
            const zRaw = Math.max(0.02 + 0.05 * (FLARE_N - s), topAt(x, y) - rLoc - band - run * f);
            const z = Math.max(0.02 + 0.02 * (FLARE_N - s), Math.min(prevZ - 0.01, zRaw));
            prevZ = z;
            pos.push(x, y, z);
          }
        } else {
          pos.push(foot[i][0], foot[i][1], 0.02);
        }
        // vertical skirt through z = 0 down to -0.3 (trimmed cleanly at z = 0 in cut) so unions with wrist rest / bosses have no z = 0 coplanar edge
        pos.push(foot[i][0], foot[i][1], -0.3);
      }
      // side wall quads (CCW ring, k downward -> outward triangles (a, d, c), (a, c, b))
      for (let i = 0; i < N; i++) {
        const i2 = (i + 1) % N;
        for (let k = 0; k < NK - 1; k++) {
          const a = i * NK + k, b = i2 * NK + k, c = i2 * NK + k + 1, d = i * NK + k + 1;
          tri.push(a, d, c, a, c, b);
        }
      }
      // curved top cap: G = 3 mm interior grid squares strictly inside topRing (skipped when topAt is planar)
      const topPts: [number, number, number][] = topRing.map(([x, y], i) => [x, y, i * NK]);
      const holeLoops: [number, number][][] = [];
      if (!planarTop) {
        const G = 3, topCS = new CrossSection([topRing], 'Positive'), inCS = topCS.offset(-0.8);
        const inPolys = inCS.toPolygons() as [number, number][][], bb = topCS.bounds();
        const x0 = Math.floor(bb.min[0] / G) * G, y0 = Math.floor(bb.min[1] / G) * G;
        const nx = Math.ceil((bb.max[0] - x0) / G) + 1, ny = Math.ceil((bb.max[1] - y0) / G) + 1;
        const ptIn = new Uint8Array(nx * ny);
        for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) if (within(inPolys, x0 + i * G, y0 + j * G)) ptIn[j * nx + i] = 1;
        const sq = new Uint8Array((nx - 1) * (ny - 1));
        for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
          if (ptIn[j * nx + i] && ptIn[j * nx + i + 1] && ptIn[(j + 1) * nx + i] && ptIn[(j + 1) * nx + i + 1]) sq[j * (nx - 1) + i] = 1;
        }
        // eliminate diagonal-only single-vertex touches so every hole boundary vertex has degree 2
        for (let pass = 0; pass < 4; pass++) {
          let changed = false;
          for (let j = 0; j < ny - 2; j++) for (let i = 0; i < nx - 2; i++) {
            const a = sq[j * (nx - 1) + i], b = sq[j * (nx - 1) + i + 1], c = sq[(j + 1) * (nx - 1) + i], d = sq[(j + 1) * (nx - 1) + i + 1];
            if (a && d && !b && !c) { sq[j * (nx - 1) + i] = 0; changed = true; }
            if (b && c && !a && !d) { sq[j * (nx - 1) + i + 1] = 0; changed = true; }
          }
          if (!changed) break;
        }
        const gId = new Int32Array(nx * ny).fill(-1);
        const getG = (i: number, j: number) => {
          const k = j * nx + i;
          if (gId[k] < 0) { const x = x0 + i * G, y = y0 + j * G; gId[k] = pos.length / 3; pos.push(x, y, topAt(x, y)); }
          return gId[k];
        };
        const edgeSet = new Set<string>(), edgeList: [number, number][] = [];
        const addE = (u: number, v: number) => { const k = `${u},${v}`; edgeSet.add(k); edgeList.push([u, v]); };
        for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
          if (!sq[j * (nx - 1) + i]) continue;
          const v00 = getG(i, j), v10 = getG(i + 1, j), v11 = getG(i + 1, j + 1), v01 = getG(i, j + 1);
          tri.push(v00, v10, v11, v00, v11, v01);
          addE(j * nx + i, j * nx + i + 1);
          addE(j * nx + i + 1, (j + 1) * nx + i + 1);
          addE((j + 1) * nx + i + 1, (j + 1) * nx + i);
          addE((j + 1) * nx + i, j * nx + i);
        }
        const nextMap = new Map<number, number>();
        for (const [u, v] of edgeList) if (!edgeSet.has(`${v},${u}`)) nextMap.set(v, u);
        while (nextMap.size) {
          const start = nextMap.keys().next().value!;
          const loop: [number, number][] = [];
          let cur = start;
          while (nextMap.has(cur)) {
            const nxt = nextMap.get(cur)!; nextMap.delete(cur);
            const i = cur % nx, j = (cur - i) / nx, x = x0 + i * G, y = y0 + j * G;
            loop.push([x, y]);
            topPts.push([x, y, gId[cur]]);
            cur = nxt;
            if (cur === start) break;
          }
          if (loop.length >= 3) holeLoops.push(loop);
        }
      }
      tri.push(...tri2D([topRing, ...holeLoops], topPts, true));
      // flat bottom cap at z = 0 spanning foot (ring k = NK - 1)
      const botPts: [number, number, number][] = foot.map(([x, y], i) => [x, y, i * NK + NK - 1]);
      tri.push(...tri2D([foot], botPts, false));
      return new Manifold(new m.Mesh({ numProp: 3, vertProperties: new Float32Array(pos), triVerts: new Uint32Array(tri) }));
    });
    const softOuter = outerPieces.length === 1 ? outerPieces[0] : Manifold.union(outerPieces);
    softOuterRef = softOuter;

    // exact 3D distance check against softOuter's wall/roll/flare triangles (built lazily only when needed)
    const W3 = p.wall + 0.18;
    let wallGridFn: ((px: number, py: number, pz: number, pad?: number) => boolean) | undefined;
    const isSafe3D = (px: number, py: number, pz: number, pad = 0) => {
      if (!wallGridFn) {
        const om = softOuter.getMesh(), ov = om.vertProperties, ot = om.triVerts, onp = om.numProp;
        const nOT = ot.length / 3;
        const tData = new Float32Array(nOT * 15);
        let gx0g = Infinity, gy0g = Infinity, gx1g = -Infinity, gy1g = -Infinity, tCnt = 0;
        for (let t = 0; t < nOT; t++) {
          const i0 = ot[t * 3] * onp, i1 = ot[t * 3 + 1] * onp, i2 = ot[t * 3 + 2] * onp;
          const ax = ov[i0], ay = ov[i0 + 1], az = ov[i0 + 2];
          const bx = ov[i1], by = ov[i1 + 1], bz = ov[i1 + 2];
          const cx = ov[i2], cy = ov[i2 + 1], cz = ov[i2 + 2];
          if (Math.max(az, bz, cz) <= 0.05) continue;
          const mx = (ax + bx + cx) / 3, my = (ay + by + cy) / 3, mz = (az + bz + cz) / 3;
          if (Math.abs(topAt(mx, my) - mz) < 0.25) continue;
          const x0t = Math.min(ax, bx, cx), x1t = Math.max(ax, bx, cx);
          const y0t = Math.min(ay, by, cy), y1t = Math.max(ay, by, cy);
          const z0t = Math.min(az, bz, cz), z1t = Math.max(az, bz, cz);
          const o = tCnt * 15;
          tData[o] = ax; tData[o + 1] = ay; tData[o + 2] = az;
          tData[o + 3] = bx; tData[o + 4] = by; tData[o + 5] = bz;
          tData[o + 6] = cx; tData[o + 7] = cy; tData[o + 8] = cz;
          tData[o + 9] = x0t; tData[o + 10] = x1t; tData[o + 11] = y0t; tData[o + 12] = y1t;
          tData[o + 13] = z0t; tData[o + 14] = z1t;
          if (x0t < gx0g) gx0g = x0t; if (x1t > gx1g) gx1g = x1t;
          if (y0t < gy0g) gy0g = y0t; if (y1t > gy1g) gy1g = y1t;
          tCnt++;
        }
        const CELL = 8;
        const gnx = Math.max(1, Math.ceil((gx1g - gx0g) / CELL) + 1), gny = Math.max(1, Math.ceil((gy1g - gy0g) / CELL) + 1);
        const tGrid: number[][] = Array.from({ length: gnx * gny }, () => []);
        for (let t = 0; t < tCnt; t++) {
          const o = t * 15;
          const c0 = Math.max(0, Math.floor((tData[o + 9] - gx0g) / CELL)), c1 = Math.min(gnx - 1, Math.floor((tData[o + 10] - gx0g) / CELL));
          const r0 = Math.max(0, Math.floor((tData[o + 11] - gy0g) / CELL)), r1 = Math.min(gny - 1, Math.floor((tData[o + 12] - gy0g) / CELL));
          for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) tGrid[r * gnx + c].push(t);
        }
        const ptTriD2 = (px: number, py: number, pz: number, o: number) => {
          const ax = tData[o], ay = tData[o + 1], az = tData[o + 2];
          const bx = tData[o + 3], by = tData[o + 4], bz = tData[o + 5];
          const cx = tData[o + 6], cy = tData[o + 7], cz = tData[o + 8];
          const abx = bx - ax, aby = by - ay, abz = bz - az, acx = cx - ax, acy = cy - ay, acz = cz - az;
          const apx = px - ax, apy = py - ay, apz = pz - az;
          const d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz;
          if (d1 <= 0 && d2 <= 0) return apx * apx + apy * apy + apz * apz;
          const bpx = px - bx, bpy = py - by, bpz = pz - bz;
          const d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz;
          if (d3 >= 0 && d4 <= d3) return bpx * bpx + bpy * bpy + bpz * bpz;
          const vc = d1 * d4 - d3 * d2;
          if (vc <= 0 && d1 >= 0 && d3 <= 0) {
            const v = d1 / (d1 - d3), dx = px - (ax + v * abx), dy = py - (ay + v * aby), dz = pz - (az + v * abz);
            return dx * dx + dy * dy + dz * dz;
          }
          const cpx = px - cx, cpy = py - cy, cpz = pz - cz;
          const d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz;
          if (d6 >= 0 && d5 <= d6) return cpx * cpx + cpy * cpy + cpz * cpz;
          const vb = d5 * d2 - d1 * d6;
          if (vb <= 0 && d2 >= 0 && d6 <= 0) {
            const w = d2 / (d2 - d6), dx = px - (ax + w * acx), dy = py - (ay + w * acy), dz = pz - (az + w * acz);
            return dx * dx + dy * dy + dz * dz;
          }
          const va = d3 * d6 - d5 * d4;
          if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
            const w = (d4 - d3) / (d4 - d3 + d5 - d6), dx = px - (bx + w * (cx - bx)), dy = py - (by + w * (cy - by)), dz = pz - (bz + w * (cz - bz));
            return dx * dx + dy * dy + dz * dz;
          }
          const den = 1 / (va + vb + vc), v = vb * den, w = vc * den;
          const dx = px - (ax + abx * v + acx * w), dy = py - (ay + aby * v + acy * w), dz = pz - (az + abz * v + acz * w);
          return dx * dx + dy * dy + dz * dz;
        };
        wallGridFn = (qx: number, qy: number, qz: number, qpad = 0) => {
          const w = W3 + qpad, w2 = w * w, rCell = Math.ceil(w / CELL);
          const cx0 = Math.max(0, Math.floor((qx - gx0g) / CELL) - rCell), cx1 = Math.min(gnx - 1, Math.floor((qx - gx0g) / CELL) + rCell);
          const cy0 = Math.max(0, Math.floor((qy - gy0g) / CELL) - rCell), cy1 = Math.min(gny - 1, Math.floor((qy - gy0g) / CELL) + rCell);
          for (let r = cy0; r <= cy1; r++) for (let c = cx0; c <= cx1; c++) {
            const list = tGrid[r * gnx + c];
            for (let j = 0; j < list.length; j++) {
              const o = list[j] * 15;
              if (qz < tData[o + 13] - w || qz > tData[o + 14] + w || qx < tData[o + 9] - w || qx > tData[o + 10] + w || qy < tData[o + 11] - w || qy > tData[o + 12] + w) continue;
              if (ptTriD2(qx, qy, qz, o) < w2) return false;
            }
          }
          return true;
        };
      }
      return wallGridFn(px, py, pz, pad);
    };
    // hollow ceiling under the deck: planar = single plane trim; curved = G = 6 mm grid dropped perpendicularly by TOP * sqrt(1 + |∇topAt|^2)
    // translate tall(safeIn) down by -2 so the cavity opens cleanly through softOuter's z = -0.3 skirt (no zero-thickness membrane at z = 0)
    let safeIn = innerW;
    if (facet || convex || (tuck > 0 && (p.tent >= 10 || p.tilt !== 0))) {
      const wLow = p.wall + 0.14;
      for (const zs of [0.5, 2.0]) {
        const sl = softOuter.slice(zs);
        if (!sl.isEmpty()) {
          const er = sl.offset(-wLow, 'Round', 2, 24);
          if (!er.isEmpty()) safeIn = safeIn.intersect(er);
        }
      }
    }
    const safeBase = safeIn.isEmpty() ? innerW : safeIn;
    softSafeIn = safeBase;
    const innerCol = tall(safeBase).translate([0, 0, -2]);
    const buildCeiling = (bb: { min: number[]; max: number[] }, drop: number, checkRoll = false) => {
      const G = checkRoll ? 5 : 6, x0 = bb.min[0] - G, y0 = bb.min[1] - G;
      const nx = Math.ceil((bb.max[0] - x0) / G) + 2, ny = Math.ceil((bb.max[1] - y0) / G) + 2;
      const V: number[] = [], T: number[] = [], id = (i: number, j: number, lo: number) => (j * nx + i) * 2 + lo;
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        const x = x0 + i * G, y = y0 + j * G, z = topAt(x, y);
        const gx = topAt(x + 0.5, y) - topAt(x - 0.5, y), gy = topAt(x, y + 0.5) - topAt(x, y - 0.5);
        let zc = z - drop * Math.hypot(1, gx, gy);
        if (checkRoll && zc > 0.2 && !isSafe3D(x, y, zc, 0.85)) {
          while (zc > 0.2 && !isSafe3D(x, y, zc, 0.85)) zc -= 0.5;
        }
        V.push(x, y, zc, x, y, -BIG);
      }
      for (let j = 0; j + 1 < ny; j++) for (let i = 0; i + 1 < nx; i++) {
        T.push(id(i, j, 0), id(i + 1, j, 0), id(i + 1, j + 1, 0), id(i, j, 0), id(i + 1, j + 1, 0), id(i, j + 1, 0),
          id(i, j, 1), id(i + 1, j + 1, 1), id(i + 1, j, 1), id(i, j, 1), id(i, j + 1, 1), id(i + 1, j + 1, 1));
      }
      const side = (ax: number, ay: number, bx: number, by: number) => T.push(id(ax, ay, 1), id(bx, by, 1), id(bx, by, 0), id(ax, ay, 1), id(bx, by, 0), id(ax, ay, 0));
      for (let i = 0; i + 1 < nx; i++) { side(i, 0, i + 1, 0); side(i + 1, ny - 1, i, ny - 1); }
      for (let j = 0; j + 1 < ny; j++) { side(nx - 1, j, nx - 1, j + 1); side(0, j + 1, 0, j); }
      return new Manifold(new m.Mesh({ numProp: 3, vertProperties: new Float32Array(V), triVerts: new Uint32Array(T) }));
    };
    const underDeck = () => {
      if (planarTop) {
        const sc = Math.hypot(1, gx0, gy0), nx0 = -gx0 / sc, ny0 = -gy0 / sc, nz0 = 1 / sc;
        const offP = nx0 * omx + ny0 * omy + nz0 * (z00 - TOP * sc);
        if (noses.length) {
          const dKeep = Math.min(TOP, 1.5), offN = nx0 * omx + ny0 * omy + nz0 * (z00 - dKeep * sc);
          softBelowDeck = tall(outerW.offset(2)).translate([0, 0, -2]).trimByPlane([-nx0, -ny0, -nz0], -offN);
        }
        const trimmed = innerCol.trimByPlane([-nx0, -ny0, -nz0], -offP);
        // only intersect roll-safe ceiling when roll/chamfer can actually reach safeBase (poly chamfer, hinged roll, or tilted/tented low edge)
        const needRoll = (facet && roll > TOP) || (tuck === 0 && roll > TOP) || (roll > TOP && (p.tent >= 10 || p.tilt !== 0));
        return needRoll ? trimmed.intersect(buildCeiling(safeBase.bounds(), TOP + 0.15, true)) : trimmed;
      }
      if (noses.length) {
        const nb = Manifold.union(noses.map(k => k.plan.extrude(1))).boundingBox();
        softBelowDeck = buildCeiling({ min: [nb.min[0] - tuck - p.wall - 4, nb.min[1] - tuck - p.wall - 4], max: [nb.max[0] + tuck + p.wall + 4, nb.max[1] + tuck + p.wall + 4] }, Math.min(TOP, 1.5));
      }
      return buildCeiling(safeBase.bounds(), TOP + 0.2, roll > TOP || facet || convex).intersect(innerCol);
    };
    const lowBase = underDeck();
    // widen the hollow toward the top so it follows the flared outer wall (or classic's straight wall) at wall thickness,
    // keeping vertical lift-off, <= 45 deg inner ceiling bevels, and full hold behind screws and wall parts
    const flareExtra = (() => {
      if (tuck === 0 && roll <= TOP) return none;   // classic straight wall is already p.wall thick from z = 0 to deck
      const sbb = softOuter.boundingBox(), zMax = sbb.max[2];
      const z0 = Math.max(p.lip > 0 ? p.lip + 0.35 : 0.4, tuck > 0 ? 3.2 : 0.4);
      if (zMax <= z0 + TOP + 1.5) return none;
      const sDef = SCREWS[p.screw], screwHi = sDef.tall + 1.0;
      const keepFullList: CrossSection[] = [];
      for (const q of parts) keepFullList.push(W(q.hull!.transform(q.matrix as never)).project().offset(p.wall + tuck + 1.5, 'Round', 2, 16));
      if (rested) keepFullList.push(rested.plan.offset(p.wall + 1, 'Round', 2, 16));
      const keepFull = keepFullList.length ? CrossSection.union(keepFullList) : undefined;
      const outEdges: [number, number, number, number][] = [];
      for (const poly of outerW.toPolygons() as [number, number][][]) {
        for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length]; outEdges.push([a[0], a[1], b[0], b[1]]); }
      }
      const nearestOut = (px: number, py: number): [number, number, number] => {
        let best = Infinity, bx0 = px, by0 = py;
        for (let i = 0; i < outEdges.length; i++) {
          const [ax, ay, bx, by] = outEdges[i], dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
          const t = l2 > 1e-12 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
          const qx = ax + t * dx, qy = ay + t * dy, d2 = (px - qx) ** 2 + (py - qy) ** 2;
          if (d2 < best) { best = d2; bx0 = qx; by0 = qy; }
        }
        return [bx0, by0, Math.sqrt(best)];
      };
      const screwKeep = fixings.length ? CrossSection.union(fixings.map(f => {
        const [ox, oy, d] = nearestOut(f.at[0], f.at[1]), rr = sDef.r + 0.6;
        const ex = d > 1e-4 ? ox + 3 * (ox - f.at[0]) / d : ox, ey = d > 1e-4 ? oy + 3 * (oy - f.at[1]) / d : oy;
        return CrossSection.hull([CrossSection.circle(rr, 12).translate(f.at), CrossSection.circle(rr, 12).translate([ex, ey])]);
      })) : undefined;
      // build smooth lofted flared hollow, guaranteed >= W3 from softOuter in 3D everywhere and <= 42 deg interior overhangs
      const loftPieces: Manifold[] = [];
      for (const { ring: rawRing, dir: rawDir } of softRings) {
        const rN = rawRing.length;
        // dMax stays strictly <= softReach - 0.15 on rounded organic/classic so corners NEVER invert; poly's inward crease reaches 1.15*tuck + W3 (bounded by rawLim at miter corners)
        const dMax = facet ? softReach + polyInset + p.wall * 0.6 : softReach - 0.15;
        const rawEdgeLen = rawRing.map((a, i) => Math.hypot(rawRing[(i + 1) % rN][0] - a[0], rawRing[(i + 1) % rN][1] - a[1]));
        const rawTanH = rawDir.map(([ux, uy]) => { const l = Math.hypot(ux, uy) || 1; return Math.sqrt(Math.max(0, l * l - 1)); });
        const rawLim = rawRing.map((_, i) => {
          const eMin = Math.min(rawEdgeLen[(i + rN - 1) % rN], rawEdgeLen[i]);
          return rawTanH[i] > 0.05 ? Math.min(dMax, (0.46 * eMin) / rawTanH[i]) : dMax;
        });
        // subdivide long edges ONLY away from miter corners so interior samples track diagonal poly facets without shrinking corner dLim
        const ring: [number, number][] = [], dir: [number, number][] = [], dLim: number[] = [];
        const subStep = facet ? 6.0 : 12.0;
        for (let i = 0; i < rN; i++) {
          const i2 = (i + 1) % rN, a = rawRing[i], b = rawRing[i2], el = rawEdgeLen[i];
          ring.push(a); dir.push(rawDir[i]); dLim.push(rawLim[i]);
          const mA = rawTanH[i] * rawLim[i] + 1.0, mB = rawTanH[i2] * rawLim[i2] + 1.0, free = el - mA - mB;
          if (free > subStep) {
            const enx = -(b[1] - a[1]) / el, eny = (b[0] - a[0]) / el;
            const nSub = Math.max(1, Math.floor(free / subStep));
            for (let j = 1; j <= nSub; j++) {
              const t = (mA + (free * j) / (nSub + 1)) / el;
              ring.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
              dir.push([enx, eny]);
              dLim.push(dMax);
            }
          }
        }
        const N = ring.length;
        const NF = tuck > 0 ? 3 : 1, NKL = NF + 2;
        const zs: number[][] = Array.from({ length: N }, () => new Array(NKL).fill(z0));
        const ds: number[][] = Array.from({ length: N }, () => new Array(NKL).fill(W3));
        const safeV = (i: number, d: number, z: number) => isSafe3D(ring[i][0] + dir[i][0] * d, ring[i][1] + dir[i][1] * d, z);
        // march OUTWARD from dHi (strictly inside softOuter) toward dLo so we NEVER cross outside softOuter into empty air (no slice() calls needed!)
        const findSafeD = (i: number, z: number, dLo: number, dHi: number) => {
          if (!safeV(i, dHi, z)) return -1;
          if (dLo >= dHi) return dHi;
          let d = dHi;
          while (d > dLo && safeV(i, Math.max(dLo, d - 1.0), z)) d = Math.max(dLo, d - 1.0);
          if (d <= dLo) return dLo;
          let hi = d, lo = Math.max(dLo, d - 1.0);
          for (let it = 0; it < 4; it++) {
            const mid = (lo + hi) * 0.5;
            if (safeV(i, mid, z)) hi = mid; else lo = mid;
          }
          return hi;
        };
        let ringOk = true;
        for (let i = 0; i < N; i++) {
          const [bx, by] = ring[i], [ux, uy] = dir[i], h = topAt(bx, by), dCap = dLim[i];
          const band = Math.min(1.5, h * 0.1), rLoc = Math.min(roll, Math.max(0.5, h - band - (h < 6 ? Math.min(1.5, h * 0.3) : 0.2))), zBand = Math.max(0.2, h - rLoc - band);
          const dTopRaw = facet ? rLoc + p.wall * 1.42 + 0.25 - TOP : Math.max(W3, rLoc - Math.sqrt(Math.max(0, Math.pow(Math.max(0, rLoc - p.wall), 2) - Math.pow(Math.max(0, rLoc - TOP), 2))) + 0.25);
          const xTop0 = bx + ux * Math.min(dCap, dTopRaw), yTop0 = by + uy * Math.min(dCap, dTopRaw);
          const gxt = planarTop ? gx0 : topAt(xTop0 + 0.5, yTop0) - topAt(xTop0 - 0.5, yTop0);
          const gyt = planarTop ? gy0 : topAt(xTop0, yTop0 + 0.5) - topAt(xTop0, yTop0 - 0.5);
          const zCeilTop = topAt(xTop0, yTop0) - (TOP + 0.2) * Math.hypot(1, gxt, gyt);
          let zBot = z0;
          const zCap = Math.min(3.8, Math.max(z0 + 0.2, zCeilTop - 0.2));
          while (zBot < zCap && !safeV(i, dCap, zBot)) zBot += 0.4;
          if (!safeV(i, dCap, zBot)) {
            ds[i].fill(dCap);
            for (let k = 0; k < NKL; k++) zs[i][k] = Math.max(0.5, Math.min(3.8, Math.min(zCeilTop, z0 + 0.12 * (NKL - 1 - k))));
            continue;
          }
          let zTopK = Math.max(zBot + 0.15 * (NKL - 1), zCeilTop);
          while (zTopK > zBot + 0.3 && !safeV(i, dCap, zTopK)) zTopK -= 0.7;
          const z1 = Math.max(zBot + 0.15 * NF, Math.min(zBand, zTopK - Math.max(0.3, dTopRaw - W3) * 1.08));
          zs[i][0] = Math.max(z1 + 0.15, zTopK);
          zs[i][1] = z1;
          for (let s = 1; s <= NF; s++) zs[i][1 + s] = s === NF ? zBot : z1 - (z1 - zBot) * (s / NF);
          for (let k = 0; k < NKL; k++) {
            const dInit = k === 0 ? Math.min(dCap, Math.max(W3, dTopRaw)) : W3;
            const found = findSafeD(i, zs[i][k], dInit, dCap);
            ds[i][k] = found < 0 ? dCap : found;
          }
          // top-down monotonic inward narrowing (k=1..NKL-1) so inner wall never creates an upward-facing (+Z) shelf above z0
          for (let k = 1; k < NKL - 1; k++) if (ds[i][k + 1] < ds[i][k]) ds[i][k + 1] = ds[i][k];
          // bottom-up slope clamp (<= 28 deg from vertical as z increases; only ever increases d -> thicker wall, 0 deg overhang, fnz < 0.48)
          for (let k = NKL - 2; k >= 1; k--) {
            const maxOut = 0.54 * Math.max(0, zs[i][k] - zs[i][k + 1]);
            if (ds[i][k] < ds[i][k + 1] - maxOut) ds[i][k] = Math.min(dCap, ds[i][k + 1] - maxOut);
          }
          // top bevel <= 42 deg (k=0 -> k=1)
          if (ds[i][0] < ds[i][1]) ds[i][0] = ds[i][1];
          const maxTopStep = 0.88 * Math.max(0, zs[i][0] - zs[i][1]);
          if (ds[i][0] - ds[i][1] > maxTopStep) ds[i][1] = Math.min(dCap, ds[i][0] - maxTopStep);
          for (let k = 1; k < NKL - 1; k++) if (ds[i][k + 1] < ds[i][k]) ds[i][k + 1] = ds[i][k];
        }
        // check horizontal & vertical edge midpoints and push endpoints inward if a chord grazes softOuter
        for (let pass = 0; pass < 4 && ringOk; pass++) {
          let nudged = false;
          for (let k = 0; k < NKL; k++) {
            for (let i = 0; i < N; i++) {
              const i2 = (i + 1) % N;
              const x1 = ring[i][0] + dir[i][0] * ds[i][k], y1 = ring[i][1] + dir[i][1] * ds[i][k];
              const x2 = ring[i2][0] + dir[i2][0] * ds[i2][k], y2 = ring[i2][1] + dir[i2][1] * ds[i2][k];
              if (!isSafe3D((x1 + x2) * 0.5, (y1 + y2) * 0.5, (zs[i][k] + zs[i2][k]) * 0.5)) {
                ds[i][k] = Math.min(dLim[i], ds[i][k] + 0.4);
                ds[i2][k] = Math.min(dLim[i2], ds[i2][k] + 0.4);
                nudged = true;
              }
            }
          }
          for (let i = 0; i < N; i++) {
            for (let k = 0; k < NKL - 1; k++) {
              const dm = (ds[i][k] + ds[i][k + 1]) * 0.5, mz = (zs[i][k] + zs[i][k + 1]) * 0.5;
              if (!isSafe3D(ring[i][0] + dir[i][0] * dm, ring[i][1] + dir[i][1] * dm, mz)) {
                ds[i][k] = Math.min(dLim[i], ds[i][k] + 0.4);
                ds[i][k + 1] = Math.min(dLim[i], ds[i][k + 1] + 0.4);
                nudged = true;
              }
            }
            for (let k = 1; k < NKL - 1; k++) if (ds[i][k + 1] < ds[i][k]) ds[i][k + 1] = ds[i][k];
            for (let k = NKL - 2; k >= 1; k--) {
              const maxOut = 0.54 * Math.max(0, zs[i][k] - zs[i][k + 1]);
              if (ds[i][k] < ds[i][k + 1] - maxOut) ds[i][k] = Math.min(dLim[i], ds[i][k + 1] - maxOut);
            }
          }
          if (!nudged) break;
        }
        // verify every horizontal ring k is simple (non-inverting)
        for (let k = 0; k < NKL && ringOk; k++) {
          for (let i = 0; i < N; i++) {
            const i2 = (i + 1) % N;
            const rx = ring[i2][0] - ring[i][0], ry = ring[i2][1] - ring[i][1];
            const px = (ring[i2][0] + dir[i2][0] * ds[i2][k]) - (ring[i][0] + dir[i][0] * ds[i][k]);
            const py = (ring[i2][1] + dir[i2][1] * ds[i2][k]) - (ring[i][1] + dir[i][1] * ds[i][k]);
            if (px * rx + py * ry <= 1e-4 * (rx * rx + ry * ry)) { ringOk = false; break; }
          }
        }
        if (!ringOk) continue;
        const pos: number[] = [], tri: number[] = [];
        const topRingL: [number, number][] = [], botRingL: [number, number][] = [];
        for (let i = 0; i < N; i++) {
          const [bx, by] = ring[i], [ux, uy] = dir[i];
          for (let k = 0; k < NKL; k++) {
            const x = bx + ux * ds[i][k], y = by + uy * ds[i][k];
            pos.push(x, y, zs[i][k]);
            if (k === 0) topRingL.push([x, y]);
            if (k === NKL - 1) botRingL.push([x, y]);
          }
        }
        for (let i = 0; i < N; i++) {
          const i2 = (i + 1) % N;
          for (let k = 0; k < NKL - 1; k++) {
            const a = i * NKL + k, b = i2 * NKL + k, c = i2 * NKL + k + 1, d = i * NKL + k + 1;
            tri.push(a, d, c, a, c, b);
          }
        }
        tri.push(...tri2D([topRingL], topRingL.map(([x, y], i) => [x, y, i * NKL]), true));
        tri.push(...tri2D([botRingL], botRingL.map(([x, y], i) => [x, y, i * NKL + NKL - 1]), false));
        const loft = new Manifold(new m.Mesh({ numProp: 3, vertProperties: new Float32Array(pos), triVerts: new Uint32Array(tri) }));
        if (loft.status() === 'NoError' && !loft.isEmpty()) loftPieces.push(loft);
      }
      if (!loftPieces.length) return none;
      let loftAll = loftPieces.length === 1 ? loftPieces[0] : Manifold.union(loftPieces);
      // keep screw ribs (only below screwHi) and part-wall zones solid strictly outside safeBase (+0.12 avoids coplanar vertical faces with lowBase)
      const blockList: Manifold[] = [];
      const safePad = safeBase.offset(0.12, 'Round', 2, 16);
      const kfOut = keepFull ? keepFull.subtract(safePad) : undefined;
      if (kfOut && !kfOut.isEmpty()) blockList.push(tall(kfOut).translate([0, 0, -2]));
      const skOut = screwKeep ? screwKeep.subtract(safePad) : undefined;
      if (skOut && !skOut.isEmpty()) blockList.push(skOut.extrude(screwHi + 2.37).translate([0, 0, -1]));
      if (blockList.length) loftAll = loftAll.subtract(blockList.length === 1 ? blockList[0] : Manifold.union(blockList));
      // always trim loftAll by the exact deck ceiling (planar plane or curved grid)
      if (planarTop) {
        const sc = Math.hypot(1, gx0, gy0), nx0 = -gx0 / sc, ny0 = -gy0 / sc, nz0 = 1 / sc;
        const offP = nx0 * omx + ny0 * omy + nz0 * (z00 - (TOP + 0.15) * sc);
        return loftAll.trimByPlane([-nx0, -ny0, -nz0], -offP);
      }
      return loftAll.intersect(buildCeiling(outerW.bounds(), TOP + 0.15));
    })();
    const low = flareExtra.isEmpty() ? lowBase : lowBase.add(flareExtra);
    // only keys whose tilted cap column reaches outside roofM need a floor backing under them (overBot already covers everything inside roofM)
    const roofPolys = roofM.toPolygons() as [number, number][][], hiK = Math.max(p.rim, 1) + 6;
    const outKeys = keys.filter(k => {
      const M = mul(plate, k.m), [w, h] = cap(k, 1.6);
      return [0, 6, hiK, 25].some(z => [[-1, -1], [1, -1], [1, 1], [-1, 1]].some(([a, b]) => { const v = pt(M, a * w / 2, b * h / 2, z); return !within(roofPolys, v[0], v[1]); }));
    });
    const BEV = facet ? 1.8 : 1.4;
    const keepSolid = [overBot, ...(outKeys.length ? [W(Manifold.union(outKeys.map(k => box(k, cap(k, 2.4), -TOP - 1, 40))))] : []), ...(capCols.length ? [Manifold.union(capCols).translate([0, 0, -TOP - 1])] : [])];
    const hollow = low.subtract(keepSolid.length === 1 ? keepSolid[0] : Manifold.union(keepSolid));
    // the pocket's rim is bevelled: a 45° wedge swept round it, split into non-self-intersecting convex chains so concave notches union cleanly in Manifold
    const cleanPolys = (pocket!.toPolygons() as [number, number][][]).flatMap(poly => {
      const clean: [number, number][] = [];
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i];
        if (!clean.length || Math.hypot(a[0] - clean[clean.length - 1][0], a[1] - clean[clean.length - 1][1]) >= 0.25) clean.push(a);
      }
      if (clean.length > 2 && Math.hypot(clean[0][0] - clean[clean.length - 1][0], clean[0][1] - clean[clean.length - 1][1]) < 0.25) clean.pop();
      return clean.length >= 3 ? [clean] : [];
    });
    const cleanPocket = cleanPolys.length ? new CrossSection(cleanPolys, 'Positive') : pocket!;
    const wedge = cleanPolys.flatMap(pts => {
      const M = pts.length;
      const eNorm = (i: number): [number, number] => {
        const a = pts[i], b = pts[(i + 1) % M], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        return [(b[1] - a[1]) / l, -(b[0] - a[0]) / l];
      };
      // split only where the outer miter offset actually inverts/collapses an edge (concave notch < 2*(BEV+0.5)), keeping few fast chains
      const D = BEV + 0.5;
      const miters = pts.map((_, i): [number, number] => {
        const [n1x, n1y] = eNorm((i + M - 1) % M), [n2x, n2y] = eNorm(i);
        const mx = n1x + n2x, my = n1y + n2y, k = 2 / Math.max(0.8, mx * mx + my * my);
        return [mx * k, my * k];
      });
      const splits = new Set<number>();
      for (let i = 0; i < M; i++) {
        const i2 = (i + 1) % M, a = pts[i], b = pts[i2], ma = miters[i], mb = miters[i2];
        const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
        const ox = (b[0] + mb[0] * D) - (a[0] + ma[0] * D), oy = (b[1] + mb[1] * D) - (a[1] + ma[1] * D);
        if (ox * dx + oy * dy <= 0.1 * l2) { splits.add(i); splits.add(i2); }
      }
      // 6-vertex profile [d, zDown | null => fixed z=-20]: carries BOTH the 45° bevel (2->3) and the vertical pocket wall (3->4) sharing vertex 3,
      // eliminating all edge-on-edge intersections between the bevel and tall(cleanPocket)
      const sec: [number, number | null][] = [[-0.4, -3], [BEV + 0.5, -3], [BEV + 0.5, -0.5], [0, BEV], [0, null], [-0.4, null]];
      const S = sec.length;
      const sweep = (nodes: [number, number, number, number][], closed: boolean) => {
        const N = nodes.length, V: number[] = [], T: number[] = [];
        for (let i = 0; i < N; i++) {
          const [px, py, nx, ny] = nodes[i];
          for (const [d, z] of sec) { const x = px + nx * d, y = py + ny * d; V.push(x, y, z === null ? -20 : topAt(x, y) - z); }
        }
        const segs = closed ? N : N - 1;
        for (let i = 0; i < segs; i++) {
          const i2 = (i + 1) % N;
          for (let j = 0; j < S; j++) { const a = i * S + j, b = i2 * S + j, c = i2 * S + (j + 1) % S, d = i * S + (j + 1) % S; T.push(a, c, b, a, d, c); }
        }
        if (!closed) {
          // fan from reflex vertex 3 (visible to all 5 others), outward normals matching swapped side winding
          T.push(3, 5, 4, 3, 0, 5, 3, 1, 0, 3, 2, 1);
          const e = (N - 1) * S;
          T.push(e + 3, e + 1, e + 2, e + 3, e, e + 1, e + 3, e + 5, e, e + 3, e + 4, e + 5);
        }
        return new Manifold(new m.Mesh({ numProp: 3, vertProperties: new Float32Array(V), triVerts: new Uint32Array(T) }));
      };
      const addEdge = (out: [number, number, number, number][], i: number, startN: [number, number], endN: [number, number], pushEnd: boolean) => {
        const a = pts[i], b = pts[(i + 1) % M], k = planarTop ? 1 : Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 4));
        const en = eNorm(i);
        for (let j = 0; j < k; j++) {
          const [nx, ny] = j === 0 ? startN : en;
          out.push([a[0] + (b[0] - a[0]) * j / k, a[1] + (b[1] - a[1]) * j / k, nx, ny]);
        }
        if (pushEnd) out.push([b[0], b[1], endN[0], endN[1]]);
      };
      const concIdx = [...splits].sort((a, b) => a - b);
      if (!concIdx.length) {
        const nodes: [number, number, number, number][] = [];
        for (let i = 0; i < M; i++) addEdge(nodes, i, miters[i], miters[(i + 1) % M], false);
        return [sweep(nodes, true)];
      }
      const chains: Manifold[] = [];
      for (let ci = 0; ci < concIdx.length; ci++) {
        const s = concIdx[ci], e = concIdx[(ci + 1) % concIdx.length];
        const edges: number[] = [];
        for (let i = s; ; ) { edges.push(i); i = (i + 1) % M; if (i === e) break; }
        const nodes: [number, number, number, number][] = [];
        for (let ei = 0; ei < edges.length; ei++) {
          const idx = edges[ei], first = ei === 0, last = ei === edges.length - 1;
          const sn = first ? eNorm(idx) : miters[idx];
          const en = last ? eNorm(idx) : miters[(idx + 1) % M];
          addEdge(nodes, idx, sn, en, last);
        }
        chains.push(sweep(nodes, false));
      }
      return chains;
    });
    const pocketCore = cleanPocket.offset(-0.2, 'Round', 2, 16);
    const pocketCut = Manifold.union([...(pocketCore.isEmpty() ? [] : [tall(pocketCore)]), ...wedge]).subtract(underTop);
    const baseSolid = softOuter.subtract(Manifold.union([hollow, pocketCut]));
    return mends.length ? baseSolid.add(Manifold.union(mends).intersect(tall(pocket!))) : baseSolid;
  };
  const softBody = soft ? softShell() : undefined;
  // a part that rises over the plate's top and asks for no opening up through it (a controller standing on its PCB's sockets) gets a cover:
  // its footprint grown by a wall, up to a wall over its top. Under the cover its room is open all the way down, as the case lifts straight
  // off over it (a floor under it would also seal it in, and a sealed cavity's skin comes apart from the case). A socket's way out still cuts its side
  // A part under the keys' plate (a board whose keys sit in wells puts its parts there) is inside the case already: a cover over it stands
  // in the hollow under the plate, touching nothing, and falls out as a piece of its own (the Glove80's jack: 14 pieces)
  const covers = parts.flatMap((q, i) => {
    if (faceUp(q.port) || q.stem !== undefined) return [];
    if (!soft) {
      const top = grown[i].boundingBox().max[2], plan = grown[i].project();
      if (top <= 0 || grownW[i].subtract(underSkin).volume() < 0.05 * grownW[i].volume()) return [];
      return [{ shell: W(plan.offset(p.wall, 'Round').extrude(top + p.wall + TOP).translate([0, 0, -TOP])), room: W(plan.extrude(top + BIG).translate([0, 0, -BIG])) }];
    }
    const gbb = grownW[i].boundingBox();
    const minTopG = Math.min(topAt(gbb.min[0], gbb.min[1]), topAt(gbb.max[0], gbb.min[1]), topAt(gbb.max[0], gbb.max[1]), topAt(gbb.min[0], gbb.max[1]));
    if (gbb.max[2] + Math.min(p.wall, TOP) + roll < minTopG) return [];
    if (grownW[i].subtract(softOuterRef!.translate([0, 0, -Math.min(p.wall, TOP)])).volume() < 0.05) return [];
    const bb = grownW[i].boundingBox(), planW = grownW[i].project(), cPlan = planW.offset(p.wall, 'Round').intersect(footW);
    const loZ = Math.max(0, Math.min(bb.min[2], ...[[bb.min[0], bb.min[1]], [bb.max[0], bb.min[1]], [bb.max[0], bb.max[1]], [bb.min[0], bb.max[1]]].map(([x, y]) => topAt(x, y) - TOP - 1)));
    const hiZ = bb.max[2] + p.wall;
    if (cPlan.isEmpty() || hiZ <= loZ) return [];
    return [{ shell: cPlan.extrude(hiZ - loZ).translate([0, 0, loZ]), room: none }];
  });
  // soft: clip wall-port tunnels at their first exit from outerW (never punch a distant lobe across empty air),
  // roof over any wall-port tunnel that threatens to thin (< 1.2 mm) or break through an arched/low top deck,
  // and back every horizontal port tunnel with a >= p.wall solid wall sleeve inside softOuterRef (45 deg beveled underneath)
  const fixRooms = soft && fixings.length ? Manifold.union(fixings.map(f => f.room)) : none;
  const bodiesW = soft ? W(bodies) : none;
  const softPorts = soft ? plateSafe.map((portM, idx) => {
    const q = opening[idx];
    if (faceUp(q.port)) return { cut: W(portM), hood: none };
    let pW = W(portM);
    const qi = parts.indexOf(q), hProj = W(hulls[qi]).project();
    const b = q.hull!.boundingBox(), onX = (q.port! > -4) === (b.max[0] - b.min[0] > b.max[1] - b.min[1]), sgn = q.port === -2 || q.port === -7 ? 1 : -1;
    const T = mul(plate, q.matrix), ax = onX ? [sgn * T[0], sgn * T[1]] : [sgn * T[4], sgn * T[5]], al = Math.hypot(ax[0], ax[1]) || 1;
    const ux = ax[0] / al, uy = ax[1] / al;
    const faceP = pt(T, onX ? (sgn > 0 ? b.max[0] : b.min[0]) : (b.min[0] + b.max[0]) / 2, onX ? (b.min[1] + b.max[1]) / 2 : (sgn > 0 ? b.max[1] : b.min[1]), (b.min[2] + b.max[2]) / 2);
    const uFace = faceP[0] * ux + faceP[1] * uy;
    const hits = pW.project().intersect(outerW).decompose();
    if (hits.length > 1) {
      const kept = hits.filter(c => {
        if (c.intersect(hProj.offset(2.5)).area() > 0.01) return true;
        let uMin = Infinity;
        for (const poly of c.toPolygons() as [number, number][][]) for (const [x, y] of poly) { const u = x * ux + y * uy; if (u < uMin) uMin = u; }
        return uMin < uFace + 25.5;
      });
      if (kept.length && kept.length < hits.length) {
        const keep2D = CrossSection.union([...kept, hProj]).offset(2.0, 'Round');
        pW = pW.intersect(tall(keep2D).translate([0, 0, -BIG / 2]));
      }
    }
    const pbb = pW.boundingBox(), obb = outerW.bounds();
    const cx0 = Math.max(pbb.min[0], obb.min[0]), cx1 = Math.min(pbb.max[0], obb.max[0]);
    const cy0 = Math.max(pbb.min[1], obb.min[1]), cy1 = Math.min(pbb.max[1], obb.max[1]);
    let hood = none;
    const minTopP = cx1 > cx0 && cy1 > cy0
      ? Math.min(topAt(cx0, cy0), topAt(cx1, cy0), topAt(cx1, cy1), topAt(cx0, cy1), topAt((cx0 + cx1) / 2, (cy0 + cy1) / 2))
      : Infinity;
    if (cx1 > cx0 && cy1 > cy0 && pbb.max[2] + 1.5 + roll >= minTopP) {
      const inOut = pW.intersect(tall(outerW).translate([0, 0, -BIG / 2]));
      if (!inOut.isEmpty()) {
        const threat = inOut.translate([0, 0, 1.3]).subtract(softOuterRef!);
        if (threat.volume() > 0.05) {
          const tPlan = threat.project().offset(p.wall, 'Round').intersect(outerW).subtract(pocket!.offset(-0.35));
          if (!tPlan.isEmpty()) {
            const roofT = Math.max(1.5, Math.min(p.wall, TOP)), pb = portM.boundingBox();
            const hBox = W(Manifold.cube([pb.max[0] - pb.min[0] + 2 * p.wall, pb.max[1] - pb.min[1] + 2 * p.wall, pb.max[2] - pb.min[2] + roofT + 14])
              .translate([pb.min[0] - p.wall, pb.min[1] - p.wall, pb.min[2] - 14]));
            hood = hBox.intersect(tall(tPlan).translate([0, 0, -1])).trimByPlane([0, 0, 1], 0);
          }
        }
      }
    }
    // wall sleeve ONLY where a port tunnel extends past its own part's wall zone into a distant wall (e.g. USB-C grazing a curved thumb-sweep wall)
    if (!threaded(q) && cx1 > cx0 && cy1 > cy0) {
      const outSeg = pW.trimByPlane([ux, uy, 0], uFace + 2.0)
        .intersect(tall(outerW).translate([0, 0, -BIG / 2]))
        .subtract(tall(hProj.offset(p.wall + CLEAR + 1.5, 'Round', 2, 16)).translate([0, 0, -BIG / 2]));
      if (!outSeg.isEmpty() && outSeg.volume() > 5) {
        const ibb = outSeg.boundingBox(), slW = p.wall + 0.25;
        const slPlan = outSeg.project().offset(slW, 'Round', 2, 16).intersect(outerW).subtract(pocket!.offset(0.15));
        if (!slPlan.isEmpty()) {
          const zHi = ibb.max[2] + slW;
          let sleeve = slPlan.extrude(zHi + 0.2).translate([0, 0, -0.1]).intersect(softOuterRef!).subtract(bodiesW);
          if (!fixRooms.isEmpty()) sleeve = sleeve.subtract(fixRooms);
          if (!sleeve.isEmpty()) hood = hood.isEmpty() ? sleeve : hood.add(sleeve);
        }
      }
    }
    return { cut: pW, hood };
  }) : [];
  // soft: panel-mount nut bulkheads stand up from the bottom plate (wide >= nut + 3 mm each side, >= wall thick, braced to the floor by U-channel ribs)
  // and solid is cleared straight down over the bulkhead, jack, and installed nut so the case lifts straight off with the jack and nut in place
  const nutClip = soft ? (covers.length ? Manifold.union([softOuterRef!, ...covers.map(c => c.shell)]) : softOuterRef!) : undefined;
  const nutBulkheads = soft ? parts.flatMap(q => {
    if (!threaded(q)) return [];
    const b = q.hull!.boundingBox(), onX = (q.port! > -4) === (b.max[0] - b.min[0] > b.max[1] - b.min[1]), sgn = q.port === -2 || q.port === -7 ? 1 : -1, a = onX ? 0 : 1;
    const mid: V3 = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];
    const startA = (sgn > 0 ? b.max[a] : b.min[a]) - sgn * (q.mount![1] - CLEAR), faceA = sgn > 0 ? b.max[a] : b.min[a];
    const shL: V3 = [...mid]; shL[a] = startA;
    const fL: V3 = [...mid]; fL[a] = faceA;
    const T = mul(plate, q.matrix), shW = pt(T, shL[0], shL[1], shL[2]), fW = pt(T, fL[0], fL[1], fL[2]);
    const axW: V3 = [fW[0] - shW[0], fW[1] - shW[1], fW[2] - shW[2]], axL = Math.hypot(axW[0], axW[1], axW[2]) || 1;
    const uT: V3 = [axW[0] / axL, axW[1] / axL, axW[2] / axL];
    const ul = Math.hypot(axW[0], axW[1]) || 1, ux = axW[0] / ul, uy = axW[1] / ul, vx = -uy, vy = ux;
    const keep = Math.min(Math.max(p.wall, 1.4), q.mount![1] <= 4.5 ? 1.4 : Math.max(1.4, q.mount![1] - CLEAR - 1.6));
    const wallT = Math.max(p.wall, 2.4), ribT = wallT, nutOD = q.mount![0] + 3.0, cr = Math.max(nutOD / 2 + 0.6, 5.6);
    const vIn = (b.max[1 - a] - b.min[1 - a]) / 2 + CLEAR;
    const halfW = Math.max(cr + 3.4, vIn + ribT);
    const halfH = Math.max(cr + 1.5, (b.max[2] - b.min[2]) / 2 + 2.5);
    const backT = Math.max(wallT - keep, 1.0);
    const spIdx = opening.indexOf(q);
    const spCut = spIdx >= 0 && softPorts[spIdx] ? softPorts[spIdx].cut : none;
    const nutD = (shW[0] + keep * uT[0]) * uT[0] + (shW[1] + keep * uT[1]) * uT[1] + (shW[2] + keep * uT[2]) * uT[2];
    const nutPort = spCut.isEmpty() ? none : spCut.trimByPlane([uT[0], uT[1], uT[2]], nutD - 0.1);
    let uOutMax = keep + tuck + p.wall + 4;
    if (!nutPort.isEmpty()) {
      let mx = keep + 2;
      for (const poly of nutPort.project().intersect(outerW).toPolygons() as [number, number][][]) {
        for (const [x, y] of poly) { const u = (x - shW[0]) * ux + (y - shW[1]) * uy; if (u > mx) mx = u; }
      }
      uOutMax = mx;
    }
    // front bulkhead extends flush to softOuterRef outside the cylindrical counterbore (ports subtracts the exact r=cr counterbore at u>=keep)
    const archTop = nutPort.isEmpty() ? shW[2] + halfH : Math.min(shW[2] + halfH, nutPort.boundingBox().max[2]);
    const H = Math.max(1, shW[2]), D = Math.max(10, Math.min(26, Math.ceil(Math.sqrt(9.5 * H / ribT) + 2)));
    const uvBox = (u0: number, u1: number, v0: number, v1: number, zHi: number) => {
      const pts: [number, number][] = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]].map(([u, v]) => [shW[0] + u * ux + v * vx, shW[1] + u * uy + v * vy]);
      return new CrossSection([pts], 'Positive').extrude(Math.max(0.5, zHi) + 0.05).translate([0, 0, -0.05]);
    };
    const frontWall = uvBox(-backT, uOutMax + 2, -halfW, halfW, archTop - p.fit);
    const trimNut = (s: Manifold) => s.trimByPlane([-uT[0], -uT[1], -uT[2]], -nutD);
    const uHi = keep + halfH * Math.abs(uT[2]) + 1.0, uLo = -D;
    const ribTopZ = Math.min(archTop - p.fit, shW[2] + (b.max[2] - b.min[2]) / 2 + CLEAR);
    const ribs: Manifold[] = [
      uvBox(uLo, uHi, -halfW, -vIn, ribTopZ),
      uvBox(uLo, uHi, vIn, halfW, ribTopZ),
    ];
    const underH = shW[2] - (b.max[2] - b.min[2]) / 2 - CLEAR;
    if (underH > 2) ribs.push(uvBox(uLo, uHi, -ribT / 2, ribT / 2, underH));
    const ribsClip = trimNut(Manifold.union(ribs)).intersect(tall(footW).translate([0, 0, -1]));
    const bulkClip = softBelowDeck ? nutClip!.intersect(softBelowDeck.translate([0, 0, -p.fit])) : nutClip!;
    let bulk = Manifold.union([frontWall, ribsClip]).intersect(bulkClip);
    if (!fixRooms.isEmpty()) bulk = bulk.subtract(fixRooms);
    if (bulk.isEmpty()) return [];
    const bbb = bulk.boundingBox();
    const bulkProjCut = bulk.project().offset(p.fit, 'Round', 2, 16).extrude(bbb.max[2] + p.fit + 2).translate([0, 0, -2]);
    let bulkCut = softBelowDeck ? bulkProjCut.intersect(softBelowDeck) : bulkProjCut;
    if (!fixRooms.isEmpty()) bulkCut = bulkCut.subtract(fixRooms);
    const nutDown = nutPort.isEmpty() ? none : Manifold.hull([nutPort, nutPort.translate([0, 0, -BIG])]).trimByPlane([0, 0, 1], -2);
    return [{ bulk, cut: nutDown.isEmpty() ? bulkCut : bulkCut.add(nutDown) }];
  }) : [];
  const walls = Manifold.union([...(soft ? [softBody!, ...softPorts.map(sp => sp.hood).filter(h => !h.isEmpty())] : plainParts), ...(rested ? [rested.solid] : []), ...covers.map(c => c.shell)]);   // the case less its bosses: what a boss holds on to
  // a short-plunger button whose body cavity leaves under 0.8 mm of deck roof (like a 5 mm tactile switch, whose grown body top lands on z = 0)
  // breaks cleanly through the deck top (to level + 1) instead of leaving a zero-thickness or unprintable skin
  const button = (q: Part) => q.stem !== undefined && q.matrix[10] > 0.999;
  const cutGrown = grownW.map((gw, i) => {
    const q = parts[i];
    if (!button(q)) {
      if (soft && q.stem === undefined) {
        const down = Manifold.hull([gw, gw.translate([0, 0, -BIG])]);
        if (!threaded(q)) return down;
        // clear threaded jack's full hull (including hex nut) straight down using fast 2D project().offset(CLEAR) instead of 3D minkowskiSum
        const hW = W(hulls[i]), hbb = hW.boundingBox();
        const hDown = hW.project().offset(CLEAR, 'Round', 2, 16).extrude(hbb.max[2] + CLEAR + 2).translate([0, 0, -2]);
        const rW = W(rod(q, q.mount![1] + 0.5).transform(q.matrix as never));
        return Manifold.union([down, hDown, Manifold.hull([rW, rW.translate([0, 0, -BIG])])]);
      }
      return gw;
    }
    const [b, s] = piecesOf(m, q).map(c => c.transform(q.matrix as never));
    if (!soft) {
      const bb = b.boundingBox(), extra = level + 1 - (bb.max[2] + CLEAR);
      if (bb.max[2] + CLEAR <= level - 0.8 || extra <= 0 || bb.min[2] - CLEAR >= level) return gw;
      return W(b.minkowskiSum(Manifold.cube([2 * CLEAR, 2 * CLEAR, 2 * CLEAR + extra]).translate([-CLEAR, -CLEAR, -CLEAR])).add(s.minkowskiSum(Manifold.cube(2 * CLEAR, true))));
    }
    const bW = W(b), sW = W(s), bbW = bW.boundingBox(), sbW = sW.boundingBox();
    const deckZ = Math.max(topAt((sbW.min[0] + sbW.max[0]) / 2, (sbW.min[1] + sbW.max[1]) / 2), topAt(bbW.min[0], bbW.min[1]), topAt(bbW.max[0], bbW.min[1]), topAt(bbW.max[0], bbW.max[1]), topAt(bbW.min[0], bbW.max[1]));
    const sGrownW = W(s.minkowskiSum(Manifold.cube(2 * CLEAR, true)));
    const bGrownW = W(b.minkowskiSum(Manifold.cube(2 * CLEAR, true)));
    const extraLocal = Math.min(8, Math.max(0, (deckZ + 0.5 - sbW.max[2]) / n[2]));
    const stemLocal = extraLocal > 0 ? W(s.minkowskiSum(Manifold.cube([2 * CLEAR, 2 * CLEAR, 2 * CLEAR + extraLocal]).translate([-CLEAR, -CLEAR, -CLEAR]))) : sGrownW;
    const stemUp = Manifold.hull([sGrownW, sGrownW.translate([0, 0, Math.max(35, deckZ + 6 - sbW.min[2])])]);
    const knobR = Math.max(2.0, Math.min(sbW.max[0] - sbW.min[0], sbW.max[1] - sbW.min[1]) / 2 + CLEAR);
    const knobWell = sbW.max[2] < deckZ + 0.5
      ? Manifold.cylinder(Math.max(35, deckZ + 35 - sbW.max[2]), knobR, knobR, 24).translate([(sbW.min[0] + sbW.max[0]) / 2, (sbW.min[1] + sbW.max[1]) / 2, sbW.max[2] - 0.5])
      : none;
    const shortPlunger = s.boundingBox().max[2] - b.boundingBox().max[2] < 4;
    const openBody = bbW.max[2] + CLEAR > deckZ - 0.8 || (shortPlunger && sbW.max[2] < deckZ - 0.2);
    const bodyCut = openBody && bbW.min[2] - CLEAR < deckZ
      ? Manifold.hull([bGrownW, bGrownW.translate([0, 0, Math.max(0, deckZ + 2 - bbW.max[2])])])
      : bGrownW;
    return Manifold.union([Manifold.hull([bodyCut, bodyCut.translate([0, 0, -BIG])]), stemLocal, stemUp, ...(knobWell.isEmpty() ? [] : [knobWell]), Manifold.hull([sGrownW, sGrownW.translate([0, 0, -BIG])])]);
  });
  const softSlots = soft && noses.length ? (() => {
    type RawSlot = { ux: number; uy: number; vx: number; vy: number; u0Full: number; u0Nut: number; u1: number; vMin: number; vMax: number; zTop: number; plateTop: number; tabTop: number; isThr: boolean };
    const rawList: RawSlot[] = parts.flatMap((q, i) => {
      if (shy[i] === grown[i] || !q.port || ![-2, -3, -7, -8].includes(q.port) || threaded(q)) return [];
      const hitWall = cutGrown[i].project().subtract(innerW);
      if (hitWall.area() <= 0.15) return [];
      const b = q.hull!.boundingBox(), onX = (q.port > -4) === (b.max[0] - b.min[0] > b.max[1] - b.min[1]), sgn = q.port === -2 || q.port === -7 ? 1 : -1;
      const T = mul(plate, q.matrix), ax = onX ? [sgn * T[0], sgn * T[1]] : [sgn * T[4], sgn * T[5]], al = Math.hypot(ax[0], ax[1]) || 1;
      const ux = ax[0] / al, uy = ax[1] / al, vx = -uy, vy = ux;
      let uMin = Infinity, uMax = -Infinity, vMin = Infinity, vMax = -Infinity;
      for (const poly of hitWall.toPolygons() as [number, number][][]) for (const [x, y] of poly) {
        const u = x * ux + y * uy, v = x * vx + y * vy;
        if (u < uMin) uMin = u; if (u > uMax) uMax = u;
        if (v < vMin) vMin = v; if (v > vMax) vMax = v;
      }
      const isThr = threaded(q);
      const raw = isThr ? grown[i].subtract(shy[i]).add(rod(q, q.mount![1] + 0.5).transform(q.matrix as never)) : grown[i].subtract(shy[i]);
      const nW = W(raw), nbb = nW.boundingBox(), rbb = raw.boundingBox();
      const pIdx = parts.slice(0, i).filter(r => r.port).length;
      const portM = ports[pIdx];
      // for wall USB/jack sockets, don't drag the wider board body's lateral span past the board's end into a curved corner wall (avoids leaving a thin fin beside the slot)
      let pvMin = vMin, pvMax = vMax, hasPortSpan = false;
      if (!isThr && [-2, -3].includes(q.port) && portM) {
        const pWall = W(portM).project().intersect(outerW.subtract(innerW));
        let a0 = Infinity, a1 = -Infinity;
        for (const poly of pWall.toPolygons() as [number, number][][]) for (const [x, y] of poly) {
          const u = x * ux + y * uy, v = x * vx + y * vy;
          if (u >= uMin - 4 && u <= uMax + tuck + p.wall + 8) { if (v < a0) a0 = v; if (v > a1) a1 = v; }
        }
        if (a1 > a0 + 0.5) { pvMin = a0; pvMax = a1; hasPortSpan = true; }
      }
      if (hasPortSpan && (pvMin > vMin + 0.5 || pvMax < vMax - 0.5)) {
        // narrow vMin..vMax to the port's actual wall opening where the board itself does not extend into the outer wall
        const outHit = hitWall.intersect(outerW.subtract(innerW.offset(p.wall * 0.4, 'Round')));
        if (outHit.area() < 1.0) { vMin = pvMin; vMax = pvMax; }
      }
      // full wall thickness below the opening so the bottom plate's piece is always flush & >= wall thick;
      // for threaded jacks, cut full jack height cleanly out of solid (nut bulkhead belongs to bottom)
      const u0Full = uMin - 4;
      const u0Nut = u0Full;
      const u1 = uMax + tuck + p.wall + 12;
      const zTop = nbb.max[2];
      const plateTop = rbb.max[2];
      const portBotPlate = portM ? portM.boundingBox().min[2] : plateTop;
      // tab ends cleanly below the full opening (fit clearance below portBotPlate)
      const tabTop = Math.min(plateTop, portBotPlate) - p.fit;
      return [{ ux, uy, vx, vy, u0Full, u0Nut, u1, vMin, vMax, zTop, plateTop, tabTop, isThr }];
    });
    const mkPrism = (s: RawSlot, uLo: number, uHi: number, vLo: number, vHi: number, pTop: number, zH: number) => {
      if (vHi <= vLo + 0.2 || uHi <= uLo + 0.2) return none;
      const pts: [number, number][] = [[uLo, vLo], [uHi, vLo], [uHi, vHi], [uLo, vHi]].map(([u, v]) => [u * s.ux + v * s.vx, u * s.uy + v * s.vy]);
      return new CrossSection([pts], 'Positive').extrude(zH + 4).translate([0, 0, -1]).trimByPlane([-n[0], -n[1], -n[2]], -at - pTop).intersect(softBelowDeck!);
    };
    // group slots on the same wall (within ~30 deg) whose lateral gap is < 4 mm so no fragile thin post is left between them
    const used = new Uint8Array(rawList.length);
    const out: { cut: Manifold; tab: Manifold; ux: number; uy: number; vx: number; vy: number; width: number }[] = [];
    for (let i = 0; i < rawList.length; i++) {
      if (used[i]) continue;
      used[i] = 1;
      const grp = [rawList[i]];
      let changed = true;
      while (changed) {
        changed = false;
        for (let j = 0; j < rawList.length; j++) {
          if (used[j]) continue;
          const b = rawList[j];
          const near = grp.some(a => {
            if (a.ux * b.ux + a.uy * b.uy < 0.85) return false;
            // project b's interval onto a's (u, v) frame
            const bu = [b.u0Full, b.u1], bv = [b.vMin, b.vMax];
            let bv0 = Infinity, bv1 = -Infinity, bu0 = Infinity, bu1 = -Infinity;
            for (const u of bu) for (const v of bv) {
              const x = u * b.ux + v * b.vx, y = u * b.uy + v * b.vy;
              const av = x * a.vx + y * a.vy, au = x * a.ux + y * a.uy;
              if (av < bv0) bv0 = av; if (av > bv1) bv1 = av;
              if (au < bu0) bu0 = au; if (au > bu1) bu1 = au;
            }
            const gapV = Math.max(0, Math.max(bv0 - a.vMax, a.vMin - bv1));
            const overlapU = Math.min(a.u1, bu1) - Math.max(a.u0Full, bu0);
            return gapV < 4.0 && overlapU > 0;
          });
          if (near) { used[j] = 1; grp.push(b); changed = true; }
        }
      }
      if (grp.length === 1) {
        const s = grp[0];
        const cutLo = mkPrism(s, s.u0Full, s.u1, s.vMin, s.vMax, s.isThr ? s.tabTop + p.fit : s.plateTop, s.zTop);
        const cutHi = s.isThr ? mkPrism(s, s.u0Nut, s.u1, s.vMin, s.vMax, s.plateTop, s.zTop) : none;
        const cut = cutHi.isEmpty() ? cutLo : cutLo.add(cutHi);
        const tab = mkPrism(s, s.u0Full, s.u1, s.vMin + p.fit, s.vMax - p.fit, s.tabTop, s.zTop);
        out.push({ cut, tab, ux: s.ux, uy: s.uy, vx: s.vx, vy: s.vy, width: s.vMax - s.vMin });
      } else {
        // merged multi-slot: average wall direction, span outer bounds with one continuous piece across any < 4 mm gap
        let ax = 0, ay = 0;
        for (const s of grp) { ax += s.ux; ay += s.uy; }
        const al = Math.hypot(ax, ay) || 1, ux = ax / al, uy = ay / al, vx = -uy, vy = ux;
        const proj = (s: RawSlot) => {
          let v0 = Infinity, v1 = -Infinity, u0 = Infinity, u1 = -Infinity;
          for (const u of [s.u0Full, s.u1]) for (const v of [s.vMin, s.vMax]) {
            const x = u * s.ux + v * s.vx, y = u * s.uy + v * s.vy;
            const pv = x * vx + y * vy, pu = x * ux + y * uy;
            if (pv < v0) v0 = pv; if (pv > v1) v1 = pv;
            if (pu < u0) u0 = pu; if (pu > u1) u1 = pu;
          }
          return { s, v0, v1, u0, u1 };
        };
        const ps = grp.map(proj).sort((a, b) => a.v0 - b.v0);
        const uMinAll = Math.min(...ps.map(x => x.u0)), uMaxAll = Math.max(...ps.map(x => x.u1));
        const vMinAll = ps[0].v0, vMaxAll = Math.max(...ps.map(x => x.v1));
        const zMaxAll = Math.max(...grp.map(s => s.zTop));
        const base: RawSlot = { ux, uy, vx, vy, u0Full: uMinAll, u0Nut: uMinAll, u1: uMaxAll, vMin: vMinAll, vMax: vMaxAll, zTop: zMaxAll, plateTop: 0, tabTop: 0, isThr: false };
        const cuts: Manifold[] = [], tabs: Manifold[] = [];
        for (let k = 0; k < ps.length; k++) {
          const { s, v0, v1 } = ps[k];
          const uNut = s.isThr ? Math.max(uMinAll, s.u0Nut) : uMinAll;
          const cLo = mkPrism(base, uMinAll, uMaxAll, v0, v1, s.isThr ? s.tabTop + p.fit : s.plateTop, zMaxAll);
          const cHi = s.isThr ? mkPrism(base, uNut, uMaxAll, v0, v1, s.plateTop, zMaxAll) : none;
          cuts.push(cHi.isEmpty() ? cLo : cLo.add(cHi));
          const tL = k === 0 ? v0 + p.fit : v0, tR = k === ps.length - 1 ? v1 - p.fit : v1;
          tabs.push(mkPrism(base, uMinAll, uMaxAll, tL, tR, s.tabTop, zMaxAll));
          if (k + 1 < ps.length) {
            const nxt = ps[k + 1], bTop = Math.min(s.tabTop, nxt.s.tabTop);
            const bCutTop = Math.max(bTop + p.fit, Math.min(s.plateTop, nxt.s.plateTop));
            cuts.push(mkPrism(base, uMinAll, uMaxAll, v1 - 0.1, nxt.v0 + 0.1, bCutTop, zMaxAll));
            tabs.push(mkPrism(base, uMinAll, uMaxAll, v1 - 0.1, nxt.v0 + 0.1, bTop, zMaxAll));
          }
        }
        out.push({ cut: Manifold.union(cuts), tab: Manifold.union(tabs), ux, uy, vx, vy, width: vMaxAll - vMinAll });
      }
    }
    return out;
  })() : [];
  // soft: on bowls/dishes, a tilted key's cap-travel box can undercut the vertical pocket rim, leaving a razor-thin overhang;
  // open those undercut slivers straight up, and back their underside inside softOuterRef so opening the rim never punches a see-through slit into hollow
  const capRimHits = soft && (p.bowl !== 0 || p.dish !== 0) ? (() => {
    const capAll = W(Manifold.union(keys.map(k => box(k, cap(k, 1), 0.01, 40))));
    const hits = capAll.intersect(softBody!);
    return hits.isEmpty() ? [] : hits.decompose().filter(h => h.volume() > 0.01);
  })() : [];
  const capRimCuts = capRimHits.map(h => Manifold.hull([h, h.translate([0, 0, 25])]));
  const capRimBacks = capRimHits.map(h => Manifold.hull([h, h.translate([0, 0, -TOP - 1.5])]).intersect(softOuterRef!));
  const cut = Manifold.union([walls, ...capRimBacks, ...fixings.map(f => f.boss)]).subtract(Manifold.union([
    ...fixings.flatMap(f => f.clear ? [f.tap, f.clear] : [f.tap]),
    W(Manifold.union(keys.flatMap(k => [
      box(k, [sw.hole, sw.hole], soft ? -TOP - sw.below : -TOP - 1, 1),
      box(k, soft ? [sw.hole + 1.4, sw.hole + 1.4] : [sw.hole + 2, sw.hole + 2], soft ? -TOP - 0.1 : -TOP - sw.below, -sw.lip),   // the hole, and the pocket under the lip the clips catch
      ...stabs(k).flatMap(x => [stab(k, x, 0, -TOP - 1, 1), stab(k, x, 2, -TOP - sw.below, -sw.lip)]),          // a stabilizer's hole and pocket, the same way
      box(k, cap(k, 1), 0.01, 40),                                                               // nothing stands where the cap travels
    ]))),
    ...capCols, ...capRimCuts,
    ...cutGrown, ...nutBulkheads.map(nb => nb.cut), ...covers.map(c => c.room), ...(soft ? softPorts.map(sp => sp.cut) : plateSafe.map(W)), ...(soft ? softSlots.map(s => s.cut) : noses.map(k => k.plan.extrude(k.top))), ...(board ? [W(slab(board.offset(0.5), -BIG, pcbHi))] : []),   // under a PCB is all room (its posts stand on the bottom plate); up to its top only: the bosses over its holes bear on it
  ])).trimByPlane([0, 0, 1], 0);
  // ponytail: the cap-travel cut shaves loose shards off webs and tile margins, and coincident faces leave crumbs. Keep the case, drop
  // what is under 1 % of it, and say so when a dropped piece is big enough to be a real part of the design.
  const lumps = cut.decompose().sort((a, b) => b.volume() - a.volume()), body = lumps[0];
  if (lumps.slice(1).some(l => l.volume() > 0.01 * body.volume())) warn.push(`The case came out as ${lumps.length} pieces.`);
  const sDef = SCREWS[p.screw], emb = Math.max(0, sDef.r - into(sDef, p.wall)), cosE = 1 - emb / sDef.r;
  const minHold = soft ? Math.min(0.15, 0.55 * (Math.acos(cosE) - cosE * Math.sqrt(Math.max(0, 1 - cosE * cosE))) / Math.PI) : 0.15;
  const screws = fixings.filter(f => f.held ? f.held.intersect(body).volume() > 0.3 * f.held.volume()
    : f.boss.intersect(body).volume() > 0.5 * f.boss.volume() && f.boss.intersect(walls).volume() > minHold * f.boss.volume()
      && (!softOuterRef || topAt(f.at[0], f.at[1]) >= sDef.tall + 5 || f.tap.trimByPlane([0, 0, 1], 0.5).subtract(softOuterRef).volume() < 1e-3));     // a boss that found no wall to hold on to fell off with the crumbs, or stands beside one, held by a pinch (one against the wall has a quarter of itself in it; thinner 1.6 walls on smooth curves embed less; a tap hole must not break out of a low soft top)
  // a PCB has only so many holes: fewer screws than asked is the board's, not a failure
  const want = holed ? Math.min(p.screws, pcbHoles.length) : p.screws;
  if (screws.length < want) warn.push(`Only ${screws.length} of ${want} screws found room.`);

  // ---- the bottom plate: a lip that locates it in the walls, and a seat under each part
  const mouth = (soft && softSafeIn ? softSafeIn : innerW).offset(-p.fit);
  const foot = rested ? (soft ? footW.add(rested.plan).simplify(0.01) : footW.add(rested.plan)) : footW;
  let bottom = foot.extrude(p.floor).translate([0, 0, -p.floor]);
  const down = ports.filter((_, i) => faceUp(parts.filter(q => q.port)[i].port)).map(W);   // a hole, window or grill aimed down goes through the floor; an end slot never does
  const posts = screws.flatMap(f => f.post ? [f.post] : []);                                      // under a PCB's holes
  if (posts.length) bottom = bottom.add(Manifold.union(posts));
  if (down.length || screws.length) bottom = bottom.subtract(Manifold.union([...down, ...screws.map(f => f.hole)]));
  const open = (s: Manifold) => ports.length + fixings.length + (soft ? grownW.length + 1 : 0) ? s.subtract(Manifold.union([...ports.map(W), ...fixings.map(f => f.room), ...(soft ? [...grownW, body.trimByPlane([0, 0, -1], -p.lip - 0.5)] : [])])) : s;   // the openings run through the lip, and it stands clear of every screw boss still in body (including any rejected on the last pass)
  // the lip, less the openings; a run of it under 6 mm long (between two sockets, or a socket and a screw) is a shard, not a lip
  if (p.lip) bottom = bottom.add(Manifold.union([none, ...open(mouth.subtract(mouth.offset(-1.5)).extrude(p.lip)).decompose().filter(l => l.volume() > 6 * 1.5 * p.lip)]));
  const noseTabs = softSlots.length && soft ? (() => {
    const innerCol = tall(innerW);
    const keptTabs: Manifold[] = [];
    const slantH = Math.sqrt(Math.max(0, 1 - n[2] * n[2])) / Math.max(0.2, n[2]);
    for (const s of softSlots) {
      if (s.tab.isEmpty()) continue;
      const sb = s.tab.boundingBox(), sBox = Manifold.cube([sb.max[0] - sb.min[0] + 4, sb.max[1] - sb.min[1] + 4, sb.max[2] + 4]).translate([sb.min[0] - 2, sb.min[1] - 2, -1]);
      const wallBox = softOuterRef!.intersect(sBox).trimByPlane([0, 0, 1], 0).subtract(innerCol.intersect(sBox));
      const piece = s.tab.trimByPlane([0, 0, 1], 0).intersect(wallBox).subtract(Manifold.union([...grownW, ...ports.map(W), W(bodies), body.intersect(sBox), ...fixings.map(f => f.room)]));
      for (const l of piece.decompose()) {
        const lb = l.boundingBox(), h = lb.max[2];
        if (lb.min[2] >= 0.01 || h < 2.0) continue;
        const zFlat = Math.max(0.25, h - Math.max(1.5, s.width * slantH + 0.8));
        const zs = h > 3 ? [0.25, Math.min(h - 1, h * 0.5), h * 0.5, Math.max(0.25, Math.min(zFlat, h - 1.0))] : [0.25, Math.max(0.25, h * 0.5)];
        let ok = true;
        for (const z of zs) {
          const sl = l.slice(z);
          if (sl.isEmpty() || sl.offset(-(p.wall - 0.15) / 2, 'Round').area() <= 0.15) { ok = false; break; }
          const ps = (sl.toPolygons() as [number, number][][]).flat();
          if (ps.length < 3) { ok = false; break; }
          let v0 = Infinity, v1 = -Infinity, u0 = Infinity, u1 = -Infinity;
          let mx = 0, my = 0;
          for (const [x, y] of ps) {
            const v = x * s.vx + y * s.vy, u = x * s.ux + y * s.uy;
            if (v < v0) v0 = v; if (v > v1) v1 = v;
            if (u < u0) u0 = u; if (u > u1) u1 = u;
            mx += x; my += y;
          }
          mx /= ps.length; my /= ps.length;
          let sxx = 0, sxy = 0, syy = 0;
          for (const [x, y] of ps) { const dx = x - mx, dy = y - my; sxx += dx * dx; sxy += dx * dy; syy += dy * dy; }
          const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy), ca2 = Math.cos(ang), sa2 = Math.sin(ang);
          let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
          for (const [x, y] of ps) { const a = (x - mx) * ca2 + (y - my) * sa2, b = -(x - mx) * sa2 + (y - my) * ca2; if (a < a0) a0 = a; if (a > a1) a1 = a; if (b < b0) b0 = b; if (b > b1) b1 = b; }
          if (v1 - v0 < 3.0 || u1 - u0 < p.wall - 0.15 || Math.max(a1 - a0, b1 - b0) < 3.0 || Math.min(a1 - a0, b1 - b0) < p.wall - 0.15 || sl.area() < (v1 - v0) * (p.wall - 0.35)) { ok = false; break; }
        }
        if (ok) keptTabs.push(l.warp(v => { if (v[2] < 1e-4) v[2] = -0.05; }));
      }
    }
    return keptTabs.length ? Manifold.union(keptTabs) : none;
  })() : none;
  if (noses.length) bottom = bottom.add(soft ? noseTabs : Manifold.union(noses.map(n => n.plan.offset(-p.fit).extrude(n.top))).subtract(Manifold.union([...grownW, ...ports.map(W), W(bodies)])));
  if (soft && nutBulkheads.length) {
    const nutSaddles = Manifold.union(nutBulkheads.map(nb => nb.bulk)).subtract(Manifold.union([...grownW, ...ports.map(W), W(bodies), body, ...fixings.map(f => f.room)]));
    const grounded = nutSaddles.decompose().filter(l => l.boundingBox().min[2] < 0.01 && l.volume() > 1);
    if (grounded.length) bottom = bottom.add(Manifold.union(grounded));
  }
  // a seat under every held part: a pad and four corner posts, each whole or absent (seats.ts). Seats keep 0.6 off the lip, so the wall,
  // the openings through it and the wall tabs are never theirs to cut
  // in a convex bowl the outer skin dips below the deck/parts, so seats also clear overBot (everything above the skin's underside) or the case jams lifting straight off
  const noseKeepOut = soft && !noseTabs.isEmpty() ? [noseTabs.project().offset(0.4, 'Round').extrude(BIG).translate([0, 0, -1])] : [];
  const room = tall(mouth.offset(-0.6));
  const seatFixed = soft ? (() => {
    const heldIdx = parts.flatMap((q, i) => q.loose || button(q) ? [] : [i]);
    if (!p.cradle || !heldIdx.length) return none;
    const partsBox = Manifold.union(heldIdx.map(i => {
      const bb = W(hulls[i]).boundingBox();
      const pad = 4 + Math.ceil(bb.max[2] * Math.sqrt(Math.max(0, 1 - n[2] * n[2])) / Math.max(0.2, n[2]));
      return Manifold.cube([bb.max[0] - bb.min[0] + 2 * pad, bb.max[1] - bb.min[1] + 2 * pad, bb.max[2] + 6]).translate([bb.min[0] - pad, bb.min[1] - pad, -1]);
    }));
    const nearBody = body.intersect(partsBox);
    const list = [...fixings.map(f => f.room), W(bodies), nearBody, ...(convex ? [overBot, ...[1.5, 3.5, 7, 14].map(dz => nearBody.translate([0, 0, dz]))] : []), ...ports.map(W), ...noseKeepOut];
    return Manifold.union(list).intersect(partsBox);
  })() : none;
  const fixed = [...fixings.map(f => f.room), W(bodies), body, ...(convex ? [overBot] : [])];
  const seats = p.cradle ? parts.flatMap((q, i) => q.loose || button(q) ? [] : seat(m, q.hull!.boundingBox(), mul(plate, q.matrix), room, soft ? Manifold.union([seatFixed, ...grownW.filter((_, j) => j !== i)]) : Manifold.union([...fixed, ...grownW.filter((_, j) => j !== i)]))) : [];
  // a button or knob standing up through the plate gets a post straight up from the bottom plate to its real underside, so a press pushes against it (mount.ts)
  const postRoom = tall((soft ? footW : innerW).offset(-p.fit)).translate([0, 0, -0.5]);
  const props = parts.flatMap((q, i) => {
    if (!button(q)) return [];
    const noPost = `${label(q.name)} has no room for a post under it, so a press would push it in: move it clear of what is below it.`;
    const T = mul(plate, q.matrix), u = q.under ?? q.hull!.boundingBox().min[2];
    if (T[10] < 0.5) { warn.push(noPost); return []; }
    const b = bounds(q.points, u), r = Math.min(PILLAR, (Math.min(b.max[0] - b.min[0], b.max[1] - b.min[1]) - 1) / 2);
    const mx = (b.min[0] + b.max[0]) / 2, my = (b.min[1] + b.max[1]) / 2, w = pt(T, mx, my, u), un = [T[8], T[9], T[10]];
    if (r <= 0.2 || w[2] - GAP / un[2] <= 1) { warn.push(noPost); return []; }
    // one post straight up, from 0.5 into the bottom plate to GAP under the underside (which cuts its top slant). Its plan is the round
    // under the body's middle less the shadow of everything in that column: the case, the screws, the openings, the other parts, and the
    // button's own legs (on a tented board they lean across the column). So it has one section all the way up, and it is taken when its
    // biggest piece keeps 0.6 of the round. It may stand in the plate's lip: both are the plate
    const tan = Math.sqrt(Math.max(0, 1 - un[2] * un[2])) / un[2], hi = w[2] + r * tan + 1;
    const cut = (s: Manifold) => s.trimByPlane([-un[0], -un[1], -un[2]], GAP - dot(w, un));
    const col = cut(Manifold.cylinder(hi, r, r, 24).translate([w[0], w[1], 0]));
    // its legs: the faces that reach under its underside (parts.ts lowFaces), each one's shadow where it comes within the column, 0.2 clear
    const low = q.low ?? [], legs: [number, number][][] = [];
    for (let k = 0; k < low.length; k += 9) {
      const t = [0, 3, 6].map(j => pt(T, low[k + j], low[k + j + 1], low[k + j + 2])), area = (t[1][0] - t[0][0]) * (t[2][1] - t[0][1]) - (t[2][0] - t[0][0]) * (t[1][1] - t[0][1]);
      if (Math.abs(area) < 1e-6 || [0, 1].some(a => Math.min(...t.map(v => v[a])) > w[a] + r + 0.3 || Math.max(...t.map(v => v[a])) < w[a] - r - 0.3)) continue;
      legs.push((area > 0 ? t : [t[0], t[2], t[1]]).map(v => [v[0], v[1]]));
    }
    const propFixed = soft && convex
      ? [...fixings.map(f => f.room), W(bodies), body, ...[1.5, 4, 9, 16].map(dz => body.translate([0, 0, dz]))]
      : fixed;
    const taken = col.subtract(postRoom).add(col.intersect(Manifold.union([...propFixed, ...ports.map(W), ...grownW.filter((_, j) => j !== i)]))).project();
    const shadow = legs.length ? taken.add(new CrossSection(legs, 'Positive').offset(0.2, 'Round')) : taken;
    const plan = CrossSection.circle(r, 24).translate([w[0], w[1]]).subtract(shadow).decompose().sort((a, c) => c.area() - a.area())[0];
    if (plan && plan.area() >= 0.6 * Math.PI * r * r) return [cut(plan.extrude(hi + 0.5).translate([0, 0, -0.5]))];
    // over the case's own wall or skin, the case is what it presses against: a disc 1 mm deep under its middle, mostly case, and within GAP + 0.2 of the underside
    const disc = Manifold.cylinder(1, r, r, 24).translate([mx, my, u - GAP - 1]).transform(T as never);
    const near = Manifold.cylinder(GAP + 0.2, r, r, 24).translate([mx, my, u - GAP - 0.2]).transform(T as never);
    if (disc.intersect(body).volume() > 0.5 * disc.volume() && near.intersect(body).volume() > 1e-3) return [];
    warn.push(noPost);
    return [];
  });
  // seat() trims bottoms at z = 0 (coplanar with bottom's top face); overlap 0.01 mm into the floor so they fuse cleanly
  const stands = [...(soft ? seats.filter(s => s.boundingBox().min[2] < 0.01) : seats).map(s => s.warp(v => { if (v[2] < 1e-4) v[2] = -0.01; })), ...props];
  if (stands.length) bottom = bottom.add(Manifold.union(stands));
  if (soft && screws.length) bottom = bottom.subtract(Manifold.union(screws.map(f => f.hole)));

  // wire clips on the open floor: clear of the switches where they hang within a clip's height, of every part, and of the screws
  if (p.clips) {
    const low = W(bodies).trimByPlane([0, 0, -1], -CLIP.tall - 2);
    const lowBody = soft ? body.trimByPlane([0, 0, -1], -CLIP.tall - 1) : none;
    const lowPorts = soft && ports.length ? Manifold.union(ports.map(W)).trimByPlane([0, 0, -1], -CLIP.tall - 1) : none;
    const taken = CrossSection.union([...(low.isEmpty() ? [] : [low.project()]), ...(lowBody.isEmpty() ? [] : [lowBody.project()]), ...(lowPorts.isEmpty() ? [] : [lowPorts.project()]), ...grownW.map(g => g.project()), ...stands.map(g => g.project()), ...screws.map(f => f.room.project())]);
    const stood = clipSpots(innerW, taken, p.clips).map(at => clip(m, at));
    if (stood.length) bottom = bottom.add(Manifold.union(stood));
  }
  // the hinged tenting base: its knuckles join the bottom plate and its grooves are cut in it; base, stand and pins are their own prints
  const tents = p.tentSteps < 2 ? [p.tentHi] : Array.from({ length: p.tentSteps }, (_, i) => Math.round(Math.min(p.tentLo, p.tentHi) + i * Math.abs(p.tentHi - p.tentLo) / (p.tentSteps - 1)));
  if (p.hinge && one) warn.push('A one-piece board does not tent on a hinge: the hinged base is for split halves.');
  const hinged = p.hinge && !one ? hinge(m, foot, p.floor, tents) : undefined;
  if (hinged) { bottom = bottom.add(hinged.plate).subtract(soft && screws.length ? Manifold.union([hinged.cuts, ...screws.map(f => f.hole)]) : hinged.cuts); warn.push(...hinged.warn); }
  if (soft) { const bl = bottom.decompose().sort((a, b) => b.volume() - a.volume()); if (bl.length > 1 && bl.slice(1).every(l => Math.abs(l.volume()) < 1e-2)) bottom = bl[0]; }
  const bb = body.boundingBox();
  // (no simplify() here: on this mesh manifold 3.5.5's simplify moved faces and lost 270 mm3 of a Microdox case)
  return { lost: fixings.filter(f => !screws.includes(f)).map(f => f.at), body: mesh(body), bottom: mesh(bottom), plate, need: needLift, ...(needBy ? { needBy } : {}), keys, ...(keys.length < all.length ? { all } : {}), warn, ...(pcb && { pcb: mesh(W(pcb)), board: W(pcb) }), reach: Math.min(...screws.map(f => f.reach)),
    ...(hinged && { tentBase: mesh(hinged.base), stand: mesh(hinged.stand), flap: mesh(hinged.flap), hinge: { axis: hinged.axis, pivot: hinged.pivot, poses: hinged.poses } }), hinged, screws: screws.map(f => f.at), size: bb.max.map((v, i) => v - bb.min[i]), solid: body, base: bottom };
}

/** The printable keycap set: each blank with its legends cut 0.6 into the top (following a dished top), and the legends as their own body (the second colour).
 *  Both come out top face DOWN on one grid, as the caps print. polys: legend outlines in the cap's own frame, mm. */
export function keycaps(m: ManifoldToplevel, blanks: Record<string, { pos: number[]; idx: number[] }>, caps: { w: number; polys: number[][][] }[]) {
  const { Manifold, CrossSection, Mesh: Soup } = m, made = new Map<number, Manifold>(), bodies: Manifold[] = [], inks: Manifold[] = [];
  caps.forEach((c, i) => {
    if (!made.has(c.w)) { const s = new Soup({ numProp: 3, vertProperties: new Float32Array(blanks[c.w].pos), triVerts: new Uint32Array(blanks[c.w].idx) }); s.merge(); made.set(c.w, new Manifold(s)); }
    const blank = made.get(c.w)!, top = blank.boundingBox().max[2];
    const down = (s: Manifold) => s.rotate([180, 0, 0]).translate([(i % 8) * 31, Math.floor(i / 8) * 21, top]);
    // the top 0.6 mm of the cap under the legend's outline, whatever the top's shape: the cap there, less the cap moved 0.6 down
    const ink = c.polys.length ? CrossSection.ofPolygons(c.polys as never, 'EvenOdd').extrude(3).translate([0, 0, top - 3]).intersect(blank).subtract(blank.translate([0, 0, -0.6])) : undefined;
    bodies.push(down(ink ? blank.subtract(ink) : blank));
    if (ink && !ink.isEmpty()) inks.push(down(ink));
  });
  return { body: mesh(Manifold.compose(bodies)), ink: mesh(Manifold.compose(inks)), blankVolume: [...made.values()].map(b => b.volume()), solids: [Manifold.compose(bodies), Manifold.compose(inks)] };
}
