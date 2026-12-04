// STEP out of the browser, for people who keep working in their own CAD: each piece as a solid of flat faces. Neighbouring triangles in
// one plane become one face (its outline, and any holes, as loops), so a flat side opens as one face to sketch on. No surface fitting: a
// fillet or a round hole stays a fan of facets. AP214, millimetres. The left hand is the right one mirrored, as in stl.ts.
//
// CAD works to a tolerance and the mesh does not: booleans leave edges a few nanometres long, needle triangles a micron wide and slits of
// no width. A printer never sees them, but a CAD importer cannot tell which way a needle faces, and a merged outline that runs through
// one touches itself. So the mesh is tidied first (tidy), a needle that is left rides on the triangle beside it, and faces are merged
// only where their outline stays clear of itself (faces). A piece that defeats all that goes out as its triangles, which CAD may
// reject. tools/stepcheck opens a spread of pieces in OCC.
import type { Mesh } from './geom';

type V3 = [number, number, number];
const EPS = 1e-3, FLAT = 1e-4, WELD = 1e-6;                             // mm. EPS: the smallest edge, triangle height or clearance inside an outline that is kept (ten times the accuracy the file states). FLAT: how far off its plane a face's corner may be
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]), unit = (a: V3): V3 => { const l = len(a); return [a[0] / l, a[1] / l, a[2] / l]; };
/** How far p is from the segment a-b. */
const off = (p: V3, a: V3, b: V3) => { const ab = sub(b, a), t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / (dot(ab, ab) || 1))); return len(sub(p, [a[0] + t * ab[0], a[1] + t * ab[1], a[2] + t * ab[2]])); };
/** Twice the area a loop of corners goes round, as a vector along the direction it goes round. */
const spin = (P: (i: number) => V3, l: number[]) => l.reduce((s, v, i) => { const c = cross(P(v), P(l[(i + 1) % l.length])); return [s[0] + c[0], s[1] + c[1], s[2] + c[2]] as V3; }, [0, 0, 0] as V3);
/** A STEP real: always a decimal point, never an exponent. */
const real = (v: number, d = 6) => { const s = v.toFixed(d).replace(/0+$/, ''); return s === '-0.' ? '0.' : s; };

type Tri = number[];
/** Each directed edge "a,b" and the triangle it belongs to; undefined if two triangles claim one (not a closed skin). */
function edges(tris: Tri[]) {
  const of = new Map<string, number>();
  for (const [t, c] of tris.entries()) for (let k = 0; k < 3; k++) { const e = `${c[k]},${c[(k + 1) % 3]}`; if (of.has(e)) return; of.set(e, t); }
  return of;
}
/** A triangle turned so its longest side comes first, and its height over that side. */
function lie(P: (i: number) => V3, c: Tri) {
  const side = c.map((a, k) => len(sub(P(c[(k + 1) % 3]), P(a)))), k = side.indexOf(Math.max(...side));
  return { a: c[k], b: c[(k + 1) % 3], p: c[(k + 2) % 3], height: len(cross(sub(P(c[1]), P(c[0])), sub(P(c[2]), P(c[0])))) / side[k] };
}

/** The piece as corners and triangles, the left hand mirrored (winding flipped, so faces still point out), tidied: an edge under EPS is
 *  collapsed to a point (where that leaves the skin whole), and a needle gives its long side to the triangle across it (the edge between
 *  them is flipped), for as long as that gets anywhere. `tris` is the result, if it is still a closed skin; `raw` what came in. */
