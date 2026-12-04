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
  // ponytail: `new CrossSection(...)` / `new Manifold(mesh)` are not seen (a constructor cannot be wrapped in place); a build makes a handful
}

export const mark = () => made.length;
/** Solids a module keeps between builds (geom.ts's skin cache): release() never frees them; whoever put one in deletes it when done. */
export const kept = new Set<unknown>();

/** Free everything made since `from`, except `keep`. */
export function release(from: number, keep: Iterable<unknown> = []) {
  const keepAlso = new Set(keep), keeps = (o: unknown) => kept.has(o) || keepAlso.has(o), out = [...new Set(made.splice(from))];
  for (const o of out) if (!keeps(o) && !o.isDeleted()) o.delete();      // mesh() frees its own
  made.push(...out.filter(keeps));
}
