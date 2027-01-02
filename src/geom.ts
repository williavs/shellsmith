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
import { BIG, CLEAR, SKIN, faceUp, facing, openings, piecesOf, WALL_PORTS } from './openings.ts';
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
// CHOSEN: 10 mm — every table-seated page default is under 8.4 mm except ferris/sweep organic (17.75) and draculad organic (14.88), which are real findings and should warn
export const DEEP = 10;

/** A part's name as people read it: no shop number in front ("5666 Iot Button NeoPixel BFF" is "Iot Button NeoPixel BFF"), a capital first. The name itself stays the key (kits, links, the BOM's product link) */
export const label = (name: string) => { const s = name.replace(/^\d{3,5}[-\s]+/, ''); return s[0].toUpperCase() + s.slice(1); };
/** The buried wall-port warning text, shared so callers can identify buried warnings from wallBores without regex matching. */
export const buriedWarn = (name: string, bore: number) => `${label(name)} sits ${Math.round(bore)} mm inside the case: move it closer to a wall.`;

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
/** Default screw count for a mode (7 hold a keyboard's long walls, 4 a box's corners); swapScrews switches defaults only when unchanged. */
export const screwsFor = (mode: Params['mode']) => mode === 'box' ? 4 : DEFAULTS.screws;
export const swapScrews = (from: Params['mode'], to: Params['mode'], cur: number) => cur === screwsFor(from) ? screwsFor(to) : cur;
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

