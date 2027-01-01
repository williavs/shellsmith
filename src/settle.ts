// Measured post-build wall-port settling: moves auto-placed wall parts whose real bore exceeds DEEP outward against the built
// outline, keeping a move only when bores, plugs, warnings, screw count, solid integrity and case growth all pass (<= 3 extra builds).
import * as THREE from 'three';
import type { Manifold, ManifoldToplevel } from 'manifold-3d';
import { DEEP, buriedWarn, wallReach, type Key, type Part } from './geom';
import { mark, release } from './gc';
import { CLEAR, wallPlug } from './openings';
import { FRONT_MAX, OUT, boxOf, frontGrowth, inKeys, portDir, setbackOf, spot } from './spot';
import { S, parts, type Design, type Placed } from './state';

const MAX_EXTRA_BUILDS = 3;         // cap on extra candidate builds per settle run
const MAX_FAILED_CACHE = 64;        // max failed design keys cached by SettleGate
const PLUG_MARGIN = 0.15;           // sideways clearance (mm) a moved part's plug must keep from shell and bottom (opening has 0.20 mm)
const PLUG_TOUCH_TOL = 1e-4;        // intersection volume floor (mm³) treating a plug overlap as a real touch
const SLIDE_PART_GAP = 1;           // XY gap (mm) kept from other parts while sliding outward
const SLIDE_PLAIN_TARGET = 0.5;     // target bore depth (mm) when sliding outward on a plain case
const SLIDE_SOFT_MARGIN = 1;        // safety margin (mm) below DEEP when sliding outward on a styled case
const SLIDE_STEP_MM = 1;            // outward slide step size (mm)
const MOVE_MIN_MM = 0.2;            // smallest translation (mm) counted as a real move from gridOutward
const TURN_MIN_RAD = 0.05;          // smallest rotation (rad) counted as a real turn from gridOutward
const MAT_EPS = 1e-4;               // matrix entry tolerance for checking whether a part moved
const GROWTH_TOL = 0.05;            // slack / hysteresis (mm) when comparing or capping bbox and front growth
const GROW_MAX = 10;                // most a case may grow (mm, any direction) to unbury a port; past this the part stays put with its warning
const BORE_WORSE_TOL = 0.5;         // max allowed bore increase (mm) on an already-buried part
const PROGRESS_MIN_MM = 1;          // minimum bore or excess reduction (mm) counted as progress for chaining
const PASS3_GROWTH_MIN = 1;         // growth threshold (mm) above which Pass 3 tries alternate walls
const ALLOWED_WALLS = [0, 1, 3] as const;   // back (+Y), left (-X), right (+X) — never front (-Y)

export type BuiltHalf = {
  keys: Key[];
  all?: Key[];
  size: number[];
  screws: number[][];
  plate: number[];
  warn: string[];
  outline?: [number, number][][];
  wallBores?: Record<number, number>;
  solid: Manifold;
  base: Manifold;
};

export type KeepReject = 'not_fewer' | 'split' | 'screws' | 'warn' | 'buried' | 'grew' | 'plug';
export type MoveRow = [number, number, number, number, number, number, number, number];
export type SettleResult<H extends BuiltHalf> = {
  r: H;
  left: H | undefined;
  moves?: MoveRow[];
  settled: boolean;
  cancelled?: boolean;
};

type BorePair = { wallBores?: Record<number, number>; left?: { wallBores?: Record<number, number> } };
type WarnHalf = { warn: string[]; wallBores?: Record<number, number> };
type WarnPair = WarnHalf & { left?: WarnHalf };
type KeyPart = Pick<Part, 'id' | 'port' | 'side' | 'mount' | 'auto' | 'seated' | 'matrix'>;
type AutoPart = { id: number; name?: string; port?: number; side?: number; auto?: boolean };

// Params that do not change the outer wall, wall-port bores, or screw count (so changing them cannot change a failed settle answer).
const NON_WALL_PARAMS = new Set([
  'lip', 'fit', 'cradle', 'grill', 'clips', 'tol',
  'shape', 'lid', 'headroom', 'radius', 'from',
]);

