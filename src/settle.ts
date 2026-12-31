// Measured post-build wall-port settling: moves auto-placed wall parts whose real bore exceeds DEEP outward against the built
// outline, keeping a move only when bores, plugs, warnings, screw count, solid integrity and case growth all pass (<= 3 extra builds).
import * as THREE from 'three';
import type { Manifold, ManifoldToplevel } from 'manifold-3d';
import { DEEP, buriedWarn, type Key, type Part } from './geom';
import { mark, release } from './gc';
import { wallPlug } from './openings';
import { OUT, boxOf, inKeys, setbackOf, spot } from './spot';
import { S, parts, type Design, type Placed } from './state';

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

// Params that do not change the case's outer wall or wall-port bores (so changing them cannot change a failed settle answer).
const NON_WALL_PARAMS = new Set([
  'screw', 'screws', 'insert', 'lip', 'fit', 'cradle', 'grill', 'clips', 'tol',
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
      if (this.failed.size >= 64) this.failed.delete(this.failed.values().next().value!);
      this.failed.add(k);
    };
    if (reqKey && !r.moves?.length) add(reqKey);
    add(settleKey(p, ps));
  }

  hasFailed(p: Design, ps: readonly KeyPart[]): boolean {
    return this.failed.has(settleKey(p, ps));
  }
}

/** Does the real plug shaft (built from openings.ts) clear both the case body and bottom plate? */
function plugFits(m: ManifoldToplevel, h: BuiltHalf, q: Part): boolean {
  const from = mark();
  try {
    const world = new THREE.Matrix4().fromArray(h.plate).multiply(new THREE.Matrix4().fromArray(q.matrix));
    const plug = wallPlug(m, q).transform(world.toArray() as never);
    return plug.intersect(h.solid).volume() + plug.intersect(h.base).volume() <= 0.05;
  } finally {
    release(from, q.hull ? [q.hull] : []);
  }
}

/** Slide a wall part straight along its own port axis outward, stopping at the first step clear of other parts and keys. */
function slideOutward(q: Part, mesh: THREE.Mesh, bore: number): boolean {
  const op = mesh.position.clone(), oq = mesh.quaternion.clone();
  const size = mesh.geometry.boundingBox!.getSize(new THREE.Vector3());
  const onX = (q.port! > -4) === (size.x > size.y);
  const sign = q.port === -2 || q.port === -7 ? 1 : -1;
  const dir = new THREE.Vector3(onX ? sign : 0, onX ? 0 : sign, 0).applyQuaternion(oq);
  const others = parts.filter(o => o.id !== q.id).map(o => boxOf(o.mesh));
  const target = S.p.soft > 0 ? Math.min(setbackOf(q.mount), DEEP - 1) : 0.5;
  for (let d = Math.max(0, bore - target); d >= 1; d -= 1) {
    mesh.position.set(op.x + dir.x * d, op.y + dir.y * d, op.z);
    mesh.updateMatrix();
    const bb = boxOf(mesh);
    const hitsOther = others.some(o =>
      o.min.x < bb.max.x + 1 && o.max.x > bb.min.x - 1 && o.min.y < bb.max.y + 1 && o.max.y > bb.min.y - 1);
    if (!hitsOther && !inKeys(mesh, q.side ?? 0)) {
      q.matrix = mesh.matrix.toArray();
      return true;
    }
  }
  mesh.position.copy(op); mesh.quaternion.copy(oq); mesh.updateMatrix();
  return false;
}

/** Re-place a wall part via spot()'s outline-aware search, keeping the move only if it actually moved and clears keys. */
function gridOutward(q: Part, mesh: THREE.Mesh): boolean {
  const op = mesh.position.clone(), oq = mesh.quaternion.clone();
  spot(mesh, { top: q.top, port: q.port, stem: q.stem, side: q.side ?? 0, mount: q.mount, outward: true });
  mesh.updateMatrix();
  const moved = op.distanceTo(mesh.position) > 0.2 || Math.abs(oq.angleTo(mesh.quaternion)) > 0.05;
  if (moved && !inKeys(mesh, q.side ?? 0)) {
    q.matrix = mesh.matrix.toArray();
    return true;
  }
  mesh.position.copy(op); mesh.quaternion.copy(oq); mesh.updateMatrix();
  return false;
}

