// Where a part goes when it is added: the cheapest place that gives it what it wants (kind.ts says what that is).
import * as THREE from 'three';
import type { Manifold, ManifoldToplevel } from 'manifold-3d';
import { PRESETS } from './boards';
import { SWITCHES, stabsOf, type Key, type Part } from './geom';
import { CLEAR, PLUG_SPEC, SKIN } from './openings';
import { S, parts, type Design, type Placed, type Spot } from './state';

export const OUT = [-2, -3, -7, -8];                              // openings out through a wall: past the long side's two ends, past the short side's two
const RAISE = 1000, STEP = 3, WIRE = 5, DEEP = 10, BURIED_RE = /sits \d+ mm inside the case: move it closer to a wall\./;

type P = [number, number];
function rayExit(polys: P[][], ox: number, oy: number, dx: number, dy: number) {
  let far = -Infinity, hits = 0;
  for (const ring of polys) for (let i = 0, n = ring.length; i < n; i++) {
    const [ax, ay] = ring[i], [bx, by] = ring[(i + 1) % n], ex = bx - ax, ey = by - ay, det = dx * ey - dy * ex, rx = ax - ox, ry = ay - oy, u = Math.abs(det) < 1e-10 ? -1 : (rx * dy - ry * dx) / det;
    if (u >= -1e-7 && u <= 1 + 1e-7) { far = Math.max(far, (rx * ey - ry * ex) / det); hits++; }
  }
  return hits >= 2 && far > 0 ? far : 0;
}
const cross = (o: P, a: P, b: P) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
/** Convex hull of 2D points, and its area. */
function hull(pts: P[]) {
  const s = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]), h: P[] = [];
  for (const half of [s, [...s].reverse()]) { const from = h.length; for (const q of half) { while (h.length - from >= 2 && cross(h[h.length - 2], h[h.length - 1], q) <= 0) h.pop(); h.push(q); } h.pop(); }
  return h;
}
const hullArea = (pts: P[]) => { const h = hull(pts); return h.reduce((a, q, i) => a + cross([0, 0], q, h[(i + 1) % h.length]), 0) / 2; };
const setbackOf = (mount?: number[]) => {
  const cl = S.p.finish === 'classic', roll = cl ? 2 : Math.min(S.p.soft * 0.6, 5), tuck = S.p.hinge && !PRESETS[S.p.preset]?.one || cl ? 0 : S.p.soft * 0.6;
  return S.p.soft <= 0 ? 0 : Math.max(0, (S.p.finish !== 'poly' && !tuck && roll <= S.p.plate ? Math.max(S.p.wall, roll + 0.15) : (tuck || roll) + S.p.wall) + CLEAR - (mount ? S.p.wall + mount[1] - SKIN : 0));
};
const boxOf = (mesh: THREE.Mesh) => (mesh.updateMatrix(), new THREE.Box3().copy(mesh.geometry.boundingBox!).applyMatrix4(mesh.matrix));
const corners = (x: number, y: number, w: number, h: number): P[] => [[x - w / 2, y - h / 2], [x + w / 2, y - h / 2], [x + w / 2, y + h / 2], [x - w / 2, y + h / 2]];
/** Does the rectangle w x h at (x, y) reach within (hx, hy) of the key's centre, measured in the key's own turned frame? */
function over(k: Key, x: number, y: number, w: number, h: number, hx: number, hy: number) {
  const n = Math.hypot(k.m[0], k.m[1]), c = k.m[0] / n, s = k.m[1] / n, dx = x - k.x, dy = y - k.y;
  return Math.abs(c * dx + s * dy) < (Math.abs(c) * w + Math.abs(s) * h) / 2 + hx && Math.abs(c * dy - s * dx) < (Math.abs(s) * w + Math.abs(c) * h) / 2 + hy;
}

// the keys of the halves a part sits in (side: 0 both, 1 the right only, 2 the left only), each once: a key removed from one half only is still under the other's plate
const halves = (side = 0) => { const R = S.last!, L = S.last!.left ?? R; return side === 1 ? [R] : side === 2 ? [L] : [R, L]; };
const uniqKeys = (ks: Key[]) => ks.filter((k, i, all) => all.findIndex(q => q.id === k.id) === i);
const keysOf = (side = 0) => uniqKeys(halves(side).flatMap(h => h.keys));
/** Is this part under a keycap (its plan within a cap's half width + 1 of a key's centre, in the key's own turned frame)? */
export function underKeys(mesh: THREE.Mesh, side = 0) {
  const b = boxOf(mesh), pitch = S.p.pitch, x = (b.min.x + b.max.x) / 2, y = (b.min.y + b.max.y) / 2, w = b.max.x - b.min.x, h = b.max.y - b.min.y;
  return keysOf(side).some(k => over(k, x, y, w, h, (k.w ?? 1) * pitch / 2 + 1, (k.h ?? 1) * pitch / 2 + 1));
}

/** The turn that points a part's wall opening at the back wall (+y); 0 for a part with none. */
function facing(port: number, size: THREE.Vector3) {
  if (!OUT.includes(port)) return 0;
  const onX = (port > -4) === (size.x > size.y), sign = port === -2 || port === -7 ? 1 : -1;
  return onX ? sign * Math.PI / 2 : sign > 0 ? 0 : Math.PI;
}

/** The wall opening a part faces out through: its main wall port, or its first active wall bit (e.g. a display's USB-C). */
const wallPort = (q: { port: number; bits?: { wall?: number; on: boolean }[] }) => OUT.includes(q.port) ? q.port : q.bits?.find(b => b.on !== false && b.wall)?.wall ?? 0;

/** An enclosure's parts packed as small as they go: those with a socket in a row along the back wall, looking out; what does not fit there
 *  along the front, looking out the front; the rest in rows between, longest first, each turned the way that fits. Every width from the
 *  widest part to all in one row is tried, and the smallest footprint wins. ponytail: rows, not a full 2D pack; sockets on the back and front
 *  walls only (the sides when a case has more sockets than those two walls hold) */
