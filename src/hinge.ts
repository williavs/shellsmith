// The hinged tenting base: a base slab under the bottom plate, the two hinged together along the case's OUTER edge, and a stand that
// pivots in a slot through the base. Flat, the stand folds into the base; tented, it swings up and its nose drops into one of a row of
// sawtooth grooves cut into the bottom plate's underside, one per tent step. Every piece prints as it lies: nothing hangs below the
// bottom plate or the base (velvet_fold's ears under its hull did, which a printed bottom plate cannot). Pure, like geom.ts.
//
// Drawn in the SECTION across the hinge: h = distance from the hinge line toward the inner edge, z' = height over the joint plane (the
// bottom plate's underside, the base's top). The axis sits R over that plane, so the knuckles rise from it. Tenting turns the case about
// the axis, counter-clockwise in (h, z'); the stand turns about its own pivot.
import type { CrossSection, Manifold, ManifoldToplevel } from 'manifold-3d';

const R = 4, KNUCKLE = 14, KN_CLR = 0.6, COVE = 0.4;            // knuckle radius (the axis is this high), pitch, gap between knuckles, cove clearance
const PIN = 3, BORE = 3.3, HEAD = [6, 2];                       // printed pins (or 3 mm rod): diameter, bore, head
const BT = 7.6, RIM = 14, PZ = -BT / 2;                          // base thickness; the base is a rim plus a pad across the stand; the stand's pivot height
const FT = 3.5, NOSE = FT / 2, FR = BORE / 2 + 1.65;             // the stand: plate thickness, round nose, barrel round its pin
const C = -0.4 - FT / 2, FE = C - PZ, RECESS = -0.4 - FT - 0.3;  // folded: the plate's centre line (top 0.4 under the base top), over the pivot by FE; the recess floor
const CLR = 0.3, LEAN = 20 * Math.PI / 180;                      // nose-to-groove clearance; at the steepest step the stand leans this far off vertical toward the hinge

export type Hinge = { base: Manifold; stand: Manifold; flap: Manifold; plate: Manifold; cuts: Manifold; axis: number[]; pivot: number[]; poses: number[][]; warn: string[] };
type P2 = [number, number];
const turn = ([h, z]: P2, t: number, [ch, cz]: P2 = [0, 0]): P2 => [ch + (h - ch) * Math.cos(t) - (z - cz) * Math.sin(t), cz + (h - ch) * Math.sin(t) + (z - cz) * Math.cos(t)];

