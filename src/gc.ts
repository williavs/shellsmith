// The WASM heap is never collected: every Manifold / CrossSection a build makes stays until delete(). Without this a long session (or the
// test run, 14 PCB boards in) runs out of it. Every method and static that hands back a new one is wrapped to note it; release() frees
// what was made since a mark, less what is kept (the worker's cached part hulls).
import type { ManifoldToplevel } from 'manifold-3d';

type Freeable = { delete(): void };
const made: Freeable[] = [];
let wrapped = false;

export function track(m: ManifoldToplevel) {
  if (wrapped) return;
  wrapped = true;
  const ours = (v: unknown): v is Freeable => v instanceof m.Manifold || v instanceof m.CrossSection;
  for (const C of [m.Manifold, m.CrossSection] as unknown as Record<string, unknown>[])
    for (const o of [C, C.prototype as Record<string, unknown>])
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

/** Free everything made since `from`, except `keep`. */
export function release(from: number, keep: Iterable<unknown> = []) {
  const kept = new Set(keep), out = [...new Set(made.splice(from))];
  for (const o of out) if (!kept.has(o)) o.delete();
  made.push(...out.filter(o => kept.has(o)));
}