export function arrange(gap = 3) {
  // a stack (a FeatherWing on its Feather, a HAT on its Pi: plans overlapping by over half the smaller) goes as one, its parts kept where
  // they are on one another, turned the way the one with a socket faces
  const plan = parts.map(q => boxOf(q.mesh)), area = (b: THREE.Box3) => (b.max.x - b.min.x) * (b.max.y - b.min.y), root = parts.map((_, i) => i);
  const top = (i: number): number => root[i] === i ? i : (root[i] = top(root[i]));
  for (let i = 0; i < parts.length; i++) for (let j = i + 1; j < parts.length; j++) {
    const [a, b] = [plan[i], plan[j]], over = Math.max(0, Math.min(a.max.x, b.max.x) - Math.max(a.min.x, b.min.x)) * Math.max(0, Math.min(a.max.y, b.max.y) - Math.max(a.min.y, b.min.y));   // in plan: a stack's parts are at different heights
    if (over > 0.5 * Math.min(area(a), area(b))) root[top(j)] = top(i);
  }
  const stacks = new Map<number, typeof parts>();
  parts.forEach((q, i) => stacks.set(top(i), [...stacks.get(top(i)) ?? [], q]));
  const all = [...stacks.values()].map(qs => {
    const lead = qs.find(q => !!wallPort(q)) ?? qs.reduce((a, b) => area(plan[parts.indexOf(b)]) > area(plan[parts.indexOf(a)]) ? b : a);
    const R = lead.mesh.rotation.z, c = Math.cos(-R), sn = Math.sin(-R), lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
    const members = qs.map(q => {
      const dx = q.mesh.position.x - lead.mesh.position.x, dy = q.mesh.position.y - lead.mesh.position.y, rel = q.mesh.rotation.z - R, sz = q.mesh.geometry.boundingBox!.getSize(new THREE.Vector3());
      const off = [c * dx - sn * dy, sn * dx + c * dy], half = [(Math.abs(Math.cos(rel)) * sz.x + Math.abs(Math.sin(rel)) * sz.y) / 2, (Math.abs(Math.sin(rel)) * sz.x + Math.abs(Math.cos(rel)) * sz.y) / 2];
      for (const k of [0, 1]) { lo[k] = Math.min(lo[k], off[k] - half[k]); hi[k] = Math.max(hi[k], off[k] + half[k]); }
      return { q, off, rel };
    });
    const size = new THREE.Vector3(hi[0] - lo[0], hi[1] - lo[1], 0), mid = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2];
    const wp = wallPort(lead), turn = facing(wp, lead.mesh.geometry.boundingBox!.getSize(new THREE.Vector3())), side = Math.abs(Math.sin(turn)) > 0.5;
    return { members, mid, size, turn, out: !!wp, w: side ? size.y : size.x, d: side ? size.x : size.y };
  });
  const out = all.filter(a => a.out).sort((a, b) => b.w - a.w), inner = all.filter(a => !a.out).sort((a, b) => Math.max(b.size.x, b.size.y) - Math.max(a.size.x, a.size.y));
  if (!all.length) return;
  type At = { a: (typeof all)[0]; x: number; y: number; turn: number; w: number; d: number };
  let best: { at: At[]; area: number } | undefined;
  const widest = Math.max(...all.map(a => Math.min(a.w, a.d)), ...out.map(a => a.w)), most = all.reduce((s, a) => s + Math.max(a.w, a.d) + gap, 0);
  for (let W = widest; W <= most + gap; W += 2) {
    // a row, left to right, its back edge on y0 (going down, -y): what fits on it and how deep it is
    const row = (items: { a: (typeof all)[0]; w: number; d: number; turn: number }[], y0: number, at: At[], backs: boolean) => {
      let x = 0, deep = 0; const put: typeof items = [];
      for (const it of items) { if (x + it.w > W + 0.01) break; put.push(it); x += it.w + gap; deep = Math.max(deep, it.d); }
      for (const [i, it] of put.entries()) { const left = put.slice(0, i).reduce((s, o) => s + o.w + gap, 0); at.push({ a: it.a, x: left + it.w / 2, y: backs ? y0 - it.d / 2 : y0 - deep + it.d / 2, turn: it.turn, w: it.w, d: it.d }); }
      return { put: put.length, deep };   // the row's parts are in `at`
    };
    const at: At[] = [];
    let y = 0, left = out.map(a => ({ a, w: a.w, d: a.d, turn: a.turn }));
    const back = row(left, y, at, true); left = left.slice(back.put); y -= back.deep + (back.put ? gap : 0);
    // the rest go between, deepest first, each into the first row with room left (a row is as deep as its first): landscape when the row
    // is wide enough, standing up when it is not
    // the back row is a shelf like the others: what is left of it after the sockets takes parts too
    const backW = at.reduce((s, t) => s + t.w + gap, 0), rows: { y: number; deep: number; x: number }[] = back.put ? [{ y: 0, deep: back.deep, x: backW }] : [];
    let fits = true;
    for (const a of [...inner].sort((p, q) => Math.min(q.size.x, q.size.y) - Math.min(p.size.x, p.size.y))) {
      const long = Math.max(a.size.x, a.size.y), short = Math.min(a.size.x, a.size.y), flat = a.size.x >= a.size.y;
      const ways = [{ w: long, d: short, turn: flat ? 0 : Math.PI / 2 }, { w: short, d: long, turn: flat ? Math.PI / 2 : 0 }].filter(o => o.w <= W + 0.01);
      if (!ways.length) { fits = false; break; }
      let r: (typeof rows)[0] | undefined, o = ways[0];
      for (const way of ways) { r = rows.find(r => r.x + way.w <= W + 0.01 && way.d <= r.deep + 0.01); if (r) { o = way; break; } }
      if (!r) { r = { y, deep: o.d, x: 0 }; rows.push(r); y -= o.d + gap; }
      at.push({ a, x: r.x + o.w / 2, y: r.y - o.d / 2, turn: o.turn, w: o.w, d: o.d }); r.x += o.w + gap;
    }
    if (!fits) continue;
    // the front row: sockets turned round to look out the front, their backs (the socket's far side) against the row above
    const front = left.map(it => ({ ...it, turn: it.turn + Math.PI }));
    if (front.length) { const r = row(front, y, at, false); if (r.put < front.length) continue; y -= r.deep; } else y += gap;
    // the smallest footprint, but not a stick: past 1.5 to 1 a case costs more the longer it gets (it is held, pocketed, put on a desk)
    const D = -y, area = W * D * (1 + 0.25 * Math.max(0, Math.max(W, D) / Math.min(W, D) - 1.5));
    if (!best || area < best.area - 0.5) best = { at, area };
  }
  if (!best) return;
  // centred on the origin, each on the enclosure's 2 mm seat
  const cx = (Math.min(...best.at.map(t => t.x - t.w / 2)) + Math.max(...best.at.map(t => t.x + t.w / 2))) / 2, cy = (Math.min(...best.at.map(t => t.y - t.d / 2)) + Math.max(...best.at.map(t => t.y + t.d / 2))) / 2;
  for (const t of best.at) {
    const c = Math.cos(t.turn), sn = Math.sin(t.turn), ms = t.a.members;
    const floor = Math.min(...ms.map(m => boxOf(m.q.mesh).min.z));    // the stack's lowest part on the 2 mm seat
    for (const m of ms) {
      const ox = m.off[0] - t.a.mid[0], oy = m.off[1] - t.a.mid[1];
      m.q.mesh.rotation.z = t.turn + m.rel;                                                                 // a flipped part stays flipped
      m.q.mesh.position.set(t.x - cx + c * ox - sn * oy, t.y - cy + sn * ox + c * oy, m.q.mesh.position.z + 2 - floor);
    }
  }
}