/** Deterministic key of everything that could change the wall-settle answer for this design. */
export function settleKey(p: Design, ps: readonly KeyPart[]): string {
  const geom: Record<string, unknown> = {};
  for (const k of Object.keys(p).sort()) {
    if (!NON_WALL_PARAMS.has(k)) geom[k] = p[k as keyof Design];
  }
  const partRows = ps.map(q => [
    q.id, q.port ?? 0, q.side ?? 0, q.mount ?? null, !!q.auto, !!q.seated,
    ...q.matrix.map(v => +v.toFixed(3)),
  ]);
  return JSON.stringify([geom, partRows]);
}

function halfBores(r: BorePair | undefined, side = 0): (Record<number, number> | undefined)[] {
  if (!r) return [];
  if (side === 1) return [r.wallBores];
  if (side === 2) return r.left ? [r.left.wallBores] : [];
  return r.left ? [r.wallBores, r.left.wallBores] : [r.wallBores];
}

/** True when at least one auto-placed wall part has a measured bore past DEEP in its half(ves). */
export function hasBuriedAuto(r: BorePair | undefined, ps: readonly AutoPart[]): boolean {
  return ps.some(q =>
    q.auto
    && OUT.includes(q.port ?? 0)
    && halfBores(r, q.side ?? 0).some(wb => (wb?.[q.id] ?? -Infinity) > DEEP));
}

/** Buried warning strings corresponding to wallBores > DEEP on one half (no regex: derived directly from wallBores + geom.ts). */
function buriedWarnSet(h: { wallBores?: Record<number, number> }, ps: readonly { id: number; name: string; auto?: boolean }[], onlyAuto = false): Set<string> {
  const out = new Set<string>();
  for (const q of ps) {
    if (onlyAuto && !q.auto) continue;
    const b = h.wallBores?.[q.id];
    if (b !== undefined && b > DEEP) out.add(buriedWarn(q.name, b));
  }
  return out;
}

/** Warnings shown on the page; suppresses buried warnings for auto parts only while a deferred settle is pending. */
export function visibleWarnings(r: WarnPair, ps: readonly { id: number; name: string; port?: number; side?: number; auto?: boolean }[], pendingSettle: boolean): string[] {
  const filterHalf = (h: WarnHalf) => {
    if (!pendingSettle) return h.warn;
    const hide = buriedWarnSet(h, ps, true);
    return h.warn.filter(w => !hide.has(w));
  };
  const right = filterHalf(r);
  const left = r.left ? filterHalf(r.left).filter(w => !right.includes(w)).map(w => `Left half: ${w}`) : [];
  return [...right, ...left];
}

/** Tracks designs whose settle run could not fix every buried auto part, so they are not retried until something relevant changes. */
export class SettleGate {
  private failed = new Set<string>();

  shouldSettle(p: Design, ps: readonly KeyPart[], defer: boolean, loading: boolean): boolean {
    if (defer || loading || p.mode === 'box') return false;
    if (!ps.some(q => q.auto && OUT.includes(q.port ?? 0))) return false;
    return !this.failed.has(settleKey(p, ps));
  }

  needsFlush(p: Design, ps: readonly KeyPart[], last: BorePair | undefined, loading: boolean): boolean {
    if (loading || p.mode === 'box' || !last) return false;
    return hasBuriedAuto(last, ps) && !this.failed.has(settleKey(p, ps));
  }

  noteResult(p: Design, ps: readonly KeyPart[], r: BorePair & { settled?: boolean; cancelled?: boolean; moves?: MoveRow[] }, reqKey?: string) {
    if (!r.settled || r.cancelled) return;
    if (!hasBuriedAuto(r, ps)) return;
    const add = (k: string) => {
      if (this.failed.size >= MAX_FAILED_CACHE) this.failed.delete(this.failed.values().next().value!);
      this.failed.add(k);
    };
    if (reqKey && !r.moves?.length) add(reqKey);
    add(settleKey(p, ps));
  }

  hasFailed(p: Design, ps: readonly KeyPart[]): boolean {
    return this.failed.has(settleKey(p, ps));
  }
}

const sameHalf = (a: { side?: number }, b: { side?: number }) => !a.side || !b.side || a.side === b.side;

/** Overlap volume (mm³) of a part's plug shaft (grown sideways by `radialPad` mm) against the top shell and bottom plate. */
function plugOverlap(m: ManifoldToplevel, h: BuiltHalf, q: Part, radialPad = 0): number {
  const from = mark();
  try {
    const world = new THREE.Matrix4().fromArray(h.plate).multiply(new THREE.Matrix4().fromArray(q.matrix));
    const plug = wallPlug(m, q, radialPad).transform(world.toArray() as never);
    return plug.intersect(h.solid).volume() + plug.intersect(h.base).volume();
  } finally {
    release(from, q.hull ? [q.hull] : []);
  }
}

