// The wrist rest: a hollow block in front of the keys, part of the case, so it tents with it. Its plan runs from the case's front edge
// to a straight front edge `depth` in front of the lowest key; its top is one plane, `drop` under the lowest cap top at the back, falling
// 5 degrees toward you (velvet_fold's REST_SLOPE), every top edge rounded. Open underneath: the bottom plate runs on under it.
import type { CrossSection, Manifold, ManifoldToplevel } from 'manifold-3d';

const SLOPE = Math.tan(5 * Math.PI / 180), ROUND = 4, STEPS = 12, TOP = 2, STRIP = 2, BIG = 400, LOW = 8;   // LOW: the rest's front never stands lower than this

/** outer: the case's plan. capTop: the lowest cap top over the desk. */
export function rest(m: ManifoldToplevel, outer: CrossSection, capTop: number, depth: number, drop: number, wall: number, soft = false) {
  const { CrossSection: CS, Manifold: M } = m, b = outer.bounds(), front = b.min[1] - depth, strips: CrossSection[] = [];
  for (let x = b.min[0]; x < b.max[0]; x += STRIP) {               // a strip under each 2 mm of the case, from its front edge there down to the rest's front
    const col = outer.intersect(CS.square([STRIP, BIG], true).translate([x + STRIP / 2, 0]));
    if (!col.isEmpty()) strips.push(CS.square([STRIP + 0.2, col.bounds().min[1] + 3 - front]).translate([x - 0.1, front]));
  }
  // smooth the staircase, round the front corners, keep only what is outside the case (and 0.5 into its wall, so the two fuse)
  // and fill any pit left between the two (a case's front edge can curl round a notch, between a thumb arc and the columns)
  const smooth = CS.union(strips).offset(6, 'Round').offset(-6, 'Round').offset(-8, 'Round').offset(8, 'Round');
  const area = (q: number[][]) => q.reduce((a, v, i) => a + v[0] * q[(i + 1) % q.length][1] - q[(i + 1) % q.length][0] * v[1], 0);
  const filled = CS.ofPolygons(smooth.add(outer).toPolygons().filter(q => area(q as number[][]) > 0) as never);
  const clipX = CS.square([b.max[0] - b.min[0], BIG]).translate([b.min[0], front - 1]);
  const plan = soft ? (() => {
    const out = filled.subtract(outer).intersect(clipX).offset(-0.5, 'Round').offset(0.5, 'Round');
    if (out.isEmpty()) return out;
    // overlap wall into outer ONLY along the front seam where the rest meets the case (never a 0.5 mm ring around the back wall, and full wall thickness if rest rises above a low negative-bowl edge)
    return out.add(out.offset(Math.max(0.6, wall), 'Round').intersect(outer)).intersect(clipX);
  })() : filled.subtract(outer.offset(-0.5)).intersect(clipX);   // never wider than the case: its sides run on straight
  if (plan.isEmpty()) return undefined;
  // the top's height is set where the rest reaches furthest back and only falls from there; however low it is asked to sit, its front stands
  // LOW tall, so it stays a closed hollow block (a tented case's low edge with a deep drop put the top under the desk: the case fell apart)
  const { min, max } = plan.bounds(), back = max[1], z = Math.max(capTop - drop, LOW + SLOPE * (back - min[1]));
  const lean = (s: Manifold) => s.warp(v => { v[2] += SLOPE * (v[1] - back); });   // a shear: walls stay upright, the top falls toward you
  // the rounded top edge as terraces of a quarter round (12 steps: under 0.35 mm each, below a print layer's stair)
  const outerS = M.union(Array.from({ length: STEPS + 1 }, (_, i) => i).filter(i => !plan.offset(-ROUND * (1 - Math.cos(i / STEPS * Math.PI / 2)), 'Round').isEmpty()).map(i => {
    const a = i / STEPS * Math.PI / 2, inset = ROUND * (1 - Math.cos(a)), at = plan.offset(-inset, 'Round');
    return at.extrude(z + BIG - ROUND * (1 - Math.sin(a))).translate([0, 0, -BIG]);
  }));
  const cavity = plan.offset(-wall, 'Round');
  const solid = lean(cavity.isEmpty() ? outerS : outerS.subtract(cavity.extrude(z - TOP + BIG).translate([0, 0, -BIG - 1]))).trimByPlane([0, 0, 1], 0);
  return { plan, solid };
}
