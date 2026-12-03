// The seat a held part gets on the bottom plate: a flat pad under it and a post at each corner, like a board dropped into a printed
// tray. Built from the part's own bounding box in the part's own frame, so the pad is flat against the board however the plate is
// tented, and every face is one we drew. The rule that keeps it clean: a piece stands WHOLE or not at all. Nothing is left half cut
// by a wall, a screw or a neighbour, so there are no shards, and the middles of all four sides stay open for wires and fingers.
// Pure geometry, like geom.ts.
import type { Manifold, ManifoldToplevel } from 'manifold-3d';

/** leg: how far a post runs along each side. thick: its wall. over: how far it stands above the part's underside (a 1.6 board and a bit). off: air between post and part. */
export const POST = { leg: 5, thick: 1.6, over: 2.5, off: 0.3 };
const FAR = 400;

/** b: the part's bounds in its own frame. T: that frame -> the world (desk at z = 0, the plate's top face). room: where a seat may stand. off: what it must stay out of. */
export function seat(m: ManifoldToplevel, b: { min: number[]; max: number[] }, T: number[], room: Manifold, off: Manifold): Manifold[] {
  const s = Math.sign(T[10]), face = s > 0 ? b.min[2] : b.max[2];                 // which of its faces looks at the floor
  if (Math.abs(T[10]) < 0.7) return [];                                           // ponytail: a part stood on edge gets no seat; give it one along its own long face if anyone builds that way
  // a block from far under the floor up to `over` past the part's underside, cut off at the floor
  const block = (x0: number, x1: number, y0: number, y1: number, over: number) => {
    const z = [face - s * FAR, face + s * over].sort((a, c) => a - c);
    return m.Manifold.cube([x1 - x0, y1 - y0, z[1] - z[0]]).translate([x0, y0, z[0]]).transform(T as never).trimByPlane([0, 0, 1], 0);
  };
  const pad = block(b.min[0], b.max[0], b.min[1], b.max[1], 0).intersect(room).subtract(off).decompose().filter(l => l.volume() > 20);   // the pad may be cut back, but only in pieces worth printing
  const { leg, thick, over, off: air } = POST, run = [0, 1].map(a => Math.min(leg, (b.max[a] - b.min[a]) / 3));
  const posts = [0, 1].flatMap(i => [0, 1].flatMap(j => {
    const x = i ? b.max[0] + air : b.min[0] - air, y = j ? b.max[1] + air : b.min[1] - air, dx = i ? 1 : -1, dy = j ? 1 : -1;
    const span = (at: number, d: number, back: number) => [at + d * thick, at - d * back].sort((a, c) => a - c);                  // from the post's outside face, back along the part
    const [xa, xb] = [span(x, dx, run[0]), span(x, dx, 0)], [ya, yb] = [span(y, dy, 0), span(y, dy, run[1])];
    const post = block(xa[0], xa[1], ya[0], ya[1], over).add(block(xb[0], xb[1], yb[0], yb[1], over)), kept = post.intersect(room).subtract(off);
    return kept.volume() > 0.97 * post.volume() ? [kept] : [];
  }));
  return [...pad, ...posts];
}
