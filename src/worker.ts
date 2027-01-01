// Geometry off the main thread: the page stays at full frame rate while a slider is dragged.
import Module from 'manifold-3d';
import wasm from 'manifold-3d/manifold.wasm?url';
import { build, keycaps, type Part } from './geom';
import { leftShape, type Design } from './state';
import { box } from './box';
import { settleWallAsync, type MoveRow } from './settle';
import { coupon } from './coupon';
import { mark, release, track } from './gc';

const ready = Module({ locateFile: () => wasm }).then(m => (m.setup(), track(m), m));
const hulls = new Map<number, Part['hull']>(), points = new Map<number, Pick<Part, 'points' | 'pieces' | 'glass' | 'holes' | 'bits' | 'portBits'>>();   // a part's points come once (build.ts sent): kept, as its hull is
let cancelled = 0, cancelKeep = false;

type Ask = { cancel?: number; keep?: boolean; coupon?: number; n: number; p: Design; parts: Part[]; settle?: boolean; caps?: Parameters<typeof keycaps>[2]; blanks?: Parameters<typeof keycaps>[1] };
onmessage = async (e: MessageEvent<Ask>) => {
  if (e.data.cancel !== undefined) { cancelled = e.data.cancel; cancelKeep = !!e.data.keep; return; }
  try { await ready; } catch (err) { postMessage({ n: e.data.n, error: `The geometry engine did not load (${err}). Reload the page.` }); return; }   // offline on a first visit: say so, not 'building' for ever
  const from = mark();
  try { await answer(e.data); } finally { release(from, hulls.values()); }        // the meshes are posted; the solids behind them go
};
async function answer(d: Ask) {
  if (d.coupon !== undefined) { postMessage({ coupon: coupon(await ready, d.coupon) }); return; }
  if (d.caps) { const { body, ink } = keycaps(await ready, d.blanks!, d.caps); postMessage({ printed: { body, ink } }); return; }
  const { n, p, parts } = d, t = performance.now(), from = mark();
  try {
    const dropHull = (id: number) => { const h = hulls.get(id) as unknown as { delete(): void; isDeleted(): boolean } | undefined; if (h && !h.isDeleted()) h.delete(); hulls.delete(id); };
    const live = new Set(parts.map(q => q.id));
    for (const id of [...hulls.keys()]) if (!live.has(id)) { dropHull(id); points.delete(id); }
    for (const q of parts) { if (q.points.length) dropHull(q.id); q.hull = hulls.get(q.id); if (q.points.length) points.set(q.id, { points: q.points, pieces: q.pieces, glass: q.glass, holes: q.holes, bits: q.bits, portBits: q.portBits }); else { const c = points.get(q.id); if (c) Object.assign(q, c, 'bits' in q ? { bits: q.bits } : {}, 'portBits' in q ? { portBits: q.portBits } : {}); } }
    const m = await ready, half = (not: number, of = p) => build(m, of, parts.filter(q => q.side !== not)), strip = ({ solid, base, hinged, board, ...r }: ReturnType<typeof half>) => r;
    let r0 = p.mode === 'box' ? undefined : half(2), own = r0 && leftShape(m, p, r0.keys), l0 = r0 && (own || parts.some(q => q.side)) ? half(1, own ?? p) : undefined;
    let moves: MoveRow[] | undefined, settled = false, wasCancelled = false;
    if (r0 && d.settle) {
      // Free Build 1's intermediate solids before candidate builds run, keeping only hulls and Build 1's final body/bottom solids.
      release(from, [...hulls.values(), ...parts.map(q => q.hull), r0.solid, r0.base, l0?.solid, l0?.base].filter(Boolean));
      const res = await settleWallAsync(m, p, parts, r0, l0, () => ({ r: half(2), left: l0 ? half(1, own ?? p) : undefined }), () => cancelled === n);
      if (res.cancelled && !cancelKeep) { postMessage({ n, cancelled: true }); return; }
      r0 = res.r; l0 = res.left; moves = res.moves; settled = res.settled; wasCancelled = !!res.cancelled;
    }
    const r = r0 ? strip(r0) : (({ solid, base, parts: placed, ...r }) => r)(box(m, p, parts)), left = l0 && strip(l0);
    for (const q of parts) hulls.set(q.id, q.hull);
    const smooth = p.mode !== 'box' && p.soft > 0 && p.finish !== 'poly';
    postMessage({ n, ...r, left, smooth, moves, settled, cancelled: wasCancelled || undefined, ms: performance.now() - t }, { transfer: [r, left].flatMap(h => h ? [h.body.pos.buffer, h.body.idx.buffer, h.bottom.pos.buffer, h.bottom.idx.buffer, ...('caps' in h && h.caps ? [h.caps.pos.buffer, h.caps.idx.buffer] : [])] : []) });
  } catch (err) {
    postMessage({ n, error: String(err) });
  }
}
