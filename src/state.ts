// What the page knows: the shape (it lives in the URL, so a link is a design), the last build, and the parts placed in it.
import type * as THREE from 'three';
import { DEFAULTS, OPTIONAL, SLIDERS, SWITCHES, type Bit, type Key, type Mesh, type Params } from './geom.ts';
import type { Solid } from './kind.ts';
import { PRESETS } from './boards.ts';
import { LIDS, SHAPES } from './box.ts';
import { SCREWS } from './screws.ts';

/** tentBase / stand / flap: the hinged tenting base, its stand as printed (with the pins) and in place folded; hinge: its axis and pivot (x, z) and each step's [tent, stand swing] in degrees. */
type Half = { body: Mesh; bottom: Mesh; plate: number[]; need?: number; needBy?: string; warn: string[]; pcb?: Mesh; tentBase?: Mesh; stand?: Mesh; flap?: Mesh; hinge?: { axis: number[]; pivot: number[]; poses: number[][] } };
/** left: the left half when it is not simply the mirror (a part in one half only), still in the right hand's frame. */
/** lifts: in an enclosure, where each hanging part went ([id, z]): up against the ceiling (mount.ts). */
/** screws: where they went; reach: how long a screw fits there (screws.ts buy). */
export type Built = Half & { n: number; error?: string; keys: Key[]; all?: Key[]; size: number[]; ms: number; smooth?: boolean; left?: Half; caps?: Mesh; lifts?: number[][]; screws: number[][]; reach?: number; standoffs?: { size: 'm2' | 'm25' | 'm3'; reach: number }[] };
export type Placed = { id: number; name: string; mesh: THREE.Mesh; full: THREE.BufferGeometry; solids?: Solid[]; headers: boolean; points: Float32Array; glass?: Float32Array; holes?: Float32Array; bits?: Bit[]; under?: number; low?: Float32Array; li: HTMLElement; port: number; loose: boolean; side: number; mount?: number[]; stem?: number; top?: number; src?: string; drop: () => void };
/** port / loose / side: see Part. top: where its upper face sits. src: its name on the shelf, so the link can bring it back. at: a saved position + quaternion. to: a seat to take, [x, y, quarter turns]. behind: in the row behind the keys, this far across them (0 to 1). stem: it stands up through the top (a knob, a stick): the height its stem starts at, in its own frame. */
export type Spot = { port?: number; loose?: boolean; side?: number; top?: number; src?: string; at?: number[]; to?: number[]; stem?: number; behind?: number; headers?: boolean; off?: number; mount?: number[] };

export const $ = <T extends HTMLElement>(s: string) => document.querySelector<T>(s)!;

// the link is someone else's text: only known keys, in range, get in
const link: Record<string, unknown> = (() => { try { const o = JSON.parse(decodeURIComponent(location.hash.slice(1))); return o && typeof o === 'object' ? o : {}; } catch { return {}; } })();
/** The shape a link describes: only known keys, in range. */
export function fromLink(o: Record<string, unknown> = link): Params {
  const p = { ...DEFAULTS };
  const off = new Set(Object.values(OPTIONAL).map(([k]) => k));         // a feature that is off is 0, whatever its slider's range
  for (const s of SLIDERS) if (typeof s !== 'string' && Number.isFinite(Number(o[s[0]]))) p[s[0]] = off.has(s[0]) && Number(o[s[0]]) === 0 ? 0 : Math.min(s[3], Math.max(s[2], Number(o[s[0]])));
  for (const k of ['cols', 'rows', 'inner', 'thumbs', 'thumbRows', 'addThumbs'] as const) p[k] = Math.round(p[k]);
  p.inner = Math.min(p.inner, p.rows);
  if (typeof o.sw === 'string' && Object.hasOwn(SWITCHES, o.sw)) p.sw = o.sw as Params['sw'];
  if (typeof o.screw === 'string' && Object.hasOwn(SCREWS, o.screw)) p.screw = o.screw as Params['screw'];
  if (o.wired === 'pcb') p.wired = 'pcb';
  if (o.mode === 'box') p.mode = 'box';
  if (typeof o.shape === 'string' && Object.hasOwn(SHAPES, o.shape)) p.shape = o.shape as Params['shape'];
  if (typeof o.lid === 'string' && Object.hasOwn(LIDS, o.lid)) p.lid = o.lid as Params['lid'];
  if (typeof o.preset === 'string' && Object.hasOwn(PRESETS, o.preset)) p.preset = o.preset;
  if (typeof o.from === 'string' && Object.hasOwn(PRESETS, o.from)) p.from = o.from;
  // keys moved by hand: [key, across, up, turn], kept within a key's reach of where the layout put them
  if (Array.isArray(o.edits)) p.edits = o.edits.filter((e): e is number[] => Array.isArray(e) && e.length === 4 && e.every(Number.isFinite) && Number.isInteger(e[0]) && e[0] >= 0 && e[0] < 200).slice(0, 200)
    .map(([i, dx, dy, dr]) => [i, Math.max(-40, Math.min(40, dx)), Math.max(-40, Math.min(40, dy)), Math.max(-90, Math.min(90, dr))]);
  if (Array.isArray(o.gone)) p.gone = [...new Set(o.gone.filter((i): i is number => Number.isInteger(i) && i >= 0 && i < 200))].slice(0, 200);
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
/** Parts saved in the link: [shelf name, opening, x, y, z, quaternion, which half, headers on (1), the openings turned off (a mask, bit i: its i-th)]. */
export const saved = ((Array.isArray(link.parts) ? link.parts : []) as unknown[])
  .filter((a): a is [string, ...number[]] => Array.isArray(a) && [9, 10, 12].includes(a.length) && typeof a[0] === 'string' && a.slice(1).every(Number.isFinite) && a.slice(2, 5).every(v => Math.abs(v as number) <= 1000)).slice(0, 20);   // a part a metre off is a crafted link, not a case
/** The link's parts still loading: until they are in, the link and undo keep the link as it was opened, not one without them */
export const waiting = new Set<unknown>();
export let ready = () => {};
export const first = new Promise<void>(r => { ready = r; });      // the first case is built: a new part needs it to find its spot
