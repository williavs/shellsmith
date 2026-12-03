// Binary STL out of the browser. The left hand is the right one mirrored.
import type { Mesh } from './geom';

export function stl(m: Mesh, left: boolean) {
  const count = m.idx.length / 3, d = new DataView(new ArrayBuffer(84 + count * 50));
  d.setUint32(80, count, true);
  for (let t = 0; t < count; t++) for (let v = 0; v < 3; v++) {
    const i = m.idx[t * 3 + (left ? 2 - v : v)] * 3;                                   // mirrored: flip the winding too
    for (let a = 0; a < 3; a++) d.setFloat32(84 + t * 50 + 12 + v * 12 + a * 4, m.pos[i + a] * (left && a === 0 ? -1 : 1), true);
  }
  return d.buffer;
}

export function save(data: ArrayBuffer, name: string) {
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([data])), download: name });
  a.click();
  URL.revokeObjectURL(a.href);
}
