// The screws that hold the bottom plate on: flat heads up through the plate into bosses on the inside of the wall, in the size the maker
// has. Pure geometry, like geom.ts.
import type { CrossSection, Manifold, ManifoldToplevel } from 'manifold-3d';

type XY = [number, number];
/** r: boss radius. tall: its height off the floor. Hole radii: tap (the screw cuts its own thread), insert (a heat-set insert's hole),
 *  through (clearance in the plate), head (the flat head's countersink). A smaller screw's boss fits in the corner of a flat case. */
export const SCREWS = {
  m2: { name: 'M2', r: 2.6, tall: 5, tap: 0.85, insert: 1.6, through: 1.2, head: 2.1 },
  m25: { name: 'M2.5', r: 3, tall: 5.5, tap: 1.05, insert: 1.8, through: 1.45, head: 2.6 },
  m3: { name: 'M3', r: 3.5, tall: 6, tap: 1.3, insert: 2, through: 1.7, head: 3.1 },
};
export type Screw = typeof SCREWS.m3;
export const TWO_PERIM = 0.8;   // two 0.4 mm print perimeters: the wall outside a boss and the thread tube the screw bites
/** How far a boss's centre stands in from the wall's inside face: far enough to leave two perimeters (0.8) of wall outside it. */
export const into = (s: Screw, wall: number) => Math.max(0.5, s.r + TWO_PERIM - wall);
/** Outer radius of the thread wall the screw bites: bore plus two perimeters, never wider than the boss itself. */
export const threadR = (s: Screw, insert: boolean) => Math.min(s.r, (insert ? s.insert : s.tap) + TWO_PERIM);
/** What to buy: flat (countersunk) heads, the longest stock length within reach (the plate and as far as the tapped hole goes). */
export const buy = (s: Screw, reach: number, insert: boolean) =>
  `${s.name} × ${[3, 4, 5, 6, 8, 10, 12, 14, 16].filter(l => l <= reach).pop()} mm flat head screws${insert ? `, and ${s.name} heat-set inserts (${2 * s.insert} mm hole)` : ''}`;

export const within = (rings: XY[][], x: number, y: number) => {           // even-odd: is the point inside these outlines
  let odd = false;
  for (const ring of rings) for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[i], [bx, by] = ring[j];
    if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) odd = !odd;
  }
  return odd;
};

/** Up to n places for a boss: against the inside of the wall (inner), clear of everything that hangs low (low), as far apart as they go.
 *  A case lying flat has switches right up to the wall and no such place: then a boss may stand just OUTSIDE the outline, and the caller grows an ear round it. */
/** ear: how far out past the inside face an ear may stand (a PCB with no holes of its own fills its case: its bosses all stand in ears). */
/** first: spots taken before any other, when clear of what hangs low (a box's four corners). */
export function screwSpots(inner: CrossSection, low: CrossSection, n: number, s: Screw, wall: number, ear = into(s, wall), first: XY[] = []): XY[] {
  if (!n) return [];
  const keepOff = low.offset(s.r + 0.6, 'Round'), blocked = keepOff.toPolygons() as XY[][], line = inner.offset(-into(s, wall), 'Round').toPolygons() as XY[][];
  const walk = (rings: XY[][], ok: (x: number, y: number) => boolean) => rings.flatMap(ring => ring.flatMap((a, i) => {        // a point every 2 mm along these lines
    const b = ring[(i + 1) % ring.length], steps = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 2));
    return Array.from({ length: steps }, (_, t): XY => [a[0] + (b[0] - a[0]) * t / steps, a[1] + (b[1] - a[1]) * t / steps]).filter(c => ok(c[0], c[1]));
  }));
  const near = inner.offset(ear, 'Round').toPolygons() as XY[][];                                     // an ear stands out no further than this
  // both kinds compete, so the screws spread over the whole case instead of bunching where the wall happens to have room
  const open = [...walk(line, (x, y) => !within(blocked, x, y)), ...walk(keepOff.offset(0.05).toPolygons() as XY[][], (x, y) => within(near, x, y) && !within(line, x, y))];
  // the outline's outside corners first: that is where a bottom plate lifts. A corner: under 40 % of a ring 8 mm round the spot is case
  // (an edge is about half, an inside corner more). Corners that need no ear, then corners whose ear stands out at most 0.5 (spread()
  // takes the spot farthest out, and that would be an ear on the edge beside the corner), then anywhere along the wall
  const rings = inner.offset(0.5).toPolygons() as XY[][], clean = inner.offset(0.05 - into(s, wall)).toPolygons() as XY[][];
  const RING = Array.from({ length: 16 }, (_, i): XY => [8 * Math.cos(i * Math.PI / 8), 8 * Math.sin(i * Math.PI / 8)]);
  const corners = open.filter(([x, y]) => within(rings, x, y) && RING.filter(([dx, dy]) => within(rings, x + dx, y + dy)).length < 0.4 * RING.length);
  // corners stand a quarter of the case's diagonal apart: a thumb cluster's run of small corners takes one screw, not all of them
  const b = inner.bounds(), gap = 4 * s.r, apart = Math.max(gap, Math.hypot(b.max[0] - b.min[0], b.max[1] - b.min[1]) / 4);
  // seed spots (a box's four corners) must clear each other's bosses, so a shallow box never puts two overlapping bosses on one edge
  const seed = first.reduce<XY[]>((a, c) => a.length < n && !within(blocked, c[0], c[1]) && a.every(q => Math.hypot(q[0] - c[0], q[1] - c[1]) >= 2 * s.r) ? [...a, c] : a, []);
  return spread(open, n, gap, spread(corners, n, apart, spread(corners.filter(([x, y]) => within(clean, x, y)), n, apart, seed)));
}

