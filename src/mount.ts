// How an enclosure holds its parts. A part that opens upward (a display's window, a grill, a hole, a knob) HANGS: its body's top goes up
// against the ceiling, in the shallow pocket the case is carved with round it; a rim on the ceiling round its footprint keeps it from
// sliding, and pillars up from the floor clamp it there once the lid is on. Everything else stands on the floor on its seat (seats.ts).
// The ceiling is set high enough for every hanging part to clear whatever stands under it. Each holder stands whole or not at all.
// Pure, like geom.ts.
import type { Manifold, ManifoldToplevel } from 'manifold-3d';
import { label, type Part } from './geom.ts';
import { fit } from './fit.ts';
import { CLEAR, faceUp, hullOf } from './openings.ts';
import { SCREWS, within } from './screws.ts';

const OUT = [-2, -3, -7, -8];                                                    // openings out through a wall (spot.ts OUT)

const UNDER = 1;
export const RIM = { wide: 1.2, deep: 1.5 }, PILLAR = 1.6, GAP = 0.1, FLANGE = 1, FLANGE_AIR = 0.3, CAP_PIN = 0.6;   // rim; pillar radius; air a holder leaves; button cap flange, air and pin
export type Cap = { d: number; df: number; px: number; py: number; cx: number; cy: number; tip: number; w: number; under: number };

/** Dimensions of a printed cap and its guide tube for a deep standing button bit of plan width `w` and printer error `tol`. */
export function bitCapDims(w: number, tol: number) {
  const f = fit('snug', tol), d = Math.max(3, w + 1.5), df = d + 3, rBore = d / 2 + fit('slide', tol), rTube = rBore + RIM.wide;
  return { d, df, rBore, rTube, rRoom: Math.max(df / 2, rTube) + CLEAR + f };
}
/** Radius round a standing button bit's centre that raw parts or wire-room pieces must keep clear so their grown solid clears the cap's guide tube and flange. */
export const capClear = (w: number, tol = 0) => bitCapDims(w, tol).rRoom + Math.SQRT2 * CLEAR;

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
export function ceiling(m: ManifoldToplevel, parts: Part[], headroom: number, caps = new Map<number, Cap>()) {
  const standing = parts.filter(q => !hangs(q)), top = (q: Part) => hullOf(m, q).transform(q.matrix as never).boundingBox().max[2];
  return Math.max(0, ...standing.map(q => top(q) + CLEAR + headroom), ...parts.flatMap((q, i) => {
    if (!hangs(q)) return [];
    const { lo, hi } = body(m, q), c = caps.get(i), up = c ? c.tip + FLANGE + FLANGE_AIR + CAP_PIN : hi;
    const under = standing.filter(s => footprint(m, s).intersect(footprint(m, q)).area() > 0.5);
    return [up - lo + Math.max(PILLAR * 2, ...under.map(s => top(s) + UNDER))];            // room for its pillars, or over what stands under it
  }));
}

/** The parts as they sit in a case `H` tall inside: each hanging one moved up so its body's top sits at `roof` (in a shell's pocket,
 *  GAP short of its roof; under a sliding lid, at least GAP under the lid's underside and no higher than in a shell — or lower for a capped button, so its cap's flange fits). */
export const hang = (m: ManifoldToplevel, parts: Part[], H: number, caps = new Map<number, Cap>(), roof = H + CLEAR - GAP) =>
  parts.map((q, i) => {
    if (!hangs(q)) return q;
    const c = caps.get(i), z = c ? H - FLANGE - FLANGE_AIR - CAP_PIN - c.tip : roof - body(m, q).hi;
    return { ...q, matrix: q.matrix.map((v, k) => k === 14 ? z : v) };
  });

/** The holders of the hanging parts: rims on the ceiling (none under a sliding lid: they would stop it) and pillars from the floor.
 *  room: where a holder may stand. off: what it must keep out of (screw bosses, the lip; parts' hulls are added here per part).
 *  postOff: the same for a button's post, which may stand in the lip (both are the bottom plate). A button left without a post says so. */
