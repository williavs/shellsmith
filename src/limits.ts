// How far each layout slider can go before the keys stop working: a cap, at rest or pressed, runs into another, or the room the case
// clears over a cap (a column straight up its own axis, geom.ts) cuts into another key's plate round its switch, which then has nothing to
// clip into. Leaning, turning or fanning thumb keys is how that happens. Each is a box in its key's frame, tested as true 3D boxes (a
// leaning cap's footprint is not its square). Pure, like geom.ts.
import type { ManifoldToplevel } from 'manifold-3d';
import { PRESETS } from './boards.ts';
import { HAND, PCB_FIXED, SLIDERS, THUMB_ARC, THUMB_CTRL, broken, canAddThumbs, hasThumbs, layout, onPcb, settle, tipped, type Params } from './geom.ts';

/** Sliders and counts the layout check stops: what moves keys against each other, adds keys, or tips a key past upright. */
export const LIMITED = ['tent', 'tilt', 'cols', 'rows', 'inner', 'thumbs', 'addThumbs', 'thumbRows', 'index', 'middle', 'ring', 'pinky', 'pitch', 'splay', 'bowl', 'dish', 'thumbX', 'thumbY', 'thumbRot', 'thumbFan', 'thumbDrop', 'thumbTilt', 'thumbRoll'] as const;
export type Limit = { lo: number; hi: number; low?: string; high?: string };
const COUNTS = new Set<string>(['cols', 'rows', 'inner', 'thumbs', 'addThumbs', 'thumbRows']);

/** Each limited slider or count's range from where it is now, a step at a time each way until the keys break, and why it stops. A control already
 *  past breaking is not held: it is free to move back. `newer` says a newer design came in, so stop. */
export async function limits(m: ManifoldToplevel, given: Params, newer: () => boolean) {
  const out: Partial<Record<(typeof LIMITED)[number], Limit>> = {};
  const add = canAddThumbs(given), thumbs = hasThumbs(given), pcb = onPcb(given), hinged = !!given.hinge && !PRESETS[given.preset]?.one;
  const baseP = settle(given), baseKeys = layout(m, baseP);          // tent and tilt only turn the plate, so they reuse this layout
  if (broken(baseKeys, baseP)) return out;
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
      const p = settle({ ...given, ...(COUNTS.has(k) && v !== at ? { edits: [], gone: [] } : {}), [k]: v });
      return turnOnly ? tipped(baseKeys, p) : broken(layout(m, p), p);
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
