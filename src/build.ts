// The geometry worker's client: one build at a time, the newest request wins. Every request also writes the design into the link.
import type { Mesh } from './geom';
import { SettleGate, settleKey, visibleWarnings } from './settle';
import { $, S, encodeOff, ownKeys, parts, ready, waiting as loading, type Built, type Placed } from './state';

export const onBuilt: ((r: Built) => void)[] = [], onPrinted: ((r: { body: Mesh; ink: Mesh }) => void)[] = [], onCoupon: ((m: Mesh) => void)[] = [];
const stat = $('#stat'), warn = $('#warn'), sent = new Set<number>(), gate = new SettleGate();
const spawn = () => { const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }); w.onmessage = e => e.data.coupon ? onCoupon.forEach(f => f(e.data.coupon)) : e.data.printed ? onPrinted.forEach(f => f(e.data.printed)) : built(e.data); return w; };
let worker = spawn(), n = 0, busy = false, stale = false, retried = false;
let settleTimer: ReturnType<typeof setTimeout> | undefined, wantSettle = false, pendingDefer = false, inFlightSettle = false, inFlightKey = '';
let dragId: number | undefined;

const waiting: (() => void)[] = [];
/** Resolves when the build of what is on the page NOW has come back. */
export const settled = () => new Promise<void>(r => waiting.push(r));
/** True while a slider drag is deferring wall-port settling until input quiets. */
export const isDeferring = () => wantSettle || settleTimer !== undefined;

/** Called when a 3D part drag starts: cancels any pending/in-flight settle (keeping Build 1 on screen) and blocks moves on the dragged part. */
export function startDrag(id?: number) {
  dragId = id;
  if (settleTimer !== undefined) { clearTimeout(settleTimer); settleTimer = undefined; }
  wantSettle = false;
  if (busy && inFlightSettle) worker.postMessage({ cancel: n, keep: true });
}
export function endDrag() { dragId = undefined; }

/** Drop a part's cached points so the next rebuild sends its new geometry to the worker. */
export const forget = (id: number) => { sent.delete(id); };

/** Anything else for the worker (the keycap set). */
export const ask = (msg: object) => worker.postMessage(msg);

// undo: every design the page has shown, as its link plus each shelf part's auto/seated flags. A burst of changes (a slider dragged) is one step: it keeps replacing the newest
const past: { link: string; flags: [boolean, boolean][] }[] = [];
let last = 0, merge = false;
const autoFlags = (): [boolean, boolean][] => parts.filter(q => q.src).map(q => [!!q.auto, !!q.seated]);
/** The design before the current one, as link JSON + auto flags, dropping the current one; nothing when there is none. */
export const undo = () => past.length > 1 ? (past.pop(), past.at(-1)) : undefined;

// the choices a part's panel makes past its opening, only when there are any: headers on, and a mask of the openings turned off (number under 2^31, hex string above)
const flags = (q: Placed) => { const off = encodeOff(q.bits); return q.headers || off ? [q.headers ? 1 : 0, off] : []; };
const hash = () => JSON.stringify({ ...S.p, parts: parts.filter(q => q.src).map(q => [q.src, q.port, ...q.mesh.position.toArray().map(v => +v.toFixed(1)), ...q.mesh.quaternion.toArray().map(v => +v.toFixed(4)), q.side, ...flags(q)]) });
/** Rewrite the current link and undo's top without adding an undo step or rebuilding (for edits the layout skipped). */
export function syncLink() {
  if (loading.size) return;
  const link = hash();
  if (past.length) {
    if (past.length > 1 && past[past.length - 2].link === link) past.pop();   // a skipped edit brought us back to the previous step: drop the duplicate
    else past[past.length - 1] = { link, flags: autoFlags() };
  }
  history.replaceState(null, '', '#' + encodeURIComponent(link));
}
const packParts = () => parts.map(q => (q.mesh.updateMatrix(), {
  id: q.id, name: q.name, port: q.port, bits: q.bits, portBits: q.portBits, loose: q.loose, side: q.side,
  mount: q.mount, stem: q.stem, under: q.under, low: q.low, snug: q.snug, bare: q.bare, own: q.own,
  auto: !loading.size && !!q.auto, seated: !!q.seated, top: q.top, matrix: q.mesh.matrix.toArray(),
  ...(sent.has(q.id) ? { points: new Float32Array() } : { points: q.points, glass: q.glass, holes: q.holes }),
}));

