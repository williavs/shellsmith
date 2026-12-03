// STEP out of the browser, for people who keep working in their own CAD: each piece as a solid whose faces are the mesh's own flat faces.
// Neighbouring triangles in one plane are one face (its outline and any holes as loops), so a flat side opens as one face, not hundreds.
// No surface fitting: a fillet stays a fan of flat faces. AP214, millimetres. The left hand is the right one mirrored, as in stl.ts.
import type { Mesh } from './geom';

type V3 = [number, number, number];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V3): V3 => { const l = Math.hypot(...a); return [a[0] / l, a[1] / l, a[2] / l]; };
/** A STEP real: always a decimal point, never an exponent. */
const real = (v: number, d = 6) => { const s = v.toFixed(d).replace(/0+$/, ''); return s === '-0.' ? '0.' : s; };

/** Faces of a closed mesh: each a plane and its loops of vertex indices, the outer one first (counter-clockwise seen from outside). */
export function faces(pos: Float32Array, idx: Uint32Array, flat = 1e-4) {
  const P = (i: number): V3 => [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]], tris = idx.length / 3;
  const corner = (t: number, k: number) => idx[t * 3 + k], edge = new Map<string, number>();          // directed edge "a,b" -> its triangle
  for (let t = 0; t < tris; t++) for (let k = 0; k < 3; k++) edge.set(`${corner(t, k)},${corner(t, (k + 1) % 3)}`, t);
  const normal = (t: number) => cross(sub(P(corner(t, 1)), P(corner(t, 0))), sub(P(corner(t, 2)), P(corner(t, 0))));
  // one triangle's own plane; a needle (three points nearly in a line) gets a plane through its longest side
  const own = (t: number): V3 => {
    const nm = normal(t);
    if (Math.hypot(...nm) > 1e-12) return unit(nm);
    const e = [0, 1, 2].map(k => sub(P(corner(t, (k + 1) % 3)), P(corner(t, k)))).sort((a, b) => Math.hypot(...b) - Math.hypot(...a))[0];
    return unit(cross(e, Math.abs(e[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]));
  };
  const region = new Int32Array(tris).fill(-1), out: { n: V3; at: V3; loops: number[][] }[] = [];
  for (let seed = 0; seed < tris; seed++) {
    if (region[seed] >= 0 || Math.hypot(...normal(seed)) < 1e-9) continue;                           // a sliver seeds nothing: a neighbour takes it
    const n = unit(normal(seed)), at = P(corner(seed, 0)), mine = [seed], id = out.length;
    region[seed] = id;
    for (let i = 0; i < mine.length; i++) for (let k = 0; k < 3; k++) {                                 // across each edge, into a triangle in the same plane
      const t = edge.get(`${corner(mine[i], (k + 1) % 3)},${corner(mine[i], k)}`);
      if (t === undefined || region[t] >= 0) continue;
      const m = normal(t), area = Math.hypot(...m);
      if (area >= 1e-9 && dot(unit(m), n) < 1 - 1e-9) continue;
      if ([0, 1, 2].some(c => Math.abs(dot(sub(P(corner(t, c)), at), n)) > flat)) continue;
      region[t] = id; mine.push(t);
    }
    // its outline: the edges whose other side is not in this face, chained head to tail
    const next = new Map<number, number[]>();
    for (const t of mine) for (let k = 0; k < 3; k++) {
      const a = corner(t, k), b = corner(t, (k + 1) % 3);
      if (region[edge.get(`${b},${a}`)!] !== id) next.set(a, [...next.get(a) ?? [], b]);
    }
    // walked head to tail; a face whose outline does not close into clean loops (it touches itself at a corner) goes out as its triangles
    const loops: number[][] = [], left = new Set(next.keys());
    let clean = [...next.values()].every(ends => ends.length === 1);
    for (const start of next.keys()) {
      if (!clean || !left.has(start)) continue;
      const loop: number[] = [];
      let v = start;
      for (; left.delete(v); v = next.get(v)![0]) loop.push(v);
      if (v !== start || loop.length < 3) clean = false;
      loops.push(loop);
    }
    if (clean) {
      // the outer loop is the one going round the normal the right way with the largest area
      const area = (l: number[]) => dot(l.reduce((s, v, i) => { const c = cross(P(v), P(l[(i + 1) % l.length])); return [s[0] + c[0], s[1] + c[1], s[2] + c[2]] as V3; }, [0, 0, 0] as V3), n);
      loops.sort((a, b) => area(b) - area(a));
      out.push({ n, at, loops });
    } else out.push(...mine.map(t => ({ n: own(t), at: P(corner(t, 0)), loops: [[corner(t, 0), corner(t, 1), corner(t, 2)]] })));
  }
  // slivers nobody took (a needle between two faces of different planes) are faces of their own
  for (let t = 0; t < tris; t++) if (region[t] === -1) out.push({ n: own(t), at: P(corner(t, 0)), loops: [[corner(t, 0), corner(t, 1), corner(t, 2)]] });
  return out;
}