export function holders(m: ManifoldToplevel, parts: Part[], H: number, tol: number, rims: boolean, room: Manifold, off: Manifold, held = new Set<number>(), caps = new Map<number, Cap>(), rimRoom = room, rimOff = off, postOff = off) {
  const { Manifold: M, CrossSection: CS } = m, out: { rims: Manifold[]; pillars: Manifold[]; warn: string[] } = { rims: [], pillars: [], warn: [] };
  const hulls = parts.map(q => hullOf(m, q).transform(q.matrix as never));
  const posts: { name: string; post?: Manifold; others: Manifold[] }[] = [], corners: { pillar: Manifold; block: Manifold }[] = [];
  for (const [i, q] of parts.entries()) {
    if (!hangs(q)) continue;
    const hull = hulls[i], f = fit('snug', tol), cap = caps.get(i);
    // a button or knob is held by its body: a collar round it as deep as the body (to 3 mm), and one post up to its real underside in the
    // middle (between its legs), so a press cannot push it back in. Its body is what stands over that underside, not its legs
    const button = q.stem !== undefined && q.under !== undefined, b = button ? bounds(q.points, q.under!) : hullOf(m, q).boundingBox();
    const others = [...hulls.filter((_, j) => j !== i), ...(button ? [] : [hull])];
    const block = M.union([off, ...others]), rBlock = rimOff === off ? block : M.union([rimOff, ...others]);
    const deep = button ? Math.min(3, q.stem! - q.under!) : RIM.deep;
    if (rims) {
      const foot = CS.square([b.max[0] - b.min[0] + 2 * (CLEAR + f), b.max[1] - b.min[1] + 2 * (CLEAR + f)], true).translate([(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2]);
      if (cap) {
        // lowered for a cap: the collar reaches down round the lowered body, and widens above the cover so the flange travels clear
        const zStem = q.matrix[14] + q.stem!, zBot = zStem - deep, zStep = Math.min(zStem, Math.max(zBot, H - FLANGE - FLANGE_AIR - CAP_PIN));
        const hole = CS.circle(cap.df / 2 + CLEAR + f, 48).translate([cap.px, cap.py]);
        const outer = foot.offset(RIM.wide, 'Miter').add(hole.offset(RIM.wide, 'Round'));
        const raw = outer.subtract(foot).extrude(H + 0.5 - zBot).subtract(hole.extrude(H + 1 - zStep).translate([0, 0, zStep - zBot])).transform(q.matrix as never);
        const col = raw.translate([0, 0, zBot - raw.boundingBox().min[2]]), kept = col.intersect(rimRoom).subtract(rBlock).decompose().filter(r => r.volume() > 2);
        out.rims.push(...kept);
        const bodyCol = col.intersect(room).trimByPlane([0, 0, -1], -zStem);
        if (bodyCol.volume() > 1 && (!kept.length || M.union(kept).intersect(room).trimByPlane([0, 0, -1], -zStem).volume() < 1))
          out.warn.push(`${label(q.name)} has no room for the collar that holds it.`);
      } else {
        const ring = foot.offset(RIM.wide, 'Miter').subtract(foot).extrude(deep + 0.5).transform(q.matrix as never);
        // ponytail: the rim's sides are kept wherever they fit (a wall may stand in for one); its depth is from the ceiling down
        out.rims.push(...ring.translate([0, 0, H - deep - ring.boundingBox().min[2]]).intersect(room).subtract(block).decompose().filter(r => r.volume() > 2));
      }
    }
    if (button) {
      const [cx, cy] = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2], w = [q.matrix[0] * cx + q.matrix[4] * cy + q.matrix[12], q.matrix[1] * cx + q.matrix[5] * cy + q.matrix[13]];
      const tall = q.matrix[14] + q.under! - GAP, r = Math.min(PILLAR, (Math.min(b.max[0] - b.min[0], b.max[1] - b.min[1]) - 1) / 2);
      posts.push({ name: q.name, post: tall > 1 && r > 0.2 ? M.cylinder(tall + 0.5, r, r, 24).translate([w[0], w[1], -0.5]) : undefined, others });
      continue;
    }
    if (held.has(i)) continue;                                                     // on standoffs through its own holes instead
    // a pillar under each corner of its outline seen from above, 2 mm in, up to the part's underside right there (a header's pins hang lower
    // than its board's corner): out from its middle toward each corner of its box, as far as its outline goes (a ring's is its rim, not its box's corner)
    const rings = hullOf(m, q).project().toPolygons() as [number, number][][], mid = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2];
    for (const [x, y] of [[b.min[0], b.min[1]], [b.max[0], b.min[1]], [b.max[0], b.max[1]], [b.min[0], b.max[1]]].map(([cx, cy]) => {
      const len = Math.hypot(cx - mid[0], cy - mid[1]), at = (t: number) => [mid[0] + (cx - mid[0]) * t / len, mid[1] + (cy - mid[1]) * t / len];
      let t = len;
      while (t > 0 && !within(rings, ...(at(t) as [number, number]))) t -= 0.25;
      return at(Math.max(0, t - 2));
    })) {
      const w = [q.matrix[0] * x + q.matrix[4] * y + q.matrix[12], q.matrix[1] * x + q.matrix[5] * y + q.matrix[13]];
      const at = hull.intersect(M.cube([0.5, 0.5, 400], true).translate([w[0], w[1], 0]));
      if (at.isEmpty()) continue;
      const tall = at.boundingBox().min[2] - GAP;
      if (tall > 1) corners.push({ pillar: M.cylinder(tall + 0.5, PILLAR, PILLAR, 24).translate([w[0], w[1], -0.5]), block });   // 0.5 into the floor: a pillar only touching it would stand apart
    }
  }
  // every pillar, once every rim is known: a display's corner pillar is kept by the 0.97 rule against block alone (a neighbour's rim grazing a
  // thin display's top must not drop the whole pillar), then trimmed clear of the rims (box.ts keeps only pieces that still stand on the floor);
  // a button's post must stay whole (0.97, one piece, reaching the floor: a cut at the foot is dropped later by box.ts) or say so
  const allRims = out.rims.length ? M.union(out.rims) : undefined;
  for (const { pillar, block } of corners) {
    const kept = pillar.intersect(room).subtract(block);
    if (kept.volume() > 0.97 * pillar.volume()) out.pillars.push(allRims ? kept.subtract(allRims) : kept);
  }
  for (const { name, post, others } of posts) {
    const kept = post?.intersect(room).subtract(M.union([postOff, ...others, ...out.rims]));
    if (kept && kept.volume() > 0.97 * post!.volume() && kept.decompose().length === 1 && kept.boundingBox().min[2] < 0.5) out.pillars.push(kept);
    else out.warn.push(`${label(name)} has no room for a post under it, so a press would push it in: move it clear of what is below it.`);
  }
  return out;
}

