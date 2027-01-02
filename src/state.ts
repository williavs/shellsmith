// What the page knows: the shape (it lives in the URL, so a link is a design), the last build, and the parts placed in it.
import type * as THREE from 'three';
import { DEFAULTS, OPTIONAL, SLIDERS, SWITCHES, layout, screwsFor, settle, type Bit, type Key, type Mesh, type Params } from './geom.ts';
import type { ManifoldToplevel } from 'manifold-3d';
import type { Solid } from './kind.ts';
import { PRESETS } from './boards.ts';
import { LIDS, SHAPES } from './box.ts';
import { SCREWS } from './screws.ts';

/** tentBase / stand / flap: the hinged tenting base, its stand as printed (with the pins) and in place folded; hinge: its axis and pivot (x, z) and each step's [tent, stand swing] in degrees. */
type Half = { keys: Key[]; all?: Key[]; size: number[]; screws: number[][]; reach?: number; body: Mesh; bottom: Mesh; plate: number[]; need?: number; needBy?: string; warn: string[]; pcb?: Mesh; tentBase?: Mesh; stand?: Mesh; flap?: Mesh; hinge?: { axis: number[]; pivot: number[]; poses: number[][] }; outline?: [number, number][][]; wallBores?: Record<number, number> };
/** left: the left half when it is not simply the mirror (a part in one half only, keys removed from one half only), still in the right hand's frame. */
/** lifts: in an enclosure, where each hanging part went ([id, z]): up against the ceiling (mount.ts). */
/** screws: where they went; reach: how long a screw fits there (screws.ts buy). */
export type Built = Half & { n: number; error?: string; ms: number; smooth?: boolean; left?: Half; caps?: Mesh; lifts?: number[][]; moves?: [number, number, number, number, number, number, number, number][]; settled?: boolean; cancelled?: boolean; standoffs?: { size: 'm2' | 'm25' | 'm3'; reach: number }[] };
export type Placed = { id: number; name: string; mesh: THREE.Mesh; full: THREE.BufferGeometry; solids?: Solid[]; headers: boolean; points: Float32Array; glass?: Float32Array; holes?: Float32Array; bits?: Bit[]; portBits?: Bit[]; under?: number; low?: Float32Array; li: HTMLElement; port: number; loose: boolean; side: number; mount?: number[]; stem?: number; top?: number; bare?: boolean; snug?: boolean; own?: boolean; keepBits?: boolean; auto?: boolean; seated?: boolean; src?: string; drop: () => void };
/** port / loose / side: see Part. top: where its upper face sits. src: its name on the shelf, so the link can bring it back. at: a saved position + quaternion. to: a seat to take, [x, y, quarter turns]. behind: in the row behind the keys, this far across them (0 to 1). stem: it stands up through the top (a knob, a stick): the height its stem starts at, in its own frame. bare: no board-edge socket fallback. snug: nothing plugs into this from outside: no grip pocket, the hole is the nose plus CLEAR. */
export type Spot = { port?: number; loose?: boolean; side?: number; top?: number; src?: string; at?: number[]; to?: number[]; stem?: number; behind?: number; headers?: boolean; off?: number | string; mount?: number[]; bare?: boolean; snug?: boolean; own?: boolean; keepBits?: boolean; auto?: boolean; seated?: boolean };
export const UNDO_AUTO_KEY = 'shellsmith:undo-auto';

export const $ = <T extends HTMLElement>(s: string) => document.querySelector<T>(s)!;

/** The shape plus goneL: the left half's removed keys, only while they differ from the right's (gone); none, the left is the mirror. */
export type Design = Params & { goneL?: number[] };
/** goneL as kept: none when it removes the same keys as gone, so a link where both halves match is the link it always was. */
export const leftGone = (gone: number[], goneL?: number[]) => goneL && (goneL.length !== gone.length || goneL.some(i => !gone.includes(i))) ? goneL : undefined;
/** The left half's shape when it has keys of its own (the worker builds it apart): none where there is one half (an enclosure, a one-piece
 *  board), or where goneL lays out the same keys as the right (on its own PCB the board puts every key; ids past the layout; a refused removal). */
