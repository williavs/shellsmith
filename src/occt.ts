// The STEP reader (occt, 7 MB of WASM) in its own worker: a big part takes seconds to read, and on the page that froze it.
// In: a STEP file's bytes, and the one body to keep when the file holds more (a board drawn inside its case). Out: one mesh, its parts' colours per vertex, or nothing when it does not read.
import occt from 'occt-import-js';
import wasm from 'occt-import-js/dist/occt-import-js.wasm?url';

const reader = occt({ locateFile: () => wasm });
onmessage = async (e: MessageEvent<{ id: number; bytes: ArrayBuffer; only?: string }>) => {
  const { id, bytes, only } = e.data;
  let res;
  try { res = (await reader).ReadStepFile(new Uint8Array(bytes), null); } catch { res = undefined; }
  if (res?.success && only) res.meshes = res.meshes.filter(g => g.name === only);
  if (!res?.success || !res.meshes.length) return postMessage({ id });     // parts.ts says it did not read
  const n = res.meshes.reduce((s, g) => s + g.attributes.position.array.length, 0), pos = new Float32Array(n), color = new Float32Array(n);
  const idx = new Uint32Array(res.meshes.reduce((s, g) => s + g.index.array.length, 0));
  const solids: { name: string; start: number; count: number }[] = [];
  let at = 0, i = 0;
  for (const g of res.meshes) {
    const p = g.attributes.position.array, c = g.color ?? [0.25, 0.55, 0.42];
    solids.push({ name: g.name ?? '', start: at / 3, count: p.length / 3 });
    pos.set(p, at);
    for (let k = 0; k < p.length; k++) color[at + k] = c[k % 3];
    for (const v of g.index.array) idx[i++] = v + at / 3;
    at += p.length;
  }
  postMessage({ id, pos, idx, color, solids }, { transfer: [pos.buffer, idx.buffer, color.buffer] });
};