function tidy(m: Mesh, left: boolean, name: string) {
  const P = (i: number): V3 => [m.pos[i * 3] * (left ? -1 : 1), m.pos[i * 3 + 1], m.pos[i * 3 + 2]];
  let raw: Tri[] = [];
  for (let t = 0; t < m.idx.length; t += 3) raw.push(left ? [m.idx[t], m.idx[t + 2], m.idx[t + 1]] : [m.idx[t], m.idx[t + 1], m.idx[t + 2]]);
  // an edge under WELD is a line of no length to CAD (OCC drops the face it bounds). Its ends become one corner, as a reader merges them.
  // Along edges only: two corners at one spot with no edge between them are a pinch (the skin touching itself) and stay two. A fin that
  // thin (a hinged base's plate had one 4.4 µm x 0.24 nm x 2 mm) folds into a sheet back to back: those twin triangles go. A clean mesh
  // skips all this
  const same = new Map<number, number>(), find = (v: number): number => { const r = same.get(v); return r === undefined || r === v ? v : find(r); };
  const q = m.pos, short = (a: number, b: number) => (q[a * 3] - q[b * 3]) ** 2 + (q[a * 3 + 1] - q[b * 3 + 1]) ** 2 + (q[a * 3 + 2] - q[b * 3 + 2]) ** 2 < WELD * WELD;
  for (let t = 0; t < m.idx.length; t += 3) for (let k = 0; k < 3; k++) { const a = m.idx[t + k], b = m.idx[t + (k + 1) % 3]; if (short(a, b)) same.set(find(a), find(b)); }
  if (same.size) {
    const turn = (c: Tri) => { const k = c.indexOf(Math.min(...c)); return [c[k], c[(k + 1) % 3], c[(k + 2) % 3]].join(); };
    const at = new Map<string, number>(), gone = new Set<number>();
    raw = raw.map(c => c.map(find)).filter(c => c[0] !== c[1] && c[1] !== c[2] && c[0] !== c[2]);
    raw.forEach((c, t) => { const twin = at.get(turn([c[0], c[2], c[1]])); if (twin !== undefined && !gone.has(twin)) gone.add(twin).add(t); else at.set(turn(c), t); });
    raw = raw.filter((_, t) => !gone.has(t));
    const use = new Map<string, number>();
    for (const c of raw) for (let k = 0; k < 3; k++) { const e = `${c[k]},${c[(k + 1) % 3]}`; use.set(e, (use.get(e) ?? 0) + 1); }
    const bad = [...use].find(([e, n]) => n !== 1 || use.get(e.split(',').reverse().join()) !== 1);
    if (bad) throw new Error(`STEP ${name}: welding edges under ${WELD} mm left edge ${bad[0].split(',').map(v => P(+v).map(x => x.toFixed(4)).join(' ')).join(' to ')} used ${bad[1] + (use.get(bad[0].split(',').reverse().join()) ?? 0)} times, not twice`);
  }
  const whole = (tris: Tri[]) => { const of = edges(tris); return of && [...of.keys()].every(e => of.has(e.split(',').reverse().join())) ? of : undefined; };
  let tris = raw;
  for (let pass = 0, busy = true; busy && pass < 12; pass++) {
    busy = false;
    // collapse: only an edge whose ends share exactly the two corners opposite it, or the skin would pinch. One per neighbourhood a pass
    const round = new Map<number, Set<number>>(), moved = new Map<number, number>(), stale = new Set<number>();
    for (const c of tris) for (let k = 0; k < 3; k++) round.set(c[k], (round.get(c[k]) ?? new Set()).add(c[(k + 1) % 3]));
    for (const c of tris) for (let k = 0; k < 3; k++) {
      const a = c[k], b = c[(k + 1) % 3];
      if (stale.has(a) || stale.has(b) || len(sub(P(a), P(b))) >= EPS || [...round.get(a)!].filter(v => round.get(b)!.has(v)).length !== 2) continue;
      moved.set(a, b);
      for (const v of [a, b, ...round.get(a)!, ...round.get(b)!]) stale.add(v);
    }
    if (moved.size) { tris = tris.map(c => c.map(v => moved.get(v) ?? v)).filter(c => c[0] !== c[1] && c[1] !== c[2] && c[0] !== c[2]); busy = true; }
    const of = whole(tris), gone = new Set<number>(), made: Tri[] = [];
    if (!of) return { P, raw };
    for (const [t, c] of tris.entries()) {
      const { a, b, p, height } = lie(P, c), u = of.get(`${b},${a}`)!;
      if (height >= EPS || gone.has(t) || gone.has(u)) continue;
      const d = tris[u].find(v => v !== a && v !== b)!;
      if (of.has(`${p},${d}`) || of.has(`${d},${p}`)) continue;                                        // those two are joined already: a flip would double that edge
      gone.add(t).add(u); made.push([p, a, d], [d, b, p]); busy = true;
      of.set(`${p},${d}`, -1).set(`${d},${p}`, -1);                                                      // (so no other flip this pass makes the same edge)
    }
    tris = [...tris.filter((_, t) => !gone.has(t)), ...made];
  }
  return { P, raw, tris: whole(tris) && tris };
}

