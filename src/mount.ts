// How an enclosure holds its parts. A part that opens upward (a display's window, a grill, a hole, a knob) HANGS: its body's top goes up
// against the ceiling, in the shallow pocket the case is carved with round it; a rim on the ceiling round its footprint keeps it from
// sliding, and pillars up from the floor clamp it there once the lid is on. Everything else stands on the floor on its seat (seats.ts).
// The ceiling is set high enough for every hanging part to clear whatever stands under it. Each holder stands whole or not at all.
// Pure, like geom.ts.
import type { Manifold, ManifoldToplevel } from 'manifold-3d';
import type { Part } from './geom.ts';
import { fit } from './fit.ts';
import { CLEAR, faceUp, hullOf } from './openings.ts';

const RIM = { wide: 1.2, deep: 1.5 }, PILLAR = 1.6, GAP = 0.1, UNDER = 1;   // rim; pillar radius; air a holder leaves; air between a hanging part and what stands under it

/** The box of its points at or over z (its own frame): a button's body, without the legs under it */
export function bounds(p: Float32Array, z: number) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3) if (p[i + 2] >= z - 0.01) for (let a = 0; a < 3; a++) { min[a] = Math.min(min[a], p[i + a]); max[a] = Math.max(max[a], p[i + a]); }
  return { min, max };
}
/** Does it hang from the ceiling? Upright (turned about z only) and opening upward, or a knob. */
export const hangs = (q: Part) => q.matrix[10] > 0.999 && (faceUp(q.port) || q.stem !== undefined);
/** Its body's bottom and top in its own frame: a knob's stem is not body. */
const body = (m: ManifoldToplevel, q: Part) => { const b = hullOf(m, q).boundingBox(); return { lo: b.min[2], hi: q.stem ?? b.max[2] }; };
const footprint = (m: ManifoldToplevel, q: Part) => hullOf(m, q).transform(q.matrix as never).project();

/** The inside height: over every standing part by `headroom`, and tall enough for each hanging part above whatever stands under it. */
export function ceiling(m: ManifoldToplevel, parts: Part[], headroom: number) {
  const standing = parts.filter(q => !hangs(q)), top = (q: Part) => hullOf(m, q).transform(q.matrix as never).boundingBox().max[2];
  return Math.max(0, ...standing.map(q => top(q) + CLEAR + headroom), ...parts.filter(hangs).map(q => {
    const { lo, hi } = body(m, q), under = standing.filter(s => footprint(m, s).intersect(footprint(m, q)).area() > 0.5);
    return hi - lo + Math.max(PILLAR * 2, ...under.map(s => top(s) + UNDER));             // room for its pillars, or over what stands under it
  }));
}

/** The parts as they sit in a case `H` tall inside: each hanging one moved up so its body's top is in its pocket, GAP short of the roof. */
export const hang = (m: ManifoldToplevel, parts: Part[], H: number) =>
  parts.map(q => hangs(q) ? { ...q, matrix: q.matrix.map((v, i) => i === 14 ? H + CLEAR - GAP - body(m, q).hi : v) } : q);

/** The holders of the hanging parts: rims on the ceiling (none under a sliding lid: they would stop it) and pillars from the floor.
 *  room: where a holder may stand. off: what it must keep out of (the parts themselves, screw bosses, the lip). */
export function holders(m: ManifoldToplevel, parts: Part[], H: number, tol: number, rims: boolean, room: Manifold, off: Manifold) {
  const { Manifold: M, CrossSection: CS } = m, out: { rims: Manifold[]; pillars: Manifold[] } = { rims: [], pillars: [] };
  const whole = (s: Manifold) => { const kept = s.intersect(room).subtract(off); return kept.volume() > 0.97 * s.volume() ? [kept] : []; };
  for (const q of parts.filter(hangs)) {
    const hull = hullOf(m, q).transform(q.matrix as never), f = fit('snug', tol);
    // a button or knob is held by its body: a collar round it as deep as the body (to 3 mm), and one post up to its real underside in the
    // middle (between its legs), so a press cannot push it back in. Its body is what stands over that underside, not its legs
    const button = q.stem !== undefined && q.under !== undefined, b = button ? bounds(q.points, q.under!) : hullOf(m, q).boundingBox();
    const deep = button ? Math.min(3, q.stem! - q.under!) : RIM.deep;
    if (rims) {
      const foot = CS.square([b.max[0] - b.min[0] + 2 * (CLEAR + f), b.max[1] - b.min[1] + 2 * (CLEAR + f)], true).translate([(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2]);
      const ring = foot.offset(RIM.wide, 'Miter').subtract(foot).extrude(deep + 0.5).transform(q.matrix as never);
      // ponytail: the rim's sides are kept wherever they fit (a wall may stand in for one); its depth is from the ceiling down
      out.rims.push(...ring.translate([0, 0, H - deep - ring.boundingBox().min[2]]).intersect(room).subtract(off).decompose().filter(r => r.volume() > 2));
    }
    if (button) {
      const [cx, cy] = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2], w = [q.matrix[0] * cx + q.matrix[4] * cy + q.matrix[12], q.matrix[1] * cx + q.matrix[5] * cy + q.matrix[13]];
      const tall = q.matrix[14] + q.under! - GAP, r = Math.min(PILLAR, (Math.min(b.max[0] - b.min[0], b.max[1] - b.min[1]) - 1) / 2);
      if (tall > 1) out.pillars.push(...whole(M.cylinder(tall + 0.5, r, r, 24).translate([w[0], w[1], -0.5])));
      continue;
    }
    // a pillar under each corner, 2 mm in, up to the part's underside right there (a header's pins hang lower than its board's corner)
    for (const [x, y] of [[b.min[0] + 2, b.min[1] + 2], [b.max[0] - 2, b.min[1] + 2], [b.max[0] - 2, b.max[1] - 2], [b.min[0] + 2, b.max[1] - 2]]) {
      const w = [q.matrix[0] * x + q.matrix[4] * y + q.matrix[12], q.matrix[1] * x + q.matrix[5] * y + q.matrix[13]];
      const at = hull.intersect(M.cube([0.5, 0.5, 400], true).translate([w[0], w[1], 0]));
      if (at.isEmpty()) continue;
      const tall = at.boundingBox().min[2] - GAP;
      if (tall > 1) out.pillars.push(...whole(M.cylinder(tall + 0.5, PILLAR, PILLAR, 24).translate([w[0], w[1], -0.5])));   // 0.5 into the floor: a pillar only touching it would stand apart
    }
  }
  return out;
}
