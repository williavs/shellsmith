// Geometry off the main thread: the page stays at full frame rate while a slider is dragged.
import Module from 'manifold-3d';
import wasm from 'manifold-3d/manifold.wasm?url';
import { build, keycaps, type Params, type Part } from './geom';
import { box } from './box';
import { coupon } from './coupon';
import { mark, release, track } from './gc';

const ready = Module({ locateFile: () => wasm }).then(m => (m.setup(), track(m), m));
const hulls = new Map<number, Part['hull']>(), points = new Map<number, Pick<Part, 'points' | 'pieces' | 'glass' | 'holes' | 'bits'>>();   // a part's points come once (build.ts sent): kept, as its hull is

type Ask = { coupon?: number; n: number; p: Params; parts: Part[]; caps?: Parameters<typeof keycaps>[2]; blanks?: Parameters<typeof keycaps>[1] };
onmessage = async (e: MessageEvent<Ask>) => {
  try { await ready; } catch (err) { postMessage({ n: e.data.n, error: `The geometry engine did not load (${err}). Reload the page.` }); return; }   // offline on a first visit: say so, not 'building' for ever
  const from = mark();
  try { await answer(e.data); } finally { release(from, hulls.values()); }        // the meshes are posted; the solids behind them go
};
async function answer(d: Ask) {
  if (d.coupon !== undefined) { postMessage({ coupon: coupon(await ready, d.coupon) }); return; }
  if (d.caps) { const { body, ink } = keycaps(await ready, d.blanks!, d.caps); postMessage({ printed: { body, ink } }); return; }
  const { n, p, parts } = d, t = performance.now();
  try {
    for (const q of parts) { if (q.points.length) hulls.delete(q.id); q.hull = hulls.get(q.id); if (q.points.length) points.set(q.id, { points: q.points, pieces: q.pieces, glass: q.glass, holes: q.holes, bits: q.bits }); else { const c = points.get(q.id); if (c) Object.assign(q, c, q.bits !== undefined ? { bits: q.bits } : {}); } }
    const m = await ready, half = (not: number) => { const { solid, base, hinged, board, ...r } = build(m, p, parts.filter(q => q.side !== not)); return r; };
    const r = p.mode === 'box' ? (({ solid, base, parts: placed, ...r }) => r)(box(m, p, parts)) : half(2), left = p.mode !== 'box' && parts.some(q => q.side) ? half(1) : undefined;   // an enclosure is one piece, no halves       // the left half is the right one mirrored, unless a part sits in one half only
    for (const q of parts) hulls.set(q.id, q.hull);
    const smooth = p.mode !== 'box' && p.soft > 0 && p.finish !== 'poly';
    postMessage({ n, ...r, left, smooth, ms: performance.now() - t }, { transfer: [r, left].flatMap(h => h ? [h.body.pos.buffer, h.body.idx.buffer, h.bottom.pos.buffer, h.bottom.idx.buffer, ...('caps' in h && h.caps ? [h.caps.pos.buffer, h.caps.idx.buffer] : [])] : []) });
  } catch (err) {
    postMessage({ n, error: String(err) });
  }
}
