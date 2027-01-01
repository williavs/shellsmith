// What every part needs of the case it sits in, in the frame its matrix carries it to: its hull (carved out of the case, grown by CLEAR),
// its opening (a hole, window or grill out of its top face, or out through a wall past one end), and, for a part opening through a wall,
// how much of it counts for the outline ("shy") so its socket ends level with the wall's outside. Shared by the keyboard (geom.ts) and
// the enclosure (box.ts). Pure, like geom.ts.
import type { CrossSection, Manifold, ManifoldToplevel } from 'manifold-3d';
import type { Bit, Part } from './geom.ts';
import { socketByShape } from './kind.ts';
import { TWO_PERIM } from './screws.ts';

type V3 = [number, number, number];
export type Opening = { part: Part; solid: Manifold; code?: number; bit?: Bit; up: boolean; own?: true };
export const CLEAR = 0.4, BIG = 400, SKIN = 1.2;      // air round a part; a far distance; the wall left between a panel-mount part's shoulder and its nut
export const PLUG_LEN = 40, PLUG_GAP = 0.05, JACK_PLUG_R = 5;   // real plug clearance shaft length, axial start gap off the socket face, and 10 mm round TRS plug radius
// real plug overmold max specs (USB-C 12.35 x 6.5; USB Micro-B 10.6 x 8.5, USB-IF Rev 1.01; HDMI-A 20.0 x 10.0, HDMI 1.4b)
export const PLUG_SPEC: Record<string, [number, number]> = { 'USB-C': [12.35, 6.5], 'micro-USB': [10.6, 8.5], HDMI: [20, 10] };
/** Openings over a display: a window; a window with a recess round it for a 1 mm clear pane; a window with a 45 degree bevel (the enclosure dresses the last two). */
export const WINDOWS = [-1, -9, -10];
/** Wall-port codes: end A (-2), end B (-3), side A (-7), side B (-8). */
export const WALL_PORTS = [-2, -3, -7, -8];
/** For a wall-port code and part X/Y span: whether that port faces along local X and toward +1 or -1. */
export const portAxis = (code: number, sx: number, sy: number) => ({
  onX: (code > -4) === (sx > sy),
  s: code === -2 || code === -7 ? 1 : -1,
});
/** For a part that opens through a wall: its bounding box, whether that face is along its own x, and toward + or -. */
export const facing = (q: Part, code = q.port!) => {
  const b = q.hull!.boundingBox();
  return { b, ...portAxis(code, b.max[0] - b.min[0], b.max[1] - b.min[1]) };
};
/** Half-width of the real plug overmould across a wall part's port face (for 2D outline clearance checks). */
export function plugHalfWidth(
  q: { mount?: number[]; port?: number; portBits?: Bit[]; bits?: Bit[]; bare?: boolean; own?: boolean },
  across: number,
): number {
  if (q.mount) return Math.max((q.mount[0] + 3.0) / 2, JACK_PLUG_R);
  const sk = (q.portBits ?? []).find(b => b.wall === q.port) ?? (q.bits ?? []).find(b => b.wall === q.port);
  if (sk?.what && PLUG_SPEC[sk.what]) return PLUG_SPEC[sk.what][0] / 2;
  if (![-2, -3].includes(q.port ?? 0) && (q.bare || q.own)) return across / 2;
  if (across <= 2 * JACK_PLUG_R) return Math.max(across / 2 + 2.2 - CLEAR, JACK_PLUG_R);
  return Math.min(across / 2, PLUG_SPEC['USB-C'][0] / 2);
}
/** Does this opening go out of the part's top face (so a part flipped face down opens through the bottom plate)? A hole, a window, a grill. */
export const faceUp = (port = 0) => port > 0 || port <= -4 && port >= -6 || WINDOWS.includes(port);

const ptsOf = (p: Float32Array) => Array.from({ length: p.length / 3 }, (_, i) => [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]] as V3);
/** A part's convex pieces in its own frame: its pieces (when given), its hull, or for a knob two, its body and the stem stood on it, so a top closes round the stem. */
export const piecesOf = (m: ManifoldToplevel, q: Part) => {
  const z = q.stem;
  if (z === undefined) return q.pieces?.length ? q.pieces.map(p => m.Manifold.hull(ptsOf(p))) : [m.Manifold.hull(ptsOf(q.points))];
  const pts = ptsOf(q.points), stem = pts.filter(v => v[2] > z + 0.1);
  return [m.Manifold.hull(pts.filter(v => v[2] <= z)), m.Manifold.hull([...stem, ...stem.map(v => [v[0], v[1], z - 0.1] as V3)])];
};
/** A part's hull in its own frame (its pieces as one), made once. */
export const hullOf = (m: ManifoldToplevel, q: Part) => q.hull ??= m.Manifold.union(piecesOf(m, q));

const polyOf = (CS: ManifoldToplevel['CrossSection'], plan: number[]) => {
  const pts: [number, number][] = [];
  for (let i = 0; i + 1 < plan.length; i += 2) pts.push([plan[i], plan[i + 1]]);
  return pts.length >= 3 ? new CS([pts], 'EvenOdd') : CS.union([]);
};
const bitBox = (plan: number[]) => {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i + 1 < plan.length; i += 2) {
    x0 = Math.min(x0, plan[i]); x1 = Math.max(x1, plan[i]);
    y0 = Math.min(y0, plan[i + 1]); y1 = Math.max(y1, plan[i + 1]);
  }
  return [x0, x1, y0, y1] as const;
};
const outPort = (q: Part) => WALL_PORTS.includes(q.port ?? 0);
const threadedPort = (q: Part) => !!q.mount && outPort(q);
const sidePort = (q: Part) => ![-2, -3].includes(q.port ?? 0);

