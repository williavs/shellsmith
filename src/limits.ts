// How far each layout slider can go before the keys stop working: a cap, at rest or pressed, runs into another, or the room the case
// clears over a cap (a column straight up its own axis, geom.ts) cuts into another key's plate round its switch, which then has nothing to
// clip into. Leaning, turning or fanning thumb keys is how that happens. Each is a box in its key's frame, tested as true 3D boxes (a
// leaning cap's footprint is not its square). Pure, like geom.ts.
import type { ManifoldToplevel } from 'manifold-3d';
import { KNOB, SLIDERS, SWITCHES, layout, settle, type Key, type Params } from './geom.ts';

/** The sliders a layout check stops: what moves keys against each other. Tent and tilt turn the whole board, so they cannot. */
export const LIMITED = ['index', 'middle', 'ring', 'pinky', 'pitch', 'splay', 'bowl', 'dish', 'thumbX', 'thumbY', 'thumbRot', 'thumbFan', 'thumbDrop', 'thumbTilt', 'thumbRoll'] as const;
export type Limit = { lo: number; hi: number; low?: string; high?: string };

type Box = { c: number[]; u: number[][]; e: number[] };
/** A box `w` x `h` from z lo to hi in a key's frame */
const boxIn = (m: number[], w: number, h: number, lo: number, hi: number): Box => {
  const z = (lo + hi) / 2;
  return { c: [0, 1, 2].map(a => m[8 + a] * z + m[12 + a]), u: [0, 4, 8].map(o => [m[o], m[o + 1], m[o + 2]]), e: [w / 2, h / 2, (hi - lo) / 2] };
};
const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const crossOf = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
/** Do two boxes overlap by more than `by` (mm)? The separating axis test: their 3 + 3 faces and 9 edge pairs. */
export function overlap(a: Box, b: Box, by = 0.1) {
  const d = [0, 1, 2].map(i => b.c[i] - a.c[i]);
  const axes = [...a.u, ...b.u, ...a.u.flatMap(x => b.u.map(y => crossOf(x, y)))];
  for (const n of axes) {
    const len = Math.hypot(n[0], n[1], n[2]);
    if (len < 1e-6) continue;                                             // parallel edges: a face axis covers it
    const r = (s: Box) => s.u.reduce((t, x, i) => t + s.e[i] * Math.abs(dot(x, n)), 0) / len;
    if (Math.abs(dot(d, n)) / len > r(a) + r(b) - by) return false;
  }
  return true;
}

const who = (k: Key) => k.thumb ? 'a thumb key' : 'a finger key';
/** What stops these keys working, or nothing */
export function broken(keys: Key[], p: Params): string | undefined {
  const sw = SWITCHES[p.sw], size = (k: Key, one: number) => [((k.w ?? 1) - 1) * p.pitch + one, ((k.h ?? 1) - 1) * p.pitch + one];
  const cap = (k: Key, grow: number) => k.knob ? [KNOB + grow, KNOB + grow] : size(k, 0).map((v, i) => v + sw.keycap[i] + grow);
  const caps = keys.map(k => boxIn(k.m, ...cap(k, 0) as [number, number], sw.top - sw.cap - sw.travel, sw.top));   // at rest and pressed
  const room = keys.map(k => boxIn(k.m, ...cap(k, 1) as [number, number], 0.01, 40));                           // what the case clears over it (geom.ts)
  const ring = keys.map(k => boxIn(k.m, ...size(k, sw.hole + 2) as [number, number], -p.plate, 0));              // the plate its switch clips into
  for (let i = 0; i < keys.length; i++) for (let j = 0; j < keys.length; j++) {
    if (i === j) continue;
    if (j > i && overlap(caps[i], caps[j])) return `${who(keys[i])}'s cap would hit ${who(keys[j])}'s`;
    if (overlap(room[i], ring[j])) return `${who(keys[i])}'s cap would cut away the plate ${who(keys[j])}'s switch clips into`;
  }
}

/** Each limited slider's range from where it is now, a step at a time each way until the keys break, and why it stops. A slider already
 *  past breaking is not held: it is free to move back. `newer` says a newer design came in, so stop. */
export async function limits(m: ManifoldToplevel, given: Params, newer: () => boolean) {
  const out: Partial<Record<(typeof LIMITED)[number], Limit>> = {};
  for (const k of LIMITED) {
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
