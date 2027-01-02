// The enclosure: a case round whatever parts are placed, no keys. The parts sit on seats on the floor; the outline hugs them (or is a
// rounded box round them); the walls rise to just over the tallest part; every opening a part asks for (openings.ts) goes through the top
// or a wall. How it closes is the lid: a bottom plate held by screws, snapped in or pressed in, or a lid that slides into grooves along
// the top. Every clearance between two printed parts comes from fit.ts. Pure, like geom.ts.
import type { CrossSection, Manifold, ManifoldToplevel } from 'manifold-3d';
import { label, mesh, type Bit, type Params, type Part } from './geom.ts';
import { fit } from './fit.ts';
import { CLEAR, hullOf, openings, piecesOf } from './openings.ts';
import { CAP_PIN, FLANGE, FLANGE_AIR, GAP, RIM, bitCapDims, bounds, ceiling, hang, hangs, holders, standoffs, type Cap } from './mount.ts';
import { clip, clipSpots } from './clips.ts';
import { SCREWS, into, screw, screwSpots, threadR } from './screws.ts';
import { seat } from './seats.ts';

export const SHAPES = { hug: 'Hugs the parts', box: 'Rounded box' };
export const LIDS = { screws: 'Bottom plate, screwed on', snap: 'Bottom plate, snaps in', press: 'Bottom plate, pressed in', slide: 'Lid slides in on top' };
const LIP = 1.5, BEAD = 0.4, GROOVE = 1.2, LID = 2, EMPTY = [80, 50, 20], PANE = 1.2, BEVEL = 1.6;   // ...; the clear pane's recess (a 1 mm pane); the bevel's depth   // locating lip wall; snap bead; slide groove depth into the wall and lid thickness; the box shown with no parts
const NO_CAP = /potentiometer|neopot|trim|encoder|rotary|joystick|thumbstick|gamepad|trellis|trackball|toggle|slide|sw_dip|dip_sw|dip switch|bcd|pb86|stemma buttons|modulino|angled|right-angle|SH-7010|SW_XKB_DM1|DM1-16|EG1224|EG2219/i;

// a cut can leave a boss standing apart from the case (an opening through the wall beside it): `dead` are the places that happened, which the next try keeps off
export function box(m: ManifoldToplevel, p: Params, given: Part[]) {
  const dead: [number, number][][] = [];
  for (let tries = 1; ; tries++) { const { loose, ...r } = enclose(m, p, given, dead); if (!loose.length || tries === 3) return r; dead.push(...loose); }
}