function sendBuild(settle: boolean, key: string, packed: ReturnType<typeof packParts>) {
  busy = true; stale = false;
  inFlightSettle = settle;
  inFlightKey = key;
  document.body.classList.add('building');
  worker.postMessage({ n: ++n, p: S.p, parts: packed, settle });
  parts.forEach(q => sent.add(q.id));
}

/** Run wall-port settling once after a slider drag ends, only if an auto wall part is buried and this design has not already failed. */
export function flushSettle() {
  if (settleTimer !== undefined) { clearTimeout(settleTimer); settleTimer = undefined; }
  if (busy || stale) { wantSettle = true; return; }
  wantSettle = false;
  const packed = packParts();
  if (!gate.needsFlush(S.p, packed, S.last, !!loading.size)) {
    if (S.last) warn.textContent = visibleWarnings(S.last, parts, false).join(' ');
    return;
  }
  sendBuild(true, settleKey(S.p, packed), packed);
}

export function rebuild(defer = false) {
  const link = hash(), now = performance.now();
  if (loading.size) { if (now - last < 600) merge = true; }   // a reseat started mid-burst folds into that same undo step when its parts finish loading
  else {   // a link's or setup's parts still loading: the page keeps the link as opened, so a reload, a copy or undo has them all
    if (link !== past.at(-1)?.link) {
      const entry = { link, flags: autoFlags() };
      if ((now - last < 600 || merge) && past.length > 1) past[past.length - 1] = entry; else past.push(entry);
    }
    merge = false;
    last = now;
    history.replaceState(null, '', '#' + encodeURIComponent(link));
  }
  if (settleTimer !== undefined) { clearTimeout(settleTimer); settleTimer = undefined; }
  if (defer) { wantSettle = true; settleTimer = setTimeout(flushSettle, 250); } else wantSettle = false;
  pendingDefer = defer;
  if (busy) {
    stale = true;
    if (inFlightSettle) worker.postMessage({ cancel: n });
    return;
  }
  const packed = packParts(), key = settleKey(S.p, packed);
  sendBuild(gate.shouldSettle(S.p, packed, defer, !!loading.size), key, packed);
}

function built(r: Built) {
  busy = false;
  inFlightSettle = false;
  // if the worker runs out of WASM memory or errors mid-build, restart it and retry once
  if (r.error && !retried) { retried = true; worker.terminate(); worker = spawn(); sent.clear(); n = 0; rebuild(pendingDefer); return; }
  if (!r.error) retried = false;
  if (r.cancelled && (!r.body || stale)) {
    if (stale) rebuild(pendingDefer); else { waiting.splice(0).forEach(f => f()); document.body.classList.remove('building'); }
    return;
  }
  const fresh = !stale && r.n === n;
  if (r.error) {
    if (stale) rebuild(pendingDefer); else { waiting.splice(0).forEach(f => f()); document.body.classList.remove('building'); }
    warn.textContent = r.error;
    return;
  }
  if (fresh && !loading.size && r.moves?.length) {
    for (const [id, x, y, z, qx, qy, qz, qw] of r.moves) {
      const q = parts.find(p => p.id === id);
      if (q?.auto && q.id !== dragId) { q.mesh.position.set(x, y, z); q.mesh.quaternion.set(qx, qy, qz, qw); q.mesh.updateMatrix(); }
    }
    syncLink();
  }
  if (fresh) gate.noteResult(S.p, packParts(), r, inFlightKey);
  S.last = r; ready(); document.body.classList.add('ready');
  onBuilt.forEach(f => f(r));
  if (stale) rebuild(pendingDefer);
  else if (wantSettle && !settleTimer) flushSettle();
  if (!busy) { waiting.splice(0).forEach(f => f()); document.body.classList.remove('building'); }
  const pending = (wantSettle || settleTimer !== undefined || inFlightSettle) && gate.needsFlush(S.p, packParts(), r, !!loading.size);
  warn.textContent = visibleWarnings(r, parts, pending).join(' ');
  const size = (h: { size: number[] }) => `${h.size.map(v => v.toFixed(0)).join(' × ')} mm`;   // the left half's too when it is built apart and comes out another size
  const two = !!r.left && size(r.left) !== size(r); stat.classList.toggle('two', two);
  stat.textContent = [two ? `${size(r.left!).slice(0, -3)} left, ${size(r)} right` : size(r), ...r.keys.length ? [ownKeys(r) ? `${r.left!.keys.length} keys left, ${r.keys.length} right${r.left!.keys.length === r.keys.length ? ', not the same keys' : ''}` : `${r.keys.length} keys`] : [], `built in ${r.ms.toFixed(0)} ms`].join(' · ');
}