/** Put the part where it belongs. With a seat (`to`, a board's own place for its controller or jack) it takes that. Otherwise every
 *  place round and under the keys is priced: what it adds to the outline (the growth of the hull round keys and parts, so a bay between
 *  them is free), what it adds to the height and how far it is from the controller, and the cheapest wins, the furthest back among equals. So on a tented case a board
 *  goes under the keys, where there is height already, and on a flat one beside them. What opens through the top (a display, a light,
 *  a knob) is never under a key or in front of one; what opens through a wall is turned to face the back with nothing behind it. */
// a long key's stabilizer housings hang under the plate like switches: each counts as a key of its own, so nothing is put through one
const allKeys = (side = 0) => keysOf(side).flatMap(k => [k, ...stabsOf(k, S.p.sw).map(d => ({ ...k, x: k.x + d * k.m[0] / Math.hypot(k.m[0], k.m[1]), y: k.y + d * k.m[1] / Math.hypot(k.m[0], k.m[1]), w: 1 }))]);
const bodyOf = () => (SWITCHES[S.p.sw].hole + 2) / 2 + 1, deepOf = () => S.p.plate + SWITCHES[S.p.sw].below;
// the bottom of a key's switch, as deep as it reaches when it leans in a bowl
const floorOf = (k: Key) => k.m[14] - deepOf() * k.m[10] - 9 * Math.sqrt(1 - k.m[10] ** 2);