/** Counterbore cylinder for a panel-mount jack (nut + 10 mm round plug). With inset > 0 and fromTip = true, builds the plug shaft itself. */
function jackPocketOf(m: ManifoldToplevel, q: Part, wall: number, fromTip = false, inset = 0, len = 60, tipGap = 0) {
  const { b, onX, s } = facing(q), a = onX ? 0 : 1;
  const at: V3 = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];
  const cr = Math.max((q.mount![0] + 3.0) / 2 + 0.6, JACK_PLUG_R + 0.6) - inset;
  const keep = Math.min(Math.max(wall, 1.4), q.mount![1] <= 4.5 ? 1.4 : Math.max(1.4, q.mount![1] - CLEAR - 1.6));
  at[a] = (s > 0 ? b.max[a] : b.min[a]) - (fromTip ? -s * tipGap : s * Math.max(0.2, q.mount![1] - CLEAR - keep));
  return m.Manifold.cylinder(len, cr, cr, 48).rotate(onX ? [0, 90 * s, 0] : [-90 * s, 0, 0]).translate(at);
}

/** What stands out past a part's open end, in its own frame: every point ahead of where, from that end in, the part first spans 0.8 of
 *  its width across (the board's edge, as kind.ts nose() finds it): a USB socket, or a barrel jack and a USB socket side by side. The
 *  last 0.25 mm before it is left out: a board's end comes in any order, its middle first, and a rounded corner widens it over 0.2 mm.
 *  The whole part when nothing stands out half a mm. */
function noseRun(q: Part, code = q.port!) {
  const { b, onX, s } = facing(q, code), a = onX ? 0 : 1, c = 1 - a, P = q.points, end = s > 0 ? b.max[a] : b.min[a], wide = b.max[c] - b.min[c];
  const count = Math.floor(P.length / 3), span = b.max[a] - b.min[a];
  if (!count || !(span > 0)) return 0;
  const SLABS = 64, minK = -s * end, inv = SLABS / span;
  const counts = new Uint32Array(SLABS), offsets = new Uint32Array(SLABS + 1), order = new Uint32Array(count);
  for (let i = 0; i < count; i++) { let k = ((-s * P[i * 3 + a] - minK) * inv) | 0; if (k < 0) k = 0; else if (k >= SLABS) k = SLABS - 1; counts[k]++; }
  for (let k = 0; k < SLABS; k++) offsets[k + 1] = offsets[k] + counts[k];
  const cur = offsets.slice(0, SLABS);
  for (let i = 0; i < count; i++) { let k = ((-s * P[i * 3 + a] - minK) * inv) | 0; if (k < 0) k = 0; else if (k >= SLABS) k = SLABS - 1; order[cur[k]++] = i; }
  let lo = Infinity, hi = -Infinity;
  for (let k = 0; k < SLABS; k++) {
    if (offsets[k] === offsets[k + 1]) continue;
    const sub = order.subarray(offsets[k], offsets[k + 1]);
    sub.sort((i, j) => s * (P[j * 3 + a] - P[i * 3 + a]));
    for (let j = 0; j < sub.length; j++) {
      const idx = sub[j] * 3, v = P[idx + c];
      if (v < lo) lo = v; if (v > hi) hi = v;
      if (hi - lo >= 0.8 * wide) return Math.abs(end - P[idx + a]);
    }
  }
  return 0;
}

function noseOfPart(m: ManifoldToplevel, q: Part) {
  const { b, onX, s } = facing(q), a = onX ? 0 : 1, P = q.points, end = s > 0 ? b.max[a] : b.min[a], count = Math.floor(P.length / 3);
  const edge = noseRun(q);
  if (edge < 0.5) return q.hull!;
  // each point also 0.25 further in along the axis: a socket drawn as its end face alone is flat, and a flat hull projects to nothing (an
  // empty opening empties the whole case). Seen down the axis, as the opening is, the shape is the same
  const cut = edge - 0.25, pts: V3[] = [];
  for (let i = 0; i < count; i++) if (Math.abs(end - P[i * 3 + a]) < cut) {
    const v: V3 = [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]], w: V3 = [v[0], v[1], v[2]]; w[a] -= s * 0.25; pts.push(v, w);
  }
  return m.Manifold.hull(pts);
}