/** The piece as it is printed, the left hand mirrored (its winding flipped so the faces still point out). A corner joined to another by an
 *  edge of no length is one corner with it, and the triangles that collapse go. Corners that only sit at the same place stay apart: that is
 *  where the solid touches itself (two key tiles meeting along an edge), and joining them puts four faces on one edge. */
export function hand(m: Mesh, left: boolean): Mesh {
  const n = m.pos.length / 3, root = Uint32Array.from({ length: n }, (_, i) => i);
  const find = (i: number): number => { while (root[i] !== i) i = root[i] = root[root[i]]; return i; };
  const same = (a: number, b: number) => m.pos[a * 3] === m.pos[b * 3] && m.pos[a * 3 + 1] === m.pos[b * 3 + 1] && m.pos[a * 3 + 2] === m.pos[b * 3 + 2];
  for (let t = 0; t < m.idx.length; t += 3) for (let k = 0; k < 3; k++) { const a = m.idx[t + k], b = m.idx[t + (k + 1) % 3]; if (same(a, b)) root[find(a)] = find(b); }
  const pos = new Float32Array(m.pos), idx: number[] = [];
  if (left) for (let i = 0; i < pos.length; i += 3) pos[i] = -pos[i];
  for (let t = 0; t < m.idx.length; t += 3) {
    const v = [find(m.idx[t]), find(m.idx[t + (left ? 2 : 1)]), find(m.idx[t + (left ? 1 : 2)])];
    if (v[0] !== v[1] && v[1] !== v[2] && v[0] !== v[2]) idx.push(...v);
  }
  return { pos, idx: new Uint32Array(idx) };
}

