// How far each layout slider can go before the keys stop working: a cap, at rest or pressed, runs into another, or the room the case
// clears over a cap (a column straight up its own axis, geom.ts) cuts into another key's plate round its switch, which then has nothing to
// clip into. Leaning, turning or fanning thumb keys is how that happens. Each is a box in its key's frame, tested as true 3D boxes (a
// leaning cap's footprint is not its square). Pure, like geom.ts.
import type { ManifoldToplevel } from 'manifold-3d';
import { HAND, SLIDERS, THUMB_ARC, broken, canAddThumbs, layout, settle, type Params } from './geom.ts';

/** The sliders a layout check stops: what moves keys against each other. Tent and tilt turn the whole board, so they cannot. */
export const LIMITED = ['index', 'middle', 'ring', 'pinky', 'pitch', 'splay', 'bowl', 'dish', 'thumbX', 'thumbY', 'thumbRot', 'thumbFan', 'thumbDrop', 'thumbTilt', 'thumbRoll'] as const;
export type Limit = { lo: number; hi: number; low?: string; high?: string };

/** Each limited slider's range from where it is now, a step at a time each way until the keys break, and why it stops. A slider already
 *  past breaking is not held: it is free to move back. `newer` says a newer design came in, so stop. */
export async function limits(m: ManifoldToplevel, given: Params, newer: () => boolean) {
  const out: Partial<Record<(typeof LIMITED)[number], Limit>> = {};
  const add = canAddThumbs(given);
  for (const k of LIMITED) {
    if (given.preset && HAND.includes(k) && !(add && THUMB_ARC.includes(k))) continue;
    const [, , min, max, step] = SLIDERS.find(s => Array.isArray(s) && s[0] === k) as [string, string, number, number, number];
    const at = given[k] as number, why = (v: number) => { const p = settle({ ...given, [k]: v }); return broken(layout(m, p), p); };
    if (why(at)) continue;
    const lim: Limit = { lo: min, hi: max };
    const walk = (d: number) => { for (let i = 1, v = at + d * step; v >= min - 1e-9 && v <= max + 1e-9; v = +(at + d * ++i * step).toFixed(4)) { const w = why(v); if (w) return [+(v - d * step).toFixed(4), w] as const; } };
    const up = walk(1), down = walk(-1);
    if (up) [lim.hi, lim.high] = up;
    if (down) [lim.lo, lim.low] = down;
    out[k] = lim;
    await new Promise(r => setTimeout(r));                               // let a newer design in
    if (newer()) return;
  }
  return out;
}