/** Slide a wall part straight along its own port axis outward, stopping at the first step clear of other parts in the same half and keys. */
function slideOutward(q: Part, mesh: THREE.Mesh, bore: number): boolean {
  if (!Number.isFinite(bore)) return false;
  const op = mesh.position.clone(), oq = mesh.quaternion.clone();
  const dir = portDir(mesh, q.port!);
  const others = parts.filter(o => o.id !== q.id && sameHalf(o, q)).map(o => boxOf(o.mesh));
  const target = S.p.soft > 0 ? Math.min(setbackOf(q.mount), DEEP - SLIDE_SOFT_MARGIN) : SLIDE_PLAIN_TARGET;
  for (let d = Math.max(0, bore - target); d >= SLIDE_STEP_MM; d -= SLIDE_STEP_MM) {
    mesh.position.set(op.x + dir.x * d, op.y + dir.y * d, op.z);
    mesh.updateMatrix();
    const bb = boxOf(mesh);
    const hitsOther = others.some(o =>
      o.min.x < bb.max.x + SLIDE_PART_GAP && o.max.x > bb.min.x - SLIDE_PART_GAP
      && o.min.y < bb.max.y + SLIDE_PART_GAP && o.max.y > bb.min.y - SLIDE_PART_GAP);
    if (!hitsOther && !inKeys(mesh, q.side ?? 0)) {
      q.matrix = mesh.matrix.toArray();
      return true;
    }
  }
  mesh.position.copy(op); mesh.quaternion.copy(oq); mesh.updateMatrix();
  return false;
}

/** Which case wall a part's port faces in plate frame: 0 = back (+Y), 1 = left (-X), 2 = front (-Y), 3 = right (+X). */
function wallTurnOf(mesh: THREE.Mesh, port: number): number {
  const dir = portDir(mesh, port);
  if (Math.abs(dir.y) >= Math.abs(dir.x)) return dir.y >= 0 ? 0 : 2;
  return dir.x < 0 ? 1 : 3;
}

/** Re-place a wall part via spot()'s outline-aware search, keeping the move only if it actually moved and clears keys. */
function gridOutward(q: Part, mesh: THREE.Mesh, allowedWalls?: readonly number[]): boolean {
  const op = mesh.position.clone(), oq = mesh.quaternion.clone();
  spot(mesh, {
    top: q.top, port: q.port, stem: q.stem, side: q.side ?? 0, mount: q.mount,
    bare: q.bare, own: q.own, portBits: q.portBits, bits: q.bits,
    outward: true, walls: allowedWalls,
  });
  mesh.updateMatrix();
  const moved = op.distanceTo(mesh.position) > MOVE_MIN_MM || Math.abs(oq.angleTo(mesh.quaternion)) > TURN_MIN_RAD;
  if (moved && !inKeys(mesh, q.side ?? 0)) {
    q.matrix = mesh.matrix.toArray();
    return true;
  }
  mesh.position.copy(op); mesh.quaternion.copy(oq); mesh.updateMatrix();
  return false;
}

/** Move one buried part: seated parts prefer a straight slide along their seat's port ray; unseated parts prefer the outline grid. */
function movePart(q: Part, mesh: THREE.Mesh, bore: number, mode: 'auto' | 'grid', allowedWalls?: readonly number[]): boolean {
  if (mode === 'grid') return gridOutward(q, mesh, allowedWalls);
  if (q.seated) return slideOutward(q, mesh, bore) || gridOutward(q, mesh, allowedWalls);
  return gridOutward(q, mesh, allowedWalls) || slideOutward(q, mesh, bore);
}

