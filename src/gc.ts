// The WASM heap is never collected: every Manifold / CrossSection a build makes stays until delete(). Without this a long session (or the
// test run, 14 PCB boards in) runs out of it. Every method and static that hands back a new one is wrapped to note it; release() frees
// what was made since a mark, less what is kept (the worker's cached part hulls).
import type { ManifoldToplevel } from 'manifold-3d';

type Freeable = { delete(): void; isDeleted(): boolean };
const made: Freeable[] = [];
let wrapped = false;

export function track(m: ManifoldToplevel) {
  if (wrapped) return;
  wrapped = true;
  const ours = (v: unknown): v is Freeable => v instanceof m.Manifold || v instanceof m.CrossSection;
  // the methods live on the prototype the instances actually have, not on m.Manifold.prototype (empty in 3.5.5): wrapping that one alone
  // saw only the statics, and every translate / subtract / extrude stayed on the heap, 7 MB a build
  const own = [m.Manifold.cube([1, 1, 1]), m.CrossSection.square([1, 1])], protos = own.map(o => Object.getPrototypeOf(o));
  own.forEach(o => o.delete());
  // manifold-3d's own extrude and revolve hand _ToPolygons() to C++ and never delete it: a polygon vector lost per call. These delete it
  const raw = m as unknown as Record<string, (...a: unknown[]) => Freeable & { translate(v: number[]): Freeable }>, cs = protos[1] as Record<string, unknown>;
  // ponytail: copied from 3.5.5's own (package.json pins it); a version without these internals stops here, not misbehaves
  if (typeof raw._Extrude !== 'function' || typeof raw._Revolve !== 'function' || typeof (protos[1] as Record<string, unknown>)._ToPolygons !== 'function') throw new Error('manifold-3d changed: gc.ts copies 3.5.5\'s extrude / revolve, check them against the new version');
  cs.extrude = function (this: { _ToPolygons(): Freeable }, height: number, nDivisions = 0, twist = 0, scaleTop: number[] = [1, 1], center = false) {
    const v = this._ToPolygons(), s = raw._Extrude(v, height, nDivisions, twist, { x: scaleTop[0], y: scaleTop[1] });
    v.delete();
    if (!center) return s;
    const r = s.translate([0, 0, -height / 2]); s.delete(); return r;
  };
  cs.revolve = function (this: { _ToPolygons(): Freeable }, segments = 0, degrees = 360) { const v = this._ToPolygons(), s = raw._Revolve(v, segments, degrees); v.delete(); return s; };
  for (const [C, P] of [[m.Manifold, protos[0]], [m.CrossSection, protos[1]]] as unknown as Record<string, unknown>[][])
    for (const o of new Set([C, C.prototype as Record<string, unknown>, P]))
      for (const name of Object.getOwnPropertyNames(o)) {
        const f = o[name];
        if (typeof f !== 'function' || name === 'constructor' || name === 'delete' || name === 'prototype') continue;
        o[name] = function (this: unknown, ...a: unknown[]) {
          const r = f.apply(this, a);
          if (ours(r)) made.push(r); else if (Array.isArray(r)) made.push(...r.filter(ours));
          return r;
        };
      }
  // `new CrossSection(...)` / `new Manifold(mesh)`: the classes on m become ones that note what they make (instanceof still holds)
  const M = m as unknown as Record<string, object>;
  for (const k of ['Manifold', 'CrossSection']) M[k] = new Proxy(M[k], { construct: (C, a) => { const o = Reflect.construct(C as new (...a: unknown[]) => object, a); made.push(o as Freeable); return o; } });
}

// ponytail: what gc can see is all freed (0 handles left after 40 builds), but the WASM heap still grows ~35 kB a build (Corne: 58 MB at
// 1200 builds), with no handle to free: inside manifold or allocator fragmentation, unmeasured. ~350 MB at 10k builds; a debug manifold build if it matters
export const mark = () => made.length;
/** Solids a module keeps between builds (geom.ts's skin cache): release() never frees them; whoever put one in deletes it when done. */
export const kept = new Set<unknown>();

/** Free everything made since `from`, except `keep`. */
export function release(from: number, keep: Iterable<unknown> = []) {
  const keepAlso = new Set(keep), keeps = (o: unknown) => kept.has(o) || keepAlso.has(o), out = [...new Set(made.splice(from))];
  for (const o of out) if (!keeps(o) && !o.isDeleted()) o.delete();      // mesh() frees its own
  made.push(...out.filter(keeps));
}