/** Does this part reach into the keys: over a switch and higher than its bottom? It would break the plate, so no part may sit there. */
export function inKeys(mesh: THREE.Mesh, side = 0) {
  if (S.p.mode === 'box' || !S.last) return false;
  // the switch's own hole less 1 mm, not the berth spot() keeps round it: a board's own seat for its jack sits closer than that (the
  // Ferris Sweep's jack board is 0.5 mm into a thumb switch's outline, 4 mm under the plate)
  const b = boxOf(mesh), hole = SWITCHES[S.p.sw].hole / 2 - 1, g = mesh.geometry.boundingBox!;
  // the part's own box, turned as it sits, in plan: its 8 corners, and the plan axes of its own x and y (a part on its side has one of them on edge)
  const pts = [0, 1, 2, 3, 4, 5, 6, 7].map(i => new THREE.Vector3(i & 1 ? g.max.x : g.min.x, i & 2 ? g.max.y : g.min.y, i & 4 ? g.max.z : g.min.z).applyMatrix4(mesh.matrix));
  const own = [0, 1].map(c => [mesh.matrix.elements[4 * c], mesh.matrix.elements[4 * c + 1]]).filter(([a, c]) => Math.hypot(a, c) > 1e-6);
  // apart along any axis of either (the switch's square, the part's box) is apart
  const apart = (k: Key) => {
    const n = Math.hypot(k.m[0], k.m[1]), u = [k.m[0] / n, k.m[1] / n], corners = [[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([a, c]) => [k.x + hole * (a * u[0] - c * u[1]), k.y + hole * (a * u[1] + c * u[0])]);
    return [u, [-u[1], u[0]], ...own].some(([ax, ay]) => {
      const on = (q: number[]) => q[0] * ax + q[1] * ay, a = pts.map(v => on([v.x, v.y])), c = corners.map(on);
      return Math.max(...a) <= Math.min(...c) || Math.max(...c) <= Math.min(...a);
    });
  };
  return allKeys(side).some(k => b.max.z > floorOf(k) - 0.5 && !apart(k));
}

export function spot(mesh: THREE.Mesh, { top, port = 0, to, stem, behind, side, mount, outward }: Spot & { outward?: boolean }) {
  const box = mesh.geometry.boundingBox!, size = box.getSize(new THREE.Vector3()), pitch = S.p.pitch;
  const keys = allKeys(side), tiles = S.p.soft > 0 ? uniqKeys(halves(side).flatMap(h => h.all ?? h.keys)) : keys;
  const Ms = halves(side).map(h => new THREE.Matrix4().fromArray(h.plate)), v = new THREE.Vector3();   // each half's own plate lift
  const straight = S.p.finish === 'classic' || (S.p.hinge && !PRESETS[S.p.preset]?.one);
  const softOut = S.p.soft > 0 ? S.p.soft * (straight ? 1 : 0.4) : 0;
  const mountOut = S.p.soft > 0 && mount ? Math.max(0, mount[1] - 1.2) : 0;
  const body = bodyOf(), edge = pitch / 2 + S.p.gap + 0.6 + S.p.wall + softOut + mountOut;   // edge: from a key's centre to the outside of the wall behind it
  // how high it can hang under some keys: 1 mm under the switches
  const hang = (under: Key[]) => Math.min(...under.map(floorOf)) - 1 - box.max.z;
  const room = (at: P[], z: number) => Math.min(...Ms.flatMap(M => at.map(([a, b]) => v.set(a, b, z + box.min.z).applyMatrix4(M).z)));   // how far off the floor it would hang there, as the case stands
  const wall = OUT.includes(port), shows = stem !== undefined || top !== undefined || !!port && !wall;
  // a knob's body under the plate, its stem up through it; a stem too short to clear the plate (a tactile switch's plunger) rises until its tip
  // stands 0.5 proud of the top, its body pocketed into the plate's underside
  const beside = stem !== undefined ? Math.max(-S.p.plate - 0.5 - stem, 0.5 - box.max.z) : (top ?? (shows ? -1 : -S.p.plate - 1)) - box.max.z;
  const onX = (port > -4) === (size.x > size.y), long = onX ? size.x : size.y, wide = onX ? size.y : size.x, face = facing(port, size);

  if (S.p.mode === 'box' && !to) {                                  // an enclosure has no keys: parts go in a row, left to right, backs on one line, on a 2 mm seat
    // after the ones before it, so laying them all out again goes in order
    const i = parts.findIndex(q => q.mesh === mesh), others = (i < 0 ? parts : parts.slice(0, i)).map(q => boxOf(q.mesh)), turned = Math.abs(Math.sin(face)) > 0.5, w = turned ? size.y : size.x, h = turned ? size.x : size.y;
    mesh.rotation.set(0, 0, face);
    mesh.position.set(others.length ? Math.max(...others.map(o => o.max.x)) + 4 + w / 2 : 0, -h / 2, 2 - box.min.z);
    return;
  }

  if (behind !== undefined) {                                       // a deck's parts: one row behind the keys, fronts on a line 2 mm off the caps, long side across; a socket looks out the back
    const xs = keys.map(k => k.x), lo = Math.min(...xs), h = wall ? long : Math.min(size.x, size.y);
    mesh.rotation.set(0, 0, wall ? face : size.y > size.x ? Math.PI / 2 : 0);
    mesh.position.set(lo + behind * (Math.max(...xs) - lo), Math.max(...keys.map(k => k.y)) + pitch / 2 + 2 + h / 2 + (wall ? softOut : 0), beside);
    return;
  }

  if (to) {                                                         // a seat it was given: beside the keys it sits just under the plate, under them it hangs below the switches
    // its footprint is the catalog part's, not the board's own: where a corner would foul a switch it moves toward the other half, up to 14 mm
    const [rawX, rawY, turn] = to;
    const w = turn ? long : wide, h = turn ? wide : long, ends = (x: number, y: number) => [...corners(x, y, w, h), [x, y] as P];
    const othersTo = S.p.soft > 0 ? parts.filter(q => q.mesh !== mesh).map(q => boxOf(q.mesh)) : [];
    const hitOther = (x: number, y: number) => othersTo.find(o => o.min.x < x + w / 2 + 1 && o.max.x > x - w / 2 - 1 && o.min.y < y + h / 2 + 1 && o.max.y > y - h / 2 - 1);
    const push = wall && to[3] === undefined ? softOut : 0;
    const sx = Math.round(Math.cos(turn * Math.PI / 2)), sy = Math.round(Math.sin(turn * Math.PI / 2));
    const px = rawX - sy * push, py = rawY + sx * push;
    const usePush = push > 0 && !hitOther(px, py);
    let x0 = usePush ? px : rawX, y = usePush ? py : rawY;
    const lean = S.p.soft > 0 ? deepOf() : 0;
    const fouls = (at: P[], x?: number, y2?: number) => S.p.soft > 0 && x !== undefined
      ? tiles.some(k => {
          const hx = body + ((k.w ?? 1) - 1) * pitch / 2, hy = body + ((k.h ?? 1) - 1) * pitch / 2;
          if (k.m[10] > 0.999) return over(k, x, y2!, w, h, hx, hy);
          const d = 2 * Math.sqrt(Math.max(0, 1 - k.m[10] * k.m[10]));
          return over(k, x, y2!, w, h, hx + d, hy + d) || over({ ...k, x: k.x - lean * k.m[8], y: k.y - lean * k.m[9] }, x, y2!, w, h, hx + d, hy + d);
        })
      : at.some(([a, b]) => keys.some(k => Math.abs(k.x - a) < body && Math.abs(k.y - b) < body));
    // when another part blocks a soft case's given seat, slide along the same wall away from it before falling to the grid
    const blocker = S.p.soft > 0 && to[3] === undefined ? hitOther(x0, y) : undefined;
    if (blocker) {
      const cs = keys.map(k => sx ? k.x : k.y), span = sx ? w : h, lo = Math.min(...cs) - pitch - span, hi = Math.max(...cs) + pitch + span;
      const v0 = sx ? x0 : y, dir = v0 < (sx ? blocker.min.x + blocker.max.x : blocker.min.y + blocker.max.y) / 2 ? -1 : 1;
      for (let d = 1; v0 - d >= lo || v0 + d <= hi; d++) {
        const s = [dir, -dir].find(s => { const v = v0 + s * d, cx = sx ? v : x0, cy = sx ? y : v; return v >= lo && v <= hi && !hitOther(cx, cy) && !fouls(ends(cx, cy), cx, cy); });
        if (s) { if (sx) x0 += s * d; else y += s * d; break; }
      }
    }
    if (!(S.p.soft > 0 && to[3] === undefined && hitOther(x0, y))) {
      // on its own PCB (a 4th number: how high over the board) it is soldered where the footprint is and does not shift: on the board beside
      // the keys; under them it hangs below the switches' pins like any part there
      let x = x0;
      if (to[3] === undefined && !fouls([[x, y]])) while (fouls(ends(x, y), x, y) && x > x0 - 14) x--;
      mesh.rotation.set(0, 0, face + turn * Math.PI / 2);
      const under = fouls(ends(x, y), x, y), onBoard = to[3] !== undefined && !under;
      const hitKeys = S.p.soft > 0 ? tiles.filter(k => over(k, x, y, w, h, (k.w ?? 1) * pitch / 2 + 4, (k.h ?? 1) * pitch / 2 + 4)) : keys.filter(k => ends(x, y).some(([a, b]) => Math.hypot(k.x - a, k.y - b) < pitch * 1.2));
      mesh.position.set(x, y, under ? hang(hitKeys.length ? hitKeys : keys) : onBoard ? -SWITCHES[S.p.sw].pcb! + to[3] - box.min.z : beside);
      return;
    }
  }

  const rest = parts.filter(q => q.mesh !== mesh), others = rest.map(q => boxOf(q.mesh));
  // the way out of every socket already placed stays clear: its box, run 30 mm on the way it faces
  const ways = rest.filter(q => OUT.includes(q.port)).map(q => {
    const g = q.mesh.geometry.boundingBox!.getSize(new THREE.Vector3()), x = (q.port > -4) === (g.x > g.y), s = q.port === -2 || q.port === -7 ? 30 : -30, b = boxOf(q.mesh);
    if (S.p.soft > 0 && q.mount) b.expandByScalar(1.8);
    return b.union(b.clone().translate(new THREE.Vector3(x ? s : 0, x ? 0 : s, 0).applyQuaternion(q.mesh.quaternion)));
  });
  const taken = (x: number, y: number, w: number, h: number) => [...others, ...ways].some(o => o.min.x < x + w / 2 + 1 && o.max.x > x - w / 2 - 1 && o.min.y < y + h / 2 + 1 && o.max.y > y - h / 2 - 1);
  const have: P[] = [...keys.flatMap(k => corners(k.x, k.y, (k.w ?? 1) * pitch, (k.h ?? 1) * pitch)), ...others.flatMap(o => corners((o.min.x + o.max.x) / 2, (o.min.y + o.max.y) / 2, o.max.x - o.min.x, o.max.y - o.min.y))], area = hullArea(have);
  const xs = keys.map(k => k.x), ys = keys.map(k => k.y);
  const hub = others[0]?.getCenter(new THREE.Vector3());
  const postWays = S.p.soft > 0 && stem !== undefined ? rest.filter(q => OUT.includes(q.port)).map(q => {
    const g = q.mesh.geometry.boundingBox!.getSize(new THREE.Vector3()), x = (q.port > -4) === (g.x > g.y), s = q.port === -2 || q.port === -7 ? 65 : -65, b = boxOf(q.mesh);
    return b.union(b.clone().translate(new THREE.Vector3(x ? s : 0, x ? 0 : s, 0).applyQuaternion(q.mesh.quaternion))).expandByScalar(3.5);
  }) : [];
  const postBlocked = (x: number, y: number, z: number) => Ms.some(M => {
    const me = M.elements, z0 = z + box.min.z, H = v.set(x, y, z0).applyMatrix4(M).z;
    if (H <= 1.2) return true;
    const dx = -me[2], dy = -me[6], dz = -me[10];
    const hitBox = (x0: number, x1: number, y0: number, y1: number, b0: number, b1: number) => {
      let lo = 0, hi = H;
      for (const [o, d, a, b] of [[x, dx, x0, x1], [y, dy, y0, y1], [z0, dz, b0, b1]] as const) {
        if (Math.abs(d) < 1e-6) { if (o < a || o > b) return false; }
        else { const t1 = (a - o) / d, t2 = (b - o) / d; lo = Math.max(lo, Math.min(t1, t2)); hi = Math.min(hi, Math.max(t1, t2)); if (lo > hi) return false; }
      }
      return true;
    };
    if (others.some(o => hitBox(o.min.x - 2, o.max.x + 2, o.min.y - 2, o.max.y + 2, o.min.z - 2, o.max.z + 2))) return true;
    if (postWays.some(o => hitBox(o.min.x, o.max.x, o.min.y, o.max.y, o.min.z, o.max.z))) return true;
    return keys.some(k => {
      const zLo = floorOf(k) - 0.5, zHi = k.m[14] + 0.5;
      if (Math.abs(dz) < 1e-6) return z0 >= zLo && z0 <= zHi && over(k, x, y, 3.6, 3.6, body, body);
      const t1 = Math.max(0, Math.min((zLo - z0) / dz, (zHi - z0) / dz)), t2 = Math.min(H, Math.max((zLo - z0) / dz, (zHi - z0) / dz));
      if (t1 > t2) return false;
      const tm = (t1 + t2) / 2;
      return over(k, x + tm * dx, y + tm * dy, 3.6 + Math.abs(dx) * (t2 - t1), 3.6 + Math.abs(dy) * (t2 - t1), body, body);
    });
  });
  const hs = halves(side), useOut = !!outward && wall && hs.every(h => !!h.outline?.length), setback = useOut ? setbackOf(mount) : 0, baseHulls = useOut && S.p.soft > 0 ? hs.map(h => hull(h.outline!.flat())) : [];
  const wallGap = (mx: number, my: number, mz: number, dx: number, dy: number, cand?: P[]) => hs.reduce((d, h, i) => {
    const m = h.plate, ux = m[0] * dx + m[4] * dy, uy = m[1] * dx + m[5] * dy, ul = Math.hypot(ux, uy, m[2] * dx + m[6] * dy) || 1, hz = Math.hypot(ux / ul, uy / ul);
    if (hz < 1e-4) return d;
    const w = v.set(mx, my, mz).applyMatrix4(Ms[i]), wx = w.x, wy = w.y, rx = ux / ul / hz, ry = uy / ul / hz, out = rayExit(h.outline!, wx, wy, rx, ry) / hz;
    return Math.max(d, out === 0 && S.p.soft > 0 && cand ? rayExit([hull([...baseHulls[i], ...cand.map(([a, b]): P => { const q = v.set(a, b, mz).applyMatrix4(Ms[i]); return [q.x, q.y]; })])], wx, wy, rx, ry) / hz : out);
  }, 0);
  let best: number[] | undefined, bestWallD = Infinity;
  for (const [turn, dx, dy] of (wall ? (useOut ? [[0, 0, 1], [1, -1, 0], [3, 1, 0]] : [[0, 0, 1]]) : [[0, 0, 1], [1, 0, 1]]) as [number, number, number][]) {
    if (wall && turn && bestWallD <= DEEP) break;
    const w = wall ? (turn ? long : wide) : turn ? size.y : size.x, h = wall ? (turn ? wide : long) : turn ? size.x : size.y, cands: [number, number, Key[]][] = [];
    if (wall && turn) { const xm = (Math.min(...xs) + Math.max(...xs)) / 2; for (let y = Math.min(...ys) - pitch - h; y <= Math.max(...ys) + pitch + h; y += STEP) { const d = wallGap(xm, y, beside, dx, 0); if (d > 0) cands.push([xm + dx * (d - setback - w / 2), y, []]); } }
    else for (let x = Math.min(...xs) - pitch - w; x <= Math.max(...xs) + pitch + w; x += STEP) {
      const lane = keys.filter(k => over(k, x, 0, w, 1e4, body, 0)), back = Math.max(...lane.map(k => k.y));
      const rows = wall && lane.length ? [back + edge - h / 2, back + body + h / 2 + 0.5] : Array.from({ length: Math.ceil((Math.max(...ys) - Math.min(...ys) + 2 * (pitch + h)) / STEP) }, (_, i) => Math.min(...ys) - pitch - h + i * STEP);
      if (useOut) { const y0 = lane.length ? back + edge - h / 2 : (Math.min(...ys) + Math.max(...ys)) / 2, d0 = wallGap(x, y0 + h / 2, beside, 0, 1); if (d0 > DEEP) rows.push(y0 + d0 - setback); }
      for (const y of rows) cands.push([x, y, lane]);
    }
    for (const [x, y, lane] of cands) {
      if (taken(x, y, w, h) || wall && taken(x + dx * 500, y + dy * 500, dx ? 1000 - w : w, dy ? 1000 - h : h)) continue;
      const lean = S.p.soft > 0 ? deepOf() : 0;
      const under = tiles.filter(k => {
        const hx = S.p.soft > 0 ? body + ((k.w ?? 1) - 1) * pitch / 2 : body, hy = S.p.soft > 0 ? body + ((k.h ?? 1) - 1) * pitch / 2 : body;
        if (!lean || k.m[10] > 0.999) return over(k, x, y, w, h, hx, hy);
        const d = 2 * Math.sqrt(Math.max(0, 1 - k.m[10] * k.m[10]));
        return over(k, x, y, w, h, hx + d, hy + d) || over({ ...k, x: k.x - lean * k.m[8], y: k.y - lean * k.m[9] }, x, y, w, h, hx + d, hy + d);
      });
      if (shows && (under.length || lane.some(k => k.y > y) || tiles.some(k => over(k, x, y, w, h, (k.w ?? 1) * pitch / 2 + 1, (k.h ?? 1) * pitch / 2 + 1)))) continue;
      const z = under.length ? hang(tiles.filter(k => over(k, x, y, w, h, (S.p.soft > 0 ? (k.w ?? 1) : 1) * pitch * 0.7, (S.p.soft > 0 ? (k.h ?? 1) : 1) * pitch * 0.7))) : beside, off = room(corners(x, y, w, h), z);
      const postPen = S.p.soft > 0 && stem !== undefined && postBlocked(x, y, z) ? RAISE * 10 : 0, half = (Math.abs(dx) * w + Math.abs(dy) * h) / 2;
      const dWall = useOut ? wallGap(x + dx * half, y + dy * half, z, dx, dy, corners(x, y, w, h)) : 0;
      const cost = RAISE * Math.max(0, 1 - off) + postPen + (useOut && dWall > DEEP ? RAISE * (dWall - DEEP) : 0) + hullArea([...have, ...corners(x, y, w, h)]) - area - 0.01 * y + (hub ? WIRE * Math.hypot(x - hub.x, y - hub.y) : 0);
      if (cost < (best?.[4] ?? Infinity)) { best = [x, y, z, turn, cost]; bestWallD = dWall; }
    }
  }
  if (!best) return;                                                // ponytail: nowhere at all cannot happen while the search runs past the keys on every side
  mesh.rotation.set(0, 0, face + best[3] * Math.PI / 2);
  mesh.position.set(best[0], best[1], best[2]);
}

type BuiltHalf = { keys: Key[]; all?: Key[]; size: number[]; screws: number[][]; plate: number[]; warn: string[]; outline?: P[][]; wallBores?: Record<number, number>; solid: Manifold; base: Manifold };
function plugFits(m: ManifoldToplevel, h: BuiltHalf, q: Part, box: THREE.Box3) {
  const onX = (q.port! > -4) === (box.max.x - box.min.x > box.max.y - box.min.y), s = q.port === -2 || q.port === -7 ? 1 : -1, pa = q.points;
  const sk = (q.portBits ?? []).find(b => b.wall === q.port) ?? (q.bits ?? []).find(b => b.wall === q.port), round = !!q.mount || /TRS|MJ-4PP|DC Jack/i.test(q.name), sw = /slide switch/i.test(q.name), useSk = !!sk && !round && !sw;
  const [pw, ph] = /DC Jack/i.test(q.name) ? [11.4, 11.4] : round ? [10, 10] : sw ? [5, 4] : /JST-PH/i.test(q.name) ? [8, 4.5] : (sk?.what && PLUG_SPEC[sk.what]) || (/usbc|usb.?c|kb2040|yd2040|c6|c5|xiao|5723|4410/i.test(q.name) ? PLUG_SPEC['USB-C'] : PLUG_SPEC['micro-USB']);
  let x0 = useSk ? Infinity : box.min.x, x1 = useSk ? -Infinity : box.max.x, y0 = useSk ? Infinity : box.min.y, y1 = useSk ? -Infinity : box.max.y, lo = useSk ? sk.lo : box.min.z, hi = useSk ? sk.hi : box.max.z, c0 = Infinity, c1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  if (useSk) for (let i = 0; i + 1 < sk.plan.length; i += 2) { x0 = Math.min(x0, sk.plan[i]); x1 = Math.max(x1, sk.plan[i]); y0 = Math.min(y0, sk.plan[i + 1]); y1 = Math.max(y1, sk.plan[i + 1]); }
  const f = onX ? (s > 0 ? x1 : x0) : (s > 0 ? y1 : y0), w = useSk ? (onX ? y1 - y0 : x1 - x0) : 0, off = round ? 0.05 : 20.05;
  if (useSk || q.port === -2 || q.port === -3) for (let v = 0; v < pa.length; v += 3) { const x = pa[v], y = pa[v + 1], z = pa[v + 2], ax = onX ? x : y, c = onX ? y : x; if (useSk ? x >= x0 - 0.05 && x <= x1 + 0.05 && y >= y0 - 0.05 && y <= y1 + 0.05 && z >= lo - 0.05 && z <= hi + 0.05 && s * (f - ax) <= 0.5 : Math.abs(ax - f) <= 0.5) { c0 = Math.min(c0, c); c1 = Math.max(c1, c); z0 = Math.min(z0, z); z1 = Math.max(z1, z); } }
  const cr = Number.isFinite(c0) && c1 - c0 >= 0.7 * w ? (c0 + c1) / 2 : onX ? (y0 + y1) / 2 : (x0 + x1) / 2, cz = Number.isFinite(z0) ? (z0 + z1) / 2 : (lo + hi) / 2;
  const plug = (round ? m.Manifold.cylinder(40, pw / 2, pw / 2, 48).rotate(onX ? [0, 90 * s, 0] : [-90 * s, 0, 0]) : m.Manifold.cube([onX ? 40 : pw, onX ? pw : 40, ph], true)).translate([onX ? f + s * off : cr, onX ? cr : f + s * off, cz]).transform(new THREE.Matrix4().fromArray(h.plate).multiply(new THREE.Matrix4().fromArray(q.matrix)).toArray() as never);
  return plug.intersect(h.solid).volume() + plug.intersect(h.base).volume() <= 0.05;
}
/** Measured post-build wall-port adjustment: moves auto-placed wall parts with bore > DEEP outward against the real outline, keeping a move only if every bore, plug, warning, screw and size check passes (<= 3 extra builds). */
export function settleWall<H extends BuiltHalf>(m: ManifoldToplevel, p: Design, ps: Part[], r: H, left: H | undefined, rebuild: () => { r: H; left: H | undefined }) {
  type Pair = { r: H; left: H | undefined };
  const hsOf = (pr: Pair, side = 0) => side === 1 ? [pr.r] : side === 2 ? (pr.left ? [pr.left] : []) : pr.left ? [pr.r, pr.left] : [pr.r];
  const bore = (pr: Pair, q: Part) => Math.max(...hsOf(pr, q.side ?? 0).map(h => h.wallBores?.[q.id] ?? -Infinity)), walls = ps.filter(q => OUT.includes(q.port ?? 0));
  const buried = (pr: Pair) => walls.filter(q => q.auto && bore(pr, q) > DEEP).sort((a, b) => bore(pr, b) - bore(pr, a)), base: Pair = { r, left };
  if (!buried(base).length) return { r, left, moves: undefined as [number, ...number[]][] | undefined };
  const prevP = S.p, prevLast = S.last, prevParts = parts.splice(0), sc = new THREE.Vector3(); let extra = 0, best = base;
  try {
    S.p = { ...p };
    ps.forEach(q => { const geo = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(q.points, 3)); geo.computeBoundingBox(); const mesh = new THREE.Mesh(geo); mesh.rotation.order = 'ZYX'; parts.push({ id: q.id, name: q.name, mesh, port: q.port ?? 0, side: q.side ?? 0, mount: q.mount, stem: q.stem, top: q.top } as Placed); });
    const snap = () => ps.map(q => [...q.matrix]), meshOf = (q: Part) => parts[ps.indexOf(q)].mesh, restore = (mats: number[][]) => ps.forEach((q, i) => { q.matrix = [...mats[i]]; new THREE.Matrix4().fromArray(q.matrix).decompose(parts[i].mesh.position, parts[i].mesh.quaternion, sc); parts[i].mesh.updateMatrix(); });
    const baseMats = snap(); let bestMats = snap(), basePlugs: Map<string, boolean> | undefined; restore(baseMats);
    const ensurePlugs = () => basePlugs ??= (() => { const mp = new Map<string, boolean>(), cur = snap(); restore(baseMats); hsOf(base).forEach((h, hi) => walls.forEach(q => { if ((q.side ?? 0) === 0 || (q.side ?? 0) === hi + 1) mp.set(`${hi}:${q.id}`, plugFits(m, h, q, meshOf(q).geometry.boundingBox!)); })); restore(cur); return mp; })();
    const moveOne = (q: Part, b: number, grid: boolean): boolean => {
      const msh = meshOf(q), op = msh.position.clone(), oq = msh.quaternion.clone();
      if (grid) { spot(msh, { top: q.top, port: q.port, stem: q.stem, side: q.side ?? 0, mount: q.mount, outward: true }); msh.updateMatrix(); if ((op.distanceTo(msh.position) > 0.2 || Math.abs(oq.angleTo(msh.quaternion)) > 0.05) && !inKeys(msh, q.side ?? 0)) return q.matrix = msh.matrix.toArray(), true; }
      else { const g = msh.geometry.boundingBox!.getSize(new THREE.Vector3()), onX = (q.port! > -4) === (g.x > g.y), s = q.port === -2 || q.port === -7 ? 1 : -1, dir = new THREE.Vector3(onX ? s : 0, onX ? 0 : s, 0).applyQuaternion(oq), others = parts.filter(o => o.id !== q.id).map(o => boxOf(o.mesh));
        for (let d = Math.max(0, b - (S.p.soft > 0 ? Math.min(setbackOf(q.mount), DEEP - 1) : 0.5)); d >= 1; d -= 1) { msh.position.set(op.x + dir.x * d, op.y + dir.y * d, op.z); msh.updateMatrix(); const bb = boxOf(msh); if (!others.some(o => o.min.x < bb.max.x + 1 && o.max.x > bb.min.x - 1 && o.min.y < bb.max.y + 1 && o.max.y > bb.min.y - 1) && !inKeys(msh, q.side ?? 0)) return q.matrix = msh.matrix.toArray(), true; } }
      return msh.position.copy(op), msh.quaternion.copy(oq), msh.updateMatrix(), false;
    };
    const checkKeep = (cand: Pair) => {
      if (walls.filter(q => bore(cand, q) > DEEP).length >= walls.filter(q => bore(best, q) > DEEP).length) return 'n';
      const bHs = hsOf(base), cHs = hsOf(cand);
      for (let hi = 0; hi < bHs.length; hi++) {
        const bH = bHs[hi], cH = cHs[hi]; let maxRem = 0;
        if (cH.solid.decompose().length > bH.solid.decompose().length || cH.screws.length !== bH.screws.length || cH.warn.some(w => !BURIED_RE.test(w) && !bH.warn.includes(w))) return 'x';
        for (const [id, b0] of Object.entries(bH.wallBores ?? {})) { const b1 = cH.wallBores?.[+id] ?? b0; if (b0 <= DEEP && b1 > DEEP || b0 > DEEP && b1 > b0 + 0.5) return 'b'; if (b0 > DEEP) maxRem = Math.max(maxRem, Math.max(0, b0) - Math.max(0, b1)); }
        if (Math.max(0, ...[0, 1, 2].map(i => cH.size[i] - bH.size[i])) > maxRem + 0.05) return 'g';
      }
      return cHs.some((h, hi) => walls.some(q => ensurePlugs().get(`${hi}:${q.id}`) && !plugFits(m, h, q, meshOf(q).geometry.boundingBox!))) ? 'x' : '';
    };
    const step = (pair: Pair, qs: Part[], mode: 'auto' | 'grid') => {
      S.last = { ...pair.r, left: pair.left } as unknown as typeof S.last;
      if (!qs.reduce((ok, q) => { const b = bore(pair, q); return b <= DEEP ? ok : (mode === 'auto' && q.seated ? (moveOne(q, b, false) || moveOne(q, b, true)) : (moveOne(q, b, true) || moveOne(q, b, false))) || ok; }, false)) return;
      extra++; const cand = rebuild(), why = checkKeep(cand); if (!why) { best = cand; bestMats = snap(); } return { cand, why };
    };
    let work = base, jointFailed = false; const initial = buried(base), sum = (pr: Pair) => walls.reduce((s, q) => s + Math.max(0, bore(pr, q) - DEEP), 0);
    while (extra < 3) {
      const res = buried(work).length ? step(work, buried(work), 'auto') : undefined;
      if (!res) { if (work !== base) restore(bestMats); break; }
      if (!res.why) { work = res.cand; continue; }
      if (extra < 3 && res.why !== 'x' && res.why !== 'g' && buried(res.cand).length && (walls.some(q => q.auto && bore(work, q) <= DEEP && bore(res.cand, q) > DEEP) || sum(res.cand) < sum(work) - 1)) { work = res.cand; continue; }
      restore(bestMats); if (initial.length > 1 && best === base) jointFailed = true; break;
    }
    if (extra < 3 && buried(best).length) for (const q of jointFailed ? initial : buried(best)) for (const mode of jointFailed ? (q.seated ? ['auto', 'grid'] as const : ['auto'] as const) : (q.seated ? ['grid'] as const : [] as const)) {
      if (extra < 3 && bore(best, q) > DEEP) { const res = step(best, [q], mode); if (res && !res.why) break; if (res) restore(bestMats); }
    }
    restore(bestMats);
    const moves = ps.flatMap((q, i) => q.matrix.some((v, k) => Math.abs(v - baseMats[i][k]) > 1e-4) ? [[q.id, ...parts[i].mesh.position.toArray(), ...parts[i].mesh.quaternion.toArray()] as [number, ...number[]]] : []);
    return { r: best.r, left: best.left, moves: moves.length ? moves : undefined };
  } finally { S.p = prevP; S.last = prevLast; parts.splice(0, parts.length, ...prevParts); }
}