/** One triangle as a face (one of no area gets a plane through its longest side). */
function alone(P: (i: number) => V3, c: Tri) {
  const n = cross(sub(P(c[1]), P(c[0])), sub(P(c[2]), P(c[0]))), { a, b } = lie(P, c), e = sub(P(b), P(a));
  return { n: len(n) > 1e-12 ? unit(n) : unit(cross(e, Math.abs(e[0]) < 0.9 * len(e) ? [1, 0, 0] : [0, 1, 0])), at: P(c[0]), loops: [c] };
}

/** The flat faces of a closed skin: each a plane and its loops of corners, the outer loop first (counter-clockwise seen from outside).
 *  Nothing, if a needle has no triangle to belong to. */
function faces(P: (i: number) => V3, tris: Tri[]) {
  const of = edges(tris)!, over = (a: number, b: number) => of.get(`${b},${a}`)!;
  const normal = tris.map(c => cross(sub(P(c[1]), P(c[0])), sub(P(c[2]), P(c[0])))), area = normal.map(len);
  // A needle the tidying left has no direction of its own, and CAD cannot tell which way one points. So it is never a face: it goes
  // wherever the triangle across its long side goes, as a corner on that triangle's edge (it is within EPS of it)
  const needle = tris.map(c => lie(P, c).height < EPS), guests = new Map<number, number[]>();
  for (const t of tris.keys()) if (needle[t]) {
    let host = t;
    for (let hop = 0; needle[host] && hop < 8; hop++) { const { a, b } = lie(P, tris[host]); host = over(a, b); }
    if (needle[host]) return;
    guests.set(host, [...guests.get(host) ?? [], t]);
  }
  const FREE = -1, region = new Int32Array(tris.length).fill(FREE), lonely = new Set<number>(), out: { n: V3; at: V3; loops: number[][] }[] = [];
  // the largest triangles seed the planes: theirs are the truest directions
  for (const seed of tris.map((_, t) => t).sort((a, b) => area[b] - area[a])) while (region[seed] === FREE && !needle[seed]) {
    const n = unit(normal[seed]), at = P(tris[seed][0]), mine: number[] = [], take = (t: number) => { for (const u of [t, ...guests.get(t) ?? []]) { region[u] = seed; mine.push(u); } };
    take(seed);
    // across each edge, into a triangle in the same plane
    if (!lonely.has(seed)) for (let i = 0; i < mine.length; i++) if (!needle[mine[i]]) tris[mine[i]].forEach((a, k) => {
      const t = over(a, tris[mine[i]][(k + 1) % 3]);
      if (region[t] === FREE && !needle[t] && !lonely.has(t) && dot(normal[t], n) > 0.5 * area[t] && tris[t].every(v => Math.abs(dot(sub(P(v), at), n)) <= FLAT)) take(t);
    });
    // its outline: the edges with another face across them, walked head to tail into loops
    const next = new Map<number, number>(), loops: number[][] = [];
    let touch: number | undefined;
    for (const t of mine) tris[t].forEach((a, k) => {
      const b = tris[t][(k + 1) % 3];
      if (region[over(a, b)] === seed) return;
      if (next.has(a)) touch = a;                                                                        // two ways on from one corner: the face meets itself there
      next.set(a, b);
    });
    for (let [v] of next) {
      const loop: number[] = [];
      for (let w; (w = next.get(v)) !== undefined; v = w) { next.delete(v); loop.push(v); }
      if (loop.length) loops.push(loop);
    }
    // It must stay clear of itself: no corner on the outline twice, or within EPS of a side it is not an end of (the solid has a sheet
    // or slit of no thickness there). The triangles at such a corner are each made a face of their own, and what is left is grown again
    // ponytail: every corner against every side of the face, fine for the few hundred an outline has; a grid if a face ever has thousands
    const sides = loops.flatMap(l => l.map((a, j) => [a, l[(j + 1) % l.length]]));
    touch ??= sides.find(([p]) => sides.some(([a, b]) => p !== a && p !== b && off(P(p), P(a), P(b)) < EPS))?.[0];
    if (touch !== undefined && !lonely.has(seed)) {
      for (const t of mine) { region[t] = FREE; if (!needle[t] && [t, ...guests.get(t) ?? []].some(u => tris[u].includes(touch!))) lonely.add(t); }
      continue;
    }
    out.push({ n, at, loops: loops.sort((a, b) => dot(spin(P, b), n) - dot(spin(P, a), n)) });                               // the outer loop is the one with the most area going round the right way
  }
  return out;
}

