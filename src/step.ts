// STEP out of the browser, for people who keep working in their own CAD: each piece as a solid whose faces are the mesh's triangles, each
// on its own PLANE. No surface fitting and no merging of flat neighbours (merged faces failed OCC's check on a keyboard case): CAD can add
// features to it, but a fillet or hole stays a fan of facets. AP214, millimetres. The left hand is the right one mirrored, as in stl.ts.
// ponytail: one face per triangle; merge coplanar neighbours if someone needs to sketch on a big flat face, and prove it with tools/stepcheck.
import type { Mesh } from './geom';

type V3 = [number, number, number];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V3): V3 => { const l = Math.hypot(...a); return [a[0] / l, a[1] / l, a[2] / l]; };
/** A STEP real: always a decimal point, never an exponent. */
const real = (v: number, d = 6) => { const s = v.toFixed(d).replace(/0+$/, ''); return s === '-0.' ? '0.' : s; };

/** A STEP file (ISO 10303-21, AP214) holding the piece as one solid per separate lump. */
export function step(m: Mesh, left: boolean, name: string) {
  const lines: string[] = [];
  let id = 0;
  const add = (s: string) => { lines.push(`#${++id}=${s};`); return `#${id}`; };
  const P = (i: number): V3 => [m.pos[i * 3] * (left ? -1 : 1), m.pos[i * 3 + 1], m.pos[i * 3 + 2]];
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
  // a triangle's plane; a needle (corners nearly in a line) gets one through its longest side
  const normal = (c: number[]): V3 => {
    const n = cross(sub(P(c[1]), P(c[0])), sub(P(c[2]), P(c[0])));
    if (Math.hypot(...n) > 1e-12) return unit(n);
    const e = [0, 1, 2].map(k => sub(P(c[(k + 1) % 3]), P(c[k]))).sort((a, b) => Math.hypot(...b) - Math.hypot(...a))[0];
    return unit(cross(e, Math.abs(e[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]));
  };
  // separate lumps are separate solids: triangles that share a corner are one lump
  const root = new Map<number, number>(), find = (v: number): number => { const r = root.get(v) ?? v; return r === v ? v : (root.set(v, find(r)), root.get(v)!); };
  const lumps = new Map<number, string[]>(), tris: number[][] = [];
  for (let t = 0; t < m.idx.length; t += 3) tris.push(left ? [m.idx[t], m.idx[t + 2], m.idx[t + 1]] : [m.idx[t], m.idx[t + 1], m.idx[t + 2]]);   // mirrored: flip the winding too
  for (const c of tris) for (const v of c) root.set(find(v), find(c[0]));
  for (const c of tris) {
    const n = normal(c), ref = unit(cross(n, Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]));
    const loop = add(`FACE_OUTER_BOUND('',${add(`EDGE_LOOP('',(${c.map((v, j) => side(v, c[(j + 1) % 3])).join(',')}))`)},.T.)`);
    const face = add(`ADVANCED_FACE('',(${loop}),${add(`PLANE('',${add(`AXIS2_PLACEMENT_3D('',${pt(P(c[0]))},${dir(n)},${dir(ref)})`)})`)},.T.)`);
    const r = find(c[0]);
    lumps.set(r, lumps.get(r) ?? []).get(r)!.push(face);
  }
  const solids = [...lumps.values()].map(fs => add(`MANIFOLD_SOLID_BREP('',${add(`CLOSED_SHELL('',(${fs.join(',')}))`)})`));
  add(`SHAPE_DEFINITION_REPRESENTATION(${shape},${add(`ADVANCED_BREP_SHAPE_REPRESENTATION('${name}',(${[...solids, origin].join(',')}),${geo})`)})`);
  const head = `ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('shellsmith mesh STEP: one plane per triangle, no fitted surfaces'),'2;1');\nFILE_NAME('${name}.step','${new Date().toISOString().slice(0, 19)}',(''),(''),'shellsmith','shellsmith','');\nFILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));\nENDSEC;\nDATA;\n`;
  return new TextEncoder().encode(head + lines.join('\n') + '\nENDSEC;\nEND-ISO-10303-21;\n').buffer as ArrayBuffer;
}