/** foot: the bottom plate's plan (world, right hand, outer edge toward +x). floor: its thickness. tents: the steps, degrees. */
export function hinge(m: ManifoldToplevel, foot: CrossSection, floor: number, tents: number[], widest = false): Hinge {
  const { CrossSection: CS, Manifold: M } = m, warn: string[] = [], b = foot.bounds(), maxX = b.max[0], xA = maxX + R + 0.6, AX: P2 = [0, R];
  const rect = (h0: number, h1: number, z0: number, z1: number) => CS.square([h1 - h0, z1 - z0]).translate([h0, z0]);
  const disc = (r: number, h = 0, z = 0) => CS.circle(r, 48).translate([h, z]);
  // a section swept along y from y0 for `len`: (h, z') -> world (x = xA - h, z = z' - floor)
  const sweep = (cs: CrossSection, y0: number, len: number) => cs.extrude(len).transform([-1, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, xA, y0, -floor, 1] as never);
  const leaf = xA - maxX + 8, g = Math.max(1, floor - 1.2), nz = g - NOSE;   // the leaves run 8 under the plate; the grooves' depth into the plate; the nose's centre in them
  if (floor < 2.6) warn.push('Under a 2.6 mm bottom plate the stand\'s grooves are too shallow to hold: thicken the bottom plate.');

  // the knuckles: along the stretch of outer edge the plate reaches within 8 mm of, alternately the plate's and the base's
  const edge = foot.intersect(CS.square([9, 1000]).translate([maxX - 8, -500])).bounds(), y0 = edge.min[1] + 2, span = edge.max[1] - 2 - y0;
  const n = Math.max(3, Math.floor(span / KNUCKLE) | 1), L = span / n, slots = (odd: number) => Array.from({ length: n }, (_, i) => i).filter(i => i % 2 === odd);
  const knuckles = (cs: CrossSection, odd: number) => M.union(slots(odd).map(i => sweep(cs, y0 + i * L + KN_CLR / 2, L - KN_CLR)));

  // the stand's band: across the middle of the case, half its length (up to 110), with 6 mm of base each side to hold the stand's pin.
  // [hIn, hMax]: the first run in from the hinge leaf where the base is whole across the band
  const yC = (b.min[1] + b.max[1]) / 2, W = Math.min(110, 0.5 * (b.max[1] - b.min[1])), band = W / 2 + 6.5;
  const whole = (h: number) => foot.intersect(CS.square([1, 2 * band]).translate([xA - h - 0.5, yC - band])).area() > 0.98 * 2 * band;
  let hIn = leaf + 1;
  while (hIn < 400 && !whole(hIn)) hIn++;
  let hMax = hIn;
  while (hMax < 400 && whole(hMax + 1)) hMax++;
  if (widest) {
    for (let h = hMax + 2; h < 400; h++) {
      if (!whole(h)) continue;
      let e = h;
      while (e < 400 && whole(e + 1)) e++;
      if (e - h > hMax - hIn) { hIn = h; hMax = e; }
      h = e + 1;
    }
  }

  /** Where the nose sits on the plate (along it, in the case's own frame) at tent t, for a stand of reach Lc pivoting at P: the root on the hinge side. */
  const contact = (P: number, Lc: number, t: number) => {
    const A = turn([0, nz], t, AX), e: P2 = [Math.cos(t), Math.sin(t)], d: P2 = [A[0] - P, A[1] - PZ];
    const bb = e[0] * d[0] + e[1] * d[1], cc = d[0] * d[0] + d[1] * d[1] - Lc * Lc, disc2 = bb * bb - cc;
    return disc2 < 0 ? NaN : -bb - Math.sqrt(disc2);
  };
  /** The grooves for pivot P: each a vertical stop face on the hinge side of the nose, a floor g into the plate, a ramp back out along the stand. */
  const plan = (P: number) => {
    const hi = Math.max(...tents) * Math.PI / 180, A = turn([0, nz], hi, AX), e: P2 = [Math.cos(hi), Math.sin(hi)], s: P2 = [-Math.sin(LEAN), Math.cos(LEAN)];
    // the steepest step: the stand leans LEAN toward the hinge; its reach Lc is where that ray meets the line the nose runs on
    const det = s[0] * -e[1] - s[1] * -e[0], Lc = ((A[0] - P) * -e[1] - (A[1] - PZ) * -e[0]) / det, S = Math.sqrt(Math.max(0, Lc * Lc - FE * FE));
    const grooves = tents.map(deg => {
      const t = deg * Math.PI / 180, u = contact(P, Lc, t), N = turn([u, nz], t, AX);
      const dw: P2 = [P - N[0], PZ - N[1]], k = Math.hypot(...dw), d = turn([dw[0] / k, dw[1] / k], -t);   // nose -> pivot, in the case's frame
      const up: P2 = [-d[1], d[0]], B: P2 = [u + (NOSE + CLR) * up[0], nz + (NOSE + CLR) * up[1]];
      const ramp = (z: number) => B[0] + (z - B[1]) * d[0] / d[1], rampZ = (h: number) => B[1] + (h - B[0]) * d[1] / d[0], stop = u - NOSE - 0.1;
      const swing = Math.atan2(N[1] - PZ, N[0] - P) - Math.atan2(FE, -S);                    // the stand's turn from folded, counter-clockwise
      return { deg, u, stop, rampZ, swing, poly: [[stop, -1], [stop, g], [ramp(g), g], [ramp(-1), -1]] };
    });
    const byU = [...grooves].sort((a, b) => a.u - b.u);
    // a sawtooth: each groove's ramp runs under the next groove's stop face, which has to stand at least to that nose's centre
    const teeth = byU.slice(1).map((gj, i) => nz - 0.2 - byU[i].rampZ(gj.stop));
    const ok = Number.isFinite(S) && S > 0 && grooves.every(q => Number.isFinite(q.u) && q.u - NOSE > hIn && q.u < P - FR) && P - S - NOSE - 0.8 >= hIn && P + FR + 1 <= hMax;
    return { P, Lc, S, grooves, ok, score: ok ? Math.min(3, ...teeth) : -Infinity };
  };
  // the pivot: the one whose teeth stand tallest
  let best = plan(hMax);
  for (let P = hIn + 10; P < hMax; P++) { const q = plan(P); if (q.score > best.score + 1e-6) best = q; }
  const { P, S, grooves } = best;
  if (!best.ok) warn.push('The case is too narrow for a tenting stand at these angles: fewer degrees, fewer steps, or no hinge.');
  else if (best.score < 0) warn.push('Two tent steps are too close for their grooves: spread them or use fewer.');

  // the base: a rim, a pad across the stand's band, the hinge strip; its knuckles stand on a block up to the axis; coves round the plate's
  // knuckles; the stand's recess, the slot its barrel turns in, the bores
  const strip = CS.square([leaf, span]).translate([maxX - 8, y0]), all = foot.add(strip);
  const area = all.subtract(all.offset(-RIM, 'Round')).add(all.intersect(CS.square([1000, 2 * band + 20]).translate([-500, yC - band - 10]))).add(strip);
  const bores = M.union([sweep(disc(BORE / 2, ...AX), y0 - 1, span + 2), sweep(disc(BORE / 2, P, PZ), yC - band - 11, 2 * band + 22)]);
  const base = area.extrude(BT).translate([0, 0, -floor - BT]).add(knuckles(disc(R, ...AX).add(rect(-R, R - 0.5, -BT, R)), 1)).subtract(M.union([
    ...slots(0).map(i => sweep(disc(R + COVE, ...AX), y0 + i * L, L)),
    bores,
    sweep(rect(P - S - NOSE - 0.8, P + FR + 0.6, RECESS, 1), yC - W / 2 - 0.5, W + 1),
    sweep(rect(P - FR - 0.6, P + FR + 0.6, -BT - 1, 1), yC - W / 2 - 0.5, W + 1),
  ]));

  // the bottom plate's share: its knuckles on leaves under the plate; its cuts: the grooves and the hinge bore
  const plate = knuckles(disc(R, ...AX).add(rect(0, leaf, 0, floor)), 0);
  const cuts = M.union([sweep(disc(BORE / 2, ...AX), y0 - 1, span + 2), ...grooves.map(q => sweep(CS.ofPolygons([q.poly] as never, 'NonZero'), yC - W / 2 - 0.6, W + 1.2))]);

  // the stand, folded in place; and as printed, standing on its profile; the pins lie on a 0.3 flat beside it (the hinge's in two halves, one from each end)
  const profile = disc(FR, P, PZ).add(rect(P - S, P, C - FT / 2, C + FT / 2)).add(disc(NOSE, P - S, C)).subtract(disc(BORE / 2, P, PZ));
  const flap = sweep(profile, yC - W / 2, W);
  const pin = (len: number) => M.cylinder(len, PIN / 2, PIN / 2, 32).add(M.cylinder(HEAD[1], HEAD[0] / 2, HEAD[0] / 2, 48).translate([0, 0, -HEAD[1]])).rotate([0, 90, 0]).trimByPlane([0, 0, 1], -PIN / 2 + 0.3);
  const lying = (s: Manifold) => s.translate([0, 0, -s.boundingBox().min[2]]);
  const own = profile.translate([-(P - S - NOSE), -(PZ - FR)]).extrude(W);
  const stand = M.union([own, ...[span / 2, span / 2, 2 * band + 20].map((len, i) => lying(pin(len)).translate([0, -12 - 10 * i, 0]))]);
  return { base, stand, flap, plate, cuts, axis: [xA, R - floor], pivot: [xA - P, PZ - floor], poses: grooves.map(q => [q.deg, q.swing * 180 / Math.PI]), warn };
}