/** A STEP file (ISO 10303-21, AP214) holding the piece as one solid per separate lump. */
export function step(m: Mesh, left: boolean, name: string) {
  const { P, raw, tris } = tidy(m, left, name), lines: string[] = [];
  let id = 0;
  const add = (s: string) => { lines.push(`#${++id}=${s};`); return `#${id}`; };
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
  // one edge curve per mesh edge, shared by its two faces
  const side = (a: number, b: number) => {
    const [lo, hi] = a < b ? [a, b] : [b, a], k = `${lo},${hi}`;
    if (!edges.has(k)) { const d = sub(P(hi), P(lo)); edges.set(k, add(`EDGE_CURVE('',${vx(lo)},${vx(hi)},${add(`LINE('',${pt(P(lo))},${add(`VECTOR('',${dir(unit(d))},${real(Math.hypot(...d))})`)})`)},.T.)`)); }
    return add(`ORIENTED_EDGE('',*,*,${edges.get(k)},${a === lo ? '.T.' : '.F.'})`);
  };
  // separate lumps are separate solids: faces that share a corner are one lump. One of no volume (a loose sheet with faces back to back)
  // is left out. (Volumes are taken about a corner of the lump itself: about the origin, a flake far from it does not come out as nothing.)
  const root = new Map<number, number>(), find = (v: number): number => { const r = root.get(v) ?? v; return r === v ? v : (root.set(v, find(r)), root.get(v)!); };
  const all = tris && faces(P, tris) || raw.map(c => alone(P, c)), volume = new Map<number, number>(), lumps = new Map<number, string[]>();
  for (const f of all) for (const v of f.loops.flat()) root.set(find(v), find(f.loops[0][0]));
  for (const f of all) { const r = find(f.loops[0][0]); volume.set(r, (volume.get(r) ?? 0) + dot(sub(f.at, P(r)), f.n) * f.loops.reduce((s, l) => s + dot(spin(P, l), f.n), 0) / 6); }
  for (const f of all) {
    const r = find(f.loops[0][0]), ref = unit(cross(f.n, Math.abs(f.n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]));
    if (Math.abs(volume.get(r)!) < 1e-6) continue;
    const bounds = f.loops.map((l, i) => add(`${i ? 'FACE_BOUND' : 'FACE_OUTER_BOUND'}('',${add(`EDGE_LOOP('',(${l.map((v, j) => side(v, l[(j + 1) % l.length])).join(',')}))`)},.T.)`));
    const face = add(`ADVANCED_FACE('',(${bounds.join(',')}),${add(`PLANE('',${add(`AXIS2_PLACEMENT_3D('',${pt(f.at)},${dir(f.n)},${dir(ref)})`)})`)},.T.)`);
    lumps.set(r, lumps.get(r) ?? []).get(r)!.push(face);
  }
  const solids = [...lumps.values()].map(fs => add(`MANIFOLD_SOLID_BREP('',${add(`CLOSED_SHELL('',(${fs.join(',')}))`)})`));
  add(`SHAPE_DEFINITION_REPRESENTATION(${shape},${add(`ADVANCED_BREP_SHAPE_REPRESENTATION('${name}',(${[...solids, origin].join(',')}),${geo})`)})`);
  const head = `ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('shellsmith mesh STEP: flat faces, no fitted surfaces'),'2;1');\nFILE_NAME('${name}.step','${new Date().toISOString().slice(0, 19)}',(''),(''),'shellsmith','shellsmith','');\nFILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));\nENDSEC;\nDATA;\n`;
  return new TextEncoder().encode(head + lines.join('\n') + '\nENDSEC;\nEND-ISO-10303-21;\n').buffer as ArrayBuffer;
}