/** Soft-case outer wall reach metrics shared by geom.ts, spot.ts and settle.ts. */
export function wallReach(p: Pick<Params, 'preset' | 'soft' | 'finish' | 'hinge' | 'wall' | 'plate'>) {
  const one = !!PRESETS[p.preset]?.one;
  const facet = p.soft > 0 && p.finish === 'poly';
  const classic = p.finish === 'classic';
  const roll = classic ? 2 : Math.min(p.soft * 0.6, 5);
  const tuck = p.hinge && !one || classic ? 0 : p.soft * 0.6;
  const softReach = (tuck > 0 ? tuck : roll) + p.wall;
  const polyInset = facet && tuck > 0 ? 0.15 * tuck : 0;
  const innerReach = !facet && tuck === 0 && roll <= p.plate ? Math.max(p.wall, roll + 0.15) : softReach;
  const polyPad = facet ? 2 + polyInset : 0;
  return { one, facet, classic, roll, tuck, softReach, polyInset, innerReach, polyPad };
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
/** kind 'button' is for something a finger presses: on a part with pieces, a deep one gets a printed cap and a guide tube. A display or a lens is 'window', a pot or encoder stem is 'shaft'; calling those 'button' puts a tube in their opening. */
export type Bit = { kind: 'button' | 'socket' | 'switch' | 'light' | 'mic' | 'sensor' | 'sound' | 'card' | 'window' | 'shaft'; plan: number[]; lo: number; hi: number; wall?: -2 | -3 | -7 | -8; past?: number; down?: true; what?: string; on: boolean; idx?: number };   // what: a socket's type when its STEP name says (USB-C, microSD ...). past: how far a wall bit stands past its board's edge. down: on the board's back, it opens through the floor. idx: stable link-mask bit index when earlier false bits were dropped
export type Part = { id: number; name: string; points: Float32Array; pieces?: Float32Array[]; glass?: Float32Array; holes?: Float32Array; bits?: Bit[]; portBits?: Bit[]; matrix: number[]; port?: number; loose?: boolean; side?: number; mount?: number[]; stem?: number; under?: number; low?: Float32Array; snug?: boolean; bare?: boolean; own?: boolean; auto?: boolean; seated?: boolean; top?: number; hull?: Manifold };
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

function laidAll(m: ManifoldToplevel | undefined, given: Params, capped?: boolean[]): Key[] {
  const keys = laid(m, given, capped);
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
function thumbArc(a: Key, home: Key, p: Params, down: number, count = p.thumbs, base = 0, side = 0): Key[] {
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
  return arc(bx + p.thumbX + side, by + p.thumbY - down, br + p.thumbRot);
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
const RECESS_CAP = 5, SIDE_CAP = 2;
const recessW = (p: Params) => SWITCHES[p.sw].hole + (p.soft > 0 && p.sw !== 'mx' ? 1.4 : 2);
function boxesOf(keys: Key[], p: Params, rw = SWITCHES[p.sw].hole + 2) {
  const sw = SWITCHES[p.sw], size = (k: Key, one: number) => sizeOf(k, p, one), cap = (k: Key, grow: number) => capFoot(k, p, grow);
  return {
    caps: keys.map(k => capOf(k, p)),
    room: keys.map(k => boxIn(k.m, ...cap(k, 1) as [number, number], 0.01, 40)),
    ring: keys.map(k => boxIn(k.m, ...size(k, sw.hole + 2) as [number, number], -p.plate, 0)),
    recess: keys.map(k => boxIn(k.m, rw, rw, -p.plate - sw.below, -sw.lip)),
    knob: keys.map(k => !!k.knob),
    bodies: p.bowl < -0.5 || p.dish < -0.5 ? keys.map(k => bodyOf(k, p)) : undefined,
  };
}
function recessPair(a: ReturnType<typeof boxesOf>, b: ReturnType<typeof boxesOf>): [number, number] | undefined {
  for (let i = 0; i < a.caps.length; i++) for (let j = 0; j < b.caps.length; j++)
    if (!a.knob[i] && !b.knob[j] && (overlap(a.room[i], b.recess[j], -SKIN) || overlap(b.room[j], a.recess[i], -SKIN))) return [i, j];
}
function pairHit(a: ReturnType<typeof boxesOf>, b: ReturnType<typeof boxesOf>, withRecess = true): boolean {
  for (let i = 0; i < a.caps.length; i++) for (let j = 0; j < b.caps.length; j++) {
    if (overlap(a.caps[i], b.caps[j])) return true;
    if (overlap(a.room[i], b.ring[j]) || overlap(b.room[j], a.ring[i])) return true;
    if (withRecess && !a.knob[i] && !b.knob[j] && (overlap(a.room[i], b.recess[j], -SKIN) || overlap(b.room[j], a.recess[i], -SKIN))) return true;
    if (a.bodies && b.bodies && overlap(a.bodies[i], b.bodies[j])) return true;
  }
  return false;
}
function pushDown(fixed: ReturnType<typeof boxesOf>, mk: (d: number, side?: number) => Key[], start: number, p: Params, capped?: boolean[]): [number, number] {
  let d0 = start;
  while (d0 < 30 && pairHit(fixed, boxesOf(mk(d0), p), false)) d0 += 0.25;
  let d = d0;
  const lim = Math.min(30, d0 + RECESS_CAP);
  while (d <= lim && pairHit(fixed, boxesOf(mk(d), p), true)) d += 0.25;
  if (d <= lim) return [d, 0];
  const tB = boxesOf(mk(d0), p), hit = recessPair(fixed, tB);
  if (hit) {
    const dir = tB.ring[hit[1]].c[0] < fixed.ring[hit[0]].c[0] ? -1 : 1;
    for (let s = 0.25; s <= SIDE_CAP + 1e-6; s += 0.25)
      if (!pairHit(fixed, boxesOf(mk(d0, dir * s), p), true)) return [d0, dir * s];
  }
  if (capped) capped[0] = true;
  return [d0, 0];
}
function laid(_m: ManifoldToplevel | undefined, given: Params, capped?: boolean[]): Key[] {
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
    const putOne = (i: number, out: number[], down = 0, side = 0) => {
      const [x, y, w, h, , turn = 0, knob] = ks[i], thumb = isThumb[i];
      return framed(thumb ? chain(move(tx + p.thumbX + side, ty + p.thumbY - down, 0), rz(p.thumbRot), move(x * p.pitch - tx, y * p.pitch - ty, 0), rz(turn)) : chain(move(cx * p.pitch + out[colOf[i]], cy * p.pitch, 0), bend(-p.dish * (x - cx), ry, d => move(d, 0, 0), x - cx, p.dish), bend(p.bowl * (y - cy), rx, d => move(0, d, 0), y - cy, p.bowl), rz(turn)), thumb ? p.thumbRot + turn : turn,
        { w, h, ...(knob ? { knob: true } : {}), ...(thumb ? { thumb } : links[i]) });
    };
    const put = (out: number[], down = 0, side = 0) => ks.map((_, i) => putOne(i, out, down, side));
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
    let down = 0, side = 0;
    const own = (keys: Key[], t: boolean) => keys.filter((_, i) => isThumb[i] === t);
    if (Math.abs(p.bowl) > 0.5 || Math.abs(p.dish) > 0.5) {
      const k0 = put(out, 0), fKeys = own(k0, false), t0 = own(k0, true), thumbIds = ks.flatMap((_, i) => isThumb[i] ? [i] : []);
      if (t0.length && !broken(fKeys, p) && !broken(t0, p)) [down, side] = pushDown(boxesOf(fKeys, p), (d, s = 0) => thumbIds.map(i => putOne(i, out, d, s)), 0, p, capped);
    }
    const base = put(out, down, side);
    if (!p.addThumbs) return base;
    // a split board with no thumbs of its own: put the fitted layout's thumb arc under the bottom key of its inner column, keeping every board key in place
    const minX = Math.min(...base.map(k => k.x));
    const anchor = base.filter(k => k.x - minX < p.pitch / 2).reduce((lo, k) => k.y < lo.y ? k : lo);
    const [cw, ch] = SWITCHES[p.sw].keycap;
    const thumbs = (d: number, s = 0) => thumbArc(anchor, anchor, p, d, p.addThumbs, base.length, s);
    let td = 0, tside = 0;
    while (capsHit(thumbs(td), base, cw, ch, p.pitch, 1)) td += 0.25;
    if (Math.abs(p.bowl) > 0.5 || Math.abs(p.dish) > 0.5) {
      if (!broken(base, p) && !broken(thumbs(td), p)) [td, tside] = pushDown(boxesOf(base, p), thumbs, td, p, capped);
    }
    return [...base, ...thumbs(td, tside)];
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
  const a = keys[0], thumbs = (down: number, side = 0) => thumbArc(a, cols[Math.min(1, p.cols - 1)][home], p, down, p.thumbs, keys.length, side);
  let down = 0, side = 0;
  while (p.thumbs && capsHit(thumbs(down), fingers, cw, ch, p.pitch, 1)) down += 0.25;
  if (p.thumbs && (Math.abs(p.bowl) > 0.5 || Math.abs(p.dish) > 0.5) && !broken(fingers, p) && !broken(thumbs(down), p))
    [down, side] = pushDown(boxesOf(fingers, p), thumbs, down, p, capped);
  const ts = thumbs(down, side);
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
  // a face of no area that no flip could mend sits beside two vertices at one place that differ only by a coordinate under a nanometre
  // (4e-10 where the other is 0), so they were never seen as doubles. With those set to 0 the clean-up above parts or joins them
  if (best.flat) {
    const snapped = best.mesh.pos.map(c => Math.abs(c) < 1e-6 ? 0 : c);
    take(evalCand(cleanF32(snapped, best.mesh.idx, -1), true, lastCleanSep));
  }
  if (best.flat) {
    const welded = best.mesh.pos.slice(), idx = best.mesh.idx;
    let moved = false;
    for (let t = 0; t < idx.length; t += 3) {
      const ia = idx[t], ib = idx[t + 1], ic = idx[t + 2];
      const ax = welded[ia * 3], ay = welded[ia * 3 + 1], az = welded[ia * 3 + 2];
      const bx = welded[ib * 3], by = welded[ib * 3 + 1], bz = welded[ib * 3 + 2];
      const cx = welded[ic * 3], cy = welded[ic * 3 + 1], cz = welded[ic * 3 + 2];
      const ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx - ax, vy = cy - ay, vz = cz - az;
      if (Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) >= 1e-9) continue;
      const dAB = ux * ux + uy * uy + uz * uz;
      const dBC = (cx - bx) ** 2 + (cy - by) ** 2 + (cz - bz) ** 2;
      const dCA = vx * vx + vy * vy + vz * vz;
      const [u, v, d2] = dAB <= dBC && dAB <= dCA ? [ia, ib, dAB] : dBC <= dCA ? [ib, ic, dBC] : [ic, ia, dCA];
      if (d2 > 0 && d2 < 1e-6) {
        welded[v * 3] = welded[u * 3]; welded[v * 3 + 1] = welded[u * 3 + 1]; welded[v * 3 + 2] = welded[u * 3 + 2];
        moved = true;
      }
    }
    if (moved) take(evalCand(cleanF32(welded, idx, -1), true, lastCleanSep));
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
  const capped = [false];
  const all = laidAll(m, p, capped), { keys, tiles } = prune(m, all, p);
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
  if (!stuck && capped[0]) {
    const fs = keys.filter(k => !k.thumb), ts = keys.filter(k => k.thumb), rw = recessW(p);
    const hit = recessPair(boxesOf(fs, p, rw), boxesOf(ts, p, rw));
    if (hit) warn.push(`Thumb key K${ts[hit[1]].id} sits too close beside K${fs[hit[0]].id} for a full wall between them. Move the thumb cluster sideways.`);
  }

  // ---- plate frame: the switches, and every part as its convex hull and its opening (openings.ts)
  const { hulls, grown, ports, shy, rod, jackPocket, threaded, none, tall } = openings(m, parts, p);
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
  const { one, facet, classic, roll, tuck, softReach, polyInset, innerReach } = wallReach(p);
  const soft = p.soft, SWEEP = classic ? 12 : 30;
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
      // each cluster follows its own columns: only what a radius of `hug` cannot reach is filled. Classic and Poly hug at 60 mm; Organic lets go
      // as Flow rises (60 mm at 2, 339 at 4, 935 at 6), and from 8 its sides are one straight sweep round the whole cluster
      const hug = classic || facet ? 60 : 60 * (soft / 2) ** 2.5;
      const snug = (thumb: boolean) => hug > 1500 ? CrossSection.hull([wrapped(thumb)]) : filled(CrossSection.union(tiles.flatMap((k, i) => !!k.thumb === thumb ? [CrossSection.hull([[...tops[i], ...bots[i]].map(([x, y]): [number, number] => [x, y])])] : [])).offset(hug, 'Round', 2, 64).offset(-hug, 'Round', 2, 64));
      let Hf = snug(false), Ht = snug(true), sweepR = baseR;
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
      return Math.max(z, Math.max(p.lip + 0.8, 2.6) + (TOP + 0.3) * Math.hypot(1, gx, gy));
    };
  };
  const baseSmoothTop = soft ? topOf() : () => 0;
  let smoothTop = baseSmoothTop;
  // poly: the same top as flat triangles, read off a coarse grid laid a little high so it still clears every key
  const PG = 17, gridZ = new Map<string, number>(), gz = (i: number, j: number) => { const k = `${i},${j}`; let v = gridZ.get(k); if (v === undefined) gridZ.set(k, v = smoothTop(i * PG, j * PG) + 0.6); return v; };
  const topAt = !facet ? (x: number, y: number) => smoothTop(x, y) : (x: number, y: number) => { const i = Math.floor(x / PG), j = Math.floor(y / PG), u = x / PG - i, v = y / PG - j; return u > v ? gz(i, j) + u * (gz(i + 1, j) - gz(i, j)) + v * (gz(i + 1, j + 1) - gz(i + 1, j)) : gz(i, j) + v * (gz(i, j + 1) - gz(i, j)) + u * (gz(i + 1, j + 1) - gz(i, j + 1)); };
  const liftPolyKeys = () => {
    if (!facet) return;
    const hw = (sw.hole + 2.8) / 2;
    const liftPt = (x: number, y: number, z: number) => {
      if (topAt(x, y) >= z + 0.15) return;
      const i = Math.floor(x / PG), j = Math.floor(y / PG);
      for (const [di, dj] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        const gk = `${i + di},${j + dj}`;
        gridZ.set(gk, Math.max(gz(i + di, j + dj), z + 0.35));
      }
    };
    for (const k of keys) {
      const M = mul(plate, k.m);
      for (const sx of [-1, 0, 1]) for (const sy of [-1, 0, 1]) {
        const [x, y, z] = pt(M, sx * hw, sy * hw, 0);
        liftPt(x, y, z);
      }
      for (const stx of stabs(k)) {
        for (const sx of [-1, 0, 1]) for (const sy of [-1, 0, 1]) {
          const [x, y, z] = pt(M, stx + sx * (6.75 + 2.6) / 2, -0.62 + sy * (12.3 + 2.6) / 2, 0);
          liftPt(x, y, z);
        }
      }
    }
  };
  liftPolyKeys();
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
  let plainParts: Manifold[] = [], plainUnder: Manifold | undefined;
  let softRings: { ring: [number, number][]; dir: [number, number][]; foot: [number, number][] }[] = [];

  if (!soft) {
    // the deck: only where the outline runs past the roof (round parts, across notches). It sits at the rim's level, raised if need be so
    // its underside clears the bottom plate's lip at its own lowest point
    // crumbs of deck under 1.6 mm wide (the closing rounds the roof's inside corners) are dropped, outline and all: each one stood a fin of wall up to deck level
    // drop sub-1e-3 mm² subtraction crumbs before eroding: a ~1e-7 mm² crumb in gapsW makes Clipper2 offset(-0.8) return empty and drop real deck bridges
    const gapsW = innerW.offset(p.wall, 'Round').subtract(roofW), deckW = CrossSection.union([...gapsW.decompose().filter(c => c.area() > 1e-3).map(c => c.offset(-0.8).offset(0.8)), gapsW.intersect(ears)]);
    // a slit or pinhole THROUGH the plate (between tiles that stop just short of each other) is an interior hole of roof + deck, never
    // a bay on the perimeter. Filling holes closes every pinhole (including zero-width slits) in outerW so outerW.offset(-p.wall) cannot
    // grow a pillar in the cavity; every non-empty interior hole is bridged with skin (no area cutoff), and roofM excludes it from deck's top cut
    const baseW = roofW.add(deckW.offset(0.02));
    outerW = filled(baseW); footW = outerW; holesW = outerW.subtract(baseW);   // 0.02 over the roof: a deck that only touches it can come out as its own island
    mends = holesW.isEmpty() ? [] : holesW.decompose().map(mendHole);
    roofM = holesW.isEmpty() ? roofW : roofW.add(holesW.offset(0.05));
    innerW = innerW.intersect(outerW.offset(-p.wall, 'Round'));
    if (outerW.decompose().length > 1) warn.push('Something is off on its own island: move it against the case.');
    const low = Math.min(...deckW.toPolygons().flat().map(([x, y]) => (at - TOP - n[0] * x - n[1] * y) / n[2]));
    level = Math.max(p.rim, (p.lip + 1.5 - low) * n[2]);
    // carry the wall down under any mended hole outside innerW so dropped < 1.6 mm deck tails inside outerW keep full p.wall and leave no trapped wall pockets
    if (!holesW.isEmpty()) {
      const holeWall = holesW.offset(0.05).subtract(innerW);
      if (!holeWall.isEmpty()) mends.push(Manifold.union([
        ...mends.map(s => Manifold.hull([s, s.translate([0, 0, -BIG])]).intersect(tall(holeWall))),
        ...(level > 0 ? [under(holeWall.intersect(deckW.offset(p.wall + 0.2, 'Round')), level)] : []),
        ...(p.rim > 0 ? [under(holeWall, p.rim)] : []),
      ]));
    }
    // into the wall beside it by 0.4 (the wall stands that high there anyway): a deck cut off at the wall's face only touches it, and whether
    // a touch joins is the arithmetic's luck (a light's pod behind the keys came off when an ear 15 mm away moved the numbers)
    plainUnder = under(outerW, level);
    const deck = plainUnder.subtract(under(innerW, level - TOP)).subtract(tall(roofM.subtract(deckW.offset(0.4, 'Round'))));
    // the wall under the skin's edge. Its top FOLLOWS THE SKIN; it only rises to the deck beside a deck, or to the rim when one is asked for
    const beside = deckW.offset(p.wall + 0.2, 'Round');
    const crown = Manifold.union([underTop, under(beside, level), ...(p.rim > 0 ? [under(outerW, p.rim)] : [])]);
    // Tie flat-board deck to key plate by >= 1.2 mm when TOP - 1.2 < level <= TOP (a thinner seam splits along layer lines).
    const thinSeam = level0 && level > TOP - 1.2 && level <= TOP && !deckW.isEmpty();
    const seamClear = thinSeam && hulls.length ? Manifold.union(hulls.map(h => { const hw = W(h); return Manifold.hull([hw, hw.project().extrude(1e-3)]); })) : none;
    const seam = thinSeam ? under(deckW.offset(0.4, 'Round').intersect(roofW.offset(p.wall + 0.4, 'Round')).intersect(outerW), level).trimByPlane([n[0], n[1], n[2]], at - 1.2).subtract(seamClear) : none;
    const ring = tall(roofW.subtract(roofM.offset(-p.wall, 'Round'))).intersect(crown)
      .subtract((level > TOP || thinSeam) && !deckW.isEmpty()
        ? underSkin.intersect(tall(innerW.subtract(beside))).add(under(innerW.intersect(beside), level - TOP).subtract(thinSeam ? overBot.subtract(seamClear) : overBot))
        : underSkin.intersect(tall(innerW)).subtract(tall(beside).subtract(under(beside, level - TOP))).add(under(innerW, level - TOP).subtract(underTop)));   // hollow under the skin inside the outline; when level > TOP - 1.2 beside a deck, overBot keeps the step wall above the skin's underside
    plainParts = [deck, skin, ring, ...(thinSeam ? [seam] : []), ...mends];
  } else {
    // soft outline: outerW is innerW dilated by softReach. Every point on outerW has a unique shortest segment to ∂innerW,
    // so moving inward along that segment by any d in [0, tuck] (or roll) is guaranteed simple (non-crossing) and at least `wall` outside innerW.
    const roofFilled = filled(roofW);
    holesW = roofFilled.subtract(roofW);
    mends = holesW.isEmpty() ? [] : holesW.decompose().map(mendHole);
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
    footW = outerW;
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
    const topsIn = facet ? roofIn : (() => {
      const c = CrossSection.union(tops.map(q => CrossSection.hull([q.map(([x, y]): [number, number] => [x, y])]))).offset(0.05, 'Miter', 10);
      const keep = (c.toPolygons() as [number, number][][]).filter(r => {
        const a2 = r.reduce((s, a, i) => s + a[0] * r[(i + 1) % r.length][1] - r[(i + 1) % r.length][0] * a[1], 0);
        return a2 > 0 || -a2 >= 2 * sw.hole * sw.hole;
      });
      return new CrossSection(keep, 'Positive').offset(-0.05, 'Miter', 10).offset(-0.1).intersect(roofIn);
    })();
    const merged = (partsP.length > 1 ? CrossSection.union(partsP).offset(1.2, 'Round', 2, 16).offset(-1.2, 'Round', 2, 16) : partsP[0]).intersect(roofIn);
    const rawP = merged.offset(-0.8, 'Round', 2, 16).offset(0.8, 'Round', 2, 16).add(CrossSection.union(kPolys).intersect(roofIn)).offset(facet ? 0 : 0.8, 'Round', 2, 16).intersect(topsIn);
    // never let the pocket opening cut away the roof over a part that rises above the key plate (e.g. a tented negative-bowl controller)
    const highParts = parts.flatMap((q, i) => {
      if (q.stem !== undefined) return [];
      const s = threaded(q) ? W(hulls[i].minkowskiSum(Manifold.cube(2 * CLEAR, true))) : grownW[i];
      const over = s.subtract(underTop);
      return over.volume() > 0.05 ? [over.project().offset(p.wall, 'Round', 2, 16)] : [];
    });
    return (highParts.length ? rawP.subtract(CrossSection.union(highParts)) : rawP).simplify(0.05);
  })() : undefined;

  // the key plate stays whole: an opening out of a part's top that would go through the plate under a key or blank tile is not cut, and a part
  // sitting in that plate or in the keycap travel volume above it is said (the strip round the keys that carries the wall is fair game: lights live there)
  const keyPlate = W(Manifold.union(tiles.map(k => box(k, cap(k), -TOP, 0)))), keyWarned = new Set<Part>(), plateSafe = parts.filter(q => q.port).flatMap((q, i) => {
    const portM = ports[i], through = faceUp(q.port) && W(portM).intersect(keyPlate).volume() > 0.5;
    if (through) { keyWarned.add(q); warn.push(`${q.name}: its opening would go through the key plate, so it is not cut. Move it clear of the keys.`); }
    return through ? [] : [{ portM, q }];
  });
  const capCheck: number[] = [];   // parts with no key warning yet: checked against the keycap travel at the end, so no solid is made before the body's
  // (the part's own hull, not its grown one: a part right beside a key has only its clearance in that key's travel)
  parts.forEach((q, i) => {
    if (keyWarned.has(q)) return;
    if (grownW[i].intersect(keyPlate).volume() > 1) warn.push(`${label(q.name)} sits in the key plate: move it clear of the keys.`);
    else capCheck.push(i);
  });
  // soft: clip horizontal port tunnels at first exit from outerW, then smoothly raise topAt over any covered part or port tunnel
  // that would leave < max(1.6, min(wall, TOP)) of deck above it (smooth Gaussian rise, no boxy step)
  const softPortMeta = soft ? plateSafe.map(({ portM, q }) => {
    if (faceUp(q.port)) return { pW: W(portM), hProj: CrossSection.union([]), ux: 0, uy: 0, uFace: 0 };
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
    return { pW, hProj, ux, uy, uFace };
  }) : [];
  let hasPartBumps = false;
  const BUMP_MIN = 0.05;
  let bumpAt = (_x: number, _y: number) => 0;
  if (soft && parts.length) {
    const roofNeed = Math.max(1.6, Math.min(p.wall, TOP));
    const outerP = outerW.toPolygons() as [number, number][][];
    const rollInP = outerW.offset(-roll, 'Round', 2, 16).toPolygons() as [number, number][][];
    const rollMidP = outerW.offset(-roll * 0.5, 'Round', 2, 16).toPolygons() as [number, number][][];
    const pocketP = pocket!.offset(-0.2, 'Round', 2, 16).toPolygons() as [number, number][][];
    const BUMP_CELL = facet ? 4 : 2; // halves the 4 mm cell on smooth skins so max-of-Gaussians bumps stay smooth along edges and flat tops
    const fastWithin = (rings: [number, number][][]) => {
      let xMin = Infinity, xMax = -Infinity, yMin = Infinity, yMax = -Infinity;
      for (const ring of rings) for (let i = 0; i < ring.length; i++) {
        const x = ring[i][0], y = ring[i][1];
        if (x < xMin) xMin = x; if (x > xMax) xMax = x;
        if (y < yMin) yMin = y; if (y > yMax) yMax = y;
      }
      if (!Number.isFinite(xMin)) return (_x: number, _y: number) => false;
      const BIN = 4, nBins = Math.floor((yMax - yMin) / BIN) + 1;
      const rawBins: number[][] = Array.from({ length: nBins }, () => []);
      for (const ring of rings) for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const ax = ring[i][0], ay = ring[i][1], bx = ring[j][0], by = ring[j][1];
        if (ay === by) continue;
        const b0 = Math.max(0, Math.floor((Math.min(ay, by) - yMin) / BIN));
        const b1 = Math.min(nBins - 1, Math.floor((Math.max(ay, by) - yMin) / BIN));
        for (let b = b0; b <= b1; b++) rawBins[b].push(ax, ay, bx, by);
      }
      const bins = rawBins.map(a => new Float64Array(a));
      return (x: number, y: number) => {
        if (x < xMin || x > xMax || y < yMin || y > yMax) return false;
        const arr = bins[Math.floor((y - yMin) / BIN)];
        let odd = false;
        for (let i = 0; i < arr.length; i += 4) {
          const ax = arr[i], ay = arr[i + 1], bx = arr[i + 2], by = arr[i + 3];
          if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) odd = !odd;
        }
        return odd;
      };
    };
    const inOuter = fastWithin(outerP), inPocket = fastWithin(pocketP), inRollIn = fastWithin(rollInP), inRollMid = fastWithin(rollMidP);
    const cellNeed = new Map<number, [number, number, number]>();
    const addSample = (x: number, y: number, zTop: number) => {
      const k = (Math.round(x / BUMP_CELL) + 32768) * 65536 + (Math.round(y / BUMP_CELL) + 32768);
      const prev = cellNeed.get(k);
      if (prev && zTop + roofNeed + roll <= prev[2]) return;
      if (!inOuter(x, y) || inPocket(x, y)) return;
      const rollPad = inRollIn(x, y) ? 0 : (inRollMid(x, y) ? roll * 0.45 : roll);
      const needZ = zTop + roofNeed + rollPad;
      if (!prev || needZ > prev[2]) cellNeed.set(k, [x, y, needZ]);
    };
    const sampleSolid = (s: Manifold) => {
      const bb = s.boundingBox();
      const minT = Math.min(baseSmoothTop(bb.min[0], bb.min[1]), baseSmoothTop(bb.max[0], bb.min[1]), baseSmoothTop(bb.max[0], bb.max[1]), baseSmoothTop(bb.min[0], bb.max[1]), baseSmoothTop((bb.min[0] + bb.max[0]) / 2, (bb.min[1] + bb.max[1]) / 2));
      if (bb.max[2] + roofNeed + roll + 0.5 < minT) return;
      const sm = s.getMesh(), vp = sm.vertProperties, np = sm.numProp;
      for (let i = 0; i < vp.length; i += np) addSample(vp[i], vp[i + 1], vp[i + 2]);
      // also sample across large triangles (flat tops and long port tunnels whose vertices sit only at corners/ends)
      const tv = sm.triVerts;
      for (let t = 0; t < tv.length; t += 3) {
        const a = tv[t] * np, b = tv[t + 1] * np, c = tv[t + 2] * np;
        const ax = vp[a], ay = vp[a + 1], az = vp[a + 2], bx = vp[b], by = vp[b + 1], bz = vp[b + 2], cx = vp[c], cy = vp[c + 1], cz = vp[c + 2];
        const l = Math.max(Math.hypot(bx - ax, by - ay), Math.hypot(cx - bx, cy - by), Math.hypot(ax - cx, ay - cy));
        if (facet) {
          if (l > 6) {
            const steps = Math.min(12, Math.ceil(l / 4));
            for (let k = 1; k < steps; k++) {
              const f = k / steps;
              addSample(ax + (bx - ax) * f, ay + (by - ay) * f, az + (bz - az) * f);
              addSample(bx + (cx - bx) * f, by + (cy - by) * f, bz + (cz - bz) * f);
              addSample(cx + (ax - cx) * f, cy + (ay - cy) * f, cz + (az - cz) * f);
            }
          }
          addSample((ax + bx + cx) / 3, (ay + by + cy) / 3, (az + bz + cz) / 3);
        } else if (l > BUMP_CELL * 2) {
          const steps = Math.min(24, Math.ceil(l / BUMP_CELL));
          for (let ku = 0; ku <= steps; ku++) for (let kv = 0; ku + kv <= steps; kv++) {
            const u = ku / steps, v = kv / steps, w = 1 - u - v;
            addSample(ax * w + bx * u + cx * v, ay * w + by * u + cy * v, az * w + bz * u + cz * v);
          }
        } else {
          addSample((ax + bx + cx) / 3, (ay + by + cy) / 3, (az + bz + cz) / 3);
        }
      }
    };
    for (let i = 0; i < parts.length; i++) {
      const q = parts[i];
      if (q.stem !== undefined) {
        if (q.matrix[10] > 0.999) {
          const [b, s] = piecesOf(m, q).map(c => c.transform(q.matrix as never));
          if (s.boundingBox().max[2] - b.boundingBox().max[2] >= 4) {
            const bW = W(b.minkowskiSum(Manifold.cube(2 * CLEAR, true))), sW = W(s);
            if (bW.boundingBox().max[2] + roofNeed + 1.5 < sW.boundingBox().max[2]) sampleSolid(bW);
          }
        }
        continue;
      }
      sampleSolid(threaded(q) ? W(hulls[i].minkowskiSum(Manifold.cube(2 * CLEAR, true))) : grownW[i]);
    }
    for (let idx = 0; idx < plateSafe.length; idx++) {
      if (faceUp(plateSafe[idx].q.port)) continue;
      const inOut = softPortMeta[idx].pW.intersect(tall(outerW).translate([0, 0, -BIG / 2]));
      if (!inOut.isEmpty()) sampleSolid(inOut);
    }
    const pBumps: [number, number, number][] = [];
    for (const [x, y, needZ] of cellNeed.values()) {
      const def = needZ - baseSmoothTop(x, y);
      if (def > BUMP_MIN) pBumps.push([x, y, def]);
    }
    if (pBumps.length) {
      hasPartBumps = true;
      bumpAt = (x: number, y: number) => {
        let add = 0;
        for (let i = 0; i < pBumps.length; i++) {
          const dx = x - pBumps[i][0], dy = y - pBumps[i][1], d2 = dx * dx + dy * dy;
          if (d2 < 3600) { const v = pBumps[i][2] * Math.exp(-d2 / 360); if (v > add) add = v; }
        }
        return add;
      };
      smoothTop = (x: number, y: number) => baseSmoothTop(x, y) + bumpAt(x, y);
      gridZ.clear();
      liftPolyKeys();
      if (facet) {
        // poly: ensure the 17 mm coarse grid corners surrounding each bump stay >= needZ so faceted triangles never dip below the part/port roof
        for (const [x, y, needZ] of cellNeed.values()) {
          if (needZ <= topAt(x, y)) continue;
          const i = Math.floor(x / PG), j = Math.floor(y / PG);
          for (const [di, dj] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
            const gk = `${i + di},${j + dj}`;
            gridZ.set(gk, Math.max(gz(i + di, j + dj), needZ + 0.1));
          }
        }
      }
    }
  }
  if (soft) {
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
      // resample long runs at <= 6 mm when curved (bowl, dish, or part bump) so top and flare stay smooth, and drop tiny < 0.12 mm edges
      const clean: [number, number][] = [];
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i];
        if (!clean.length || Math.hypot(a[0] - clean[clean.length - 1][0], a[1] - clean[clean.length - 1][1]) >= 0.12) clean.push(a);
      }
      if (clean.length > 2 && Math.hypot(clean[0][0] - clean[clean.length - 1][0], clean[0][1] - clean[clean.length - 1][1]) < 0.12) clean.pop();
      const stepL = facet ? 30 : (p.bowl === 0 && p.dish === 0 && !hasPartBumps ? 24 : 6);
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
  // the wrist rest, part of the case: its top set from the lowest cap top over the desk
  const rested = p.rest ? rest(m, soft ? footW.offset(-0.05) : outerW, Math.min(...keys.map(k => pt(mul(plate, k.m), 0, 0, sw.top)[2])), p.rest, p.restDrop, p.wall, !!soft) : undefined;
  const pocketBevelP = soft && holed ? pocket!.offset((facet ? 1.8 : 1.4) + 1.0, 'Round', 2, 16).toPolygons() as [number, number][][] : undefined;
  const lift = plate[14], fixings = holed ? holed.map(at => {
    const topZ = soft && !within(pocketBevelP!, at[0], at[1]) ? Math.max(lift, topAt(at[0], at[1])) : lift;
    const pcbRoof = soft ? Math.min(1.3, Math.max(0.8, topZ - (pcbHi + lift) - 1.0)) : 0.8;
    return { at, ...throughPcb(m, at, p.floor, SCREWS[p.screw], [pcbLo + lift, pcbHi + lift, -TOP + lift, topZ], pcbRoof) };
  }) : spots.map(at => ({ at, ...screw(m, at, p.floor, !!p.insert, SCREWS[p.screw]) }));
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
    let planarTop = !hasPartBumps;
    for (let j = 0; j <= 4 && planarTop; j++) for (let i = 0; i <= 4; i++) {
      const x = ox0 + (ox1 - ox0) * i / 4, y = oy0 + (oy1 - oy0) * j / 4;
      const pz = z00 + gx0 * (x - omx) + gy0 * (y - omy);
      if (Math.abs(topAt(x, y) - pz) > 0.02 || (p.lip > 0 && pz - TOP * sc0 < p.lip + 0.5)) { planarTop = false; break; }
    }
    const ib = innerW.bounds();
    softLowClip = convex || p.tent >= 25 || p.rim > sw.top - sw.cap + TOP - 0.5;
    for (let j = 0; j <= 4 && !softLowClip; j++) for (let i = 0; i <= 4; i++) {
      const x = ib.min[0] + (ib.max[0] - ib.min[0]) * i / 4, y = ib.min[1] + (ib.max[1] - ib.min[1]) * j / 4;
      const zc = topAt(x, y) - (TOP + 0.5) * 1.6;
      if (zc < CLIP.tall + 1.5) softLowClip = true;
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
      let flip = 0; const swing = ring.map((_, i) => turnAt(i) > 0.12 ? (flip = 0, 0.6) : (flip++ % 2 ? 0.1 : 0.95));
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
          const hFoot = topAt(foot[i][0], foot[i][1]);
          const zEnd = facet ? Math.min(Math.max(0.02, zBand - 0.1), Math.max(0.02, hFoot - h)) : 0.02;
          const run = hFoot - rLoc - band - zEnd;
          let prevZ = zBand;
          for (let s = 1; s <= FLARE_N; s++) {
            if (s === FLARE_N) { pos.push(foot[i][0], foot[i][1], 0.02); continue; }
            // poly: the crease wanders in and out, so the wall is triangles
            const f = s / FLARE_N, d = facet ? tuck * swing[i] : tuck * Math.sin(f * Math.PI / 2);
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
        const SUB = hasPartBumps && !facet ? 2 : 1; // G / 2 = 1.5 mm where part bumps lift the skin, G = 3 mm elsewhere
        const ref = SUB > 1 ? new Uint8Array((nx - 1) * (ny - 1)) : undefined;
        if (ref) {
          const ptB = new Uint8Array(nx * ny);
          for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) if (ptIn[j * nx + i] && bumpAt(x0 + i * G, y0 + j * G) > BUMP_MIN) ptB[j * nx + i] = 1;
          for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
            const ci = j * (nx - 1) + i;
            if (sq[ci] && (ptB[j * nx + i] || ptB[j * nx + i + 1] || ptB[(j + 1) * nx + i] || ptB[(j + 1) * nx + i + 1])) ref[ci] = 1;
          }
        }
        const snx = (nx - 1) * SUB + 1;
        const sId = SUB > 1 ? new Int32Array(snx * ((ny - 1) * SUB + 1)).fill(-1) : undefined;
        const getS = (si: number, sj: number) => {
          if (si % SUB === 0 && sj % SUB === 0) return getG(si / SUB, sj / SUB);
          const k = sj * snx + si;
          if (sId![k] < 0) { const x = x0 + si * G / SUB, y = y0 + sj * G / SUB; sId![k] = pos.length / 3; pos.push(x, y, topAt(x, y)); }
          return sId![k];
        };
        for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
          const ci = j * (nx - 1) + i;
          if (!sq[ci]) continue;
          addE(j * nx + i, j * nx + i + 1);
          addE(j * nx + i + 1, (j + 1) * nx + i + 1);
          addE((j + 1) * nx + i + 1, (j + 1) * nx + i);
          addE((j + 1) * nx + i, j * nx + i);
          const r0 = ref ? ref[ci] : 0;
          const sBot = ref ? (j > 0 && sq[(j - 1) * (nx - 1) + i] && (r0 || ref[(j - 1) * (nx - 1) + i])) : 0;
          const sRgt = ref ? (i + 1 < nx - 1 && sq[j * (nx - 1) + i + 1] && (r0 || ref[j * (nx - 1) + i + 1])) : 0;
          const sTop = ref ? (j + 1 < ny - 1 && sq[(j + 1) * (nx - 1) + i] && (r0 || ref[(j + 1) * (nx - 1) + i])) : 0;
          const sLft = ref ? (i > 0 && sq[j * (nx - 1) + i - 1] && (r0 || ref[j * (nx - 1) + i - 1])) : 0;
          if (!r0 && !sBot && !sRgt && !sTop && !sLft) {
            const v00 = getG(i, j), v10 = getG(i + 1, j), v11 = getG(i + 1, j + 1), v01 = getG(i, j + 1);
            tri.push(v00, v10, v11, v00, v11, v01);
          } else if (r0 && sBot && sRgt && sTop && sLft) {
            for (let dj = 0; dj < SUB; dj++) for (let di = 0; di < SUB; di++) {
              const a = getS(i * SUB + di, j * SUB + dj), b = getS(i * SUB + di + 1, j * SUB + dj);
              const c = getS(i * SUB + di + 1, j * SUB + dj + 1), d = getS(i * SUB + di, j * SUB + dj + 1);
              tri.push(a, b, c, a, c, d);
            }
          } else {
            // transition or rim-adjacent cell: fan from cell centre to the split/coarse perimeter so no T-junction forms
            const rv: number[] = [];
            if (sBot) { for (let k = 0; k < SUB; k++) rv.push(getS(i * SUB + k, j * SUB)); } else rv.push(getG(i, j));
            if (sRgt) { for (let k = 0; k < SUB; k++) rv.push(getS((i + 1) * SUB, j * SUB + k)); } else rv.push(getG(i + 1, j));
            if (sTop) { for (let k = 0; k < SUB; k++) rv.push(getS((i + 1) * SUB - k, (j + 1) * SUB)); } else rv.push(getG(i + 1, j + 1));
            if (sLft) { for (let k = 0; k < SUB; k++) rv.push(getS(i * SUB, (j + 1) * SUB - k)); } else rv.push(getG(i, j + 1));
            const vc = getS(i * SUB + 1, j * SUB + 1);
            for (let k = 0; k < rv.length; k++) tri.push(vc, rv[k], rv[(k + 1) % rv.length]);
          }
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

    // hollow ceiling under the deck: planar = single plane trim; curved = G = 6 mm grid dropped perpendicularly by TOP * sqrt(1 + |∇topAt|^2)
    // translate tall(safeBase) down by -2 so the cavity opens cleanly through softOuter's z = -0.3 skirt (no zero-thickness membrane at z = 0)
    let safeIn = innerW;
    if (facet) {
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
    if (facet) softSafeIn = safeBase;
    const innerCol = tall(safeBase).translate([0, 0, -2]);
    const buildCeiling = (bb: { min: number[]; max: number[] }, drop: number) => {
      const G = 6, x0 = bb.min[0] - G, y0 = bb.min[1] - G;
      const nx = Math.ceil((bb.max[0] - x0) / G) + 2, ny = Math.ceil((bb.max[1] - y0) / G) + 2;
      const V: number[] = [], T: number[] = [], id = (i: number, j: number, lo: number) => (j * nx + i) * 2 + lo;
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        const x = x0 + i * G, y = y0 + j * G, z = topAt(x, y);
        const gx = topAt(x + 0.5, y) - topAt(x - 0.5, y), gy = topAt(x, y + 0.5) - topAt(x, y - 0.5);
        V.push(x, y, z - drop * Math.hypot(1, gx, gy), x, y, -BIG);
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
        return innerCol.trimByPlane([-nx0, -ny0, -nz0], -offP);
      }
      if (noses.length) {
        const nb = Manifold.union(noses.map(k => k.plan.extrude(1))).boundingBox();
        softBelowDeck = buildCeiling({ min: [nb.min[0] - tuck - p.wall - 4, nb.min[1] - tuck - p.wall - 4], max: [nb.max[0] + tuck + p.wall + 4, nb.max[1] + tuck + p.wall + 4] }, Math.min(TOP, 1.5));
      }
      return buildCeiling(innerW.bounds(), TOP + 0.2).intersect(innerCol);
    };
    const low = underDeck();
    // only keys whose tilted cap column reaches outside roofM need a floor backing under them (overBot already covers everything inside roofM)
    const roofPolys = roofM.toPolygons() as [number, number][][], hiK = Math.max(p.rim, 1) + 6;
    const outKeys = keys.filter(k => {
      const M = mul(plate, k.m), [w, h] = cap(k, 1.6);
      return [0, 6, hiK, 25].some(z => [[-1, -1], [1, -1], [1, 1], [-1, 1]].some(([a, b]) => { const v = pt(M, a * w / 2, b * h / 2, z); return !within(roofPolys, v[0], v[1]); }));
    });
    const BEV = facet ? 1.8 : 1.4;
    const extraBack = [...(outKeys.length ? [W(Manifold.union(outKeys.map(k => box(k, cap(k, 2.4), -TOP - 1, 40))))] : []), ...(capCols.length ? [Manifold.union(capCols).translate([0, 0, -TOP - 1])] : [])];
    const keepSolid = [overBot, ...(extraBack.length ? [Manifold.union(extraBack).subtract(W(bodies))] : [])];
    const hollow = low.subtract(keepSolid.length === 1 ? keepSolid[0] : Manifold.union(keepSolid));
    // the pocket's rim is bevelled: a 45° wedge swept round it, split into non-self-intersecting convex chains so concave notches union cleanly in Manifold
    const thinPocket = (keepReflex: boolean) => (pocket!.toPolygons() as [number, number][][]).flatMap(poly => {
      const sgn = keepReflex && poly.reduce((s, a, i) => { const b = poly[(i + 1) % poly.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0) < 0 ? -1 : 1;
      const reflex = (p0: [number, number], p1: [number, number], p2: [number, number]) =>
        keepReflex && sgn * ((p1[0] - p0[0]) * (p2[1] - p1[1]) - (p1[1] - p0[1]) * (p2[0] - p1[0])) < 0;
      const clean: [number, number][] = [];
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i], next = poly[(i + 1) % poly.length];
        if (!clean.length) { clean.push(a); continue; }
        const prev = clean[clean.length - 1], d = Math.hypot(a[0] - prev[0], a[1] - prev[1]);
        if (d >= 0.25 || (d >= 0.02 && reflex(prev, a, next))) clean.push(a);
      }
      if (clean.length > 2) {
        const last = clean[clean.length - 1], prev = clean[clean.length - 2], d = Math.hypot(clean[0][0] - last[0], clean[0][1] - last[1]);
        if (d < 0.25 && (d < 0.02 || !reflex(prev, last, clean[0]))) clean.pop();
      }
      return clean.length >= 3 ? [clean] : [];
    });
    // if thinning < 0.25 mm edges drops a reflex corner and pushes cleanPocket outside roofM, re-thin preserving reflex corners so wedge never punches a deck slit outside underTop
    let cleanPolys = thinPocket(false);
    let cleanPocket = cleanPolys.length ? new CrossSection(cleanPolys, 'Positive') : pocket!;
    if (!cleanPocket.subtract(roofM).isEmpty()) {
      cleanPolys = thinPocket(true);
      cleanPocket = cleanPolys.length ? new CrossSection(cleanPolys, 'Positive') : pocket!;
    }
    const reflexCaps: CrossSection[] = [];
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
      if (!facet) for (const s of concIdx) {
        const [n1x, n1y] = eNorm((s + M - 1) % M), [n2x, n2y] = eNorm(s);
        if (n1x * n2y - n1y * n2x < -1e-4) reflexCaps.push(CrossSection.circle(0.25, 12).translate(pts[s]));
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
        // extend open chain ends 0.02 mm along edge tangent so chains overlap cleanly at concave notches instead of meeting edge-on-edge
        if (nodes.length >= 2) {
          const a0 = nodes[0], a1 = nodes[1], l0 = Math.hypot(a1[0] - a0[0], a1[1] - a0[1]) || 1;
          a0[0] -= 0.02 * (a1[0] - a0[0]) / l0; a0[1] -= 0.02 * (a1[1] - a0[1]) / l0;
          const b0 = nodes[nodes.length - 2], b1 = nodes[nodes.length - 1], l1 = Math.hypot(b1[0] - b0[0], b1[1] - b0[1]) || 1;
          b1[0] += 0.02 * (b1[0] - b0[0]) / l1; b1[1] += 0.02 * (b1[1] - b0[1]) / l1;
        }
        chains.push(sweep(nodes, false));
      }
      return chains;
    });
    const pocketCoreBase = cleanPocket.offset(-0.2, 'Round', 2, 16);
    const pocketCore = reflexCaps.length ? pocketCoreBase.add(CrossSection.union(reflexCaps).intersect(cleanPocket.offset(-0.01))) : pocketCoreBase;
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
  const safeCavAll = facet && softSafeIn ? softSafeIn : innerW;
  const wallRing05 = soft ? footW.subtract(safeCavAll) : CrossSection.union([]);
  const softPorts = soft ? plateSafe.map(({ portM, q }, idx) => {
    if (faceUp(q.port)) return { cut: W(portM), hood: none };
    const { pW, hProj, ux, uy, uFace } = softPortMeta[idx];
    const pbb = pW.boundingBox(), obb = outerW.bounds();
    const cx0 = Math.max(pbb.min[0], obb.min[0]), cx1 = Math.min(pbb.max[0], obb.max[0]);
    const cy0 = Math.max(pbb.min[1], obb.min[1]), cy1 = Math.min(pbb.max[1], obb.max[1]);
    let hood = none;
    const coverUnion = covers.length ? Manifold.union([softOuterRef!, ...covers.map(c => c.shell)]) : softOuterRef!;
    const minTopP = cx1 > cx0 && cy1 > cy0
      ? Math.min(topAt(cx0, cy0), topAt(cx1, cy0), topAt(cx1, cy1), topAt(cx0, cy1), topAt((cx0 + cx1) / 2, (cy0 + cy1) / 2))
      : Infinity;
    if (cx1 > cx0 && cy1 > cy0 && pbb.max[2] + 1.6 + roll >= minTopP) {
      const inOut = pW.intersect(coverUnion);
      if (!inOut.isEmpty()) {
        const threat = inOut.translate([0, 0, 1.5]).subtract(coverUnion);
        if (threat.volume() > 0.05) {
          const tPlan = threat.project().offset(p.wall, 'Round').intersect(outerW).subtract(pocket!.offset(-0.35));
          if (!tPlan.isEmpty()) {
            const roofT = Math.max(1.6, Math.min(p.wall, TOP)), pb = portM.boundingBox();
            const hBox = W(Manifold.cube([pb.max[0] - pb.min[0] + 2 * p.wall, pb.max[1] - pb.min[1] + 2 * p.wall, roofT + 1.5])
              .translate([pb.min[0] - p.wall, pb.min[1] - p.wall, pb.max[2] - 1.5]));
            const hLow = W(Manifold.cube([pb.max[0] - pb.min[0] + 2 * p.wall, pb.max[1] - pb.min[1] + 2 * p.wall, pb.max[2] - pb.min[2] + 14])
              .translate([pb.min[0] - p.wall, pb.min[1] - p.wall, pb.min[2] - 14])).intersect(coverUnion);
            hood = hBox.add(hLow).intersect(tall(tPlan).translate([0, 0, -1])).trimByPlane([0, 0, 1], 0);
          }
        }
      }
    }
    // distant-wall sleeve ONLY where a horizontal port tunnel travels across cavity past its own part and grazes another wall
    let cut = pW;
    if (!threaded(q) && cx1 > cx0 && cy1 > cy0) {
      const farP = pW.trimByPlane([ux, uy, 0], uFace + 2.0)
        .intersect(tall(outerW).translate([0, 0, -BIG / 2]))
        .subtract(tall(hProj.offset(p.wall + CLEAR + 1.5, 'Round', 2, 16)).translate([0, 0, -BIG / 2]));
      const farProj = farP.isEmpty() ? CrossSection.union([]) : farP.project();
      if (!farProj.isEmpty() && farProj.intersect(safeCavAll).area() > 1.0 && farProj.intersect(wallRing05).area() > 0.5) {
        const ibb = farP.boundingBox(), slW = p.wall + 0.3;
        const slPlan = farProj.offset(slW, 'Round', 2, 16).intersect(outerW).subtract(pocket!.offset(0.15));
        if (!slPlan.isEmpty()) {
          let sleeve = slPlan.extrude(ibb.max[2] + slW + 0.2).translate([0, 0, -0.1]).intersect(softOuterRef!).subtract(W(bodies));
          if (!fixRooms.isEmpty()) sleeve = sleeve.subtract(fixRooms);
          if (!sleeve.isEmpty()) hood = hood.isEmpty() ? sleeve : hood.add(sleeve);
        }
        // if an end-plug port tunnel (-2/-3) grazes an angled outer wall at a steep acute angle (leaving a real < 0.8 mm outer skin),
        // flare just the grazing exit tip perpendicular to the outer wall so the opening exits cleanly at 90 deg with >= 1.1 mm wall behind it
        if ([-2, -3].includes(q.port!)) {
          const vx = -uy, vy = ux;
          let vMin = Infinity, vMax = -Infinity;
          for (const poly of farProj.toPolygons() as [number, number][][]) for (const [x, y] of poly) {
            const v = x * vx + y * vy;
            if (v < vMin) vMin = v; if (v > vMax) vMax = v;
          }
          const zSamps = [ibb.min[2] + 0.3, (ibb.min[2] + ibb.max[2]) / 2, ibb.max[2] - 0.3].filter(z => z > 0.2);
          const wallCS = zSamps.map(z => softOuterRef!.slice(z)).filter(s => !s.isEmpty());
          const wallSlices = wallCS.map(s => s.toPolygons() as [number, number][][]);
          const thin09 = (cs: CrossSection, cut2: CrossSection, bnd: CrossSection) => {
            const rem = cs.subtract(cut2);
            return rem.subtract(rem.offset(-0.45, 'Miter', 2).offset(0.45, 'Miter', 2)).intersect(bnd).area();
          };
          if (wallSlices.length && vMax > vMin + 0.5) {
            for (const side of [-1, 1] as const) {
              const vSide = side < 0 ? vMin : vMax;
              const ox = vSide * vx, oy = vSide * vy;
              let uExitMin = Infinity, uExitMax = -Infinity, nxSum = 0, nySum = 0, nHit = 0;
              for (const polys of wallSlices) {
                let bestU = Infinity, nxE = 0, nyE = 0;
                for (const poly of polys) {
                  for (let i = 0; i < poly.length; i++) {
                    const a = poly[i], b = poly[(i + 1) % poly.length];
                    const ex = b[0] - a[0], ey = b[1] - a[1], el = Math.hypot(ex, ey);
                    if (el < 1e-6) continue;
                    const nx = ey / el, ny = -ex / el;
                    if (nx * ux + ny * uy <= 0.1) continue;
                    const det = ux * ey - uy * ex;
                    if (Math.abs(det) < 1e-6) continue;
                    const rx = a[0] - ox, ry = a[1] - oy;
                    const t = (rx * ey - ry * ex) / det, s = (rx * uy - ry * ux) / det;
                    if (s >= -1e-4 && s <= 1 + 1e-4 && t >= uFace + 1.0 && t < bestU) {
                      bestU = t; nxE = nx; nyE = ny;
                    }
                  }
                }
                if (Number.isFinite(bestU)) {
                  if (bestU < uExitMin) uExitMin = bestU;
                  if (bestU > uExitMax) uExitMax = bestU;
                  nxSum += nxE; nySum += nyE; nHit++;
                }
              }
              if (nHit > 0) {
                const nl = Math.hypot(nxSum, nySum) || 1, nxOut = nxSum / nl, nyOut = nySum / nl;
                const dotS = nxOut * (side * vx) + nyOut * (side * vy);
                const dotU = nxOut * ux + nyOut * uy;
                if (dotS > 0.72 && dotU > 0.35) {
                  const targetT = Math.min(1.4, Math.max(1.1, p.wall * 0.5));
                  const uSt = Math.max(uFace + 0.5, uExitMin - targetT / dotU);
                  const axSt = uSt * ux + vSide * vx, aySt = uSt * uy + vSide * vy;
                  const axEx = uExitMax * ux + vSide * vx, ayEx = uExitMax * uy + vSide * vy;
                  // never flare up into the curved top roll (which curves inward over the cut and leaves a < 0.8 mm roll lip)
                  const belowRoll = Math.min(topAt(axSt, aySt), topAt(axEx, ayEx)) - roll >= ibb.max[2] + 0.5;
                  const tip = belowRoll ? pW.trimByPlane([ux, uy, 0], uSt)
                    .trimByPlane([-ux, -uy, 0], -(uExitMax + 2.0))
                    .trimByPlane([side * vx, side * vy, 0], side * vSide - 2.0) : none;
                  if (!tip.isEmpty()) {
                    // verify the outer wall at uSt (where flare exits) has a consistent normal with uExit (no sharp corner or poly crease)
                    let nxStSum = 0, nyStSum = 0, nSt = 0;
                    for (const polys of wallSlices) {
                      let bestD = Infinity, nxs = 0, nys = 0;
                      for (const poly of polys) {
                        for (let i = 0; i < poly.length; i++) {
                          const a = poly[i], b = poly[(i + 1) % poly.length];
                          const ex = b[0] - a[0], ey = b[1] - a[1], el = Math.hypot(ex, ey);
                          if (el < 1e-6) continue;
                          const nx = ey / el, ny = -ex / el;
                          if (nx * nxOut + ny * nyOut <= 0.5) continue;
                          const det = nxOut * ey - nyOut * ex;
                          if (Math.abs(det) < 1e-6) continue;
                          const rx = a[0] - axSt, ry = a[1] - aySt;
                          const t = (rx * ey - ry * ex) / det, s = (rx * nyOut - ry * nxOut) / det;
                          if (s >= -1e-4 && s <= 1 + 1e-4 && t >= -0.5 && t < bestD) {
                            bestD = t; nxs = nx; nys = ny;
                          }
                        }
                      }
                      if (Number.isFinite(bestD)) { nxStSum += nxs; nyStSum += nys; nSt++; }
                    }
                    const nsl = Math.hypot(nxStSum, nyStSum) || 1, nxSt = nxStSum / nsl, nySt = nyStSum / nsl;
                    const flatWall = nSt === wallSlices.length && (nxSt * nxOut + nySt * nyOut) > 0.96 && (uExitMax - uExitMin) < 8.0;
                    if (flatWall) {
                      const dOut = targetT + 3.0;
                      let flare = Manifold.hull([tip, tip.translate([nxSt * dOut, nySt * dOut, 0])]);
                      if (!fixRooms.isEmpty()) flare = flare.subtract(fixRooms);
                      flare = flare.subtract(tall(pocket!).translate([0, 0, -BIG / 2]));
                      if (!flare.isEmpty()) {
                        const f2 = flare.project(), bnd = f2.offset(p.wall + 2, 'Round');
                        const fbb = flare.boundingBox();
                        const fZs = [fbb.min[2] + 0.3, (fbb.min[2] + fbb.max[2]) / 2, fbb.max[2] - 0.3].filter(z => z > 0.2);
                        const thinR = (cs: CrossSection, c2: CrossSection) => {
                          const rem = cs.subtract(c2);
                          return rem.subtract(rem.offset(-0.45, 'Round').offset(0.45, 'Round')).intersect(bnd).area();
                        };
                        let improved = false, worse = false;
                        for (const z of fZs) {
                          const ws = softOuterRef!.slice(z);
                          if (ws.isEmpty()) continue;
                          const pSl = farP.slice(z), fSl = flare.slice(z);
                          if (pSl.isEmpty() || fSl.isEmpty()) continue;
                          const wr = ws.subtract(safeCavAll);
                          const bM = thin09(wr, pSl, bnd), aM = thin09(wr, pSl.add(fSl), bnd);
                          const bR = thinR(wr, pSl), aR = thinR(wr, pSl.add(fSl));
                          if (aM > bM + 0.05 || (bM > 0.1 && aR > bR + 0.05)) { worse = true; break; }
                          if (bM > 0.15 && aM < 0.05 && aR < bR - 0.1) improved = true;
                        }
                        if (improved && !worse) cut = cut.add(flare);
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
    return { cut, hood };
  }) : [];
  // soft: panel-mount nut bulkheads stand up from the bottom plate (wide >= nut + 3 mm each side, >= wall thick, braced to the floor by U-channel ribs)
  // and solid is cleared straight down over the bulkhead, jack, and installed nut so the case lifts straight off with the jack and nut in place
  const lowEndNotches = soft ? softPorts.flatMap((sp, idx) => {
    if (faceUp(plateSafe[idx].q.port) || sp.cut.isEmpty() || sp.cut.boundingBox().min[2] >= 0) return [];
    const sub0 = sp.cut.trimByPlane([0, 0, -1], 0);
    if (sub0.isEmpty()) return [];
    const notch = sub0.project().subtract(softPortMeta[idx].hProj);
    return notch.isEmpty() ? [] : [notch];
  }) : [];
  // horizontal port tunnels whose bottom inside the case sits in (0.02, 0.85) mm above z = 0 leave an unprintable < 0.8 mm bed bridge; open that sill cleanly to z = 0
  const portSillCuts = soft ? softPorts.flatMap((sp, idx) => {
    const { q } = plateSafe[idx];
    if (faceUp(q.port) || sp.cut.isEmpty() || sp.cut.boundingBox().min[2] >= 0.85) return [];
    const inCase = sp.cut.intersect(tall(outerW.offset(2)).translate([0, 0, -2]));
    if (inCase.isEmpty()) return [];
    const zMin = inCase.boundingBox().min[2];
    if (zMin >= 0.85) return [];
    const low = inCase.trimByPlane([0, 0, -1], -0.85);
    if (low.isEmpty()) return [];
    const alreadyOpen = zMin < 0.02 ? inCase.trimByPlane([0, 0, -1], -0.02).project().offset(0.1) : CrossSection.union([]);
    const lp = low.project().subtract(alreadyOpen);
    if (lp.isEmpty() || lp.area() < 1.0) return [];
    const s = lp.extrude(1.35).translate([0, 0, -0.5]);
    return [fixRooms.isEmpty() ? s : s.subtract(fixRooms)];
  }) : [];
  const floorFoot = lowEndNotches.length ? footW.subtract(CrossSection.union(lowEndNotches)) : footW;
  const nutExtra = soft ? [...covers.map(c => c.shell), ...softPorts.map(sp => sp.hood).filter(h => !h.isEmpty())] : [];
  const nutClip = soft ? (nutExtra.length ? Manifold.union([softOuterRef!, ...nutExtra]) : softOuterRef!) : undefined;
  const nutBulkheads = soft ? parts.flatMap((q, qi) => {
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
    const spIdx = plateSafe.findIndex(s => s.q === q);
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
    const uvRect = (u0: number, u1: number, v0: number, v1: number) =>
      new CrossSection([[[u0, v0], [u1, v0], [u1, v1], [u0, v1]].map(([u, v]): [number, number] => [shW[0] + u * ux + v * vx, shW[1] + u * uy + v * vy])], 'Positive');
    const uvBox = (u0: number, u1: number, v0: number, v1: number, zHi: number) =>
      uvRect(u0, u1, v0, v1).extrude(Math.max(0.5, zHi) + 0.05).translate([0, 0, -0.05]);
    const safeCav = facet && softSafeIn ? softSafeIn : innerW;
    const ribIn = safeCav.offset(-p.fit);
    const ribLim = ribIn.isEmpty() ? innerW : ribIn;
    const uLoFW = -Math.max(backT, p.wall + polyInset + 0.5 - keep);
    const uHi = keep + halfH * Math.abs(uT[2]) + 1.0, uLo = -D;
    const trimNut = (s: Manifold) => s.trimByPlane([-uT[0], -uT[1], -uT[2]], -nutD);
    // prefer keeping the outer wall intact at full thickness: when the clamping bulkhead and installed nut
    // stay safely inside the cavity (>= minKeepWall from the outer wall), stop frontWall at the clamping face
    // and nutDown at the end of the nut so only the cylindrical plug port pierces the outer wall
    const uNutEnd = Math.max(keep + 2.4, q.mount![1] + 0.5);
    const nutZone = nutPort.isEmpty() ? none : nutPort.trimByPlane([-uT[0], -uT[1], -uT[2]], -(nutD + uNutEnd - keep));
    const nutZoneProj = nutZone.isEmpty() ? CrossSection.union([]) : nutZone.project();
    const minKeepWall = Math.max(1.2, Math.min(p.wall - 0.2, 1.8));
    const wallSafe = floorFoot.offset(-(minKeepWall + polyInset), 'Round', 2, 16);
    const fwSafe = floorFoot.offset(-(p.wall + p.fit + polyInset), 'Round', 2, 16);
    const clampCore = uvRect(uLoFW, keep + 0.5, -(nutOD / 2 + 0.6), nutOD / 2 + 0.6);
    // also verify the remaining horizontal plug tunnel past the nut does not graze an angled wall into a < 1.1 mm sliver
    const farNut = nutPort.isEmpty() ? none : nutPort.trimByPlane([uT[0], uT[1], uT[2]], nutD + uNutEnd - keep);
    const farNutProj = farNut.isEmpty() ? CrossSection.union([]) : farNut.project();
    const farNutGrazes = !farNutProj.isEmpty() && (() => {
      const rem = footW.subtract(safeCav).subtract(farNutProj);
      return rem.subtract(rem.offset(-0.45, 'Miter', 2).offset(0.45, 'Miter', 2)).intersect(farNutProj.offset(1.5, 'Round')).area() > 2.0;
    })();
    const internalCand = !wallSafe.isEmpty() && !farNutGrazes
      && nutZoneProj.subtract(wallSafe).area() < 0.01
      && clampCore.subtract(wallSafe).area() < 0.01
      && !fwSafe.isEmpty() && clampCore.intersect(fwSafe).area() >= 0.75 * clampCore.area();
    const ribTopZ = Math.min(archTop - p.fit, shW[2] + (b.max[2] - b.min[2]) / 2 + CLEAR);
    const ribs: Manifold[] = [
      uvBox(uLo, uHi, -halfW, -vIn, ribTopZ),
      uvBox(uLo, uHi, vIn, halfW, ribTopZ),
    ];
    const underH = shW[2] - (b.max[2] - b.min[2]) / 2 - CLEAR;
    if (underH > 2) ribs.push(uvBox(uLo, uHi, -ribT / 2, ribT / 2, underH));
    const ribsClip = trimNut(Manifold.union(ribs)).intersect(tall(ribLim).translate([0, 0, -1]));
    const buildBulk = (useInternal: boolean) => {
      let vLoFW = -halfW, vHiFW = halfW;
      let frontWall: Manifold;
      if (useInternal) {
        const fwLim = !lowEndNotches.length && clampCore.subtract(ribLim).area() < 0.01 ? ribLim : fwSafe;
        frontWall = trimNut(uvBox(uLoFW, uHi, vLoFW, vHiFW, archTop - p.fit)).intersect(tall(fwLim).translate([0, 0, -1]));
      } else {
        // keep frontWall from shaving a parallel side wall below p.wall: check floor (footW) and, on flared walls, jack height (midRing) with a fixed band
        const wRing = footW.subtract(safeCav), minHalfW = Math.max(cr + 2.1, vIn + 1.4), wt = p.wall - 0.15;
        const zMidFW = Math.max(1, Math.min(archTop - 1, shW[2] + 2));
        const midSlFW = softOuterRef!.slice(zMidFW);
        const midBase = midSlFW.isEmpty() ? outerW : midSlFW;
        const midRing = midBase.subtract(safeCav);
        const sliverAt = (v0: number, v1: number, side: number) => {
          const cut2 = uvRect(uLoFW, uOutMax + 2, v0, v1).offset(p.fit, 'Round', 2, 12);
          const band = uvRect(uLoFW - 1, uOutMax + 3, side < 0 ? v0 - p.wall - 2 : v1, side < 0 ? v0 : v1 + p.wall + 2);
          const rem = wRing.subtract(cut2);
          return rem.subtract(rem.offset(-wt / 2, 'Round').offset(wt / 2, 'Round')).intersect(band).area();
        };
        const fixPolys = fixRooms.isEmpty() ? null : fixRooms.project();
        const fixedBand = (side: number) => uvRect(uLoFW - 1, uOutMax + 3, side < 0 ? -(halfW + 2 * p.wall + tuck + 4) : vIn, side < 0 ? -vIn : halfW + 2 * p.wall + tuck + 4);
        const thinFix = (ring: CrossSection, v0: number, v1: number, side: number) => {
          const cut2 = uvRect(uLoFW, uOutMax + 2, v0, v1).offset(p.fit, 'Round', 2, 12);
          const rem = ring.subtract(cut2);
          return rem.subtract(rem.offset(-0.425, 'Miter', 2).offset(0.425, 'Miter', 2)).intersect(fixedBand(side)).area();
        };
        const tryMid = (side: number) => {
          if (tuck <= 0) return;
          const curM = thinFix(midRing, vLoFW, vHiFW, side), curW = thinFix(wRing, vLoFW, vHiFW, side);
          if (curM <= 0.3) return;
          let bestV = side < 0 ? vLoFW : vHiFW, bestM = curM;
          const cands = side < 0
            ? [-minHalfW, -(halfW + p.wall + 1.5), -(halfW + p.wall + tuck + 1.5)]
            : [minHalfW, halfW + p.wall + 1.5, halfW + p.wall + tuck + 1.5];
          for (const cand of cands) {
            const v0 = side < 0 ? cand : vLoFW, v1 = side < 0 ? vHiFW : cand;
            if (Math.abs(cand) > Math.abs(side < 0 ? vLoFW : vHiFW)) {
              const ext = uvRect(uLoFW, uOutMax + 2, side < 0 ? cand : vHiFW, side < 0 ? vLoFW : cand);
              if ((fixPolys && ext.intersect(fixPolys).area() > 0.05) || ext.intersect(roofM).area() > 0.05) continue;
            }
            const nm = thinFix(midRing, v0, v1, side), nw = thinFix(wRing, v0, v1, side);
            if (nm < bestM - 0.25 && nw <= curW + 0.05) { bestV = cand; bestM = nm; }
          }
          if (side < 0) vLoFW = bestV; else vHiFW = bestV;
        };
        if (sliverAt(vLoFW, vHiFW, -1) > 1.5) {
          let best = vLoFW, bestA = sliverAt(vLoFW, vHiFW, -1);
          for (const cand of [-minHalfW, -(halfW + p.wall + 1.5), ...(tuck > 0 ? [-(halfW + p.wall + tuck + 1.5)] : [])]) {
            const a = sliverAt(cand, vHiFW, -1);
            if (a < bestA - 0.5) { best = cand; bestA = a; }
          }
          vLoFW = best;
        }
        tryMid(-1);
        if (sliverAt(vLoFW, vHiFW, 1) > 1.5) {
          let best = vHiFW, bestA = sliverAt(vLoFW, vHiFW, 1);
          for (const cand of [minHalfW, halfW + p.wall + 1.5, ...(tuck > 0 ? [halfW + p.wall + tuck + 1.5] : [])]) {
            const a = sliverAt(vLoFW, cand, 1);
            if (a < bestA - 0.5) { best = cand; bestA = a; }
          }
          vHiFW = best;
        }
        tryMid(1);
        let uLoCut = uLoFW;
        {
          const backBand = uvRect(uLoFW - p.wall - 3, uLoFW + 0.6, vLoFW - 1, vHiFW + 1);
          const thinBack = (ring: CrossSection, u0: number) => {
            const c2 = uvRect(u0, uOutMax + 2, vLoFW, vHiFW).offset(p.fit, 'Round', 2, 12);
            const rem = ring.subtract(c2);
            return rem.subtract(rem.offset(-0.425, 'Miter', 2).offset(0.425, 'Miter', 2)).intersect(backBand).area();
          };
          const curW = thinBack(wRing, uLoCut), curM = tuck > 0 ? thinBack(midRing, uLoCut) : curW;
          if (curW > 0.15 || curM > 0.15) {
            let bestU = uLoCut, bestScore = curW + curM;
            for (const du of [1.2, 2.4, 4.0]) {
              const candU = uLoFW - du;
              const nw = thinBack(wRing, candU), nm = tuck > 0 ? thinBack(midRing, candU) : nw;
              if (nw + nm < bestScore - 0.15 && nw <= curW + 0.05) { bestU = candU; bestScore = nw + nm; }
            }
            uLoCut = bestU;
          }
        }
        let fw2D = uvRect(uLoCut, uOutMax + 2, vLoFW, vHiFW);
        // on curved/angled outer walls, if a side face of frontWall exits an angled outer wall at an acute angle,
        // flare that exit perpendicular to the outer wall so body has a >= 90 deg corner instead of a < 0.8 mm knife-edge wedge
        if (!facet) {
          const midPolys = midBase.toPolygons() as [number, number][][];
          const thin09 = (ring: CrossSection, c2: CrossSection, bnd: CrossSection) => {
            const rem = ring.subtract(c2);
            return rem.subtract(rem.offset(-0.48, 'Miter', 2).offset(0.48, 'Miter', 2)).intersect(bnd).area();
          };
          for (const side of [-1, 1] as const) {
            const vSide = side < 0 ? vLoFW : vHiFW;
            const ox = shW[0] + vSide * vx, oy = shW[1] + vSide * vy;
            let bestU = Infinity, nxOut = 0, nyOut = 0;
            for (const poly of midPolys) {
              for (let i = 0; i < poly.length; i++) {
                const a = poly[i], b = poly[(i + 1) % poly.length];
                const ex = b[0] - a[0], ey = b[1] - a[1], el = Math.hypot(ex, ey);
                if (el < 1e-6) continue;
                const det = ux * ey - uy * ex;
                if (Math.abs(det) < 1e-6) continue;
                const rx = a[0] - ox, ry = a[1] - oy;
                const t = (rx * ey - ry * ex) / det, s = (rx * uy - ry * ux) / det;
                if (s >= -1e-4 && s <= 1 + 1e-4 && t >= uLoFW && t <= uOutMax + 2 && t < bestU) {
                  bestU = t; nxOut = ey / el; nyOut = -ex / el;
                }
              }
            }
            const dotS = nxOut * (side * vx) + nyOut * (side * vy);
            if (Number.isFinite(bestU) && bestU < keep + p.wall + tuck + 2 && dotS > 0.30 && nxOut * ux + nyOut * uy > 0.3) {
              const uSt = Math.max(uLoFW, bestU - p.wall - tuck - 1);
              const p0: [number, number] = [shW[0] + uSt * ux + vSide * vx, shW[1] + uSt * uy + vSide * vy];
              const lenOut = p.wall + tuck + 6;
              const p1: [number, number] = [p0[0] + nxOut * lenOut, p0[1] + nyOut * lenOut];
              const p2: [number, number] = [shW[0] + (uOutMax + 2) * ux + vSide * vx, shW[1] + (uOutMax + 2) * uy + vSide * vy];
              const area2 = (p1[0] - p0[0]) * (p2[1] - p0[1]) - (p1[1] - p0[1]) * (p2[0] - p0[0]);
              if (Math.abs(area2) > 0.5) {
                const tri = new CrossSection([area2 > 0 ? [p0, p1, p2] : [p0, p2, p1]], 'Positive');
                const hitFix = fixPolys && tri.intersect(fixPolys).area() > 0.05;
                const hitKey = tri.intersect(roofM).area() > 0.05;
                if (!hitFix && !hitKey) {
                  const cand = fw2D.add(tri);
                  const bnd = tri.offset(p.wall + 2, 'Round');
                  const mBefore = thin09(midRing, fw2D.offset(p.fit, 'Round', 2, 12), bnd);
                  const mAfter = thin09(midRing, cand.offset(p.fit, 'Round', 2, 12), bnd);
                  const wBefore = thin09(wRing, fw2D.offset(p.fit, 'Round', 2, 12), bnd);
                  const wAfter = thin09(wRing, cand.offset(p.fit, 'Round', 2, 12), bnd);
                  if (mAfter < mBefore - 0.05 && wAfter <= wBefore + 0.05 && tri.intersect(midBase).area() > 0.1) {
                    fw2D = cand;
                  }
                }
              }
            }
          }
        }
        frontWall = fw2D.extrude(Math.max(0.5, archTop - p.fit) + 0.05).translate([0, 0, -0.05]);
      }
      const rawBulk = Manifold.union([frontWall, ribsClip]);
      const rbb = rawBulk.boundingBox();
      const minTopR = Math.min(topAt(rbb.min[0], rbb.min[1]), topAt(rbb.max[0], rbb.min[1]), topAt(rbb.max[0], rbb.max[1]), topAt(rbb.min[0], rbb.max[1]));
      const nearRoof = !useInternal && (archTop + 2.0 + roll >= minTopR || facet && tuck > 0);
      let bulk: Manifold, bulkProjCut: Manifold, clampBox: Manifold | undefined;
      const clampR = nutOD / 2 + 0.8;
      const clampTest = trimNut(uvRect(-0.2, uHi, -clampR, clampR).extrude(2 * clampR).translate([0, 0, shW[2] - clampR]));
      const trimOver = (b0: Manifold) => {
        const b1 = b0.subtract(overBot);
        const t0 = b0.intersect(clampTest);
        if (!t0.isEmpty() && b1.intersect(clampTest).volume() < 0.85 * t0.volume()) {
          const cb = trimNut(uvBox(uLoFW, uHi, -(nutOD / 2 + 1.2), nutOD / 2 + 1.2, Math.min(archTop - p.fit, shW[2] + clampR + 0.5)));
          clampBox = b0.intersect(cb);
        }
        return b1;
      };
      let bulkPreFix = none;
      if (nearRoof) {
        const rBox = Manifold.cube([rbb.max[0] - rbb.min[0] + 6, rbb.max[1] - rbb.min[1] + 6, rbb.max[2] + 10]).translate([rbb.min[0] - 3, rbb.min[1] - 3, -2]);
        const localClip = nutClip!.intersect(rBox);
        const localLow = localClip.trimByPlane([0, 0, -1], -Math.max(1, Math.min(shW[2], minTopR - roll - 1.8)));
        const roofKeep = (d: number) => localClip.translate([0, 0, -d]).add(localLow);
        bulk = rawBulk.intersect(localClip).intersect(roofKeep(1.5 + p.fit));
        if (softBelowDeck) bulk = bulk.intersect(softBelowDeck.translate([0, 0, -p.fit]));
        bulk = trimOver(bulk);
        bulkPreFix = bulk;
        if (!fixRooms.isEmpty()) bulk = bulk.subtract(fixRooms);
        if (bulk.isEmpty() && !clampBox) return null;
        const bbb = (bulk.isEmpty() ? clampBox! : bulk).boundingBox();
        const rawCut = bulkPreFix.isEmpty() ? none : bulkPreFix.project().offset(p.fit, 'Round', 2, 16).extrude(bbb.max[2] + p.fit + 2).translate([0, 0, -2]);
        const bulkDown = bulk.isEmpty() ? none : Manifold.hull([bulk, bulk.translate([0, 0, -bbb.max[2] - 2])]).translate([0, 0, p.fit]);
        if (internalCand) {
          bulkProjCut = rawCut.intersect(roofKeep(1.5).add(bulkDown));
        } else {
          // on the +u outer roll rim (u >= 0), let bulkProjCut break cleanly out under the deck so roofKeep's shifted roll never leaves a < 0.8 mm outer skin
          const rollRim = tall(outerW.offset(2).subtract(outerW.offset(-(roll + 0.5), 'Round', 2, 16))).translate([0, 0, -2]).trimByPlane([ux, uy, 0], shW[0] * ux + shW[1] * uy);
          const rimCap = softBelowDeck ? softBelowDeck.intersect(rollRim) : rollRim;
          bulkProjCut = rawCut.intersect(roofKeep(1.5).add(bulkDown).add(rimCap));
        }
      } else {
        bulk = rawBulk.intersect(nutClip!);
        if (softBelowDeck) bulk = bulk.intersect(softBelowDeck.translate([0, 0, -p.fit]));
        bulk = trimOver(bulk);
        bulkPreFix = bulk;
        if (!fixRooms.isEmpty()) bulk = bulk.subtract(fixRooms);
        if (bulk.isEmpty() && !clampBox) return null;
        const bbb = (bulk.isEmpty() ? clampBox! : bulk).boundingBox();
        bulkProjCut = bulkPreFix.isEmpty() ? none : bulkPreFix.project().offset(p.fit, 'Round', 2, 16).extrude(bbb.max[2] + p.fit + 2).translate([0, 0, -2]);
      }
      let clampAdd: Manifold | undefined;
      if (clampBox && !clampBox.isEmpty()) {
        clampAdd = !fixRooms.isEmpty() ? clampBox.subtract(fixRooms) : clampBox;
        if (clampAdd.isEmpty()) clampAdd = undefined;
      }
      // clear the U-channel interior between the two side ribs up to ribTopZ so no < 0.8 mm curtain hangs between cutGrown and bulkProjCut
      const uFill = trimNut(uvBox(uLo, uHi, -vIn - p.fit, vIn + p.fit, ribTopZ + p.fit)).intersect(tall(ribLim).translate([0, 0, -1]));
      let bulkCut = (softBelowDeck ? bulkProjCut.add(uFill).intersect(softBelowDeck) : bulkProjCut.add(uFill)).subtract(overBot);
      if (!fixRooms.isEmpty() && !bulkCut.intersect(fixRooms).isEmpty()) {
        const fixBoss = fixRooms.trimByPlane([0, 0, -1], -(SCREWS[p.screw].tall + 1.5));
        const fixWall = fixRooms.subtract(tall(safeCav).translate([0, 0, -2]));
        bulkCut = bulkCut.subtract(fixWall.isEmpty() ? fixBoss : fixBoss.add(fixWall));
      }
      const nutSrc = useInternal ? nutZone : nutPort;
      const nutDown = nutSrc.isEmpty() ? none : Manifold.hull([nutSrc, nutSrc.translate([0, 0, -BIG])]).trimByPlane([0, 0, 1], -2);
      return { qi, bulk, cut: nutDown.isEmpty() ? bulkCut : bulkCut.add(nutDown), nutDown, clampBox: clampAdd };
    };
    let built = buildBulk(internalCand);
    if (built && internalCand && !built.nutDown.isEmpty()) {
      // when internal's nutDown takes more than 25 mm3 of the flared/sloped outer wall, compare against the non-internal path
      // and fall back if internal leaves more wall under 0.8 mm (R171, organic negative bowl: 158 mm3; the next highest seen in 351 halves is 15, and kept)
      const ndWall = built.nutDown.intersect(softOuterRef!.subtract(tall(safeCav).translate([0, 0, -2])));
      if (ndWall.volume() > 25) {
        const ext = buildBulk(false);
        if (ext) {
          const bnd2 = ext.cut.project().offset(p.wall + 2, 'Round');
          const otherCuts = softPorts.filter((_, idx) => idx !== spIdx).map(sp => sp.cut);
          const allPortsCut = otherCuts.length ? Manifold.union([spCut, ...otherCuts]) : spCut;
          const zMax = Math.max(built.bulk.boundingBox().max[2], ext.bulk.boundingBox().max[2], shW[2]);
          const zs = [1, Math.max(2, shW[2] - 10), Math.max(2, shW[2] - 5), shW[2], Math.min(zMax - 0.5, shW[2] + 3)].filter(z => z > 0.3 && z < zMax + 2);
          let maxI = 0, maxE = 0;
          for (const z of zs) {
            const ws = softOuterRef!.slice(z);
            if (ws.isEmpty()) continue;
            const ring = ws.subtract(safeCav).subtract(allPortsCut.slice(z));
            const remI = ring.subtract(built.cut.slice(z)), remE = ring.subtract(ext.cut.slice(z));
            const aI = remI.subtract(remI.offset(-0.42, 'Miter', 2).offset(0.42, 'Miter', 2)).intersect(bnd2).area();
            const aE = remE.subtract(remE.offset(-0.42, 'Miter', 2).offset(0.42, 'Miter', 2)).intersect(bnd2).area();
            if (aI > maxI) maxI = aI;
            if (aE > maxE) maxE = aE;
          }
          if (maxI > maxE + 0.05) built = ext;
        }
      }
    }
    if (!built && internalCand) built = buildBulk(false);
    return built ? [{ qi: built.qi, bulk: built.bulk, cut: built.cut, clampBox: built.clampBox }] : [];
  }) : [];
  // if a nut bulkhead cut stops within 0.85 mm below a port sleeve's top, open that < 0.85 mm floating wafer cleanly off the sleeve
  const cleanHoods = soft ? softPorts.map(sp => {
    let h = sp.hood;
    if (h.isEmpty() || !nutBulkheads.length) return h;
    const hTop = h.boundingBox().max[2];
    for (const nb of nutBulkheads) {
      const hit = h.intersect(nb.cut);
      if (hit.isEmpty()) continue;
      const cTop = hit.boundingBox().max[2];
      if (hTop > cTop && hTop - cTop < 0.85) h = h.subtract(nb.cut.trimByPlane([0, 0, 1], cTop - 1).translate([0, 0, 0.9]));
    }
    return h;
  }).filter(h => !h.isEmpty()) : [];
  const walls = Manifold.union([...(soft ? [softBody!, ...cleanHoods] : plainParts), ...(rested ? [rested.solid] : []), ...covers.map(c => c.shell)]);   // the case less its bosses: what a boss holds on to
  // a short-plunger button whose body cavity leaves under 0.8 mm of deck roof (like a 5 mm tactile switch, whose grown body top lands on z = 0)
  // breaks cleanly through the deck top (to level + 1) instead of leaving a zero-thickness or unprintable skin
  const button = (q: Part) => q.stem !== undefined && q.matrix[10] > 0.999;
  const keyClipBoxes = soft ? keys.flatMap(k => {
    const M = mul(plate, k.m), hw = (sw.hole + 2.6) / 2;
    const mkEntry = (cx: number, cy: number, rx: number, ry: number, make: () => Manifold, hole: () => Manifold) => {
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-TOP, -0.05]) {
        const [x, y, z] = pt(M, cx + sx * rx, cy + sy * ry, sz);
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (y < y0) y0 = y; if (y > y1) y1 = y;
        if (z < z0) z0 = z; if (z > z1) z1 = z;
      }
      return { bb: [x0, y0, z0, x1, y1, z1] as const, make, hole, solid: undefined as Manifold | undefined };
    };
    return [
      mkEntry(0, 0, hw, hw, () => W(box(k, [sw.hole + 2.6, sw.hole + 2.6], -TOP, -0.05)), () => W(box(k, [sw.hole, sw.hole], -TOP - 1, 1))),
      ...stabs(k).map(stx => mkEntry(stx, -0.62, (6.75 + 2.6) / 2, (12.3 + 2.6) / 2, () => W(stab(k, stx, 2.6, -TOP, -0.05)), () => W(stab(k, stx, 0, -TOP - 1, 1)))),
    ];
  }) : [];
  const clipKeepFor = (bb: { min: number[]; max: number[] }) => {
    const hit: Manifold[] = [];
    for (const e of keyClipBoxes) {
      if (e.bb[3] < bb.min[0] || e.bb[0] > bb.max[0] || e.bb[4] < bb.min[1] || e.bb[1] > bb.max[1] || e.bb[5] < bb.min[2] || e.bb[2] > bb.max[2]) continue;
      hit.push(e.solid ??= e.make());
    }
    return hit.length === 0 ? none : hit.length === 1 ? hit[0] : Manifold.union(hit);
  };
  let plainCutsU: Manifold | undefined;
  const keepClips = (raw: Manifold, keepCut: Manifold) => {
    const bb = raw.boundingBox(), hit: Manifold[] = [];
    for (const e of keyClipBoxes) {
      if (e.bb[3] < bb.min[0] || e.bb[0] > bb.max[0] || e.bb[4] < bb.min[1] || e.bb[1] > bb.max[1] || e.bb[5] < bb.min[2] || e.bb[2] > bb.max[2]) continue;
      const es = e.solid ??= e.make();
      if (raw.intersect(es).isEmpty()) continue;
      if (plainCutsU === undefined) {
        const pCuts = [...plateSafe.map(s => W(s.portM)), ...noses.map(k => k.plan.extrude(k.top))];
        plainCutsU = pCuts.length ? Manifold.union(pCuts) : none;
      }
      if (plainCutsU.isEmpty() || es.intersect(plainCutsU).isEmpty()) { hit.push(es); continue; }
      const pm = es.subtract(plainCutsU);
      if (raw.intersect(pm).volume() >= 0.05) hit.push(pm.subtract(e.hole()).decompose().filter(l => l.volume() > 1.0).length > 1 ? es : pm);
    }
    if (!hit.length) return raw;
    const kept = hit.length === 1 ? hit[0] : Manifold.union(hit);
    return raw.subtract(kept).add(keepCut);
  };
  const cutGrown = grownW.map((gw, i) => {
    const q = parts[i];
    if (!button(q)) {
      if (soft && q.stem === undefined) {
        const dz = Math.max(4, gw.boundingBox().max[2] + 4);
        const down = keepClips(Manifold.hull([gw, gw.translate([0, 0, -dz])]), gw);
        if (!threaded(q)) return down;
        const hGrown = W(hulls[i].minkowskiSum(Manifold.cube(2 * CLEAR, true)));
        const hDown = keepClips(Manifold.hull([hGrown, hGrown.translate([0, 0, -Math.max(4, hGrown.boundingBox().max[2] + 4)])]), hGrown);
        const rW = W(rod(q, q.mount![1] + 0.5).transform(q.matrix as never));
        return Manifold.union([down, hDown, Manifold.hull([rW, rW.translate([0, 0, -BIG])])]);
      }
      return gw;
    }
    const [bRaw, sRaw] = piecesOf(m, q), [b, s] = [bRaw, sRaw].map(c => c.transform(q.matrix as never));
    if (!soft) {
      const bb = b.boundingBox(), extra = level + 1 - (bb.max[2] + CLEAR);
      if (bb.max[2] + CLEAR <= level - 0.8 || extra <= 0 || bb.min[2] - CLEAR >= level) return gw;
      return W(b.minkowskiSum(Manifold.cube([2 * CLEAR, 2 * CLEAR, 2 * CLEAR + extra]).translate([-CLEAR, -CLEAR, -CLEAR])).add(s.minkowskiSum(Manifold.cube(2 * CLEAR, true))));
    }
    const bW = W(b), sW = W(s), bbW = bW.boundingBox(), sbW = sW.boundingBox();
    const deckPts = [topAt((sbW.min[0] + sbW.max[0]) / 2, (sbW.min[1] + sbW.max[1]) / 2), topAt(bbW.min[0], bbW.min[1]), topAt(bbW.max[0], bbW.min[1]), topAt(bbW.max[0], bbW.max[1]), topAt(bbW.min[0], bbW.max[1])];
    const deckZ = Math.max(...deckPts), minDeckZ = Math.min(...deckPts);
    const sGrownW = W(s.minkowskiSum(Manifold.cube(2 * CLEAR, true)));
    const bGrownW = W(b.minkowskiSum(Manifold.cube(2 * CLEAR, true)));
    // clear along the switch/encoder's own +Z axis (36 mm for finger/knob/shaft) AND world +Z/-Z for vertical case lift-off
    const sbb = sRaw.boundingBox(), scx = (sbb.min[0] + sbb.max[0]) / 2, scy = (sbb.min[1] + sbb.max[1]) / 2;
    const sr = Math.max(sbb.max[0] - sbb.min[0], sbb.max[1] - sbb.min[1]) / 2;
    const stemLocal = W(sRaw.minkowskiSum(Manifold.cube([2 * CLEAR, 2 * CLEAR, 2 * CLEAR + 36]).translate([-CLEAR, -CLEAR, -CLEAR])).transform(q.matrix as never));
    const stemCyl = W(Manifold.cylinder(36, sr + CLEAR, sr + CLEAR, 24).translate([scx, scy, q.stem! + 0.1]).transform(q.matrix as never));
    const stemUp = Manifold.hull([sGrownW, sGrownW.translate([0, 0, Math.max(35, deckZ + 6 - sbW.min[2])])]);
    const knobR = Math.max(2.0, sr + CLEAR);
    const knobWell = sbW.max[2] < deckZ + 0.5
      ? Manifold.cylinder(Math.max(35, deckZ + 35 - sbW.max[2]), knobR, knobR, 24).translate([(sbW.min[0] + sbW.max[0]) / 2, (sbW.min[1] + sbW.max[1]) / 2, sbW.max[2] - 0.5])
      : none;
    const shortPlunger = s.boundingBox().max[2] - b.boundingBox().max[2] < 4;
    const openBody = bbW.max[2] + CLEAR > minDeckZ - 1.4 || (shortPlunger && sbW.max[2] < deckZ - 0.2);
    const bodyCut = openBody && bbW.min[2] - CLEAR < deckZ
      ? Manifold.hull([bGrownW, bGrownW.translate([0, 0, Math.max(0, deckZ + 2 - bbW.min[2])])])
      : bGrownW;
    return Manifold.union([keepClips(Manifold.hull([bodyCut, bodyCut.translate([0, 0, -BIG])]), bodyCut), stemLocal, stemCyl, stemUp, ...(knobWell.isEmpty() ? [] : [knobWell]), keepClips(Manifold.hull([sGrownW, sGrownW.translate([0, 0, -BIG])]), sGrownW)]);
  });
  const softSlots = soft && noses.length ? (() => {
    type RawSlot = { ux: number; uy: number; vx: number; vy: number; u0Full: number; u0Nut: number; u1: number; vMin: number; vMax: number; zTop: number; plateTop: number; tabTop: number; isThr: boolean };
    const wtSlot = p.wall - 0.15;
    const fixProj = fixRooms.isEmpty() ? CrossSection.union([]) : fixRooms.project();
    const lowPorts2D = noses.length >= 2 ? parts.map((q, i) => {
      if (shy[i] === grown[i] || !q.port || ![-2, -3, -7, -8].includes(q.port) || threaded(q)) return CrossSection.union([]);
      const pm = ports[parts.slice(0, i).filter(r => r.port).length];
      return pm ? W(pm).trimByPlane([0, 0, -1], -2.5).project().subtract(safeCavAll) : CrossSection.union([]);
    }) : [];
    const rawList: RawSlot[] = parts.flatMap((q, i) => {
      if (shy[i] === grown[i] || !q.port || ![-2, -3, -7, -8].includes(q.port) || threaded(q)) return [];
      const pIdx = parts.slice(0, i).filter(r => r.port).length;
      const portM = ports[pIdx];
      let hitWall = cutGrown[i].project().subtract(innerW);
      if (hitWall.area() <= 0.15 && lowPorts2D[i]?.area() > 0.15 && lowPorts2D.some((c, j) => j !== i && c.area() > 0.15 && lowPorts2D[i].offset(2.0).intersect(c.offset(2.0)).area() > 0.1)) hitWall = lowPorts2D[i];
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
      const uvR = (u0: number, u1b: number, v0: number, v1b: number) =>
        new CrossSection([[[u0, v0], [u1b, v0], [u1b, v1b], [u0, v1b]].map(([u, v]): [number, number] => [u * ux + v * vx, u * uy + v * vy])], 'Positive');
      const u0Full = uMin - 4;
      const u0Nut = u0Full;
      const u1 = uMax + tuck + p.wall + 12;
      const localBand = uvR(u0Full - 4, u1 + 4, vMin - p.wall - 10, vMax + p.wall + 10);
      const localRing = wallRing05.intersect(localBand);
      const baseLumps = localRing.subtract(hitWall).subtract(uvR(u0Full, u1, vMin, vMax)).decompose().length;
      const slotSliver = (v0: number, v1b: number) => {
        const rem = localRing.subtract(hitWall).subtract(uvR(u0Full, u1, v0, v1b));
        return { a: rem.subtract(rem.offset(-wtSlot / 2, 'Round').offset(wtSlot / 2, 'Round')).area(), n: rem.decompose().length };
      };
      // for wall USB/jack sockets, only narrow to port span on a side where narrowing does not worsen wall_thin
      if (!isThr && [-2, -3].includes(q.port) && portM) {
        const pWall = W(portM).project().intersect(outerW.subtract(innerW));
        let a0 = Infinity, a1 = -Infinity;
        for (const poly of pWall.toPolygons() as [number, number][][]) for (const [x, y] of poly) {
          const u = x * ux + y * uy, v = x * vx + y * vy;
          if (u >= uMin - 4 && u <= uMax + tuck + p.wall + 8) { if (v < a0) a0 = v; if (v > a1) a1 = v; }
        }
        if (a1 > a0 + 0.5) {
          const cur = slotSliver(vMin, vMax);
          if (a0 > vMin + 0.5 && slotSliver(a0, vMax).a <= cur.a + 0.2) vMin = a0;
          if (a1 < vMax - 0.5 && slotSliver(vMin, a1).a <= slotSliver(vMin, vMax).a + 0.2) vMax = a1;
        }
      }
      // absorb any < p.wall thin spur/fin left in wallRing05 right beside vMin or vMax (only if total local thin area drops without splitting the wall)
      const canUse = (v0: number, v1b: number) => {
        const strip = uvR(u0Full, u1, v0, v1b).intersect(wallRing05);
        return strip.intersect(fixProj).area() < 0.05 && strip.intersect(roofM).area() < 0.05;
      };
      for (const side of [-1, 1] as const) {
        let cur = slotSliver(vMin, vMax);
        if (cur.a <= 1.2) continue;
        for (const d of [1.6, p.wall + 0.6, p.wall + 2.6]) {
          const nv0 = side < 0 ? vMin - d : vMin, nv1 = side > 0 ? vMax + d : vMax;
          if (!canUse(side < 0 ? nv0 : vMax, side < 0 ? vMin : nv1)) break;
          const nxt = slotSliver(nv0, nv1);
          if (nxt.n <= Math.max(cur.n, baseLumps) && nxt.a < cur.a - 1.0) { vMin = nv0; vMax = nv1; cur = nxt; if (cur.a <= 1.2) break; }
        }
      }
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
      return new CrossSection([pts], 'Positive').extrude(zH + 4).translate([0, 0, -1]).trimByPlane([-n[0], -n[1], -n[2]], -at - pTop).intersect(softBelowDeck!).subtract(overBot);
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
        const uMinAll = Math.min(...ps.map(x => x.u0)) - Math.max(1.5, p.wall), uMaxAll = Math.max(...ps.map(x => x.u1));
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
            cuts.push(mkPrism(base, uMinAll, uMaxAll, v1 - 0.1, nxt.v0 + 0.1, bTop + p.fit, zMaxAll));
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
  const { capRimHits, capRimCuts } = soft && (p.bowl !== 0 || p.dish !== 0) ? (() => {
    const pPolys = pocket!.toPolygons() as [number, number][][];
    const edgeKeys = keys.filter(k => {
      const M = mul(plate, k.m), [w, h] = cap(k, 5.0);
      return [0.01, 12, 28, 40].some(z => [[-1, -1], [1, -1], [1, 1], [-1, 1]].some(([a, b]) => { const v = pt(M, a * w / 2, b * h / 2, z); return !within(pPolys, v[0], v[1]); }));
    });
    if (!edgeKeys.length) return { capRimHits: [] as Manifold[], capRimCuts: [] as Manifold[] };
    const edgeCaps = edgeKeys.map(k => {
      const dim = cap(k, 1);
      return { box: box(k, dim, 0.01, 40), km: mul(plate, k.m), reach: Math.hypot(dim[0], dim[1]) / 2 + 20, solid: undefined as Manifold | undefined };
    });
    const capAll = W(Manifold.union(edgeCaps.map(e => e.box)));
    const hits = capAll.intersect(softBody!);
    if (hits.isEmpty()) return { capRimHits: [] as Manifold[], capRimCuts: [] as Manifold[] };
    // split a lump per key (and protect clipKeep) when its vertical hull eats a switch-clip seat (e.g. curved-row convex hull)
    const capClip = Manifold.union(edgeCaps.map(e => { const s = e.solid ??= W(e.box); return Manifold.hull([s, s.translate([0, 0, 25])]); }));
    const out: Manifold[] = [], cuts: Manifold[] = [], clipCuts: Manifold[] = [];
    for (const h of hits.decompose()) {
      if (h.volume() <= 0.01) continue;
      const hu0 = Manifold.hull([h, h.translate([0, 0, 25])]);
      const hu = hu0.subtract(capClip).volume() <= 1e-3 ? hu0 : hu0.intersect(capClip);
      if (hu.isEmpty()) continue;
      const ck = clipKeepFor(hu.boundingBox());
      if (ck.isEmpty() || hu.intersect(ck).isEmpty()) { out.push(h); cuts.push(hu); continue; }
      out.push(h);
      const hb = h.boundingBox();
      for (const e of edgeCaps) {
        if (e.km[12] + e.reach < hb.min[0] || e.km[12] - e.reach > hb.max[0] || e.km[13] + e.reach < hb.min[1] || e.km[13] - e.reach > hb.max[1]) continue;
        const sub = h.intersect(e.solid ??= W(e.box));
        if (!sub.isEmpty()) for (const sh of sub.decompose()) if (sh.volume() > 0.01) {
          clipCuts.push(Manifold.hull([sh, sh.translate([0, 0, 25])]));
        }
      }
    }
    if (clipCuts.length) {
      const cu = clipCuts.length === 1 ? clipCuts[0] : Manifold.union(clipCuts);
      const ck = clipKeepFor(cu.boundingBox());
      cuts.push(ck.isEmpty() ? cu : cu.subtract(ck));
    }
    return { capRimHits: out, capRimCuts: cuts };
  })() : { capRimHits: [] as Manifold[], capRimCuts: [] as Manifold[] };
  const capRimBacks = capRimHits.map(h => Manifold.hull([h, h.translate([0, 0, -TOP - 1.5])]).intersect(softOuterRef!).subtract(W(bodies)));
  const cut = Manifold.union([walls, ...capRimBacks, ...fixings.map(f => f.boss)]).subtract(Manifold.union([
    ...fixings.flatMap(f => f.clear ? [f.tap, f.clear] : [f.tap]),
    W(Manifold.union(keys.flatMap(k => [
      box(k, [sw.hole, sw.hole], soft ? -TOP - sw.below : -TOP - 1, 1),
      box(k, [recessW(p), recessW(p)], -TOP - sw.below, -sw.lip),   // the hole, and the pocket under the lip the clips catch
      ...stabs(k).flatMap(x => [stab(k, x, 0, -TOP - 1, 1), stab(k, x, 2, -TOP - sw.below, -sw.lip)]),          // a stabilizer's hole and pocket, the same way
      box(k, cap(k, 1), 0.01, 40),                                                               // nothing stands where the cap travels
    ]))),
    ...capCols.map(c => { const ck = clipKeepFor(c.boundingBox()); return ck.isEmpty() || c.intersect(ck).isEmpty() ? c : c.subtract(ck); }), ...capRimCuts,
    ...cutGrown, ...nutBulkheads.map(nb => nb.cut), ...covers.map(c => c.room), ...(soft ? [...softPorts.map(sp => sp.cut), ...portSillCuts] : plateSafe.map(s => W(s.portM))), ...(soft ? softSlots.map(s => s.cut) : noses.map(k => k.plan.extrude(k.top))), ...(board ? [W(slab(board.offset(0.5), -BIG, pcbHi))] : []),   // under a PCB is all room (its posts stand on the bottom plate); up to its top only: the bosses over its holes bear on it
  ])).trimByPlane([0, 0, 1], 0);
  // ponytail: the cap-travel cut shaves loose shards off webs and tile margins, and coincident faces leave crumbs. Keep the case, drop
  // what is under 1 % of it, and say so when a dropped piece is big enough to be a real part of the design.
  const lumps = cut.decompose().sort((a, b) => b.volume() - a.volume());
  let body = lumps[0];
  const floorTabs: Manifold[] = [];
  let lostPiece = false;
  for (const l of lumps.slice(1)) {
    if (l.volume() <= 0.01 * body.volume()) continue;
    if (soft && l.boundingBox().min[2] < 0.01) floorTabs.push(l);
    else lostPiece = true;
  }
  if (lostPiece) warn.push(`The case came out as ${lumps.length} pieces.`);
  const sDef = SCREWS[p.screw], emb = Math.max(0, sDef.r - into(sDef, p.wall)), cosE = 1 - emb / sDef.r;
  const minHold = soft ? Math.min(0.15, 0.55 * (Math.acos(cosE) - cosE * Math.sqrt(Math.max(0, 1 - cosE * cosE))) / Math.PI) : 0.15;
  const boreR = p.insert ? sDef.insert : sDef.tap, boreArea = Math.PI * boreR * boreR;
  const hasRoof = (at: [number, number]) => {
    const above = body.intersect(Manifold.cylinder(BIG, boreR, boreR, 16).translate([at[0], at[1], sDef.tall + 0.5]));
    if (above.isEmpty() || above.volume() < 0.35 * boreArea) return false;
    const thick = above.intersect(above.translate([0, 0, -0.35]));
    return !thick.isEmpty() && CrossSection.circle(boreR, 16).translate(at).subtract(thick.project()).area() < 0.02;
  };
  const screws = fixings.filter(f => f.held ? f.held.intersect(body).volume() > 0.3 * f.held.volume()
    : f.boss.intersect(body).volume() > 0.5 * f.boss.volume() && f.boss.intersect(walls).volume() > minHold * f.boss.volume()
      && (!softOuterRef || ((topAt(f.at[0], f.at[1]) >= sDef.tall + 5 || f.tap.trimByPlane([0, 0, 1], 0.5).subtract(softOuterRef).volume() < 1e-3)
        && hasRoof(f.at))));     // a boss that found no wall to hold on to fell off with the crumbs, or stands beside one, held by a pinch (one against the wall has a quarter of itself in it; thinner 1.6 walls on smooth curves embed less; a tap hole must have >= 0.35 mm solid roof over its whole bore and not break out of a low soft top or under a window cut)
  // a PCB has only so many holes: fewer screws than asked is the board's, not a failure
  const want = holed ? Math.min(p.screws, pcbHoles.length) : p.screws;
  if (screws.length < want) warn.push(`Only ${screws.length} of ${want} screws found room.`);

  // ---- the bottom plate: a lip that locates it in the walls, and a seat under each part
  const mouth = (facet && softSafeIn ? softSafeIn : innerW).offset(-p.fit);
  const foot = rested ? (soft ? footW.add(rested.plan).simplify(0.01) : footW.add(rested.plan)) : footW;
  let bottom = foot.extrude(p.floor).translate([0, 0, -p.floor]);
  const down = ports.filter((_, i) => faceUp(parts.filter(q => q.port)[i].port)).map(W);   // a hole, window or grill aimed down goes through the floor; an end slot never does
  const lowEndPorts = lowEndNotches.map(notch => notch.extrude(p.floor + 2).translate([0, 0, -p.floor - 1]));
  const liftUp = soft && grownW.length ? grownW.map(g => g.project().extrude(BIG).translate([0, 0, g.boundingBox().min[2]])) : [];
  const posts = screws.flatMap(f => f.post ? [f.post] : []);                                      // under a PCB's holes
  if (posts.length) bottom = bottom.add(soft && liftUp.length ? Manifold.union(posts).subtract(Manifold.union(liftUp)) : Manifold.union(posts));
  if (down.length || lowEndPorts.length || screws.length) bottom = bottom.subtract(Manifold.union([...down, ...lowEndPorts, ...screws.map(f => f.hole)]));
  const sweepUp = (s: Manifold, zMinTop: number) => {
    if (s.isEmpty()) return none;
    const zTop = Math.max(zMinTop, s.boundingBox().max[2] + 2);
    const sm = s.getMesh(), vp = sm.vertProperties, tv = sm.triVerts, np = sm.numProp;
    const prisms: Manifold[] = [s];
    for (let t = 0; t < tv.length; t += 3) {
      const ia = tv[t] * np, ib = tv[t + 1] * np, ic = tv[t + 2] * np;
      const ax = vp[ia], ay = vp[ia + 1], az = vp[ia + 2], bx = vp[ib], by = vp[ib + 1], bz = vp[ib + 2], cx = vp[ic], cy = vp[ic + 1], cz = vp[ic + 2];
      if ((bx - ax) * (cy - ay) - (by - ay) * (cx - ax) >= -1e-5) continue;
      prisms.push(new Manifold(new m.Mesh({
        numProp: 3,
        vertProperties: new Float32Array([ax, ay, az, bx, by, bz, cx, cy, cz, ax, ay, zTop, bx, by, zTop, cx, cy, zTop]),
        triVerts: new Uint32Array([0, 1, 2, 3, 5, 4, 0, 3, 4, 0, 4, 1, 1, 4, 5, 1, 5, 2, 2, 5, 3, 2, 3, 0]),
      })));
    }
    return prisms.length === 1 ? s : Manifold.union(prisms);
  };
  const hoodKeepOut = soft ? softPorts.filter(sp => !sp.hood.isEmpty()).map(sp => sp.hood.project().offset(p.fit + 0.6, 'Round', 2, 16)) : [];
  const hoodKeepOutU = hoodKeepOut.length ? CrossSection.union(hoodKeepOut) : undefined;
  const needLowClip = soft && (softLowClip || hoodKeepOut.length > 0);
  const open = (s: Manifold) => ports.length + fixings.length + (soft ? grownW.length + 1 : 0) ? s.subtract(Manifold.union([...ports.map(W), ...fixings.map(f => f.room), ...(soft ? [...grownW, body.trimByPlane([0, 0, -1], -p.lip - 0.5)] : [])])) : s;   // the openings run through the lip, and it stands clear of every screw boss still in body (including any rejected on the last pass)
  // the lip, less the openings; route around soft-port hoods before open() so they don't notch the lip into shards; a run under 6 mm long is a shard, not a lip
  const lipMouth = hoodKeepOutU ? mouth.subtract(hoodKeepOutU) : mouth;
  if (p.lip) bottom = bottom.add(Manifold.union([none, ...open(lipMouth.subtract(lipMouth.offset(-1.5)).extrude(p.lip)).decompose().filter(l => l.volume() > 6 * 1.5 * p.lip)]));
  const noseTabs = softSlots.length && soft ? (() => {
    const innerCol = tall(innerW);
    const keptTabs: Manifold[] = [];
    const slantH = Math.sqrt(Math.max(0, 1 - n[2] * n[2])) / Math.max(0.2, n[2]);
    for (const s of softSlots) {
      if (s.tab.isEmpty()) continue;
      const sb = s.tab.boundingBox(), sBox = Manifold.cube([sb.max[0] - sb.min[0] + 4, sb.max[1] - sb.min[1] + 4, sb.max[2] + 4]).translate([sb.min[0] - 2, sb.min[1] - 2, -1]);
      const wallBox = softOuterRef!.intersect(sBox).trimByPlane([0, 0, 1], 0).subtract(innerCol.intersect(sBox));
      const piece = s.tab.trimByPlane([0, 0, 1], 0).intersect(wallBox).subtract(Manifold.union([...grownW, ...ports.map(W), ...fixings.map(f => f.room)])).subtract(W(bodies).intersect(sBox)).subtract(body.intersect(sBox));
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
  const screwHoles = soft && screws.length ? Manifold.union(screws.map(f => f.hole)) : none;
  const plainNoses = !soft ? noses.flatMap(n => { const c = n.plan.offset(-p.fit); return c.isEmpty() || n.top <= 0 ? [] : [c.extrude(n.top)]; }) : [];
  if (soft ? noses.length : plainNoses.length) bottom = bottom.add(soft ? (screwHoles.isEmpty() ? noseTabs : noseTabs.subtract(screwHoles)) : Manifold.union(plainNoses).subtract(Manifold.union([...grownW, ...ports.map(W), W(bodies)])));
  if (soft && nutBulkheads.length) {
    const nbAll = Manifold.union(nutBulkheads.flatMap(nb => {
      const partCut = Manifold.union([grownW[nb.qi], ...liftUp.filter((_, j) => j !== nb.qi)]);
      return nb.bulk.isEmpty() ? [] : [nb.bulk.subtract(partCut)];
    }));
    const clampParts = nutBulkheads.flatMap(nb => {
      if (!nb.clampBox) return [];
      const partCut = Manifold.union([grownW[nb.qi], ...liftUp.filter((_, j) => j !== nb.qi)]);
      const c = nb.clampBox.subtract(partCut);
      return c.isEmpty() ? [] : [c];
    });
    const bbs = [...(nbAll.isEmpty() ? [] : [nbAll.boundingBox()]), ...clampParts.map(c => c.boundingBox())];
    const nbb = {
      min: [Math.min(...bbs.map(b => b.min[0])), Math.min(...bbs.map(b => b.min[1])), Math.min(...bbs.map(b => b.min[2]))],
      max: [Math.max(...bbs.map(b => b.max[0])), Math.max(...bbs.map(b => b.max[1])), Math.max(...bbs.map(b => b.max[2]))],
    };
    const nbBox = Manifold.cube([nbb.max[0] - nbb.min[0] + 2, nbb.max[1] - nbb.min[1] + 2, nbb.max[2] + 4]).translate([nbb.min[0] - 1, nbb.min[1] - 1, -1]);
    const bNear = body.intersect(nbBox);
    const commonCut = Manifold.union([...ports.map(W), ...fixings.map(f => f.room)]);
    const wBodiesNear = W(bodies).intersect(nbBox);
    let comb = nbAll;
    if (clampParts.length) {
      let cbU = clampParts.length === 1 ? clampParts[0] : Manifold.union(clampParts);
      const cbb = cbU.boundingBox();
      const bIn = bNear.intersect(cbU.project().extrude(cbb.max[2] + 0.5).translate([0, 0, -0.25]));
      const nbExtra: Manifold[] = bIn.isEmpty() ? [] : [sweepUp(bIn.translate([0, 0, -0.05]), cbb.max[2] + 2)];
      for (const k of keys) {
        const km = mul(plate, k.m), [cw, ch] = cap(k, 1), reachK = Math.hypot(cw, ch) / 2 + 20;
        if (km[12] + reachK < cbb.min[0] || km[12] - reachK > cbb.max[0] || km[13] + reachK < cbb.min[1] || km[13] - reachK > cbb.max[1] || km[14] - reachK > cbb.max[2]) continue;
        const c = W(box(k, [cw, ch], 0.01, 40)), cb = c.boundingBox();
        if (!(cb.max[0] < cbb.min[0] || cb.min[0] > cbb.max[0] || cb.max[1] < cbb.min[1] || cb.min[1] > cbb.max[1] || cb.min[2] > cbb.max[2])) nbExtra.push(c);
      }
      if (nbExtra.length) cbU = cbU.subtract(nbExtra.length === 1 ? nbExtra[0] : Manifold.union(nbExtra));
      if (!cbU.isEmpty()) comb = comb.isEmpty() ? cbU : comb.add(cbU);
    }
    const nutSaddles = comb.isEmpty() ? none : comb.subtract(commonCut).subtract(wBodiesNear).subtract(bNear);
    const grounded = nutSaddles.decompose().filter(l => l.boundingBox().min[2] < 0.01 && l.volume() > 1);
    if (grounded.length) {
      const gU = Manifold.union(grounded);
      bottom = bottom.add(screwHoles.isEmpty() ? gU : gU.subtract(screwHoles));
    }
  }
  // a seat under every held part: a pad and four corner posts, each whole or absent (seats.ts). Seats keep 0.6 off the lip, so the wall,
  // the openings through it and the wall tabs are never theirs to cut
  // in a convex bowl the outer skin dips below the deck/parts, so seats also clear overBot (everything above the skin's underside) or the case jams lifting straight off
  const noseKeepOut = soft && !noseTabs.isEmpty() ? [noseTabs.project().offset(0.4, 'Round').extrude(BIG).translate([0, 0, -1])] : [];
  const room = tall(hoodKeepOutU ? mouth.offset(-0.6).subtract(hoodKeepOutU) : mouth.offset(-0.6));
  const seatEnvs = soft && p.cradle ? parts.map((q, i) => {
    if (q.loose || button(q)) return null;
    const T = mul(plate, q.matrix), b = q.hull!.boundingBox();
    if (Math.abs(T[10]) < 0.7) return null;
    const s = Math.sign(T[10]), face = s > 0 ? b.min[2] : b.max[2];
    const z = [face - s * BIG, face + s * 3.5].sort((a, c) => a - c);
    const sRaw = Manifold.cube([b.max[0] - b.min[0] + 7, b.max[1] - b.min[1] + 7, z[1] - z[0]])
      .translate([b.min[0] - 3.5, b.min[1] - 3.5, z[0]]).transform(T as never).trimByPlane([0, 0, 1], -1);
    const sBox = sRaw.intersect(room);
    if (sBox.isEmpty()) return null;
    const sbb = sBox.boundingBox();
    const sCol = sBox.project().offset(0.5, 'Round', 2, 12).extrude(sbb.max[2] + 2).translate([0, 0, -1]);
    return { i, sRaw, sBox, sCol, topZ: sbb.max[2] + 2 };
  }) : [];
  let seatBodySweep = none;
  const seatCommon = soft ? (() => {
    const valid = seatEnvs.filter((e): e is NonNullable<typeof e> => !!e);
    if (!valid.length) return none;
    const allRaw = Manifold.union(valid.map(e => e.sRaw));
    const allCol = Manifold.union(valid.map(e => e.sCol));
    const bodyInCol = body.intersect(allCol);
    const maxTop = Math.max(...valid.map(e => e.topZ));
    seatBodySweep = sweepUp(bodyInCol, maxTop);
    const obIn = convex ? overBot.intersect(allRaw) : none;
    const ab = allRaw.boundingBox();
    const nearCaps = convex ? keys.flatMap(k => {
      const km = mul(plate, k.m);
      if (km[12] + 35 < ab.min[0] || km[12] - 35 > ab.max[0] || km[13] + 35 < ab.min[1] || km[13] - 35 > ab.max[1]) return [];
      const c = W(box(k, cap(k, 1), 0.01, 40)), cb = c.boundingBox();
      return cb.max[0] < ab.min[0] || cb.min[0] > ab.max[0] || cb.max[1] < ab.min[1] || cb.min[1] > ab.max[1] || cb.min[2] > ab.max[2] ? [] : [c];
    }) : [];
    return Manifold.union([...fixings.map(f => f.room), W(bodies).intersect(allRaw), seatBodySweep, ...ports.map(W), ...noseKeepOut, ...(obIn.isEmpty() ? [] : [obIn]), ...nearCaps]).intersect(allRaw);
  })() : none;
  const fixed = [...fixings.map(f => f.room), W(bodies), body, ...(convex ? [overBot] : [])];
  const seats = p.cradle ? parts.flatMap((q, i) => {
    if (q.loose || button(q)) return [];
    const T = mul(plate, q.matrix), b = q.hull!.boundingBox();
    if (!soft) return seat(m, b, T, room, Manifold.union([...fixed, ...grownW.filter((_, j) => j !== i)]));
    const env = seatEnvs[i];
    if (!env) return [];
    const selfLift = Math.abs(T[10]) < 0.995 ? (() => {
      const boxW = Manifold.cube([b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]]).translate([b.min[0], b.min[1], b.min[2]]).transform(T as never);
      return [Manifold.hull([boxW.translate([0, 0, 0.25]), boxW.translate([0, 0, 30])])];
    })() : [];
    const offS = Manifold.union([seatCommon, ...liftUp.filter((_, j) => j !== i), ...selfLift]).intersect(env.sRaw);
    return seat(m, b, T, env.sBox, offS);
  }) : [];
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
    const propNearCaps = soft && convex ? (() => {
      const cb = col.boundingBox(), capHi = sw.top + 8;
      return keys.flatMap(k => {
        const km = mul(plate, k.m), [cw, ch] = cap(k, 0.5), reachK = Math.hypot(cw, ch) / 2 + capHi;
        if (km[12] + reachK < cb.min[0] || km[12] - reachK > cb.max[0] || km[13] + reachK < cb.min[1] || km[13] - reachK > cb.max[1]) return [];
        const c = W(box(k, [cw, ch], 0.01, capHi)), cbb = c.boundingBox();
        return cbb.max[0] < cb.min[0] || cbb.min[0] > cb.max[0] || cbb.max[1] < cb.min[1] || cbb.min[1] > cb.max[1] || cbb.min[2] > cb.max[2] ? [] : [c];
      });
    })() : [];
    const propFixed = soft
      ? [...fixings.map(f => f.room), W(bodies), sweepUp(body.intersect(Manifold.cube([2 * r + 2, 2 * r + 2, hi + 2]).translate([w[0] - r - 1, w[1] - r - 1, -1])), hi + 2), ...propNearCaps]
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
  if (soft && floorTabs.length) {
    const keepTabs: Manifold[] = [];
    let dropped = false;
    for (const ft of floorTabs) {
      const fb = ft.boundingBox(), fBox = Manifold.cube([fb.max[0] - fb.min[0] + 4, fb.max[1] - fb.min[1] + 4, fb.max[2] + 4]).translate([fb.min[0] - 2, fb.min[1] - 2, -1]);
      const nb = body.intersect(fBox), swB = sweepUp(nb, fb.max[2] + 2);
      const tab = ft.subtract(Manifold.union([swB, ...grownW, ...ports.map(W), W(bodies).intersect(fBox), ...(screwHoles.isEmpty() ? [] : [screwHoles])]));
      const ok = tab.decompose().filter(c => c.boundingBox().min[2] < 0.01 && c.volume() > 1);
      if (ok.length) keepTabs.push(...ok.map(c => c.warp(v => { if (v[2] < 1e-4) v[2] = -0.05; })));
      else dropped = true;
    }
    if (keepTabs.length) bottom = bottom.add(Manifold.union(keepTabs));
    if (dropped && !lostPiece) warn.push(`The case came out as ${lumps.length} pieces.`);
  }
  // seat() trims bottoms at z = 0 (coplanar with bottom's top face); overlap 0.01 mm into the floor so they fuse cleanly
  const stands = [...(soft ? seats.filter(s => s.boundingBox().min[2] < 0.01) : seats).map(s => s.warp(v => { if (v[2] < 1e-4) v[2] = -0.01; })), ...props];
  if (stands.length) {
    let stU = Manifold.union(stands);
    if (soft && !seatBodySweep.isEmpty()) stU = stU.subtract(seatBodySweep);
    bottom = bottom.add(screwHoles.isEmpty() ? stU : stU.subtract(screwHoles));
  }

  // wire clips on the open floor: clear of the switches where they hang within a clip's height, of every part, and of the screws
  if (p.clips) {
    const low = W(bodies).trimByPlane([0, 0, -1], -CLIP.tall - 2);
    const lowBody = needLowClip ? body.trimByPlane([0, 0, -1], -CLIP.tall - 1) : none;
    const lowPorts = soft && ports.length ? Manifold.union(ports.map(W)).trimByPlane([0, 0, -1], -CLIP.tall - 1) : none;
    const taken = CrossSection.union([...(low.isEmpty() ? [] : [low.project()]), ...(lowBody.isEmpty() ? [] : [lowBody.project()]), ...(lowPorts.isEmpty() ? [] : [lowPorts.project()]), ...grownW.map(g => g.project()), ...stands.map(g => g.project()), ...screws.map(f => f.room.project())]);
    const stood = clipSpots(safeCavAll, taken, p.clips).map(at => clip(m, at));
    if (stood.length) bottom = bottom.add(Manifold.union(stood));
  }
  // the hinged tenting base: its knuckles join the bottom plate and its grooves are cut in it; base, stand and pins are their own prints
  const tents = p.tentSteps < 2 ? [p.tentHi] : Array.from({ length: p.tentSteps }, (_, i) => Math.round(Math.min(p.tentLo, p.tentHi) + i * Math.abs(p.tentHi - p.tentLo) / (p.tentSteps - 1)));
  if (p.hinge && one) warn.push('A one-piece board does not tent on a hinge: the hinged base is for split halves.');
  const hinged = p.hinge && !one ? hinge(m, foot, p.floor, tents, !!soft) : undefined;
  if (hinged) { bottom = bottom.add(hinged.plate).subtract(soft && screws.length ? Manifold.union([hinged.cuts, ...screws.map(f => f.hole)]) : hinged.cuts); warn.push(...hinged.warn); }
  if (soft) { const bl = bottom.decompose().sort((a, b) => b.volume() - a.volume()); if (bl.length > 1 && bl.slice(1).every(l => Math.abs(l.volume()) < 1e-2)) bottom = bl[0]; }
  const bb = body.boundingBox();
  if (!soft) for (const q of parts) if (threaded(q)) {
    const past = W(jackPocket(q, true).transform(q.matrix as never));
    if (body.intersect(past).volume() > 0.01 || bottom.intersect(past).volume() > 0.01) { const pk = W(jackPocket(q).transform(q.matrix as never)); body = body.subtract(pk).decompose().sort((a, b) => b.volume() - a.volume())[0]; bottom = bottom.subtract(pk); }
  }
  // (no simplify() here: on this mesh manifold 3.5.5's simplify moved faces and lost 270 mm3 of a Microdox case)
  if (capCheck.length) {
    const capTravel = W(Manifold.union(keys.map(k => box(k, cap(k, 1), 0.01, 40))));
    for (const i of capCheck) if (W(hulls[i]).intersect(capTravel).volume() > 1) warn.push(`${label(parts[i].name)} sits under the keycaps: move it clear of the keys.`);
  }
  const bodyMesh = mesh(body), bottomMesh = mesh(bottom);
  // buried-part warning (keyboards only, wall ports only): built bore through the outer wall > DEEP mm (after body/bottom are meshed so lazy CSG order never shifts)
  const wallCheck = parts.filter(q => WALL_PORTS.includes(q.port ?? 0)), wallBores: Record<number, number> = {};
  if (wallCheck.length) {
    const outer = soft ? [nutClip ?? softOuterRef!] : [plainUnder!, underTop, ...covers.map(c => c.shell)];
    for (const q of wallCheck) {
      const { b, onX, s: sgn } = facing(q), a = onX ? 0 : 1, c = 1 - a, end = sgn > 0 ? b.max[a] : b.min[a];
      let cLo = Infinity, cHi = -Infinity, zLo = Infinity, zHi = -Infinity;
      if (q.port === -2 || q.port === -3) {
        for (let k = 0; k + 2 < q.points.length; k += 3) if (Math.abs(q.points[k + a] - end) <= 0.5) {
          const cv = q.points[k + c], zv = q.points[k + 2];
          if (cv < cLo) cLo = cv; if (cv > cHi) cHi = cv;
          if (zv < zLo) zLo = zv; if (zv > zHi) zHi = zv;
        }
      }
      const mc = Number.isFinite(cLo) ? (cLo + cHi) / 2 : (b.min[c] + b.max[c]) / 2, mz = Number.isFinite(zLo) ? (zLo + zHi) / 2 : (b.min[2] + b.max[2]) / 2;
      const T = mul(plate, q.matrix), M = pt(T, onX ? end : mc, onX ? mc : end, mz), o = onX ? 0 : 4;
      const ux = sgn * T[o], uy = sgn * T[o + 1], uz = sgn * T[o + 2], ul = Math.hypot(ux, uy, uz) || 1;
      const U: V3 = [ux / ul, uy / ul, uz / ul], p0: V3 = [M[0] - BIG * U[0], M[1] - BIG * U[1], M[2] - BIG * U[2]], p1: V3 = [M[0] + BIG * U[0], M[1] + BIG * U[1], M[2] + BIG * U[2]];
      const ivs: [number, number][] = [];
      for (const s of outer) {
        const hits = s.rayCast(p0, p1);
        for (let k = 0; k + 1 < hits.length; k += 2) ivs.push([(hits[k].distance * 2 - 1) * BIG, (hits[k + 1].distance * 2 - 1) * BIG]);
      }
      if (!ivs.length) continue;
      ivs.sort((u, v) => u[0] - v[0]);
      const merged: [number, number][] = [ivs[0]];
      for (let i = 1; i < ivs.length; i++) {
        const prev = merged[merged.length - 1], cur = ivs[i];
        if (cur[0] <= prev[1] + 1e-4) prev[1] = Math.max(prev[1], cur[1]); else merged.push(cur);
      }
      const chosen = merged.find(iv => iv[0] <= 0.05 && iv[1] >= -0.05) ?? merged.filter(iv => iv[1] <= 0.05).at(-1) ?? merged[0];
      const bore = +chosen[1].toFixed(3);
      wallBores[q.id] = bore;
      if (bore > DEEP) warn.push(buriedWarn(q.name, bore));
    }
  }
  return { lost: fixings.filter(f => !screws.includes(f)).map(f => f.at), body: bodyMesh, bottom: bottomMesh, plate, need: needLift, ...(needBy ? { needBy } : {}), keys, ...(keys.length < all.length ? { all } : {}), warn, ...(pcb && { pcb: mesh(W(pcb)), board: W(pcb) }), reach: Math.min(...screws.map(f => f.reach)),
    ...(hinged && { tentBase: mesh(hinged.base), stand: mesh(hinged.stand), flap: mesh(hinged.flap), hinge: { axis: hinged.axis, pivot: hinged.pivot, poses: hinged.poses } }), hinged, screws: screws.map(f => f.at), size: bb.max.map((v, i) => v - bb.min[i]), solid: body, base: bottom, wallBores, outline: outerW.toPolygons() as [number, number][][] };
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
