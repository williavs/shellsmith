// How far each layout slider can go before the keys stop working: a cap, at rest or pressed, runs into another, or the room the case
// clears over a cap (a column straight up its own axis, geom.ts) cuts into another key's plate round its switch, which then has nothing to
// clip into. Leaning, turning or fanning thumb keys is how that happens. Each is a box in its key's frame, tested as true 3D boxes (a
// leaning cap's footprint is not its square). Pure, like geom.ts.
import type { ManifoldToplevel } from 'manifold-3d';
import { PRESETS } from './boards.ts';
import { DEFAULTS, HAND, PCB_FIXED, SLIDERS, THUMB_ARC, THUMB_CTRL, broken, canAddThumbs, hasThumbs, layout, nearest, onPcb, settle, tipped, type Key, type Params } from './geom.ts';
import type { Design } from './state.ts';

/** Sliders and counts the layout check stops: what moves keys against each other, adds keys, or tips a key past upright. */
export const LIMITED = ['tent', 'tilt', 'cols', 'rows', 'inner', 'thumbs', 'addThumbs', 'thumbRows', 'index', 'middle', 'ring', 'pinky', 'pitch', 'splay', 'bowl', 'dish', 'thumbX', 'thumbY', 'thumbRot', 'thumbFan', 'thumbDrop', 'thumbTilt', 'thumbRoll'] as const;
export type Limit = { lo: number; hi: number; low?: string; high?: string };
const LIMITED_SET = new Set<string>(LIMITED);
const COUNTS = new Set<string>(['cols', 'rows', 'inner', 'thumbs', 'addThumbs', 'thumbRows']);
type SliderDef = Exclude<(typeof SLIDERS)[number], string>;
const SLIDER_INFO = new Map<string, SliderDef>(SLIDERS.filter((s): s is SliderDef => Array.isArray(s)).map(s => [s[0], s]));

/** Will changing `k` unlock a split preset into a fitted layout? */
export const willUnlock = (p: Params, k: keyof Params) => !!p.preset && !PRESETS[p.preset]?.one && HAND.includes(k) && !(canAddThumbs(p) && THUMB_ARC.includes(k));
/** The fitted layout a split preset unlocks to when a hand/key control is touched. */
export function unlocked(p: Design): Design {
  const { thumb, thumbX, thumbY, thumbRot } = DEFAULTS;
  const keep = canAddThumbs(p) && p.addThumbs > 0, near = nearest(p);
  const next: Design = { ...p, ...near, preset: '', from: p.preset, edits: [], gone: [], splay: 0, addThumbs: 0, inner: 0, ...(keep ? {} : { thumb, thumbX, thumbY, thumbRot }) };
  delete next.goneL;
  for (const k of Object.keys(near) as (keyof Params)[]) {
    const s = SLIDER_INFO.get(k);
    if (!s) continue;
    const val = next[k] as number;
    (next[k] as number) = Math.min(s[3], Math.max(s[2], COUNTS.has(k) ? Math.round(val) : val));
  }
  return next;
}
/** Direct check for any limited control when the background limits worker is not fresh: if the design is not already broken and moving `k`
 *  toward `v` breaks it, stop at the last working step between `given[k]` and `v` with the same reason text. Already broken moves freely. */
