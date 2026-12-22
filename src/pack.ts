// What goes out with a design besides the printed pieces: a check of each file as written, a 3MF of the pieces, the bill of materials.
// No DOM, so test.ts can check it.
import { label, type Mesh } from './geom.ts';
import { zip } from './zip.ts';

export type Check = { name: string; ok: boolean; tris: number; size: number[]; volume: number; issues: string[] };

/** Read a binary STL back and check it is a closed solid a slicer or renderer takes as it is: every edge shared by exactly two faces, running
 *  opposite ways (watertight, outward), no face of no area, a positive volume. Vertices are joined where their floats are equal, as the file has them. */
export function check(name: string, file: ArrayBuffer, bed = [256, 256, 256]): Check {
  const d = new DataView(file), n = d.getUint32(80, true), issues: string[] = [], ids = new Map<string, number>(), edges = new Map<string, number>();
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  if (file.byteLength !== 84 + n * 50) issues.push(`the file is ${file.byteLength} bytes, ${84 + n * 50} for ${n} faces`);
  let flat = 0, volume = 0;
  for (let t = 0; t < n && 84 + t * 50 + 50 <= file.byteLength; t++) {
    const v = [0, 1, 2].map(k => [0, 1, 2].map(a => d.getFloat32(84 + t * 50 + 12 + k * 12 + a * 4, true)));
    const id = v.map(p => { p.forEach((x, a) => { lo[a] = Math.min(lo[a], x); hi[a] = Math.max(hi[a], x); }); const key = p.join(); if (!ids.has(key)) ids.set(key, ids.size); return ids.get(key)!; });
    const [a, b, c] = v, u = b.map((x, i) => x - a[i]), w = c.map((x, i) => x - a[i]);
    const cross = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    if (Math.hypot(...cross) < 1e-9 || new Set(id).size < 3) flat++;
    volume += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
    for (let k = 0; k < 3; k++) { const e = `${id[k]},${id[(k + 1) % 3]}`; edges.set(e, (edges.get(e) ?? 0) + 1); }
  }
  let open = 0, doubled = 0;
  for (const [e, count] of edges) {
    const [p, q] = e.split(','), back = edges.get(`${q},${p}`) ?? 0;
    if (count > 1) doubled++;
    else if (back !== 1) open++;
  }
  if (open) issues.push(`${open} edges with one face: not watertight`);
  if (doubled) issues.push(`${doubled} edges run the same way twice: faces flipped or doubled`);
  if (flat) issues.push(`${flat} faces of no area`);
  if (!(volume > 0)) issues.push(`its volume is ${volume.toFixed(1)} mm³: inside out or empty`);
  const size = hi.map((h, i) => +(h - lo[i]).toFixed(1));
  if ([...size].sort((a, b) => b - a).some((s, i) => s > [...bed].sort((a, b) => b - a)[i])) issues.push(`${size.join(' × ')} mm does not fit a ${bed.join(' × ')} mm bed`);
  return { name, ok: !issues.length, tris: n, size, volume: +volume.toFixed(1), issues };
}

/** The pieces as one 3MF, each its own object laid out side by side on the plate (millimetres), for a slicer to open as a project. */
export function threeMf(pieces: { name: string; mesh: Mesh }[], gap = 10) {
  let x = 0;
  const objects: string[] = [], items: string[] = [];
  pieces.forEach(({ name, mesh: { pos, idx } }, i) => {
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let k = 0; k < pos.length; k++) { lo[k % 3] = Math.min(lo[k % 3], pos[k]); hi[k % 3] = Math.max(hi[k % 3], pos[k]); }
    const verts: string[] = [], tris: string[] = [];
    for (let k = 0; k < pos.length; k += 3) verts.push(`<vertex x="${+pos[k].toFixed(4)}" y="${+pos[k + 1].toFixed(4)}" z="${+pos[k + 2].toFixed(4)}"/>`);
    for (let k = 0; k < idx.length; k += 3) tris.push(`<triangle v1="${idx[k]}" v2="${idx[k + 1]}" v3="${idx[k + 2]}"/>`);
    objects.push(`<object id="${i + 1}" name="${name.replace(/[<&"]/g, '')}" type="model"><mesh><vertices>${verts.join('')}</vertices><triangles>${tris.join('')}</triangles></mesh></object>`);
    items.push(`<item objectid="${i + 1}" transform="1 0 0 0 1 0 0 0 1 ${+(x - lo[0]).toFixed(4)} ${+(-lo[1]).toFixed(4)} ${+(-lo[2]).toFixed(4)}"/>`);   // each on the plate, its own lowest point down
    x += hi[0] - lo[0] + gap;
  });
  const t = new TextEncoder();
  return zip([
    { name: '[Content_Types].xml', data: t.encode('<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>') },
    { name: '_rels/.rels', data: t.encode('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>') },
    { name: '3D/3dmodel.model', data: t.encode(`<?xml version="1.0" encoding="UTF-8"?><model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources>${objects.join('')}</resources><build>${items.join('')}</build></model>`) },
  ]);
}

export type Line = { qty: number; part: string; source: string; link: string };
/** One line per kind of part, counted. An Adafruit part's name starts with its product number, which is its shop page. */
export function bom(parts: { name: string; from: string; link?: string }[], hardware: string): Line[] {
  const lines = new Map<string, Line>();
  for (const p of parts) {
    const n = p.name.match(/^(\d{3,5})\b/)?.[1], link = p.link ?? (n && /adafruit/i.test(p.from) ? `https://www.adafruit.com/product/${n}` : '');
    const l = lines.get(p.name) ?? { qty: 0, part: label(p.name), source: p.from, link };
    l.qty++; lines.set(p.name, l);
  }
  return [...lines.values(), ...(hardware && hardware !== 'No screws.' ? [{ qty: +(hardware.match(/^(\d+)/)?.[1] ?? 1), part: hardware.replace(/^\d+ × /, ''), source: 'Hardware', link: '' }] : [])];
}
export const csv = (lines: Line[]) => ['Qty,Part,Source,Link', ...lines.map(l => [l.qty, l.part, l.source, l.link].map(v => /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v).join(','))].join('\n') + '\n';
/** The left hand's piece: the right one mirrored in x, its faces turned back round so they still face out. */
export function mirror({ pos, idx }: Mesh): Mesh {
  const p = pos.slice(), i = idx.slice();
  for (let k = 0; k < p.length; k += 3) p[k] = -p[k];
  for (let k = 0; k < i.length; k += 3) [i[k + 1], i[k + 2]] = [i[k + 2], i[k + 1]];
  return { pos: p, idx: i };
}
/** Turn printed button caps upside down (180° about x) with the shaft's top end on z = 0, so the shaft stands on the bed and the flange is near the top. */
export function flat({ pos, idx }: Mesh): Mesh {
  let top = -Infinity;
  for (let k = 2; k < pos.length; k += 3) if (pos[k] > top) top = pos[k];
  const p = pos.slice();
  for (let k = 0; k < p.length; k += 3) { p[k + 1] = -p[k + 1]; p[k + 2] = top - p[k + 2]; }
  return { pos: p, idx };
}