/** Move one buried part: seated parts prefer a straight slide along their seat's port ray; unseated parts prefer the outline grid. */
function movePart(q: Part, mesh: THREE.Mesh, bore: number, mode: 'auto' | 'grid'): boolean {
  if (mode === 'grid') return gridOutward(q, mesh);
  if (q.seated) return slideOutward(q, mesh, bore) || gridOutward(q, mesh);
  return gridOutward(q, mesh) || slideOutward(q, mesh, bore);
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
    let basePlugs: Map<string, boolean> | undefined;
    restore(baseMats);

    const ensureBasePlugs = () => basePlugs ??= (() => {
      const mp = new Map<string, boolean>(), cur = snap();
      restore(baseMats);
      hsOf(base).forEach((h, hi) => {
        for (const q of walls) {
          if ((q.side ?? 0) === 0 || (q.side ?? 0) === hi + 1) mp.set(`${hi}:${q.id}`, plugFits(m, h, q));
        }
      });
      restore(cur);
      return mp;
    })();

    const checkKeep = (cand: Pair): KeepReject | '' => {
      if (walls.filter(q => boreOf(cand, q) > DEEP).length >= walls.filter(q => boreOf(best, q) > DEEP).length) return 'not_fewer';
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
          if (b0 <= DEEP && b1 > DEEP || b0 > DEEP && b1 > b0 + 0.5) return 'buried';
          if (b0 > DEEP) maxRemoved = Math.max(maxRemoved, Math.max(0, b0) - Math.max(0, b1));
        }
        const maxGrowth = Math.max(0, cH.size[0] - bH.size[0], cH.size[1] - bH.size[1], cH.size[2] - bH.size[2]);
        if (maxGrowth > maxRemoved + 0.05) return 'grew';
      }
      const plugBlocked = cHs.some((h, hi) => walls.some(q => ensureBasePlugs().get(`${hi}:${q.id}`) && !plugFits(m, h, q)));
      return plugBlocked ? 'plug' : '';
    };

    const tryMove = (pair: Pair, qs: Part[], mode: 'auto' | 'grid'): boolean => {
      S.last = { ...pair.r, left: pair.left } as unknown as typeof S.last;
      let moved = false;
      for (const q of qs) {
        const b = boreOf(pair, q);
        if (b > DEEP && movePart(q, meshOf(q), b, mode)) moved = true;
      }
      return moved;
    };

    const initial = buriedIn(base);
    let jointFailed = false;

    // Pass 1: joint moves on all currently buried auto parts, chaining from the measured outline while progress is being made
    while (extra < 3) {
      const targets = buriedIn(work);
      if (!targets.length || !tryMove(work, targets, 'auto')) {
        if (work !== base) restore(bestMats);
        break;
      }
      if (yield) { cancelled = true; restore(baseMats); return { r: base.r, left: base.left, settled: false, cancelled: true }; }
      extra++;
      const cand = rebuild();
      const why = checkKeep(cand);
      if (!why) {
        best = cand;
        bestMats = snap();
        work = cand;
        freeUnused([best, work]);
        continue;
      }
      // If a move pushed another auto part into a wall or meaningfully reduced total buried excess without breaking invariants, chain once more
      const chainable = why === 'not_fewer' || why === 'buried';
      const pushedAuto = walls.some(q => q.auto && boreOf(work, q) <= DEEP && boreOf(cand, q) > DEEP);
      const madeProgress = excessSum(cand) < excessSum(work) - 1;
      if (extra < 3 && chainable && buriedIn(cand).length && (pushedAuto || madeProgress)) {
        work = cand;
        freeUnused([best, work]);
        continue;
      }
      work = best;
      freeUnused([best]);
      restore(bestMats);
      if (initial.length > 1 && best === base) jointFailed = true;
      break;
    }

    // Pass 2: if a joint move failed, retry each initially buried part individually; otherwise if a seated part is still buried, try the outline grid
    if (extra < 3 && buriedIn(best).length) {
      const retryTargets = jointFailed ? initial : buriedIn(best).filter(q => q.seated);
      const retryMode: 'auto' | 'grid' = jointFailed ? 'auto' : 'grid';
      for (const q of retryTargets) {
        if (extra >= 3 || boreOf(best, q) <= DEEP) continue;
        if (!tryMove(best, [q], retryMode)) continue;
        if (yield) { cancelled = true; restore(baseMats); return { r: base.r, left: base.left, settled: false, cancelled: true }; }
        extra++;
        const cand = rebuild();
        const why = checkKeep(cand);
        if (!why) {
          best = cand;
          bestMats = snap();
          work = best;
          freeUnused([best]);
          continue;
        }
        freeUnused([best]);
        restore(bestMats);
      }
    }

    restore(bestMats);
    const moves: MoveRow[] = [];
    for (let i = 0; i < ps.length; i++) {
      if (ps[i].matrix.some((v, k) => Math.abs(v - baseMats[i][k]) > 1e-4)) {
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