export function stopAt(given: Design, k: keyof Params, v: number): [number, string?] {
  const cur = given[k] as number;
  if (v === cur || given.mode === 'box' || !LIMITED_SET.has(k)) return [v];
  const info = SLIDER_INFO.get(k);
  if (!info) return [v];
  const step = info[4], unlock = willUnlock(given, k), turnOnly = !unlock && (k === 'tent' || k === 'tilt');
  const hasL = !!given.goneL && !PRESETS[given.preset]?.one && !onPcb(given);
  const baseP = settle(given), basePL = hasL ? settle({ ...given, gone: given.goneL! }) : undefined;
  let baseKeys: Key[] | undefined, baseKeysL: Key[] | undefined;
  const getBaseKeys = () => (baseKeys ??= layout(undefined, baseP)), getBaseKeysL = () => (baseKeysL ??= layout(undefined, basePL!));
  const curBroken = () => broken(getBaseKeys(), baseP) || (basePL ? broken(getBaseKeysL(), basePL) : undefined);
  const clearKeys = unlock || COUNTS.has(k);
  const nextBase: Design = unlock ? unlocked(given) : COUNTS.has(k) ? (() => { const q: Design = { ...given, edits: [], gone: [] }; delete q.goneL; return q; })() : given;
  const why = (x: number) => {
    const p = settle({ ...nextBase, [k]: x });
    const wR = turnOnly ? tipped(getBaseKeys(), p) : broken(layout(undefined, p), p);
    if (wR || clearKeys || !basePL) return wR;
    const pL = settle({ ...nextBase, gone: given.goneL!, [k]: x });
    return turnOnly ? tipped(getBaseKeysL(), pL) : broken(layout(undefined, pL), pL);
  };
  const d = v > cur ? 1 : -1;
  const n = Math.max(1, Math.ceil(Math.abs(v - cur) / step - 1e-9));
  const at = (i: number) => i === 0 ? cur : i === n ? v : +(cur + d * i * step).toFixed(4);
  if (turnOnly || n <= 4) {
    for (let i = 1; i <= n; i++) {
      const w = why(at(i));
      if (w) return curBroken() ? [v] : [at(i - 1), w];
    }
    return [v];
  }
  const w1 = why(at(1));
  if (w1) return curBroken() ? [v] : [cur, w1];
  let w = why(v);
  if (!w) return [v];
  if (curBroken()) return [v];
  let lo = 1, hi = n;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    const wm = why(at(mid));
    if (wm) { hi = mid; w = wm; } else lo = mid;
  }
  return [at(lo), w];
}

/** Each limited slider or count's range from where it is now, a step at a time each way until the keys break, and why it stops. A control already
 *  past breaking is not held: it is free to move back. `newer` says a newer design came in, so stop. */
export async function limits(m: ManifoldToplevel, given: Design, newer: () => boolean) {
  const out: Partial<Record<(typeof LIMITED)[number], Limit>> = {};
  const add = canAddThumbs(given), thumbs = hasThumbs(given), pcb = onPcb(given), hinged = !!given.hinge && !PRESETS[given.preset]?.one;
  const hasL = !!given.goneL && !PRESETS[given.preset]?.one && !pcb;
  const baseP = settle(given), baseKeys = layout(m, baseP);          // tent and tilt only turn the plate, so they reuse this layout
  const basePL = hasL ? settle({ ...given, gone: given.goneL! }) : undefined, baseKeysL = basePL ? layout(m, basePL) : undefined;
  if (broken(baseKeys, baseP) || basePL && broken(baseKeysL!, basePL)) return out;
  let yielded = performance.now();
  for (const k of LIMITED) {
    if (k === 'addThumbs' && !add) continue;
    if (k === 'thumbs' && add) continue;
    if (k === 'tent' && hinged) continue;
    if (pcb && PCB_FIXED.includes(k)) continue;
    if (!thumbs && THUMB_CTRL.includes(k)) continue;
    if (given.preset && HAND.includes(k) && !(add && THUMB_ARC.includes(k))) continue;
    const [, , min, rawMax, step] = SLIDERS.find(s => Array.isArray(s) && s[0] === k) as [string, string, number, number, number];
    const max = k === 'inner' ? Math.min(rawMax, given.rows) : rawMax;
    const at = given[k] as number, turnOnly = k === 'tent' || k === 'tilt';
    const why = (v: number) => {
      const clear = COUNTS.has(k) && v !== at;
      const p = settle({ ...given, ...(clear ? { edits: [], gone: [] } : {}), [k]: v });
      const wR = turnOnly ? tipped(baseKeys, p) : broken(layout(m, p), p);
      if (wR || clear || !baseKeysL) return wR;
      const pL = settle({ ...given, gone: given.goneL!, [k]: v });
      return turnOnly ? tipped(baseKeysL, pL) : broken(layout(m, pL), pL);
    };
    const lim: Limit = { lo: min, hi: max };
    const walk = (d: number) => { for (let i = 1, v = at + d * step; v >= min - 1e-9 && v <= max + 1e-9; v = +(at + d * ++i * step).toFixed(4)) { const w = why(v); if (w) return [+(v - d * step).toFixed(4), w] as const; } };
    const up = walk(1), down = walk(-1);
    if (up) [lim.hi, lim.high] = up;
    if (down) [lim.lo, lim.low] = down;
    out[k] = lim;
    if (performance.now() - yielded > 12) {
      await new Promise(r => setTimeout(r));                               // let a newer design in
      if (newer()) return;
      yielded = performance.now();
    }
  }
  return out;
}