function enclose(m: ManifoldToplevel, p: Params, given: Part[], dead: [number, number][][]) {
  const { Manifold: M, CrossSection: CS } = m, warn: string[] = [], slide = p.lid === 'slide';
  // a knob or button stands up through the top. A fingertip (8 mm round) dips w²/64 into a hole w wide: 0.25 mm into a 4 mm plunger's, 2 mm into
  // a 12 mm cap's. When a plunger ends further under the outside top than that, the button sits lower and gets a printed cap — unless its flange has no room
  const f = fit('snug', p.tol), over = slide ? fit('slide', p.tol) + LID : p.wall, roof = (slide ? Math.min(fit('slide', p.tol), CLEAR) : CLEAR) - GAP, fClear = CLEAR + f, rRim = fClear + RIM.wide, capH = FLANGE + FLANGE_AIR + CAP_PIN;
  const lipH = slide ? 0 : p.lid === 'press' ? Math.max(p.lip, 4) : p.lid === 'snap' ? Math.max(p.lip, 4.5) : p.lip;
  const tooDeep = (name: string, under: number, w: number) => `${label(name)} ends ${under.toFixed(1)} mm under the top, too deep for a finger in a ${w.toFixed(1)} mm hole. Use a taller one, put a cap on it, or make the wall thinner.`;
  const blocked = (name: string, under: number, w: number, by: string) => `${label(name)} ends ${under.toFixed(1)} mm under the top, too deep for a finger in a ${w.toFixed(1)} mm hole (cap blocked by ${by}).`;
  const capped = new Map<number, Cap>();
  given.forEach((q, i) => {
    if (q.stem === undefined || !hangs(q)) return;
    const s = bounds(q.points, q.stem + 0.1), w = Math.min(s.max[0] - s.min[0], s.max[1] - s.min[1]);
    if (!Number.isFinite(w) || w <= 0) return;
    const tip = hullOf(m, q).boundingBox().max[2], under = over - (roof + tip - q.stem);
    if (under <= w * w / 64) return;
    // a cap is pushed: what is turned, tilted or slid keeps the warning; a sliding lid would hit a cap
    if (NO_CAP.test(q.name)) { warn.push(`${label(q.name)} ends ${under.toFixed(1)} mm under the top, too deep to reach. Use a taller one, or make the wall thinner.`); return; }
    if (slide) { warn.push(tooDeep(q.name, under, w)); return; }
    const d = Math.max(3, w + 1.5), px = (s.min[0] + s.max[0]) / 2, py = (s.min[1] + s.max[1]) / 2;
    const b = q.under !== undefined ? bounds(q.points, q.under) : hullOf(m, q).boundingBox();
    const throat = 2 * Math.min(px - b.min[0], b.max[0] - px, py - b.min[1], b.max[1] - py) + 2 * fClear;
    const df = Math.min(d + 3, throat - 0.4);
    if (df < d + 2 * f + 0.6) { warn.push(tooDeep(q.name, under, w)); return; }
    capped.set(i, { d, df, px, py, cx: q.matrix[0] * px + q.matrix[4] * py + q.matrix[12], cy: q.matrix[1] * px + q.matrix[5] * py + q.matrix[13], tip, w, under });
  });
  type BitCap = { partIdx: number; bit: Bit; name: string; d: number; df: number; rBore: number; rTube: number; rRoom: number; cx: number; cy: number; zTip: number; zFlangeBot: number; zTubeBot: number; w: number; under: number; crowded: boolean };
  type Uncapped = { part: number; bit: number; by: string; piece?: number };
  // a part without pieces is one convex hull and does not say whether there is air over its button; only multi-piece parts get bit caps or bit-cap warnings
  const canCapBits = (q: Part) => !hangs(q) && q.matrix[10] > 0.999 && !!q.pieces?.length;
  const hasBtnBits = given.some(q => canCapBits(q) && (q.bits ?? []).some(b => b.on !== false && b.kind === 'button' && !b.wall && !b.down));
  const droppedBits = new Set<Bit>(), uncapped: Uncapped[] = [];
  const dropBit = (partIdx: number, bit: Bit, name: string, under: number, w: number, by: string, piece?: number) => {
    droppedBits.add(bit); warn.push(blocked(name, under, w, by));
    uncapped.push({ part: given[partIdx].id, bit: given[partIdx].bits!.indexOf(bit), by, ...(piece !== undefined && { piece }) });
  };
  const findBitCaps = (H: number): BitCap[] => {
    if (!hasBtnBits) return [];
    const out: BitCap[] = [];
    given.forEach((q, partIdx) => {
      if (!canCapBits(q)) return;
      for (const bit of q.bits ?? []) {
        if (bit.on === false || bit.kind !== 'button' || bit.wall !== undefined || bit.down || droppedBits.has(bit) || bit.plan.length < 6) continue;
        let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
        for (let k = 0; k + 1 < bit.plan.length; k += 2) { x0 = Math.min(x0, bit.plan[k]); x1 = Math.max(x1, bit.plan[k]); y0 = Math.min(y0, bit.plan[k + 1]); y1 = Math.max(y1, bit.plan[k + 1]); }
        const w = Math.min(x1 - x0, y1 - y0);
        if (!Number.isFinite(w) || w <= 0) continue;
        const px = (x0 + x1) / 2, py = (y0 + y1) / 2;
        const cx = q.matrix[0] * px + q.matrix[4] * py + q.matrix[12], cy = q.matrix[1] * px + q.matrix[5] * py + q.matrix[13];
        const zTip = q.matrix[2] * px + q.matrix[6] * py + q.matrix[10] * bit.hi + q.matrix[14], under = H + over - zTip;
        if (under <= w * w / 64) continue;
        const name = bit.what ? `${label(q.name)} (${bit.what})` : `${label(q.name)} button`;
        if (slide) { dropBit(partIdx, bit, name, under, w, 'the sliding lid'); continue; }
        const { d, df, rBore, rTube, rRoom } = bitCapDims(w, p.tol), zFlangeBot = zTip + CAP_PIN, zTubeBot = zFlangeBot + FLANGE + FLANGE_AIR;
        if (zTubeBot > H + 1e-6 || df < 2 * rBore + 0.6) { dropBit(partIdx, bit, name, under, w, 'the roof'); continue; }
        out.push({ partIdx, bit, name, d, df, rBore, rTube, rRoom, cx, cy, zTip, zFlangeBot, zTubeBot, w, under, crowded: false });
      }
    });
    // neighbouring bit caps share a merged guide tube when >= RIM.wide stays between bores, and narrow flanges to leave 2*fit('slide') between them
    const slideGap = 2 * fit('slide', p.tol);
    const sized = out.map(c => {
      const floor = 2 * c.rBore + 0.6;
      let df = c.df, crowded = false;
      for (const o of out) {
        if (o === c) continue;
        const dist = Math.hypot(c.cx - o.cx, c.cy - o.cy);
        if (dist - c.rBore - o.rBore < RIM.wide - 1e-6) crowded = true;
        if (dist < (c.df + o.df) / 2 + slideGap) df = Math.min(df, dist - slideGap);
      }
      if (df < floor - 1e-6) crowded = true;
      return { df: Math.max(floor, df), crowded };
    });
    out.forEach((c, k) => { c.df = sized[k].df; c.crowded = sized[k].crowded; c.rRoom = Math.max(c.df / 2, c.rTube) + fClear; });
    for (const c of out) {
      if (c.crowded) continue;
      for (const o of out) {
        if (o === c || H - o.zTubeBot <= 1e-6 || c.zTubeBot <= o.zTubeBot + 1e-6) continue;
        if (Math.hypot(c.cx - o.cx, c.cy - o.cy) < c.df / 2 + fClear + o.rTube - 1e-6) c.crowded = true;
      }
    }
    return out;
  };
  let bitCaps = hasBtnBits ? findBitCaps(given.length ? ceiling(m, given, p.headroom, capped) : EMPTY[2]) : [];
  // the inside's height first: it decides where the hanging parts (displays, grills, knobs) sit, up against the ceiling (mount.ts)
  const plan = () => {
    const H = given.length ? ceiling(m, given, p.headroom, capped) : EMPTY[2], parts = hang(m, given, H, capped, H + roof);
    const op = openings(m, parts, { ...p, soft: 0 });                                         // a box has no case style: a Flow left from a styled keyboard stays out
    const flanges = [...[...capped.values()].map(c => CS.circle(c.df / 2 + fClear, 48).translate([c.cx, c.cy])), ...bitCaps.map(c => CS.circle(c.rRoom, 48).translate([c.cx, c.cy]))];
    const shaftFoot = op.shafts.flatMap(s => s ? [s.minkowskiSum(M.cube(2 * CLEAR, true)).project()] : []);
    // the inside: round what the parts need (a socket counts a wall short, so its end stands in the wall), closed or a rounded box
    const need = parts.length ? CS.union([...op.shy.map(g => g.project()), ...flanges, ...shaftFoot]) : CS.square(EMPTY.slice(0, 2) as [number, number], true);
    const b = need.bounds(), r = Math.max(0.5, p.radius - p.wall);
    // hugging: closed wider until the parts make one outline (then their hull), so two parts apart still get one case
    const hug = () => [6, 10, 16, 24, 40].map(c => need.offset(c, 'Round').offset(-c, 'Round')).find(c => c.decompose().length === 1) ?? need.hull();
    // its corners rounded, but never into what a part needs: a rounded corner under a part's corner is wall the case catches on as it lifts off
    const rect = (b: { min: number[]; max: number[] }) => CS.square([b.max[0] - b.min[0], b.max[1] - b.min[1]]).translate([b.min[0], b.min[1]]).offset(-r, 'Round').offset(r, 'Round');
    const round = (slide || p.shape === 'box' ? rect(b) : hug().offset(-r, 'Round').offset(r, 'Round')).add(need);
    // the bottom plate's screws, placed before the walls: a case that hugs its parts has no room inside for a boss, so a boss may stand just
    // outside the outline and the outline grows an ear round it (as a flat keyboard's does, geom.ts): the hull of the boss and the outline near it
    const low = CS.union([...op.grown.map(g => g.project()), ...flanges, ...shaftFoot, ...(dead.length ? [new CS(dead as never, 'Positive')] : [])]), s = SCREWS[p.screw];
    const place = (round: CrossSection, avoid = low) => {
      // a box's corners: where its wall line comes nearest each corner of its bounds, so the boss sits in the rounded corner
      const line = (round.offset(-into(s, p.wall), 'Round').toPolygons() as [number, number][][]).flat(), { min, max } = round.bounds();
      const corners = p.shape === 'box' && line.length ? [[min[0], min[1]], [max[0], max[1]], [max[0], min[1]], [min[0], max[1]]].map(c => line.reduce((a, v) => Math.hypot(v[0] - c[0], v[1] - c[1]) < Math.hypot(a[0] - c[0], a[1] - c[1]) ? v : a)) : [];
      const spots = p.lid === 'screws' ? screwSpots(round, avoid, p.screws, s, p.wall, 2 * s.r + 1, corners) : [];   // an ear reaches far enough for a boss to clear a part that fills the case
      const ear = (at: [number, number]) => CS.hull([CS.circle(into(s, p.wall), 32).translate(at), round.intersect(CS.circle(3 * s.r, 32).translate(at))]);
      const eared = CS.union([round, ...spots.map(ear)]);
      return { spots, inner: p.shape === 'box' && spots.length ? rect(eared.bounds()).add(eared) : eared };   // a box takes its ears in: still a box
    };
    // wall openings trimmed to a z band, clipped to ear reach so bosses clear side bits without seeding outer ear candidates
    const cut = (list: typeof op.opens, lo: number, hi: number) => list.flatMap(o => { const b = o.solid.boundingBox(), c = b.min[2] < hi && b.max[2] > lo ? o.solid.trimByPlane([0, 0, -1], -hi).trimByPlane([0, 0, 1], lo) : undefined; return c && !c.isEmpty() ? [c.project()] : []; });
    const liveOpens = p.lid === 'screws' ? op.opens.filter(o => (!o.up || !capped.has(parts.indexOf(o.part))) && (!o.bit || !bitCaps.some(c => c.bit === o.bit))) : [];
    const wallOpens = liveOpens.filter(o => !o.up), bitCuts = cut(wallOpens.filter(o => o.code === undefined), -p.floor - 1, s.tall + 0.5);
    const wide = (c: CrossSection) => { const { min, max } = c.bounds(); return [...min, ...max]; };
    const placeWith = (extra: CrossSection[], cuts: CrossSection[]) => {
      const at = (rnd: CrossSection) => place(rnd, extra.length || cuts.length ? CS.union([low, ...extra, ...(cuts.length ? cuts.map(c => c.intersect(rnd.offset(2 * s.r + 1, 'Round'))).filter(f => !f.isEmpty()) : [])]) : low);
      // a box that took ears in along its sides is wider there, and its corners may now be free: the screws are placed again in that box,
      // and moved there when they all still fit and the box grows no further (0.1: an ear's arc rounds a few hundredths either way)
      const first = at(round), again = p.shape === 'box' && first.spots.length ? at(first.inner) : first;
      return again.spots.length >= first.spots.length && wide(again.inner).every((v, i) => Math.abs(v - wide(first.inner)[i]) < 0.1) ? again : first;
    };
    // place plain; untouched if every own port stays within 0.5 of its 0-screw place; else fenced when it keeps all screws, or within one (floor 3) and set-back > wall
    const plain = placeWith([], bitCuts), nPlain = plain.spots.length, minScrews = Math.max(Math.min(nPlain, 3), nPlain - 1);
    let placed = plain, fences: CrossSection[] = [];
    const rays = wallOpens.flatMap(({ part: q, code }) => {
      if (code === undefined) return [];
      const qb = q.hull!.boundingBox(), onX = (code > -4) === (qb.max[0] - qb.min[0] > qb.max[1] - qb.min[1]), sg = code === -2 || code === -7 ? 1 : -1, M4 = q.matrix;
      const dx = sg * M4[onX ? 0 : 4], dy = sg * M4[onX ? 1 : 5], dl = Math.hypot(dx, dy), lx = (qb.min[0] + qb.max[0]) / 2, ly = (qb.min[1] + qb.max[1]) / 2;
      return dl < 1e-6 ? [] : [[M4[0] * lx + M4[4] * ly + M4[12], M4[1] * lx + M4[5] * ly + M4[13], dx / dl, dy / dl] as const];
    });
    // half-plane past round along each own port's exit (pad: keepOff grows by s.r + 0.6, ear has radius into; +0.05 keeps wall-line points)
    const makeFences = () => {
      const rb = round.bounds(), pad = s.r + 0.65 - into(s, p.wall), span = 200;
      return rays.map(([, , ux, uy]) => Math.abs(ux) > 1 - 1e-9 ? CS.square([span, rb.max[1] - rb.min[1] + 2 * span]).translate([ux > 0 ? rb.max[0] + pad : rb.min[0] - pad - span, rb.min[1] - span])
        : Math.abs(uy) > 1 - 1e-9 ? CS.square([rb.max[0] - rb.min[0] + 2 * span, span]).translate([rb.min[0] - span, uy > 0 ? rb.max[1] + pad : rb.min[1] - pad - span])
        : (() => { const pts = (round.toPolygons() as [number, number][][]).flat(), sup = Math.max(...pts.map(([x, y]) => x * ux + y * uy)), perp = pts.map(([x, y]) => -x * uy + y * ux), c0 = Math.min(...perp); return CS.square([span, Math.max(...perp) - c0 + 2 * span]).translate([sup + pad, c0 - span]).rotate(Math.atan2(uy, ux) * 180 / Math.PI); })());
    };
    if (rays.length) {
      const exitOf = (cs: CrossSection, cx: number, cy: number, ux: number, uy: number) => { const h = cs.intersect(CS.square([200, 0.02], true).translate([100, 0]).rotate(Math.atan2(uy, ux) * 180 / Math.PI).translate([cx, cy])); return h.isEmpty() ? -Infinity : Math.max(...(h.toPolygons() as [number, number][][]).flat().map(([x, y]) => (x - cx) * ux + (y - cy) * uy)); };
      const baseOut = round.offset(p.wall, 'Round'), curOut = placed.inner.offset(p.wall, 'Round'), worst = Math.max(...rays.map(([cx, cy, ux, uy]) => exitOf(curOut, cx, cy, ux, uy) - exitOf(baseOut, cx, cy, ux, uy)));
      if (worst > 0.5) { const f = makeFences(), tryF = placeWith(f, bitCuts); if (tryF.spots.length >= nPlain || (tryF.spots.length >= minScrews && worst > p.wall)) { placed = tryF; fences = f; } }
    }
    // outer-boss grazes stay; a cut into a screw's thread wall re-places with all low openings in the ground within minScrews, else keeps and warns
    let cutPost = false;
    if (liveOpens.length && placed.spots.length) {
      const rThr = threadR(s, !!p.insert), thrCuts = cut(liveOpens, -p.floor, s.tall), hitsThr = (sp: [number, number][]) => thrCuts.length > 0 && sp.some(at => thrCuts.some(c => c.intersect(CS.circle(rThr, 24).translate(at)).area() > 1e-3));
      if (hitsThr(placed.spots)) {
        const allCuts = [...bitCuts, ...cut(liveOpens.filter(o => o.up || o.code !== undefined), -p.floor - 1, s.tall + 0.5)];
        let alt = placeWith(fences.length ? fences : rays.length ? makeFences() : [], allCuts);
        if (!fences.length && (alt.spots.length < nPlain || hitsThr(alt.spots))) { const unf = placeWith([], allCuts); if (!hitsThr(unf.spots) && (hitsThr(alt.spots) || unf.spots.length > alt.spots.length)) alt = unf; }
        if (alt.spots.length >= minScrews && !hitsThr(alt.spots)) placed = alt; else cutPost = true;
      }
    }
    const { spots, inner } = placed;
    const mouth = inner.offset(-fit(p.lid === 'press' ? 'press' : 'snug', p.tol), 'Round'), ring = mouth.subtract(mouth.offset(-LIP, 'Round'));
    return { H, parts, ...op, low, spots, inner, mouth, ring, cutPost };
  };
  let cur = plan();
  for (;;) {
    if (!capped.size && !bitCaps.length) break;
    const { H, parts, ring, opens, shafts } = cur, lipSolid = !slide && lipH > 0 ? ring.extrude(lipH) : cur.none;
    // what a flange must keep off: every part (respecting pre-set q.hull and q.pieces, plus any 'shaft' bit), and a hanging part's rim on the ceiling, drawn as mount.ts draws it (square to the part, mitred)
    const hs = parts.map((q, j) => {
      const base = cur.threaded(q) ? M.union(piecesOf(m, q).map(g => g.transform(q.matrix as never).minkowskiSum(M.cube(2 * CLEAR, true)))) : cur.grown[j];
      const solid = shafts[j] ? base.add(shafts[j]!.minkowskiSum(M.cube(2 * CLEAR, true))) : base;
      if (!hangs(q)) return solid;
      const b = q.stem !== undefined && q.under !== undefined ? bounds(q.points, q.under) : hullOf(m, q).boundingBox();
      const rim = CS.square([b.max[0] - b.min[0] + 2 * rRim, b.max[1] - b.min[1] + 2 * rRim], true).translate([(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2]).extrude(capH).transform(q.matrix as never);
      return solid.add(rim.translate([0, 0, H - capH - rim.boundingBox().min[2]]));
    });
    const taken: { fRoom: Manifold; collar: Manifold }[] = [];
    let dropped = false;
    for (const [i, c] of [...capped]) {
      const q = parts[i], b = q.under !== undefined ? bounds(q.points, q.under) : hullOf(m, q).boundingBox();
      const foot = CS.square([b.max[0] - b.min[0] + 2 * fClear, b.max[1] - b.min[1] + 2 * fClear], true).translate([(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2]);
      const fRoom = M.cylinder(capH, c.df / 2 + fClear, c.df / 2 + fClear, 48).translate([c.cx, c.cy, H - capH]);
      const fLip = M.cylinder(FLANGE + FLANGE_AIR + 0.8, c.df / 2 + fClear, c.df / 2 + fClear, 48).translate([c.cx, c.cy, H - FLANGE - FLANGE_AIR - 0.8]);
      const colRaw = foot.offset(RIM.wide, 'Miter').add(CS.circle(c.df / 2 + rRim, 48).translate([c.px, c.py])).extrude(capH).transform(q.matrix as never);
      const collar = colRaw.translate([0, 0, H - capH - colRaw.boundingBox().min[2]]);
      if (lipSolid.intersect(fLip).volume() > 1e-3 || hs.some((h, j) => j !== i && h.intersect(fRoom).volume() > 1e-3) || taken.some(t => t.collar.intersect(fRoom).volume() > 1e-3 || t.fRoom.intersect(collar).volume() > 1e-3)) {
        capped.delete(i); dropped = true;
        warn.push(tooDeep(given[i].name, c.under, c.w));
      } else taken.push({ fRoom, collar });
    }
    if (bitCaps.length) {
      const activeBits = new Set(bitCaps.map(c => c.bit));
      const otherOpens = opens.filter(o => (!o.up || !capped.has(parts.indexOf(o.part))) && (!o.bit || !activeBits.has(o.bit)));
      const ownPieces = new Map<number, Manifold[]>();
      const pieceSolids = (idx: number) => {
        let list = ownPieces.get(idx);
        if (!list) {
          const q = parts[idx];
          list = q.stem === undefined && q.pieces?.length ? piecesOf(m, q).map(g => g.transform(q.matrix as never).minkowskiSum(M.cube(2 * CLEAR, true))) : [];
          ownPieces.set(idx, list);
        }
        return list;
      };
      const nextBitCaps: BitCap[] = [];
      for (const c of bitCaps) {
        const fRoom = M.cylinder(c.zTubeBot - c.zFlangeBot, c.df / 2 + fClear, c.df / 2 + fClear, 48).translate([c.cx, c.cy, c.zFlangeBot]);
        const fPress = M.cylinder(c.zTubeBot - (c.zFlangeBot - 0.8), c.df / 2 + fClear, c.df / 2 + fClear, 48).translate([c.cx, c.cy, c.zFlangeBot - 0.8]);
        const hasTube = H - c.zTubeBot > 1e-6;
        const tubeRoom = hasTube ? M.cylinder(H - c.zTubeBot, c.rTube + fClear, c.rTube + fClear, 48).translate([c.cx, c.cy, c.zTubeBot]) : undefined;
        const guard = tubeRoom ? fRoom.add(tubeRoom) : fRoom, guardOther = tubeRoom ? fPress.add(tubeRoom) : fPress;
        const openGuard = guard.add(M.cylinder(over + 1, c.rTube + fClear, c.rTube + fClear, 48).translate([c.cx, c.cy, H - 0.5]));
        const fSolid = M.cylinder(FLANGE, c.df / 2, c.df / 2, 48).translate([c.cx, c.cy, c.zFlangeBot]);
        const solid = hasTube ? fSolid.add(M.cylinder(H - c.zTubeBot, c.rTube, c.rTube, 48).translate([c.cx, c.cy, c.zTubeBot])) : fSolid;
        let by = '', piece: number | undefined;
        if (lipSolid.intersect(guardOther).volume() > 1e-3) by = 'the bottom plate lip';
        if (!by) {
          for (let j = 0; j < hs.length; j++) {
            if (hs[j].intersect(j === c.partIdx ? guard : guardOther).volume() <= 1e-3) continue;
            if (j === c.partIdx) {
              const pi = pieceSolids(j).findIndex(g => g.intersect(guard).volume() > 1e-3);
              if (pi >= 0) { by = `piece ${pi} of ${label(parts[j].name)}`; piece = pi; }
              else by = shafts[j] && shafts[j]!.minkowskiSum(M.cube(2 * CLEAR, true)).intersect(guard).volume() > 1e-3 ? `a shaft of ${label(parts[j].name)}` : label(parts[j].name);
            } else by = label(parts[j].name);
            break;
          }
        }
        if (!by && otherOpens.some(o => o.solid.intersect(openGuard).volume() > 1e-3)) by = 'another opening';
        if (!by && taken.some(t => t.collar.intersect(guard).volume() > 1e-3 || t.fRoom.intersect(solid).volume() > 1e-3)) by = 'another cap';
        if (by) { dropBit(c.partIdx, c.bit, c.name, c.under, c.w, by, piece); dropped = true; }
        else nextBitCaps.push(c);
      }
      if (!dropped) {
        const kept: BitCap[] = [];
        for (const c of nextBitCaps) {
          if (c.crowded) { dropBit(c.partIdx, c.bit, c.name, c.under, c.w, 'another cap'); dropped = true; }
          else kept.push(c);
        }
        bitCaps = kept;
      } else bitCaps = nextBitCaps;
    }
    if (!dropped) break;
    if (hasBtnBits) bitCaps = findBitCaps(given.length ? ceiling(m, given, p.headroom, capped) : EMPTY[2]);
    cur = plan();
  }
  const { H, parts, hulls, grown, opens, shy, shafts, rod, threaded, none, tall, low, spots, inner, mouth, ring, cutPost } = cur;
  const bitSet = new Set(bitCaps.map(c => c.bit));
  const capHoles = [
    ...[...capped.values()].map(c => M.cylinder(over + 3, c.d / 2 + fit('snug', p.tol), c.d / 2 + fit('snug', p.tol), 48).translate([c.cx, c.cy, H - 0.5])),
    ...bitCaps.map(c => M.cylinder(H + over + 2.5 - (c.zTubeBot - 0.5), c.rBore, c.rBore, 48).translate([c.cx, c.cy, c.zTubeBot - 0.5])),
  ];
  const ports = [...opens.filter(o => (!o.up || !capped.has(parts.indexOf(o.part))) && (!o.bit || !bitSet.has(o.bit))).map(o => o.solid), ...capHoles];
  const outer = inner.offset(p.wall, 'Round');
  if (spots.length < p.screws && p.lid === 'screws') warn.push(`Only ${spots.length} of ${p.screws} screws found room.`);
  if (cutPost && p.lid === 'screws') warn.push('A screw post is cut by an opening.');
  if (slide && p.shape !== 'box') warn.push('A sliding lid needs straight walls: the case is a rounded box.');

  // under each socket's nose (the end standing in the wall) the wall is cut away: up from the floor when the case lifts off a bottom plate,
  // and down from the top for the tray a sliding lid closes, so the part drops in
  const noses = grown.flatMap((g, i) => {
    if (shy[i] === g) return [];
    const q = parts[i], n = threaded(q) ? g.subtract(shy[i]).add(rod(q, q.mount![1] + 0.5).transform(q.matrix as never)) : g.subtract(shy[i]);
    if (n.isEmpty()) return [];
    if (!opens.some(o => o.own && o.part === q)) { const { min, max } = n.boundingBox(); return [{ plan: n.project(), lo: min[2], hi: max[2] }]; }
    return n.decompose().flatMap(l => { const plan = l.project(), { min, max } = l.boundingBox(); return plan.isEmpty() || l.volume() < 1e-3 ? [] : [{ plan, lo: min[2], hi: max[2] }]; });
  });
  const fixed: Manifold[] = [], rimOff: Manifold[] = [];                      // what a seat or pillar keeps off; what a ceiling rim keeps off

  let body: Manifold, lid: Manifold, fixings: (ReturnType<typeof screw> & { at: number[] })[] = [];
  if (slide) {
    // a tray: floor, walls, and a groove round the top the lid slides along, open at the +x end; lips over the lid hold it down
    const f = fit('slide', p.tol), top = H + LID + 2 * f + 1.2, ib = inner.bounds(), ob = outer.bounds(), track = inner.offset(GROOVE, 'Round');
    const tb = track.bounds(), mouthEnd = CS.square([ob.max[0] - ib.max[0] + 2 * GROOVE + 1, tb.max[1] - tb.min[1]]).translate([ib.max[0] - GROOVE, tb.min[1]]);
    body = outer.extrude(p.floor + top).translate([0, 0, -p.floor]).subtract(M.union([
      inner.extrude(top + 1),
      track.add(mouthEnd).extrude(LID + 2 * f).translate([0, 0, H]),
      mouthEnd.extrude(top).translate([0, 0, H]),
      ...noses.map(n => n.plan.extrude(top + 1 - n.lo).translate([0, 0, n.lo])),
    ]));
    const plan = track.offset(-f, 'Round').add(CS.square([ob.max[0] - ib.max[0] + GROOVE - f, tb.max[1] - tb.min[1] - 2 * f]).translate([ib.max[0], tb.min[1] + f]));
    lid = plan.extrude(LID).translate([0, 0, H + f]);
  } else {
    // a shell lifting off a bottom plate: walls and a top as thick as the wall; the plate's lip locates in it
    if (spots.length && H + p.wall < SCREWS[p.screw].tall + 1.3) warn.push('Too low inside for the screw bosses: raise the headroom or use a lid that snaps in.');
    fixings = spots.map(at => ({ at, ...screw(m, at, p.floor, !!p.insert, SCREWS[p.screw]) }));
    let shell = outer.extrude(H + p.wall).subtract(inner.extrude(H)).add(M.union([none, ...fixings.map(f => f.boss)]));
    // a snap: a bead round the lip's outside near its top, a groove round the wall's inside where it lands
    const band = (cs: CrossSection, z0: number, z1: number) => cs.extrude(z1 - z0).translate([0, 0, z0]);
    if (p.lid === 'snap') shell = shell.subtract(band(inner.offset(BEAD + fit('snug', p.tol), 'Round').subtract(inner.offset(-1, 'Round')), lipH - 2.8, lipH - 0.6));
    // the wall under a socket goes to the plate, but only what stands on the floor: wall over a part's end (its hull down to the floor
    // there) would float on the plate, so it stays on the case, which lifts it up and away from the part
    const cut = M.union([...grown, ...ports]), aloft = M.union(M.union(noses.map(n => n.plan.extrude(n.hi))).subtract(cut).decompose().filter(l => l.boundingBox().min[2] > 0.01));
    body = shell.subtract(M.union([...fixings.map(f => f.tap), M.union(noses.map(n => n.plan.extrude(n.hi))).subtract(aloft)]));
    const rooms = M.union([none, ...fixings.map(f => f.room)]);
    // the lip, with a snap's bead round its outside; it stands clear of the screw bosses, the parts and their openings
    const bead = p.lid === 'snap' ? M.union([band(mouth.offset(BEAD / 2, 'Round'), lipH - 2.6, lipH - 2.2), band(mouth.offset(BEAD, 'Round'), lipH - 2.2, lipH - 1.4), band(mouth.offset(BEAD / 2, 'Round'), lipH - 1.4, lipH - 1.0)]).subtract(band(mouth.offset(-LIP, 'Round'), lipH - 3, lipH)) : none;
    const floor = outer.extrude(p.floor).translate([0, 0, -p.floor]);
    const lip = lipH > 0 ? ring.extrude(lipH).add(bead).subtract(M.union([rooms, ...grown, ...ports])) : none;
    let plate = floor.add(p.lid === 'snap' && lipH > 0 && opens.some(o => o.own) ? M.union([none, ...lip.decompose().filter(l => l.boundingBox().min[2] < 0.01)]) : lip);   // no lip asked: none (a ring 0 high once emptied the whole plate); drop floating snap-bead slivers cut off by a flush part
    // the wall under a socket, less the socket and its opening: only what stands on the floor. aloft is found on the full plan, and a piece
    // held up there by its edge alone floats once the plan is drawn in by the fit (a 397 mm³ block over the RAK19003's end)
    const bNoses = noses.flatMap(n => { const c = n.plan.offset(-fit('snug', p.tol)); return c.isEmpty() || n.hi <= 0 ? [] : [c.extrude(n.hi)]; });
    if (bNoses.length) plate = plate.add(M.union(M.union(bNoses).subtract(M.union([cut, aloft])).decompose().filter(l => l.boundingBox().min[2] < 0.01)));
    plate = plate.subtract(M.union([none, ...fixings.map(f => f.hole), ...opens.filter(o => o.up && (!o.bit || !bitSet.has(o.bit))).map(o => o.solid), ...opens.filter(o => o.own).map(o => o.solid.trimByPlane([0, 0, 1], -p.floor + 1))]));
    fixed.push(...fixings.map(f => f.room), tall(ring.offset(0.6)));
    rimOff.push(...fixings.map(f => f.room), ring.offset(0.6).extrude(lipH + 0.6));
    lid = plate;
  }
  const tubes = bitCaps.flatMap(c => H - c.zTubeBot > 0.01 ? [M.cylinder(H + 0.5 - c.zTubeBot, c.rTube, c.rTube, 48).translate([c.cx, c.cy, c.zTubeBot])] : []);
  if (tubes.length) fixed.push(...tubes);
  // the hanging parts' holders: rims round them on the ceiling, pillars up from the floor (mount.ts)
  // a board with mounting holes stands on standoffs through them, screwed down; it needs no seat and no pillars (mount.ts)
  const room = tall(inner.offset(-0.6, 'Round')).translate([0, 0, -200]), held = standoffs(m, parts, hulls, p.floor, room, M.union([none, ...fixings.map(f => f.room)]));   // a standoff may join the plate's lip: both are the plate
  warn.push(...held.warn);
  const innerRoom = tall(inner).translate([0, 0, -200]), rimRoom = !slide && capped.size ? tall(inner.offset(0.5, 'Round')).translate([0, 0, -200]).intersect(body.add(innerRoom)) : innerRoom;
  const hold = holders(m, parts, H, p.tol, !slide, innerRoom, M.union([none, ...fixed]), held.held, capped, rimRoom, M.union([none, ...rimOff]), M.union([none, ...fixings.map(f => f.room), ...ports]));
  warn.push(...hold.warn);
  body = body.add(M.union([none, ...hold.rims, ...tubes]));
  // a display's window dressed in the top face: a recess round it for a clear pane, or a 45 degree bevel. ponytail: for a part facing up only
  const top = slide ? H + 2 * fit('slide', p.tol) + LID : H + p.wall;
  const dress = M.union([none, ...opens.flatMap(o => {
    const win = o.solid.project();
    if (o.code === -9) return [win.offset(2, 'Round').extrude(PANE + 1).translate([0, 0, top - PANE])];
    if (o.code === -10) return [M.hull([win.extrude(0.01).translate([0, 0, top - BEVEL]), win.offset(BEVEL + 1, 'Round').extrude(0.01).translate([0, 0, top + 1])])];
    return [];
  })]);
  body = body.subtract(M.union([none, ...grown, ...ports, ...(slide ? [] : [dress])]));
  if (slide) {
    // a lid that slides cannot pass a part standing up into it (hanging bodies already sit at least GAP under the lid and no higher than in a shell, so anything hitting it is a stem or plunger)
    parts.forEach((q, i) => {
      const solid = shafts[i] ? hulls[i].add(shafts[i]!) : hulls[i];
      if (solid.intersect(lid).volume() > 0.01) warn.push(`${label(q.name)} stands up through the sliding lid, which cannot slide past it: use a lid that lifts off, or a part that ends under the lid.`);
    });
  }
  if (slide) lid = lid.subtract(dress);
  if (slide) lid = lid.subtract(M.union([none, ...ports]));                   // a display or a grill opens through the lid

  // a seat under every held part, and wire clips on the open floor
  const seats = p.cradle ? parts.flatMap((q, i) => q.loose || hangs(q) || held.held.has(i) ? [] : seat(m, q.hull!.boundingBox(), q.matrix, room, M.union([none, ...fixed, ...grown.filter((_, j) => j !== i)]))) : [];
  const clips = p.clips ? clipSpots(inner, CS.union([low, ...seats.map(s => s.project())]), p.clips).map(at => clip(m, at)) : [];
  // only what stands on the floor: a seat under a part stacked on another is a slab between the two boards (that part sits on its headers)
  const stand = M.union(M.union([none, ...seats, ...clips, ...hold.pillars, ...held.posts]).decompose().filter(l => l.boundingBox().min[2] < 0.5));
  const taps = M.union([none, ...held.taps]);
  if (slide) body = body.add(stand).subtract(taps); else lid = lid.add(stand).subtract(taps);             // they stand on the tray's floor, or on the bottom plate

  // what the bottom plate has past the wall's outside (under a panel-mount jack its thread's length, 2.65 mm in mid-air) comes off the finished
  // plate, unless a piece inside the wall held on by that part alone: judged a hair inside the face, where no skin holds two pieces together
  const { min: [, , z0], max: [, , z1] } = lid.boundingBox(), within = (s: Manifold, by: number) => s.intersect(outer.offset(by, 'Round').extrude(z1 - z0 + 2).translate([0, 0, z0 - 1]));
  if (!slide && lid.volume() - within(lid, 0).volume() > 0.01) {
    const lumps = (s: Manifold) => s.decompose().sort((a, c) => c.volume() - a.volume()), [whole, ...rest] = lumps(lid), [kept, ...off] = lumps(within(whole, -0.01));
    if (kept && !rest.some(l => l.volume() > 0.01 * whole.volume()) && off.reduce((v, l) => v + Math.abs(l.volume()), 0) < 0.01) lid = within(whole, 0);
  }

  // crumbs under 1 % of a piece (slivers a cut leaves beside a socket) are dropped; anything bigger is a real problem and is said
  const one = (s: Manifold, what: string) => {
    const lumps = s.decompose().sort((a, c) => c.volume() - a.volume());
    if (lumps.slice(1).some(l => l.volume() > 0.01 * lumps[0].volume())) warn.push(`The ${what} came out as ${lumps.length} pieces.`);
    return lumps[0];
  };
  const apart = body.decompose().sort((a, c) => c.volume() - a.volume()).slice(1), hitFix = fixings.filter(f => apart.some(l => l.intersect(f.boss).volume() > 0.01));
  let loose: [number, number][][] = [];
  if (hitFix.length) {
    const s = SCREWS[p.screw], lowCuts = M.union([none, ...ports, ...noses.map(n => n.plan.extrude(n.hi))]).trimByPlane([0, 0, -1], -s.tall - 1);
    const allBosses = M.union(fixings.map(f => f.boss));
    const sills = apart.filter(l => fixings.some(f => l.intersect(f.boss).volume() > 0.01)).map(l => { const rest = l.subtract(allBosses); return (rest.isEmpty() ? l : rest).project(); });
    loose = CS.union([...(lowCuts.isEmpty() ? [] : [lowCuts.project().intersect(outer)]), ...sills, ...hitFix.map(f => CS.circle(s.r, 16).translate(f.at as [number, number]))]).toPolygons() as [number, number][][];
  }
  body = one(body, 'case'); lid = one(lid, slide ? 'lid' : 'bottom plate');
  parts.forEach((q, i) => {
    const solid = shafts[i] ? hulls[i].add(shafts[i]!) : hulls[i];
    if (solid.boundingBox().min[2] < -0.01) warn.push(`${label(q.name)} is below the floor.`);
  });
  const bb = body.boundingBox(), I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const caps = capped.size || bitCaps.length ? mesh(M.union([
    ...[...capped.values()].map(c => M.union([
      M.cylinder(FLANGE, c.df / 2, c.df / 2, 48),
      M.cylinder(over + 1 + FLANGE + FLANGE_AIR, c.d / 2, c.d / 2, 48),
      M.cylinder(CAP_PIN + 0.2, c.w / 2, c.w / 2, 48).translate([0, 0, -CAP_PIN]),
    ]).translate([c.cx, c.cy, H - FLANGE - FLANGE_AIR])),
    ...bitCaps.map(c => M.union([
      M.cylinder(FLANGE, c.df / 2, c.df / 2, 48),
      M.cylinder(H + over + 1 - c.zFlangeBot, c.d / 2, c.d / 2, 48),
      M.cylinder(CAP_PIN + 0.2, c.w / 2, c.w / 2, 48).translate([0, 0, -CAP_PIN]),
    ]).translate([c.cx, c.cy, c.zFlangeBot])),
  ])) : undefined;
  const lifts = parts.filter(hangs).map(q => [q.id, q.matrix[14]]);                // where the hanging parts went, for the view
  return { loose, body: mesh(body), bottom: mesh(lid), ...(caps && { caps }), ...(bitCaps.length && { capped: bitCaps.map(c => ({ part: given[c.partIdx].id, bit: given[c.partIdx].bits!.indexOf(c.bit), cx: c.cx, cy: c.cy, d: c.d, df: c.df })) }), ...(uncapped.length && { uncapped }), plate: I, keys: [], warn, screws: fixings.map(f => f.at), standoffs: held.screws, ...(fixings.length && { reach: Math.min(...fixings.map(f => f.reach)) }), size: bb.max.map((v, i) => v - bb.min[i]), solid: body, base: lid, height: H, lifts, parts };
}