export function leftShape(m: ManifoldToplevel | undefined, p: Design, keys: Key[]): Design | undefined {
  if (!p.goneL || p.mode === 'box' || PRESETS[p.preset]?.one) return;
  const q: Design = { ...p, gone: p.goneL }, ids = layout(m, settle(q)).map(k => k.id);
  return ids.length !== keys.length || ids.some((id, i) => id !== keys[i].id) ? q : undefined;
}
/** The left half was built with other keys than the right: each half shows, counts and wires its own. */
export const ownKeys = (r: Built) => !!r.left && (r.left.keys.length !== r.keys.length || r.left.keys.some((k, i) => k.id !== r.keys[i].id));
/** What a new set of keys starts from: keys moved or removed by hand belong to the old keys (preset, counts, reset). */
export const UNKEYED = { edits: [] as number[][], gone: [] as number[], goneL: undefined };
// what the real board's body does that its flat key map does not say: the sculpted ones get their wells back. ponytail: eyeballed from the Dactyl numbers, not measured off the boards
const WELL = { bowl: 15, dish: 5 };
export const BODY: Record<string, Partial<Params>> = { 'bastardkb/charybdis/3x5/elitec': { ...WELL, tent: 15 }, 'kinesis/kint41': WELL, 'zmk/glove80': WELL, 'willyv3/typedeck': { rest: 60, hinge: 1, floor: 3 }, dz60: { sw: 'mx' }, 'shellsmith/deck': { sw: 'mx' } };   // typedeck as printed: a wrist rest, tented on its hinge
/** What a board preset starts from: flat on the desk unless its body says otherwise, its thumb cluster where the board has it. Shared by choose() and fromLink(). */
export const presetBase = (preset: string): Partial<Design> => ({
  bowl: 0, dish: 0, tent: 0, tilt: 0, thumb: [], thumbX: 0, thumbY: 0, thumbRot: 0,
  thumbFan: DEFAULTS.thumbFan, thumbDrop: 0, thumbTilt: 0, thumbRoll: 0, thumbRows: DEFAULTS.thumbRows,
  addThumbs: 0, inner: 0, ...BODY[preset],
});
// the link is someone else's text: only known keys, in range, get in
const link: Record<string, unknown> = (() => { try { const o = JSON.parse(decodeURIComponent(location.hash.slice(1))); return o && typeof o === 'object' ? o : {}; } catch { return {}; } })();
/** Does a link name a board preset without carrying any style or shape setting (`soft`, `finish`, `tent`, `bowl`, `dish`)? Only such bare board links take the page's style default; older saved links without `soft`/`finish` carry `tent`/`bowl`/`dish` and stay locked plain. */
export const isBareBoardLink = (o: Record<string, unknown>) =>
  typeof o.preset === 'string' && Object.hasOwn(PRESETS, o.preset)
  && !('soft' in o || 'finish' in o || 'tent' in o || 'bowl' in o || 'dish' in o);