// the screw a board's hole takes: the biggest whose thread passes it (a Feather's 2.5 mm holes take M2.5, as Adafruit's standoffs are)
const THREADS: [number, keyof typeof SCREWS][] = [[3, 'm3'], [2.5, 'm25'], [2, 'm2']];
/** A board held by its own mounting holes (kind.ts holesOf), as a bought case holds it: a standoff up from the floor to its underside under
 *  each hole, tapped for a screw down through the board, each standing right under its hole. Every hole gets one or none does: one that
 *  would cut another part (`off`, or the wall past its screw's own hole) means none, the board keeps its seat and the case says which; a hole
 *  over a part under the board needs none (a wing on its Feather's headers). Two holes hold a board on a line
 *  only, so a board with two keeps its seat (or its pillars) as well; with three or more it needs neither. hulls: the parts' hulls as they
 *  stand. floor: the plate under the standoffs, which their tap runs into (0.6 left under it). Returns the standoffs, their taps (to cut),
 *  which parts need nothing more, the screws by size, and what to say */
export function standoffs(m: ManifoldToplevel, parts: Part[], hulls: Manifold[], floor: number, room: Manifold, off: Manifold) {
  const { Manifold: M } = m, out = { posts: [] as Manifold[], taps: [] as Manifold[], held: new Set<number>(), screws: [] as { size: keyof typeof SCREWS; reach: number }[], warn: [] as string[] };
  parts.forEach((q, i) => {
    const h = q.holes, T = q.matrix;
    if (!h?.length || Math.abs(T[10]) < 0.999) return;                              // upright or flipped over: a board on its side has no floor under its holes
    const others = M.union([off, ...hulls.filter((_, j) => j !== i)]), got: { post: Manifold; tap: Manifold; size: keyof typeof SCREWS; reach: number }[] = [];
    let over = 0;                                                                    // holes held otherwise: over the part under the board (a wing on its Feather's headers), or in the wall
    for (let k = 0; k < h.length; k += 5) {
      const size = THREADS.find(([major]) => major <= h[k + 2] + 0.05)![1];          // holesOf: 1.8 mm or more, so M2 at least
      const s = SCREWS[size], at = (z: number) => [0, 1, 2].map(a => T[a] * h[k] + T[4 + a] * h[k + 1] + T[8 + a] * z + T[12 + a]);
      const [x, y] = at(h[k + 3]), under = Math.min(at(h[k + 3])[2], at(h[k + 4])[2]), r = s.tap + 1.2;
      const post = M.cylinder(under + 0.5, r, r, 32).translate([x, y, -0.5]), kept = post.intersect(room).subtract(others);
      if (hulls.some((g, j) => j !== i && g.boundingBox().max[2] <= under + 0.5 && !g.intersect(post).isEmpty())) { over++; continue; }
      // a hole by the wall: its standoff is cut flat there, so long as the screw's own hole keeps 0.4 of plastic round it inside the case
      const bore = M.cylinder(under + 0.5, s.tap + 0.4, s.tap + 0.4, 24).translate([x, y, -0.5]), free = bore.intersect(others).isEmpty(), inside = bore.intersect(room).volume() > 0.99 * bore.volume();
      if (free && !inside && OUT.includes(q.port ?? 0)) { over++; continue; }       // the end of a part whose socket stands in the wall: the wall holds it there
      const clear = free && inside;
      if (under >= 1 && clear && kept.volume() > 0.5 * post.volume()) got.push({ post: kept, tap: M.cylinder(under + floor - 0.6 + 0.1, s.tap, s.tap, 24).translate([x, y, -floor + 0.6]), size, reach: under + floor - 0.6 + Math.abs(at(h[k + 4])[2] - at(h[k + 3])[2]) });
    }
    const n = h.length / 5;
    const lost = n - got.length - over;                                              // a hole over the part under it is held by that part (a wing by its headers)
    if (lost) { out.warn.push(`${label(q.name)} has ${n} mounting holes, and ${lost} of them ${lost > 1 ? 'have' : 'has'} no room for a standoff under ${lost > 1 ? 'them' : 'it'} (another part, or the wall, is there): it sits on a seat instead. Move it, or what is under it.`); return; }
    if (!got.length) return;                                                         // it rides on what is under it
    if (n >= 3) out.held.add(i);
    for (const g of got) { out.posts.push(g.post); out.taps.push(g.tap); out.screws.push({ size: g.size, reach: g.reach }); }
  });
  return out;
}