/** Core settle state machine as a generator yielding right before each candidate rebuild (so worker.ts can cancel between builds). */
function* settleLoop<H extends BuiltHalf>(
  m: ManifoldToplevel,
  p: Design,
  ps: Part[],
  r: H,
  left: H | undefined,
  rebuild: () => { r: H; left: H | undefined },
): Generator<void, SettleResult<H>, boolean | undefined> {
  type Pair = { r: H; left: H | undefined };
  const hsOf = (pr: Pair, side = 0) =>
    side === 1 ? [pr.r] : side === 2 ? (pr.left ? [pr.left] : []) : pr.left ? [pr.r, pr.left] : [pr.r];
  const boreOf = (pr: Pair, q: Part) => Math.max(...hsOf(pr, q.side ?? 0).map(h => h.wallBores?.[q.id] ?? -Infinity));
  const walls = ps.filter(q => OUT.includes(q.port ?? 0));
  const buriedIn = (pr: Pair) => walls.filter(q => q.auto && boreOf(pr, q) > DEEP).sort((a, b) => boreOf(pr, b) - boreOf(pr, a));
  const excessSum = (pr: Pair) => walls.reduce((s, q) => s + Math.max(0, boreOf(pr, q) - DEEP), 0);

  const base: Pair = { r, left };
  if (!buriedIn(base).length) return { r, left, moves: undefined, settled: true };

  const settleStart = mark();
  const prevP = S.p, prevLast = S.last, prevParts = parts.splice(0);
  const tmpGeos: THREE.BufferGeometry[] = [], scale = new THREE.Vector3();
  let extra = 0, best: Pair = base, work: Pair = base, cancelled = false;

  const keepSolids = (pairs: Pair[]) => {
    const out: unknown[] = [];
    for (const q of ps) if (q.hull) out.push(q.hull);
    for (const pr of pairs) {
      out.push(pr.r.solid, pr.r.base);
      if (pr.left) out.push(pr.left.solid, pr.left.base);
    }
    return out;
  };
  const freeUnused = (keep: Pair[]) => release(settleStart, keepSolids(keep));

  try {
    S.p = { ...p };
    for (const q of ps) {
      const geo = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(q.points, 3));
      geo.computeBoundingBox();
      tmpGeos.push(geo);
      const mesh = new THREE.Mesh(geo);
      mesh.rotation.order = 'ZYX';
      parts.push({ id: q.id, name: q.name, mesh, port: q.port ?? 0, side: q.side ?? 0, mount: q.mount, stem: q.stem, top: q.top } as Placed);
    }
    const snap = () => ps.map(q => [...q.matrix]);
    const meshOf = (q: Part) => parts[ps.indexOf(q)].mesh;
    const restore = (mats: number[][]) => ps.forEach((q, i) => {
      q.matrix = [...mats[i]];
      new THREE.Matrix4().fromArray(q.matrix).decompose(parts[i].mesh.position, parts[i].mesh.quaternion, scale);
      parts[i].mesh.updateMatrix();
    });

    const baseMats = snap();
    let bestMats = snap();
    let basePlugs: Map<string, number> | undefined;
    restore(baseMats);

    const ensureBasePlugs = () => basePlugs ??= (() => {
      const mp = new Map<string, number>(), cur = snap();
      restore(baseMats);
      hsOf(base).forEach((h, hi) => {
        for (const q of walls) {
          if ((q.side ?? 0) === 0 || (q.side ?? 0) === hi + 1) mp.set(`${hi}:${q.id}`, plugOverlap(m, h, q, 0));
        }
      });
      restore(cur);
      return mp;
    })();

    const buriedCount = (pr: Pair) => walls.filter(q => boreOf(pr, q) > DEEP).length;
    const frontGrowthCache = new WeakMap<Pair, number>();
    const frontOf = (pr: Pair) => {
      let f = frontGrowthCache.get(pr);
      if (f !== undefined) return f;
      const bHs = hsOf(base), cHs = hsOf(pr);
      f = 0;
      for (let hi = 0; hi < bHs.length; hi++) {
        const bH = bHs[hi], cH = cHs[hi];
        if (bH.outline && cH.outline) f = Math.max(f, frontGrowth(bH.outline, cH.outline, bH.plate));
      }
      frontGrowthCache.set(pr, f);
      return f;
    };
    const maxGrowthOf = (pr: Pair) => {
      const bHs = hsOf(base), cHs = hsOf(pr);
      let g = 0;
      for (let hi = 0; hi < bHs.length; hi++) {
        const bH = bHs[hi], cH = cHs[hi];
        g = Math.max(g, cH.size[0] - bH.size[0], cH.size[1] - bH.size[1], cH.size[2] - bH.size[2]);
      }
      return g;
    };
    const isBetter = (cand: Pair, cur: Pair) => {
      const cb = buriedCount(cand), bb = buriedCount(cur);
      return cb < bb || (cb === bb && maxGrowthOf(cand) < maxGrowthOf(cur) - GROWTH_TOL);
    };

    const partMoved = (q: Part) => {
      const qi = ps.indexOf(q);
      return q.matrix.some((v, k) => Math.abs(v - baseMats[qi][k]) > MAT_EPS);
    };

    const checkKeep = (cand: Pair): KeepReject | '' => {
      if (buriedCount(cand) >= buriedCount(base)) return 'not_fewer';
      const bHs = hsOf(base), cHs = hsOf(cand);
      for (let hi = 0; hi < bHs.length; hi++) {
        const bH = bHs[hi], cH = cHs[hi];
        if (cH.solid.decompose().length > bH.solid.decompose().length) return 'split';
        if (cH.screws.length !== bH.screws.length) return 'screws';
        const cBuried = buriedWarnSet(cH, ps);
        if (cH.warn.some(w => !cBuried.has(w) && !bH.warn.includes(w))) return 'warn';
        let maxRemoved = 0;
        for (const [id, b0] of Object.entries(bH.wallBores ?? {})) {
          const b1 = cH.wallBores?.[+id] ?? b0;
          if (b0 <= DEEP && b1 > DEEP || b0 > DEEP && b1 > b0 + BORE_WORSE_TOL) return 'buried';
          if (b0 > DEEP) maxRemoved = Math.max(maxRemoved, Math.max(0, b0) - Math.max(0, b1));
        }
        const maxGrowth = Math.max(0, cH.size[0] - bH.size[0], cH.size[1] - bH.size[1], cH.size[2] - bH.size[2]);
        if (maxGrowth > Math.min(maxRemoved, GROW_MAX) + GROWTH_TOL) return 'grew';
      }
      if (frontOf(cand) > FRONT_MAX) return 'grew';
      for (let hi = 0; hi < cHs.length; hi++) {
        const h = cHs[hi];
        for (const q of walls) {
          if ((q.side ?? 0) !== 0 && (q.side ?? 0) !== hi + 1) continue;
          if (partMoved(q)) {
            if (plugOverlap(m, h, q, PLUG_MARGIN) > PLUG_TOUCH_TOL) return 'plug';
          } else {
            const baseVol = ensureBasePlugs().get(`${hi}:${q.id}`) ?? 0;
            if (plugOverlap(m, h, q, 0) > baseVol + PLUG_TOUCH_TOL) return 'plug';
          }
        }
      }
      return '';
    };

    const triedByPart = new Map<number, Set<number>>();
    const triedOf = (id: number) => {
      let s = triedByPart.get(id);
      if (!s) triedByPart.set(id, s = new Set());
      return s;
    };
    const untriedOf = (id: number) => ALLOWED_WALLS.filter(w => !triedOf(id).has(w));
    const baseWallOf = new Map(walls.map(q => [q.id, wallTurnOf(meshOf(q), q.port!)]));

    const areaOf = (q: Part) => {
      const sz = meshOf(q).geometry.boundingBox!.getSize(new THREE.Vector3());
      return sz.x * sz.y;
    };

    const tryMove = (pair: Pair, qs: Part[], mode: 'auto' | 'grid', untriedIds?: ReadonlySet<number>): boolean => {
      S.last = { ...pair.r, left: pair.left } as unknown as typeof S.last;
      // Place larger parts first so a small jack does not steal a large controller's bay; hide the other moving parts so stale poses/ways do not block.
      const moving = qs.filter(q => boreOf(pair, q) > DEEP).sort((a, b) => areaOf(b) - areaOf(a) || boreOf(pair, b) - boreOf(pair, a));
      if (!moving.length) return false;
      const savedParts = [...parts];
      const movingIds = new Set(moving.map(q => q.id));
      const hidden = parts.filter(o => movingIds.has(o.id));
      parts.splice(0, parts.length, ...parts.filter(o => !movingIds.has(o.id)));
      let moved = false;
      try {
        for (const q of moving) {
          const b = boreOf(pair, q);
          const placedObj = hidden.find(o => o.id === q.id)!;
          const rem = untriedIds?.has(q.id) ? untriedOf(q.id) : undefined;
          const allowed = rem && rem.length ? rem : undefined;
          if (movePart(q, placedObj.mesh, b, mode, allowed)) moved = true;
          parts.push(placedObj);
        }
      } finally {
        parts.splice(0, parts.length, ...savedParts);
      }
      return moved;
    };

    const noteWalls = (qs: Part[], mode: 'auto' | 'grid', prev?: Pair, next?: Pair, why?: KeepReject | '') => {
      for (const q of qs) {
        const w = wallTurnOf(meshOf(q), q.port!);
        const usedGrid = mode === 'grid' || !q.seated || w !== baseWallOf.get(q.id);
        if (!usedGrid) continue;
        // Keep a wall open for at most one chain step (after extra #1) if it meaningfully reduced this part's bore without breaking invariants.
        const stillProgressing = extra === 1 && prev && next && (why === 'not_fewer' || why === 'buried' || !why)
          && boreOf(next, q) > DEEP && boreOf(next, q) < boreOf(prev, q) - PROGRESS_MIN_MM;
        if (!stillProgressing) triedOf(q.id).add(w);
      }
    };

    const initial = buriedIn(base);

    // Pass 1: joint moves on all currently buried auto parts, chaining from the measured outline while progress is being made
    while (extra < MAX_EXTRA_BUILDS) {
      const targets = buriedIn(work);
      if (!targets.length || !tryMove(work, targets, 'auto', work !== base ? new Set(targets.map(q => q.id)) : undefined)) {
        if (work !== base) restore(bestMats);
        break;
      }
      if (yield) { cancelled = true; restore(baseMats); return { r: base.r, left: base.left, settled: false, cancelled: true }; }
      extra++;
      const cand = rebuild();
      const why = checkKeep(cand);
      noteWalls(targets, 'auto', work, cand, why);
      if (!why) {
        if (isBetter(cand, best)) {
          best = cand;
          bestMats = snap();
        }
        work = cand;
        freeUnused([best, work]);
        if (!buriedIn(work).length) break;
        continue;
      }
      // If a move pushed another auto part into a wall or meaningfully reduced total buried excess, chain once more
      const chainable = why === 'not_fewer' || why === 'buried';
      const pushedAuto = walls.some(q => q.auto && boreOf(work, q) <= DEEP && boreOf(cand, q) > DEEP);
      const madeProgress = excessSum(cand) < excessSum(work) - PROGRESS_MIN_MM;
      if (extra < MAX_EXTRA_BUILDS && chainable && buriedIn(cand).length && (pushedAuto || madeProgress)) {
        work = cand;
        freeUnused([best, work]);
        continue;
      }
      work = best;
      freeUnused([best]);
      restore(bestMats);
      break;
    }

    // Pass 2: if buried parts remain, try untried allowed walls via grid search (e.g. after a slide or a wall that failed plug/split/screws)
    while (extra < MAX_EXTRA_BUILDS && buriedIn(best).length) {
      const targetQs = buriedIn(best);
      if (!targetQs.some(q => untriedOf(q.id).length > 0)) break;
      restore(bestMats);
      if (!tryMove(best, targetQs, 'grid', new Set(targetQs.map(q => q.id)))) {
        restore(bestMats);
        break;
      }
      const candMats = snap();
      if (yield) { cancelled = true; restore(baseMats); return { r: base.r, left: base.left, settled: false, cancelled: true }; }
      extra++;
      const cand = rebuild();
      const why = checkKeep(cand);
      noteWalls(targetQs, 'grid', best, cand, why);
      if (!why && isBetter(cand, best)) {
        best = cand;
        bestMats = candMats;
        work = best;
      }
      freeUnused([best]);
      restore(bestMats);
    }

    // Pass 3: when a passing build still grows the case by >= PASS3_GROWTH_MIN and budget remains, try an alternate allowed wall for the moved part
    // protruding furthest outside the baseline outline while letting other parts keep their best wall; stop early once growth < PASS3_GROWTH_MIN.
    const baseOutlineBoxes = hsOf(base).map(h => {
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const ring of h.outline ?? []) for (const [px, py] of ring) {
        if (px < x0) x0 = px; if (px > x1) x1 = px;
        if (py < y0) y0 = py; if (py > y1) y1 = py;
      }
      return { x0, x1, y0, y1, z1: h.size[2], M: new THREE.Matrix4().fromArray(h.plate) };
    });
    const partProtrusion = (q: Part) => {
      const idx = ps.indexOf(q);
      const pad = S.p.soft > 0 ? setbackOf() + wallReach(S.p).polyPad : S.p.wall + CLEAR;
      const bb = new THREE.Box3()
        .copy(parts[idx].mesh.geometry.boundingBox!)
        .applyMatrix4(new THREE.Matrix4().fromArray(bestMats[idx]))
        .expandByScalar(pad);
      const boxes = (q.side ?? 0) === 1
        ? baseOutlineBoxes.slice(0, 1)
        : (q.side ?? 0) === 2 ? baseOutlineBoxes.slice(1, 2) : baseOutlineBoxes;
      const tmp = new THREE.Vector3();
      let g = 0;
      for (const b of boxes) {
        if (!Number.isFinite(b.x0)) continue;
        for (let ci = 0; ci < 8; ci++) {
          tmp.set(ci & 1 ? bb.max.x : bb.min.x, ci & 2 ? bb.max.y : bb.min.y, ci & 4 ? bb.max.z : bb.min.z).applyMatrix4(b.M);
          g = Math.max(g, b.x0 - tmp.x, tmp.x - b.x1, b.y0 - tmp.y, tmp.y - b.y1, tmp.z - b.z1);
        }
      }
      return g;
    };
    while (extra < MAX_EXTRA_BUILDS && best !== base && maxGrowthOf(best) >= PASS3_GROWTH_MIN) {
      const pick = [...initial]
        .filter(q => untriedOf(q.id).length > 0)
        .sort((a, b) => triedOf(a.id).size - triedOf(b.id).size || partProtrusion(b) - partProtrusion(a))[0];
      if (!pick) break;
      restore(bestMats);
      // Keep the other parts at their proven working positions in `best` and re-place only the most protruding part against the baseline outline.
      S.last = { ...base.r, left: base.left } as unknown as typeof S.last;
      const allowed = untriedOf(pick.id);
      if (!gridOutward(pick, meshOf(pick), allowed)) {
        for (const w of allowed) triedOf(pick.id).add(w);
        restore(bestMats);
        continue;
      }
      const candMats = snap();
      if (yield) { cancelled = true; restore(baseMats); return { r: base.r, left: base.left, settled: false, cancelled: true }; }
      extra++;
      const cand = rebuild();
      const why = checkKeep(cand);
      noteWalls([pick], 'grid', best, cand, why);
      if (!why && isBetter(cand, best)) {
        best = cand;
        bestMats = candMats;
      }
      freeUnused([best]);
      restore(bestMats);
    }

    restore(bestMats);
    const moves: MoveRow[] = [];
    for (let i = 0; i < ps.length; i++) {
      if (ps[i].matrix.some((v, k) => Math.abs(v - baseMats[i][k]) > MAT_EPS)) {
        const mesh = parts[i].mesh;
        moves.push([
          ps[i].id,
          mesh.position.x, mesh.position.y, mesh.position.z,
          mesh.quaternion.x, mesh.quaternion.y, mesh.quaternion.z, mesh.quaternion.w,
        ]);
      }
    }
    return { r: best.r, left: best.left, moves: moves.length ? moves : undefined, settled: true };
  } finally {
    S.p = prevP;
    S.last = prevLast;
    parts.splice(0, parts.length, ...prevParts);
    for (const g of tmpGeos) g.dispose();
    freeUnused(cancelled ? [] : [best]);
  }
}

/** Synchronous measured wall-port settle (used by tests and offline evaluators). */
export function settleWall<H extends BuiltHalf>(
  m: ManifoldToplevel,
  p: Design,
  ps: Part[],
  r: H,
  left: H | undefined,
  rebuild: () => { r: H; left: H | undefined },
): SettleResult<H> {
  const gen = settleLoop(m, p, ps, r, left, rebuild);
  let step = gen.next();
  while (!step.done) step = gen.next(false);
  return step.value;
}

/** Cooperative async wall-port settle (used by worker.ts): yields before each candidate build so a newer edit cancels after at most one normal build. */
export async function settleWallAsync<H extends BuiltHalf>(
  m: ManifoldToplevel,
  p: Design,
  ps: Part[],
  r: H,
  left: H | undefined,
  rebuild: () => { r: H; left: H | undefined },
  shouldStop: () => boolean,
  yieldTurn: () => Promise<void> = () => new Promise(resolve => setTimeout(resolve, 0)),
): Promise<SettleResult<H>> {
  const gen = settleLoop(m, p, ps, r, left, rebuild);
  let step = gen.next();
  while (!step.done) {
    await yieldTurn();
    step = gen.next(shouldStop());
  }
  return step.value;
}