export const bareBoardLink = isBareBoardLink(link);
/** The shape a link describes: only known keys, in range. */
export function fromLink(o: Record<string, unknown> = link): Design {
  const preset = typeof o.preset === 'string' && Object.hasOwn(PRESETS, o.preset) ? o.preset : '';
  const p: Design = preset ? { ...DEFAULTS, ...presetBase(preset), preset } : { ...DEFAULTS };
  if (o.mode === 'box') { p.mode = 'box'; p.screws = screwsFor('box'); }
  const off = new Set(Object.values(OPTIONAL).map(([k]) => k));         // a feature that is off is 0, whatever its slider's range
  for (const s of SLIDERS) if (typeof s !== 'string' && Number.isFinite(Number(o[s[0]]))) p[s[0]] = off.has(s[0]) && Number(o[s[0]]) === 0 ? 0 : Math.min(s[3], Math.max(s[2], Number(o[s[0]])));
  for (const k of ['cols', 'rows', 'inner', 'thumbs', 'thumbRows', 'addThumbs'] as const) p[k] = Math.round(p[k]);
  p.inner = Math.min(p.inner, p.rows);
  if (typeof o.sw === 'string' && Object.hasOwn(SWITCHES, o.sw)) p.sw = o.sw as Params['sw'];
  if (typeof o.screw === 'string' && Object.hasOwn(SCREWS, o.screw)) p.screw = o.screw as Params['screw'];
  if (o.wired === 'pcb') p.wired = 'pcb';
  if (typeof o.shape === 'string' && Object.hasOwn(SHAPES, o.shape)) p.shape = o.shape as Params['shape'];
  if (typeof o.lid === 'string' && Object.hasOwn(LIDS, o.lid)) p.lid = o.lid as Params['lid'];
  if (typeof o.from === 'string' && Object.hasOwn(PRESETS, o.from)) p.from = o.from;
  // keys moved by hand: [key, across, up, turn], kept within a key's reach of where the layout put them
  if (Array.isArray(o.edits)) p.edits = o.edits.filter((e): e is number[] => Array.isArray(e) && e.length === 4 && e.every(Number.isFinite) && Number.isInteger(e[0]) && e[0] >= 0 && e[0] < 200).slice(0, 200)
    .map(([i, dx, dy, dr]) => [i, Math.max(-40, Math.min(40, dx)), Math.max(-40, Math.min(40, dy)), Math.max(-90, Math.min(90, dr))]);
  const id = (i: unknown): i is number => Number.isInteger(i) && (i as number) >= 0 && (i as number) < 200, ids = (a: unknown[]) => [...new Set(a.filter(id))].slice(0, 200);
  if (Array.isArray(o.gone)) p.gone = ids(o.gone);
  if (Array.isArray(o.goneL) && o.goneL.length <= 200 && o.goneL.every(id) && p.mode !== 'box' && !PRESETS[p.preset]?.one) { const gl = leftGone(p.gone, ids(o.goneL)); if (gl) p.goneL = gl; }   // a list with anything else in it is not the left half's, nor is one where there is one half: the left is the right's
  if (!p.preset && Array.isArray(o.thumb) && o.thumb.length === 3 && o.thumb.every(Number.isFinite) && o.thumb[0] >= -110 && o.thumb[0] <= 30 && o.thumb[1] >= -110 && o.thumb[1] <= 20 && o.thumb[2] >= -40 && o.thumb[2] <= 110) p.thumb = [...o.thumb];
  if ((typeof o.lift === 'number' || typeof o.lift === 'string') && Number.isFinite(Number(o.lift)) && Number(o.lift) > 0) p.lift = Math.min(300, Number(o.lift));   // match SLIDERS' string acceptance, refuse booleans/objects
  if ((typeof o.soft === 'number' || typeof o.soft === 'string') && String(o.soft).trim() !== '' && Number.isFinite(Number(o.soft))) {
    const v = Number(o.soft);
    p.soft = v <= 0 ? 0 : Math.min(12, Math.max(2, Math.round(v)));
  }
  if (p.soft > 0 && ['organic', 'classic', 'poly'].includes(o.finish as string)) p.finish = o.finish as Params['finish'];
  return p;
}
/** p: the shape. last: the newest build. picked: the part in hand. reframe: aim the camera at the next build (first load, new layout). */
export const S = { p: fromLink(), last: undefined as Built | undefined, picked: undefined as Placed | undefined, reframe: true };
export const parts: Placed[] = [];
/** The board on the page is one piece (a Planck), not two halves: one case, one controller, nothing mirrored. */
export const whole = () => S.p.mode === 'box' || !!PRESETS[S.p.preset]?.one;
/** Encode turned-off bit indices: a plain positive integer under 2^31 (keeping <=31-bit links byte-identical), or a hex BigInt above that so 32+ LEDs/buttons never wrap mod 32. */
export function encodeOff(bits?: { on?: boolean; idx?: number }[]): number | string {
  const mask = (bits ?? []).reduce((m, b, i) => b.on !== false ? m : m | (1n << BigInt(b.idx ?? i)), 0n);
  return mask === 0n ? 0 : mask < (1n << 31n) ? Number(mask) : mask.toString(16);
}
export function isBitOff(off: number | string | undefined, i: number): boolean {
  if (!off || i < 0) return false;
  if (typeof off === 'number') return Number.isFinite(off) && off > 0 && i < 31 ? Boolean((Math.trunc(off) >>> i) & 1) : false;
  return /^[0-9a-f]{1,128}$/i.test(off) ? Boolean((BigInt('0x' + off) >> BigInt(i)) & 1n) : false;
}
export type SavedRow = [string, number, number, number, number, number, number, number, number, ...(number | string)[]];
const validOff = (v: unknown): v is number | string => typeof v === 'number' ? Number.isFinite(v) : typeof v === 'string' && /^[0-9a-f]{1,128}$/i.test(v);
export function parseSaved(raw: unknown): SavedRow[] {
  return ((Array.isArray(raw) ? raw : []) as unknown[])
    .filter((a): a is SavedRow => Array.isArray(a) && [9, 10, 12].includes(a.length) && typeof a[0] === 'string'
      && a.slice(1, 11).every(Number.isFinite) && (a.length < 12 || validOff(a[11])) && a.slice(2, 5).every(v => Math.abs(v as number) <= 1000))
    .slice(0, 20);   // a part a metre off is a crafted link, not a case
}
/** Parts saved in the link: [shelf name, opening, x, y, z, quaternion, which half, headers on (1), the openings turned off (number under 2^31 or hex string)]. */
export const saved = parseSaved(link.parts);
/** The link's parts still loading: until they are in, the link and undo keep the link as it was opened, not one without them */
export const waiting = new Set<unknown>();
export let ready = () => {};
export const first = new Promise<void>(r => { ready = r; });      // the first case is built: a new part needs it to find its spot
