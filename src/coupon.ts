// The fit coupon: the cheapest print that tunes every fit (fit.ts). A 10 mm peg and a plate with a hole per fit, press / snug / slide /
// free from left to right, each marked by that many notches on the plate's edge. Push the peg into each: press should need a push,
// snug go in by hand and stay, slide drop through, free rattle. All too tight: raise Printer (fit); all too loose: lower it. Pure.
import type { ManifoldToplevel } from 'manifold-3d';
import { FIT, fit } from './fit.ts';
import { mesh } from './geom.ts';

const PEG = 10, PITCH = 16, T = 4;

export function coupon(m: ManifoldToplevel, tol: number) {
  const { Manifold: M } = m, kinds = Object.keys(FIT) as (keyof typeof FIT)[], w = kinds.length * PITCH;
  const plate = M.cube([w, PITCH + 4, T]).subtract(M.union(kinds.flatMap((k, i) => [
    M.cylinder(T + 2, PEG / 2 + fit(k, tol), PEG / 2 + fit(k, tol), 64).translate([PITCH / 2 + i * PITCH, PITCH / 2 + 2, -1]),
    ...Array.from({ length: i + 1 }, (_, j) => M.cube([1, 1.6, T + 2]).translate([PITCH / 2 + i * PITCH - i * 1.25 + j * 2.5 - 0.5, -0.6, -1])),   // i + 1 notches: which fit this is
  ])));
  const peg = M.cylinder(T + 8, PEG / 2, PEG / 2, 64).add(M.cylinder(1.6, PEG / 2 + 2, PEG / 2 + 2, 64)).translate([w + 10, PITCH / 2 + 2, 0]);   // a collar to pull it out by
  return mesh(plate.add(peg));
}