/** Metal-shell mouth z-span of a socket bit (within 0.5 mm of its outer face, excluding THT solder legs behind the face). */
function socketMouth(q: Part, bit: Bit, onX: boolean, s: number): { z0: number; z1: number } | undefined {
  const [x0, x1, y0, y1] = bitBox(bit.plan), end = onX ? (s > 0 ? x1 : x0) : (s > 0 ? y1 : y0), P = q.points;
  let z0 = Infinity, z1 = -Infinity;
  for (let i = 0; i + 2 < P.length; i += 3) {
    const x = P[i], y = P[i + 1], z = P[i + 2];
    if (x >= x0 - 0.05 && x <= x1 + 0.05 && y >= y0 - 0.05 && y <= y1 + 0.05 && z >= bit.lo - 0.05 && z <= bit.hi + 0.05 && s * (end - (onX ? x : y)) <= 0.5) {
      if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
  }
  return z0 <= z1 ? { z0, z1 } : undefined;
}

/** PLUG_SPEC rectangle centred on a socket's face (and metal-shell mouth height when known), padded by `pad`. */
function specRect(CS: ManifoldToplevel['CrossSection'], face: CrossSection, onX: boolean, what: string, zMid: number | undefined, pad: number) {
  const spec = PLUG_SPEC[what], fb = face.bounds();
  const cx = onX ? (zMid ?? (fb.min[0] + fb.max[0]) / 2) : (fb.min[0] + fb.max[0]) / 2;
  const cy = onX ? (fb.min[1] + fb.max[1]) / 2 : (zMid ?? (fb.min[1] + fb.max[1]) / 2);
  return CS.square(onX ? [spec[1] + pad, spec[0] + pad] : [spec[0] + pad, spec[1] + pad], true).translate([cx, cy]);
}

function gripOfFace(CS: ManifoldToplevel['CrossSection'], face: CrossSection, onX: boolean, what?: string, zMid?: number) {
  const base = face.offset(2.2, 'Miter', 2.2);
  return what && PLUG_SPEC[what] ? base.add(specRect(CS, face, onX, what, zMid, CLEAR)) : base;
}

/** Real plug clearance shaft (PLUG_LEN straight out from a wall part's socket face), built directly from openings.ts's own
 *  jackPocket, PLUG_SPEC, socketByShape and gripOf — no name regexes. `radialPad` grows the cross-section sideways only (never axially). */
export function wallPlug(m: ManifoldToplevel, q: Part, radialPad = 0): Manifold {
  const { CrossSection } = m;
  hullOf(m, q);
  if (threadedPort(q)) return jackPocketOf(m, q, 0, true, 0.6 - radialPad, PLUG_LEN, PLUG_GAP);
  const { onX, s } = facing(q), up: V3 = onX ? [0, -90 * s, 0] : [90 * s, 0, 0], down = up.map(v => -v) as V3;
  const grow = (cs: CrossSection) => radialPad > 0 ? cs.offset(radialPad, 'Miter', 2) : cs;
  // bare side actuator (slide switch lever, rotary dial): its face clears out through the wall
  if (sidePort(q) && (q.bare || q.own)) {
    const tip = q.hull!.rotate(up), z = tip.boundingBox().max[2];
    return grow(tip.project()).extrude(PLUG_LEN).translate([0, 0, z + PLUG_GAP]).rotate(down);
  }
  const sk = (q.portBits ?? []).find(b => b.wall === q.port) ?? (q.bits ?? []).find(b => b.wall === q.port);
  if (sk) {
    const cs = polyOf(CrossSection, sk.plan);
    if (!cs.isEmpty()) {
      const tip = cs.extrude(Math.max(0.5, sk.hi - sk.lo)).translate([0, 0, sk.lo]).rotate(up);
      const face = tip.project(), tb = tip.boundingBox(), fb = face.bounds();
      const mouth = socketMouth(q, sk, onX, s);
      const across = onX ? fb.max[1] - fb.min[1] : fb.max[0] - fb.min[0];
      const tall = mouth ? mouth.z1 - mouth.z0 : (onX ? fb.max[0] - fb.min[0] : fb.max[1] - fb.min[1]);
      const what = sk.what ?? socketByShape(across, tall);
      const zMid = mouth ? -s * (mouth.z0 + mouth.z1) / 2 : undefined;
      const plugCS = what && PLUG_SPEC[what]
        ? specRect(CrossSection, face, onX, what, zMid, 2 * radialPad)
        : grow(gripOfFace(CrossSection, face, onX, undefined, zMid).offset(-CLEAR));
      return plugCS.extrude(PLUG_LEN).translate([0, 0, tb.max[2] + PLUG_GAP]).rotate(down);
    }
  }
  // non-threaded connector without a detected socket bit (standalone TRS or barrel jack): nose face + gripOf
  const tip = noseOfPart(m, q).rotate(up), face = tip.project(), tb = tip.boundingBox(), fb = face.bounds();
  const fw = fb.max[0] - fb.min[0], fh = fb.max[1] - fb.min[1];
  const what = socketByShape(onX ? fh : fw, onX ? fw : fh);
  const plugCS = what && PLUG_SPEC[what]
    ? specRect(CrossSection, face, onX, what, undefined, 2 * radialPad)
    : grow(Math.min(fw, fh) <= 2 * JACK_PLUG_R ? gripOfFace(CrossSection, face, onX, undefined).offset(-CLEAR) : face);
  return plugCS.extrude(PLUG_LEN).translate([0, 0, tb.max[2] + PLUG_GAP]).rotate(down);
}

/** size: the grill hole size (smaller where the window cannot hold it). wall: the case wall's thickness (a socket's nose stands in it). */
export function openings(m: ManifoldToplevel, parts: Part[], { grill: size, wall, soft = 0 }: { grill: number; wall: number; soft?: number }) {
  const { Manifold, CrossSection } = m;
  const hulls = parts.map(q => hullOf(m, q).transform(q.matrix as never));
  const none = Manifold.cube(1).subtract(Manifold.cube(1)), tall = (cs: CrossSection) => cs.isEmpty() ? none : cs.extrude(BIG);   // extruding (or trimming) nothing gives an INVALID solid that empties every boolean it touches
  // a grill is the window with bars left in: slots across its short side, or whole round holes / hexagons on a staggered grid. g is the
  // hole size (slots 0.8 of it wide, hexagons twice it across); the bars between stay 1.6 / 1.5 / 1.2 mm whatever the size
  const grill = (win: CrossSection, kind: number) => {
    const { min, max } = win.bounds(), mid = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2], wide = max[0] - min[0] > max[1] - min[1];
    // a hole is never bigger than the window can hold whole: a light's 1.6 mm slot still gets its row of holes
    const short = Math.min(max[0] - min[0], max[1] - min[1]) - 0.4, g = kind === -5 ? Math.min(size, short) : kind === -6 ? Math.min(size, short * Math.sqrt(3) / 4) : size;
    if (kind === -4) {
      const slot = 0.8 * g, step = slot + 1.6, n = Math.floor(((wide ? max[0] - min[0] : max[1] - min[1]) - slot) / 2 / step);
      return win.intersect(CrossSection.union(Array.from({ length: 2 * n + 1 }, (_, i) => CrossSection.square(wide ? [slot, BIG] : [BIG, slot], true).translate(wide ? [mid[0] + (i - n) * step, mid[1]] : [mid[0], mid[1] + (i - n) * step]))));
    }
    const cell = kind === -5 ? CrossSection.circle(g / 2, 24) : CrossSection.circle(2 * g / Math.sqrt(3), 6).rotate(30), pitch = kind === -5 ? g + 1.5 : 2 * g + 1.2, rise = pitch * Math.sqrt(3) / 2;
    const cells: CrossSection[] = [];
    for (let j = -Math.ceil((max[1] - min[1]) / 2 / rise); j * rise <= (max[1] - min[1]) / 2; j++)
      for (let i = -Math.ceil((max[0] - min[0]) / 2 / pitch) - 1; i * pitch <= (max[0] - min[0]) / 2; i++) cells.push(cell.translate([mid[0] + (i + (j & 1) / 2) * pitch, mid[1] + j * rise]));
    return CrossSection.union(CrossSection.compose(cells).intersect(win).decompose().filter(c => c.area() > 0.98 * cell.area()));   // whole cells only: no slivers on the outline
  };
  const poly = (plan: number[]) => polyOf(CrossSection, plan);
  const bitSolid = (bit: Bit) => { const cs = poly(bit.plan); return cs.isEmpty() ? none : cs.extrude(Math.max(0.5, bit.hi - bit.lo)).translate([0, 0, bit.lo]); };
  const out = outPort;
  const wallSides = (q: Part) => [...new Set([...(out(q) ? [q.port!] : []), ...(q.bits ?? []).filter(b => b.on !== false && b.wall).map(b => b.wall!)])];
  /** The part less the last `by` mm of its open end, in the plate's frame, with its clearance: nothing if that is all of it. */
  const back = (q: Part, by: number, code = q.port!) => {
    const { b, onX, s } = facing(q, code), end = s > 0 ? b.max[onX ? 0 : 1] : -b.min[onX ? 0 : 1], rest = q.hull!.trimByPlane(onX ? [-s, 0, 0] : [0, -s, 0], by - end);
    return rest.isEmpty() ? undefined : rest.transform(q.matrix as never).minkowskiSum(Manifold.cube(2 * CLEAR, true));
  };
  const backSides = (q: Part, i: number) => {
    const codes = wallSides(q);
    if (!codes.length) return undefined;
    let rest = q.hull!, trimmed = false;
    for (const code of codes) {
      // a socket stands in the wall only as far as it stands past its board: one flush with the board's edge puts the
      // board's edge at the wall's inside, not a wall's thickness into it, so the wall keeps all but the socket's own opening
      if (code === q.port && ownSocks[i].length) continue;
      const own = code === q.port ? undefined : Math.min(...(q.bits ?? []).filter(t => t.on !== false && t.wall === code).map(t => t.past ?? Infinity));
      const { b, onX, s } = facing(q, code), by = Math.min(own ?? Infinity, wall + 2 * CLEAR + (q.mount && code === q.port ? q.mount[1] - SKIN - CLEAR : 0));
      if (by <= 1e-6) continue;
      const end = s > 0 ? b.max[onX ? 0 : 1] : -b.min[onX ? 0 : 1];
      rest = rest.trimByPlane(onX ? [-s, 0, 0] : [0, -s, 0], by - end);
      trimmed = true;
      if (rest.isEmpty()) return undefined;
    }
    return trimmed ? rest.transform(q.matrix as never).minkowskiSum(Manifold.cube(2 * CLEAR, true)) : undefined;
  };
  /** A panel-mount part's threaded nose as a rod along its axis, from just behind its shoulder: the hole it needs, `long` mm of it. */
  const rod = (q: Part, long: number) => {
    const { b, onX, s } = facing(q), a = onX ? 0 : 1, at: V3 = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2], r = q.mount![0] / 2 + 0.15;
    at[a] = (s > 0 ? b.max[a] : b.min[a]) - s * (q.mount![1] + 0.5);
    return Manifold.cylinder(long, r, r, 48).rotate(onX ? [0, 90 * s, 0] : [-90 * s, 0, 0]).translate(at);
  };
  const jackPocket = (q: Part, fromTip = false) => jackPocketOf(m, q, wall, fromTip);
  const threaded = threadedPort;
  const nose = (q: Part) => noseOfPart(m, q);
  // nothing plugs into a snug part from outside: no grip pocket, the hole is the nose plus CLEAR
  const snug = (q: Part) => !!q.snug && [-2, -3].includes(q.port ?? 0) && !threaded(q);
  const side = sidePort;
  const noseOf = new Map<Part, Manifold>(), getNose = (q: Part) => { let n = noseOf.get(q); if (!n) noseOf.set(q, n = nose(q)); return n; };
  // own wall sockets cut individually via cutBit unless an end port's single protruding nose already won that wall and isolated that exact socket
  const ownSockets = (q: Part) => {
    if (!out(q) || threaded(q) || snug(q) || side(q) && (q.bare || q.own)) return [];
    const socks = (q.portBits ?? []).filter(b => b.wall === q.port);
    if (!socks.length) return [];
    if (!side(q) && socks.length === 1) {
      const tip = getNose(q), rOwn = tip !== q.hull ? noseRun(q, q.port!) : 0;
      if (tip !== q.hull && WALL_PORTS.every(c => c === q.port || noseRun(q, c) <= rOwn + 1e-6)) {
        const { onX, s } = facing(q), up: V3 = onX ? [0, -90 * s, 0] : [90 * s, 0, 0], cs = poly(socks[0].plan);
        if (!cs.isEmpty()) {
          const nb = tip.rotate(up).project().bounds(), bb = cs.extrude(Math.max(0.5, socks[0].hi - socks[0].lo)).translate([0, 0, socks[0].lo]).rotate(up).project().bounds();
          const ax = onX ? 1 : 0, nw = nb.max[ax] - nb.min[ax], bw = bb.max[ax] - bb.min[ax];
          if (nw <= bw + 0.05 && Math.min(nb.max[ax], bb.max[ax]) - Math.max(nb.min[ax], bb.min[ax]) >= 0.7 * bw) return [];
        }
      }
    }
    return socks;
  };
  const ownSocks = parts.map(ownSockets);
  // When ownSocks[i] has protruding sockets, build grown/shy from the non-protruding board hull + each socket solid separately,
  // so q.hull's 3D convex bridge between protruding sockets and board corners never carves extra wall beside a socket.
  const splitOwn = (q: Part, i: number) => {
    const os = ownSocks[i];
    if (!os.length) return undefined;
    const protruding = [...os, ...(q.bits ?? []).filter(b => b.on !== false && b.wall && b.wall !== q.port)].filter(b => (b.past ?? 0) > 1e-6);
    if (!protruding.length) return undefined;
    const boxes = protruding.map(b => {
      const { onX, s } = facing(q, b.wall!), [x0, x1, y0, y1] = bitBox(b.plan), a = onX ? 0 : 1;
      const tip = s > 0 ? (a === 0 ? x1 : y1) : (a === 0 ? x0 : y0);
      return { b, onX, s, a, x0, x1, y0, y1, tip, base: tip - s * b.past! };
    });
    const P = q.points, kept: V3[] = [];
    for (let i = 0; i + 2 < P.length; i += 3) {
      const px = P[i], py = P[i + 1], pz = P[i + 2];
      if (!boxes.some(k => px >= k.x0 - 0.1 && px <= k.x1 + 0.1 && py >= k.y0 - 0.1 && py <= k.y1 + 0.1 && pz >= k.b.lo - 0.1 && pz <= k.b.hi + 0.1 && k.s * ((k.a === 0 ? px : py) - k.base) > 0.05))
        kept.push([px, py, pz]);
    }
    const bodyH = kept.length >= 4 ? Manifold.hull(kept) : q.hull!;
    const bodyG = bodyH.transform(q.matrix as never).minkowskiSum(Manifold.cube(2 * CLEAR, true));
    const lim = wall + 2 * CLEAR, sockG: Manifold[] = [], shyParts: Manifold[] = [bodyG];
    for (const k of boxes) {
      const sld = bitSolid(k.b);
      if (sld.isEmpty()) continue;
      sockG.push(sld.transform(q.matrix as never).minkowskiSum(Manifold.cube(2 * CLEAR, true)));
      if (k.b.past! > lim + 1e-6) {
        const trimmed = sld.trimByPlane(k.onX ? [-k.s, 0, 0] : [0, -k.s, 0], lim - k.s * k.tip);
        if (!trimmed.isEmpty()) shyParts.push(trimmed.transform(q.matrix as never).minkowskiSum(Manifold.cube(2 * CLEAR, true)));
      }
    }
    return { grown: Manifold.union([bodyG, ...sockG]), shy: Manifold.union(shyParts) };
  };
  const splits = parts.map(splitOwn);
  // what the case is carved out for. A panel-mount part (a jack with a nut) is carved only as far as its shoulder: past that the wall gets
  // a hole the size of its thread, not of the whole part, so there is wall for the nut to clamp. A snug part stops at the wall's inside
  // so its hull does not widen the opening through the wall
  // grown piece by piece: minkowski of a union is the union of each piece's, and manifold takes ~0.8 s over a knob's non-convex
  // body + stem where it takes ~5 ms over each convex piece
  const grow = (q: Part, h: Manifold) => q.stem === undefined && !q.pieces?.length ? h.minkowskiSum(Manifold.cube(2 * CLEAR, true)) : Manifold.union(piecesOf(m, q).map(c => c.transform(q.matrix as never).minkowskiSum(Manifold.cube(2 * CLEAR, true))));
  const grown = hulls.map((h, i) => splits[i]?.grown || (threaded(parts[i]) && back(parts[i], parts[i].mount![1])) || (snug(parts[i]) && back(parts[i], wall + 2 * CLEAR)) || grow(parts[i], h));
  const upH = soft ? BIG : 60;
  const gripOf = (face: CrossSection, onX: boolean, what?: string, zMid?: number) => gripOfFace(CrossSection, face, onX, what, zMid);
  const port = (q: Part, idx: number) => {
    if (q.port! > 0) return Manifold.cylinder(upH, q.port! / 2, q.port! / 2, 48);
    if (WINDOWS.includes(q.port!)) {
      // the window is over the screen, not the whole board: the outline of the part's top 1.2 mm (the glass on a display module), 0.5 in
      // from its edge so the case holds it. A part whose top is a small thing on a big board (a connector) gets its outline less 1 instead
      // its top faces fall in islands, each taken whole (a ring's top is one window, not a slot round a loose disc): the biggest is the glass, 0.5 in so the case holds it; each other (a button, a joystick) its own hole, 0.5 round
      const g = q.glass ?? new Float32Array(), board = q.hull!.project();
      if (q.loose) return board.offset(-1).extrude(upH);
      const minMain = 0.25 * board.area();
      let isles: CrossSection[];
      if (g.length) {
        const nT = Math.floor(g.length / 6);
        let polys: [number, number][][];
        if (nT > 128) {
          // Every 2D union island lies inside one connected component of triangle AABBs: skip Clipper2 when no AABB reaches 0.25 * board.area(), and drop isolated AABBs <= 3 mm^2.
          const par = new Int32Array(nT); for (let i = 0; i < nT; i++) par[i] = i;
          const find = (i: number): number => { while (par[i] !== i) { par[i] = par[par[i]]; i = par[i]; } return i; };
          const vOwner = new Map<number, number>(), SHIFT = 2097152, SPAN = 4194304;
          for (let t = 0; t < nT; t++) for (let k = 0; k < 6; k += 2) {
            const qx = Math.round(g[t * 6 + k] * 1e3) || 0, qy = Math.round(g[t * 6 + k + 1] * 1e3) || 0;
            if (qx <= -SHIFT || qx >= SHIFT || qy <= -SHIFT || qy >= SHIFT) continue;
            const pk = (qx + SHIFT) * SPAN + (qy + SHIFT), prev = vOwner.get(pk);
            if (prev === undefined) vOwner.set(pk, t); else par[find(t)] = find(prev);
          }
          const compIdx = new Int32Array(nT).fill(-1), boxes: [number, number, number, number][] = [];
          for (let t = 0; t < nT; t++) {
            const r = find(t);
            let ci = compIdx[r];
            if (ci < 0) { ci = boxes.length; compIdx[r] = ci; boxes.push([Infinity, -Infinity, Infinity, -Infinity]); }
            compIdx[t] = ci;
            const bx = boxes[ci], x0 = g[t * 6], y0 = g[t * 6 + 1], x1 = g[t * 6 + 2], y1 = g[t * 6 + 3], x2 = g[t * 6 + 4], y2 = g[t * 6 + 5];
            bx[0] = Math.min(bx[0], x0, x1, x2); bx[1] = Math.max(bx[1], x0, x1, x2);
            bx[2] = Math.min(bx[2], y0, y1, y2); bx[3] = Math.max(bx[3], y0, y1, y2);
          }
          const mC = boxes.length, cPar = new Int32Array(mC); for (let i = 0; i < mC; i++) cPar[i] = i;
          const cFind = (i: number): number => { while (cPar[i] !== i) { cPar[i] = cPar[cPar[i]]; i = cPar[i]; } return i; };
          const ord = Array.from({ length: mC }, (_, i) => i).sort((a, b) => boxes[a][0] - boxes[b][0]);
          for (let i = 0; i < mC; i++) {
            const a = ord[i], ba = boxes[a];
            for (let j = i + 1; j < mC && boxes[ord[j]][0] <= ba[1]; j++) {
              const bb = boxes[ord[j]];
              if (bb[2] <= ba[3] && ba[2] <= bb[3]) cPar[cFind(ord[j])] = cFind(a);
            }
          }
          for (let i = 0; i < mC; i++) { const r = cFind(i); if (r !== i) { const br = boxes[r], bi = boxes[i]; br[0] = Math.min(br[0], bi[0]); br[1] = Math.max(br[1], bi[1]); br[2] = Math.min(br[2], bi[2]); br[3] = Math.max(br[3], bi[3]); } }
          let maxA = 0;
          const keepC = new Uint8Array(mC);
          for (let i = 0; i < mC; i++) if (cPar[i] === i) { const bx = boxes[i], ar = (bx[1] - bx[0]) * (bx[3] - bx[2]); if (ar > maxA) maxA = ar; if (ar > 3 || ar >= minMain) keepC[i] = 1; }
          if (maxA < minMain) return board.offset(-1).extrude(upH);
          polys = [];
          for (let t = 0; t < nT; t++) if (keepC[cFind(compIdx[t])]) polys.push([[g[t * 6], g[t * 6 + 1]], [g[t * 6 + 2], g[t * 6 + 3]], [g[t * 6 + 4], g[t * 6 + 5]]]);
        } else {
          polys = Array.from({ length: nT }, (_, t) => [[g[t * 6], g[t * 6 + 1]], [g[t * 6 + 2], g[t * 6 + 3]], [g[t * 6 + 4], g[t * 6 + 5]]]);
        }
        isles = polys.length ? new CrossSection(polys as never, 'Positive').decompose().map(i => i.hull()).sort((a, b) => b.area() - a.area()) : [];
      } else {
        const pts = q.points, nP = Math.floor(pts.length / 3);
        let top = -Infinity;
        for (let i = 0; i < nP; i++) if (pts[i * 3 + 2] > top) top = pts[i * 3 + 2];
        const ring: [number, number][] = [];
        for (let i = 0; i < nP; i++) if (pts[i * 3 + 2] > top - 1.2) ring.push([pts[i * 3], pts[i * 3 + 1]]);
        isles = [CrossSection.hull([ring] as never)];
      }
      if (!isles.length || isles[0].area() < minMain) return board.offset(-1).extrude(upH);   // a loose part, or a small top on a big board: its outline less 1
      return CrossSection.union([isles[0].offset(-0.5), ...isles.slice(1).filter(i => i.area() > 3).map(i => i.offset(0.5))]).extrude(upH);
    }
    if (q.port! <= -4 && q.port! >= -6) { const g = grill(q.hull!.project().offset(-1), q.port!); return g.isEmpty() ? none : g.extrude(upH); }
    if (threaded(q)) return soft ? rod(q, 60).add(jackPocket(q)) : rod(q, 60);
    // out through a wall: named/detected bits on that wall each get their own cutBit hole; otherwise the protruding nose on all four walls,
    // except bare side parts (slide switches whose lever travels, rotary dials) and standalone side connectors where the whole face is the socket
    const { onX, s } = facing(q), up: V3 = onX ? [0, -90 * s, 0] : [90 * s, 0, 0];
    if (side(q) && (q.bare || q.own)) return q.hull!.rotate(up).project().offset(1.5).extrude(60).rotate(up.map(v => -v) as V3);
    const os = ownSocks[idx];
    if (os.length === 1) return cutBit(q, os[0]);
    if (os.length > 1) {
      const pcs = os.flatMap(b => wallCuts(q, b, up, onX)), zs = [...new Set(pcs.map(c => c[1]))].sort((a, b) => a - b);
      const close = (cs: CrossSection) => cs.offset(TWO_PERIM / 2, 'Round').offset(-TWO_PERIM / 2, 'Round');
      return zs.length ? Manifold.union(zs.map(z => close(CrossSection.union(pcs.filter(c => c[1] <= z).map(c => c[0]))).extrude(60).translate([0, 0, z]))).rotate(up.map(v => -v) as V3) : none;
    }
    // a socket set back from the wall (a board stacked under a bigger one: the wall forms at that one) has a pocket from its face out, as wide
    // as a plug's grip: a USB-C plug's is 12.35 x 6.5 at most (USB-C spec), 1.7 and 1.6 round its 8.94 x 3.26 socket, so 2.2 with air, square
    // cornered as the grip is. A socket at the wall has its face outside it already: the pocket starts past the case and changes nothing
    const tip = getNose(q).rotate(up), face = tip.project(), tb = tip.boundingBox(), z = tb.max[2];
    if (snug(q)) return face.offset(CLEAR / 2, 'Round').extrude(60).rotate(up.map(v => -v) as V3);
    const fb = face.bounds(), fw = fb.max[0] - fb.min[0], fh = fb.max[1] - fb.min[1];
    const noseWhat = q.portBits?.find(b => b.wall === q.port)?.what ?? socketByShape(onX ? fh : fw, onX ? fw : fh);
    if (!soft) return face.offset(1.5).extrude(60).add(gripOf(face, onX, noseWhat).extrude(60).translate([0, 0, z])).rotate(up.map(v => -v) as V3);
    // soft: ensure a real USB-C (12.4 x 6.5), micro-USB (10.6 x 8.5), HDMI (20 x 10) or TRS (10 round) plug passes cleanly from socket face out through the flared wall and roll
    const from = Math.min(0, tb.min[2]);
    const fcx = (fb.min[0] + fb.max[0]) / 2, fcy = (fb.min[1] + fb.max[1]) / 2;
    const fullTip = q.hull!.rotate(up), ftb = fullTip.boundingBox(), zFull = ftb.max[2];
    const tipSlice = fullTip.trimByPlane([0, 0, 1], zFull - 1.5);
    const sb = tipSlice.isEmpty() ? fullTip.project().bounds() : tipSlice.project().bounds();
    const scx = (sb.min[0] + sb.max[0]) / 2, scy = (sb.min[1] + sb.max[1]) / 2;
    const fullW = fullTip.project().bounds(), wFull = fullW.max[0] - fullW.min[0], hFull = fullW.max[1] - fullW.min[1];
    const plugAt = (cx: number, cy: number, bw: number, bh: number) => Math.max(bw, bh) >= 1.5 * Math.min(bw, bh)
      ? CrossSection.square([bw >= bh ? Math.max(fw + 4.4, 13.0) : Math.max(fw + 4.4, 7.4), bw >= bh ? Math.max(fh + 4.4, 7.4) : Math.max(fh + 4.4, 13.0)], true).translate([cx, cy])
      : CrossSection.circle(Math.max(Math.min(Math.min(fw, fh) / 2 + 1.5, 6.2), 5.8), 32).translate([cx, cy]);
    const plugCS = plugAt(fcx, fcy, fw, fh).add(plugAt(scx, scy, wFull, hFull));
    const pocketCS = (Math.min(fw, fh) <= 10 ? gripOf(face, onX, noseWhat) : face.offset(1.5)).add(plugCS);
    const pStart = Math.max(from, z - 0.1);
    return face.offset(1.5).extrude(z - from + 60).translate([0, 0, from]).add(pocketCS.extrude(z - pStart + 60).translate([0, 0, pStart])).rotate(up.map(v => -v) as V3);
  };
  const center = (plan: number[]): [number, number] => {
    const [x0, x1, y0, y1] = bitBox(plan);
    return [(x0 + x1) / 2, (y0 + y1) / 2];
  };
  const wallCuts = (q: Part, bit: Bit, up: V3, onX: boolean): [CrossSection, number, number][] => {
    const cs = poly(bit.plan);
    if (cs.isEmpty()) return [];
    const tip = cs.extrude(Math.max(0.5, bit.hi - bit.lo)).translate([0, 0, bit.lo]).rotate(up), face = tip.project(), tb = tip.boundingBox();
    // centre PLUG_SPEC on the socket's metal shell mouth (excluding THT solder legs behind the face)
    let zMid: number | undefined;
    if (bit.what && PLUG_SPEC[bit.what]) {
      const s = bit.wall === -2 || bit.wall === -7 ? 1 : -1;
      const mouth = socketMouth(q, bit, onX, s);
      if (mouth) zMid = -s * (mouth.z0 + mouth.z1) / 2;
    }
    const from = Math.min(tb.min[2], tb.max[2] - wall - 2), grip = gripOf(face, onX, bit.what, zMid);
    if (!soft) return [[face.offset(1.5), from, 60], [grip, tb.max[2], 60]];
    const fb = face.bounds(), fw = fb.max[0] - fb.min[0], fh = fb.max[1] - fb.min[1], fcx = (fb.min[0] + fb.max[0]) / 2, fcy = (fb.min[1] + fb.max[1]) / 2;
    const plugCS = Math.max(fw, fh) >= 1.5 * Math.min(fw, fh)
      ? CrossSection.square([fw >= fh ? Math.max(fw + 4.4, 13.0) : Math.max(fw + 4.4, 7.2), fw >= fh ? Math.max(fh + 4.4, 7.2) : Math.max(fh + 4.4, 13.0)], true).translate([fcx, fcy])
      : CrossSection.circle(Math.max(Math.hypot(fw, fh) / 2 + 2.2, 5.4), 32).translate([fcx, fcy]);
    return [[face.offset(1.5), from, tb.max[2] - from + 60], [grip.add(plugCS), tb.max[2], 60]];
  };
  const cutBit = (q: Part, bit: Bit) => {
    if (bit.wall !== undefined) {
      const { onX, s } = facing(q, bit.wall), up: V3 = onX ? [0, -90 * s, 0] : [90 * s, 0, 0], pcs = wallCuts(q, bit, up, onX);
      if (!pcs.length) return none;
      return pcs[0][0].extrude(pcs[0][2]).translate([0, 0, pcs[0][1]]).add(pcs[1][0].extrude(pcs[1][2]).translate([0, 0, pcs[1][1]])).rotate(up.map(v => -v) as V3);
    }
    if (bit.kind === 'light' || bit.kind === 'mic' || bit.kind === 'sensor') {
      const [cx, cy] = center(bit.plan), r = bit.kind === 'light' ? 0.8 : bit.kind === 'mic' ? 0.6 : 1;
      return Number.isFinite(cx) ? Manifold.cylinder(upH, r, r, 32).translate([cx, cy, bit.down ? bit.hi - upH : bit.lo]) : none;
    }
    const cs = poly(bit.plan);
    if (cs.isEmpty()) return none;
    if (bit.kind === 'sound') { const g = grill(cs, -4); return g.isEmpty() ? none : g.extrude(upH).translate([0, 0, bit.down ? bit.hi - upH : bit.lo]); }
    const h = bit.kind === 'shaft' ? Math.max(upH, bit.hi - bit.lo + 10) : upH;
    return cs.offset(CLEAR, 'Round').extrude(h).translate([0, 0, bit.lo]);
  };
  const shafts = parts.map(q => {
    const ss = (q.bits ?? []).filter(b => b.on !== false && b.kind === 'shaft' && b.hi > b.lo).flatMap(b => {
      const cs = poly(b.plan);
      return cs.isEmpty() ? [] : [cs.extrude(b.hi - b.lo).translate([0, 0, b.lo]).transform(q.matrix as never)];
    });
    return ss.length ? Manifold.union(ss) : undefined;
  });
  const opens: Opening[] = [];
  parts.forEach((q, i) => {
    if (q.port) opens.push({ part: q, solid: port(q, i).transform(q.matrix as never), code: q.port, up: faceUp(q.port), ...(ownSocks[i].length ? { own: true as const } : {}) });
    for (const bit of q.bits ?? []) {
      if (bit.on === false || bit.wall && bit.wall === q.port) continue;
      const solid = cutBit(q, bit);
      if (!solid.isEmpty()) opens.push({ part: q, solid: solid.transform(q.matrix as never), bit, up: !bit.wall });
    }
  });
  const ports = opens.filter(o => o.code !== undefined).map(o => o.solid);
  // a socket, jack or lever wants to be level with the OUTSIDE of the wall. The wall is drawn round what the parts need, so for the outline
  // such a part counts as ending a wall's thickness short ("shy"); the end that then stands in the wall is its "nose"
  // (a panel-mount part stands SKIN of wall in front of its shoulder instead, its thread out past that for the nut)
  const shy = parts.map((q, i) => splits[i]?.shy || backSides(q, i) || grown[i]);
  return { hulls, grown, ports, opens, shy, shafts, rod, jackPocket, threaded, none, tall };
}
