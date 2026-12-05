// Wire clips: little open-topped channels standing on the bottom plate, to press the matrix wires into so they stay off the switches.
// Pure geometry, like geom.ts.
import type { CrossSection, Manifold, ManifoldToplevel } from 'manifold-3d';
import { spread, within } from './screws.ts';

type XY = [number, number];
/** A clip is 6 long (the way the wire runs, x), 5 wide, TALL high; its slot is 2 mm wide and closes to 1.4 at the top, so a wire snaps in. */
export const CLIP = { long: 6, wide: 5, tall: 5 };

/** Up to n places on the floor for a clip: well inside the wall (inner), clear of everything that hangs low or stands on the plate (taken). */
export function clipSpots(inner: CrossSection, taken: CrossSection, n: number): XY[] {
  if (!n) return [];
  const room = inner.offset(-7, 'Round');
  if (room.isEmpty()) return [];                                              // no room: its bounds are not finite, and the walk below would never end
  const { min, max } = room.bounds(), ok = room.toPolygons() as XY[][], no = taken.offset(5, 'Round').toPolygons() as XY[][], open: XY[] = [];
  for (let x = min[0]; x <= max[0]; x += 5) for (let y = min[1]; y <= max[1]; y += 5) if (within(ok, x, y) && !within(no, x, y)) open.push([x, y]);
  return open.length ? spread(open, n, 25) : [];
}

export function clip(m: ManifoldToplevel, [x, y]: XY): Manifold {
  const { Manifold, CrossSection } = m, slot = new CrossSection([[[-1, 1.2], [1, 1.2], [1, 3.8], [0.7, CLIP.tall + 0.1], [-0.7, CLIP.tall + 0.1], [-1, 3.8]]]);
  // the slot's outline is drawn standing up (across, height), pushed through the clip's length, then laid along x
  const cut = slot.extrude(CLIP.long + 2).translate([0, 0, -CLIP.long / 2 - 1]).rotate([90, 0, 90]);
  return Manifold.cube([CLIP.long, CLIP.wide, CLIP.tall], true).translate([0, 0, CLIP.tall / 2]).subtract(cut).translate([x, y, 0]);
}