/** Up to n of these places, as far apart as they go and never closer than gap: the first is the one farthest from the middle, each next the one farthest from those taken. */
export function spread(open: XY[], n: number, gap: number, picked: XY[] = []): XY[] {
  const far = (c: XY, from: XY[]) => Math.min(...from.map(q => Math.hypot(q[0] - c[0], q[1] - c[1])));
  const mid: XY = [open.reduce((s, c) => s + c[0], 0) / open.length, open.reduce((s, c) => s + c[1], 0) / open.length];
  while (picked.length < n && open.length) {
    const next = open.reduce((best, c) => far(c, picked.length ? picked : [mid]) > far(best, picked.length ? picked : [mid]) ? c : best);
    if (picked.length && (far(next, picked) < gap || far(next, picked) === 0)) break;   // no room left for another (0: all taken, as when a PCB has fewer holes than screws asked)
    picked.push(next);
  }
  return picked;
}

/** A screw through a board's own PCB, as its standoffs would hold it: up through the bottom plate and a post that stands under the PCB,
 *  through the PCB's mounting hole, into a boss that hangs from the key plate down onto the PCB. The PCB is clamped between the two.
 *  z: [the PCB's underside, its top, the plate's underside, the plate's top], as the case stands. No insert: a 2 mm boss has no room for one. */
export function throughPcb(m: ManifoldToplevel, [x, y]: XY, floor: number, s: Screw, [lo, hi, under, top]: number[], roof = 0.8) {
  const { Manifold } = m, col = (r: number, z0: number, z1: number) => Manifold.cylinder(z1 - z0, r, r, 24).translate([x, y, z0]), sink = Math.min(s.head - s.through + 0.2, floor - 0.4);
  return {
    boss: col(s.tap + 1, hi, top - 0.5),                                                             // up into whatever is over it: the key plate, or a deck beside the keys
    held: col(s.tap + 1, hi, hi + 0.5).subtract(col(s.tap, hi - 1, hi + 1)),                         // its foot, that presses the PCB: between switches the clip pockets carve the rest to a cross
    tap: col(s.tap, lo - 1, top - roof),                                                             // roof of plate left over its end
    hole: col(s.through, -floor - 1, lo).add(Manifold.cylinder(sink, s.head, s.through, 24).translate([x, y, -floor])),
    room: col(s.r + 0.4, -1, 200),
    post: col(Math.max(2.2, s.through + 1), -0.5, lo),
    clear: col(Math.max(2.2, s.through + 1) + 0.3, -1, lo),                                       // a hole near the PCB's edge: the wall makes way for its post
    reach: floor + top - roof,
  };
}

/** One screw's solids. boss + tap belong to the case; hole (with its countersink) is cut from the bottom plate; room keeps the plate's lip and cradles off the boss. */
export function screw(m: ManifoldToplevel, [x, y]: XY, floor: number, insert: boolean, s: Screw): { boss: Manifold; tap: Manifold; hole: Manifold; room: Manifold; reach: number; post?: Manifold; clear?: Manifold; held?: Manifold } {
  const { Manifold } = m, sink = Math.min(s.head - s.through + 0.2, floor - 0.4), bore = insert ? s.insert : s.tap, at = (s: Manifold, z = 0) => s.translate([x, y, z]);
  return {
    reach: floor + s.tall,
    boss: at(Manifold.cylinder(s.tall, s.r, s.r, 32)),
    tap: at(Manifold.cylinder(s.tall + 1.5, bore, bore, 24), -1),
    hole: at(Manifold.cylinder(floor + 2, s.through, s.through, 24).add(Manifold.cylinder(sink, s.head, s.through, 24).translate([0, 0, 1])), -floor - 1),
    room: at(Manifold.cylinder(200, s.r + 0.4, s.r + 0.4, 32)),                               // all the way up: the case lifts straight off
  };
}