/** A STEP file (ISO 10303-21, AP214) holding the piece as one solid per separate lump. */
export function step(m: Mesh, left: boolean, name: string) {
  const w = hand(m, left), lines: string[] = [];
  let id = 0;
  const add = (s: string) => { lines.push(`#${++id}=${s};`); return `#${id}`; };
  const P = (i: number): V3 => [w.pos[i * 3], w.pos[i * 3 + 1], w.pos[i * 3 + 2]];
  const pt = (p: V3) => add(`CARTESIAN_POINT('',(${p.map(v => real(v)).join(',')}))`), dir = (d: V3) => add(`DIRECTION('',(${d.map(v => real(v, 12)).join(',')}))`);
  const ctx = add("APPLICATION_CONTEXT('core data for automotive mechanical design processes')");
  add(`APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,${ctx})`);
  const product = add(`PRODUCT('${name}','${name}','',(${add(`PRODUCT_CONTEXT('',${ctx},'mechanical')`)}))`);
  add(`PRODUCT_RELATED_PRODUCT_CATEGORY('part',$,(${product}))`);
  const def = add(`PRODUCT_DEFINITION('design','',${add(`PRODUCT_DEFINITION_FORMATION('','',${product})`)},${add(`PRODUCT_DEFINITION_CONTEXT('part definition',${ctx},'design')`)})`);
  const shape = add(`PRODUCT_DEFINITION_SHAPE('','',${def})`);
  const mm = add('(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.))'), rad = add('(NAMED_UNIT(*) PLANE_ANGLE_UNIT() SI_UNIT($,.RADIAN.))'), sr = add('(NAMED_UNIT(*) SI_UNIT($,.STERADIAN.) SOLID_ANGLE_UNIT())');
  const tol = add(`UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-04),${mm},'distance_accuracy_value','confusion accuracy')`);
  const geo = add(`(GEOMETRIC_REPRESENTATION_CONTEXT(3) GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((${tol})) GLOBAL_UNIT_ASSIGNED_CONTEXT((${mm},${rad},${sr})) REPRESENTATION_CONTEXT('Context3D','3D Context with UNIT and UNCERTAINTY'))`);
  const origin = add(`AXIS2_PLACEMENT_3D('',${pt([0, 0, 0])},${dir([0, 0, 1])},${dir([1, 0, 0])})`);

  const vertex = new Map<number, string>(), edges = new Map<string, string>();
  const vx = (i: number) => vertex.get(i) ?? (vertex.set(i, add(`VERTEX_POINT('',${pt(P(i))})`)), vertex.get(i)!);
  const side = (a: number, b: number) => {                                                             // one edge curve per mesh edge, shared by its two faces
    const [lo, hi] = a < b ? [a, b] : [b, a], k = `${lo},${hi}`;
    if (!edges.has(k)) { const d = sub(P(hi), P(lo)); edges.set(k, add(`EDGE_CURVE('',${vx(lo)},${vx(hi)},${add(`LINE('',${pt(P(lo))},${add(`VECTOR('',${dir(unit(d))},${real(Math.hypot(...d))})`)})`)},.T.)`)); }
    return add(`ORIENTED_EDGE('',*,*,${edges.get(k)},${a === lo ? '.T.' : '.F.'})`);
  };
  const all = faces(w.pos, w.idx).map(f => {
    const ref = unit(cross(f.n, Math.abs(f.n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]));
    const bounds = f.loops.map((l, i) => add(`${i ? 'FACE_BOUND' : 'FACE_OUTER_BOUND'}('',${add(`EDGE_LOOP('',(${l.map((v, j) => side(v, l[(j + 1) % l.length])).join(',')}))`)},.T.)`));
    return { f, face: add(`ADVANCED_FACE('',(${bounds.join(',')}),${add(`PLANE('',${add(`AXIS2_PLACEMENT_3D('',${pt(f.at)},${dir(f.n)},${dir(ref)})`)})`)},.T.)`) };
  });
  // separate lumps are separate solids: faces that share a vertex are one lump
  const root = new Map<number, number>(), find = (v: number): number => { const r = root.get(v) ?? v; return r === v ? v : (root.set(v, find(r)), root.get(v)!); };
  for (const { f } of all) for (const l of f.loops) for (const v of l) root.set(find(v), find(f.loops[0][0]));   // a hole's loop is the same face as its outline
  const lumps = new Map<number, string[]>();
  for (const { f, face } of all) { const r = find(f.loops[0][0]); lumps.set(r, [...lumps.get(r) ?? [], face]); }
  const solids = [...lumps.values()].map(fs => add(`MANIFOLD_SOLID_BREP('',${add(`CLOSED_SHELL('',(${fs.join(',')}))`)})`));
  add(`SHAPE_DEFINITION_REPRESENTATION(${shape},${add(`ADVANCED_BREP_SHAPE_REPRESENTATION('${name}',(${[...solids, origin].join(',')}),${geo})`)})`);
  const head = `ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('shellsmith mesh STEP: flat faces, no fitted surfaces'),'2;1');\nFILE_NAME('${name}.step','${new Date().toISOString().slice(0, 19)}',(''),(''),'shellsmith','shellsmith','');\nFILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));\nENDSEC;\nDATA;\n`;
  return new TextEncoder().encode(head + lines.join('\n') + '\nENDSEC;\nEND-ISO-10303-21;\n').buffer as ArrayBuffer;
}
