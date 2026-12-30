// Compare two kbgen trees (--ref vs --new) across a JSON list of cases ({ name, params, parts } or review_main_out.json).
// Usage: node tools/sweepcheck.ts --ref <treeA> --new <treeB> --cases <file.json> [--out <file.json>]
// Measures per case:
// - identity: sha256 byte-equality of body/bottom/hinge mesh arrays, warnings equal, screw coords equal.
// - outsideRef: volume (mm3) of new body outside ref body's plan silhouette grown 0.01 mm (exit 1 if any > 0.1).
// - overBottom: plan area (mm2) of body extending past bottom plate grown by p.fit, ref vs new (must not rise).
// - added (new - ref, mm3) partitioned into disjoint bins summing to total (residual printed):
//   outsideRef; swPocket (switch/stab cutouts); swBodies (switches+PCB below plate); capTravel; parts (hulls+grown+openings;
//   non-convex STEP sub-pieces omitted because grown hull is a superset); screws (tap/hole/clear); lipBottom (new bottom+lip);
//   cavity (under skin underside); aboveSkin (above skin top); rest ("where the change goes"). Box cases omit kb-only bins.
// - removed: volume (mm3) of ref minus new.
// - pieces / overlap / status: body & bottom piece counts (>0.01 mm3), body∩bottom volume, manifold status of both.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import Module from 'manifold-3d';

type RawPart = {
  id?: number; name: string; matrix: number[]; port?: number; loose?: boolean; side?: number;
  mount?: number[]; stem?: number; under?: number; bits?: unknown[];
  points?: number[] | Float32Array; glass?: number[] | Float32Array; holes?: number[] | Float32Array; low?: number[] | Float32Array;
};
type RawCase = {
  name?: string; id?: string; kind?: string; stratum?: string;
  params: Record<string, unknown>; parts?: RawPart[]; specParts?: RawPart[];
};

function parseArgs(argv: string[]) {
  const out: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--') && i + 1 < argv.length) { out[argv[i].slice(2)] = argv[++i]; }
  }
  if (!out.ref || !out.new || !out.cases) {
    console.error('Usage: node tools/sweepcheck.ts --ref <treeA> --new <treeB> --cases <file.json> [--out <file.json>]');
    process.exit(2);
  }
  return { ref: resolve(out.ref), next: resolve(out.new), cases: resolve(out.cases), out: out.out ? resolve(out.out) : undefined };
}

const args = parseArgs(process.argv.slice(2));
const imp = (tree: string, rel: string) => import(pathToFileURL(join(tree, rel)).href);

const [refGeom, refBox, refGc, newGeom, newBox, newGc, newOpenings, newScrews, newPcbs] = await Promise.all([
  imp(args.ref, 'src/geom.ts'),
  imp(args.ref, 'src/box.ts'),
  imp(args.ref, 'src/gc.ts'),
  imp(args.next, 'src/geom.ts'),
  imp(args.next, 'src/box.ts'),
  imp(args.next, 'src/gc.ts'),
  imp(args.next, 'src/openings.ts'),
  imp(args.next, 'src/screws.ts'),
  imp(args.next, 'src/pcbs.ts'),
]);

const m = await Module();
m.setup();
refGc.track(m);
const sameTree = args.ref === args.next;
let prevNewKept = new Set<unknown>();
const syncKept = () => {
  if (sameTree) return;
  for (const s of prevNewKept) if (!newGc.kept.has(s)) refGc.kept.delete(s);
  for (const s of newGc.kept) refGc.kept.add(s);
  prevNewKept = new Set(newGc.kept);
};

// Optional parts cache hydration for cases whose parts omit raw point arrays (e.g. r147/review_main_out.json specParts).
const cacheDir = process.env.PARTS_CACHE || join(homedir(), '.cache/kbgen-wt/rev103/parts_cache');
const partCache = new Map<string, Record<string, unknown>>();
function loadCachedPart(name: string) {
  let rec = partCache.get(name);
  if (rec) return rec;
  const safe = name.replace(/[^a-zA-Z0-9._-]+/g, '_');
  const metaPath = join(cacheDir, `${safe}.json`), ptsPath = join(cacheDir, `${safe}.pts.bin`);
  if (!existsSync(metaPath) || !existsSync(ptsPath)) throw new Error(`Part "${name}" has no points and is not in ${cacheDir}`);
  const meta = JSON.parse(readFileSync(metaPath, 'utf8'));
  const buf = readFileSync(ptsPath);
  const points = new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  rec = {
    ...meta, points,
    glass: meta.glass ? new Float32Array(meta.glass) : undefined,
    holes: meta.holes ? new Float32Array(meta.holes) : undefined,
    low: meta.low ? new Float32Array(meta.low) : undefined,
  };
  partCache.set(name, rec!);
  return rec!;
}
const toF32 = (v?: number[] | Float32Array) => !v ? undefined : v instanceof Float32Array ? v : new Float32Array(v);
function makeParts(raw: RawPart[]) {
  return raw.map((sp, i) => {
    if (sp.points) {
      return {
        id: sp.id ?? i + 1, name: sp.name, port: sp.port, loose: sp.loose, side: sp.side ?? 0,
        mount: sp.mount, stem: sp.stem, under: sp.under, bits: sp.bits,
        points: toF32(sp.points)!, glass: toF32(sp.glass), holes: toF32(sp.holes), low: toF32(sp.low),
        matrix: sp.matrix,
      };
    }
    const rp = loadCachedPart(sp.name);
    return {
      id: sp.id ?? i + 1, name: rp.name as string, port: sp.port ?? (rp.port as number | undefined),
      loose: rp.loose as boolean | undefined, side: sp.side ?? 0,
      mount: rp.mount as number[] | undefined, stem: rp.stem as number | undefined,
      under: rp.under as number | undefined, bits: rp.bits as unknown[] | undefined,
      points: rp.points as Float32Array, glass: rp.glass as Float32Array | undefined,
      holes: rp.holes as Float32Array | undefined, low: rp.low as Float32Array | undefined,
      matrix: sp.matrix,
    };
  });
}

const meshHash = (g?: { pos: Float32Array; idx: Uint32Array }) => {
  if (!g) return '';
  const h = createHash('sha256');
  h.update(new Uint8Array(g.pos.buffer, g.pos.byteOffset, g.pos.byteLength));
  h.update(new Uint8Array(g.idx.buffer, g.idx.byteOffset, g.idx.byteLength));
  return h.digest('hex');
};
const filled2D = (cs: any) => {
  const polys = (cs.toPolygons() as [number, number][][]).filter(
    r => r.reduce((s, a, i) => s + a[0] * r[(i + 1) % r.length][1] - r[(i + 1) % r.length][0] * a[1], 0) > 0,
  );
  return polys.length ? new m.CrossSection(polys, 'Positive') : m.CrossSection.union([]);
};
const mul4 = (A: number[], B: number[]) => {
  const C = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) C[c * 4 + r] += A[k * 4 + r] * B[c * 4 + k];
  return C;
};
const pt3 = (M: number[], x: number, y: number, z: number): [number, number, number] => [
  M[0] * x + M[4] * y + M[8] * z + M[12],
  M[1] * x + M[5] * y + M[9] * z + M[13],
  M[2] * x + M[6] * y + M[10] * z + M[14],
];

const BIG = 400;
function buildSkinRegions(p: any, keys: any[], plate: number[]) {
  const { Manifold } = m;
  const sw = newGeom.SWITCHES[p.sw as 'low' | 'mx' | 'choc'], TOP = p.plate as number;
  const frames = keys.map((k: any) => mul4(plate, k.m));
  const margin = (k: any) => { const up = mul4(plate, k.m)[10]; return p.gap + 0.6 + Math.min(15, (TOP + sw.below) * Math.sqrt(Math.max(0, 1 - up * up)) / up); };
  const reach = (k: any) => margin(k) + p.wall;
  const free = keys.map((k: any, i: number) => [!keys.some((q: any) => q.side === i), k.side === undefined, !keys.some((q: any) => q.up === i), k.up === undefined]);
  const corner = (i: number, sx: number, sy: number): [number, number, number] => {
    const k = keys[i], out = (side: number) => free[i][side] ? reach(k) : 0.02;
    return [i, sx * ((k.w ?? 1) * p.pitch / 2 + out(sx < 0 ? 0 : 1)), sy * ((k.h ?? 1) * p.pitch / 2 + out(sy < 0 ? 2 : 3))];
  };
  const pieces = keys.map((_: any, i: number) => [corner(i, -1, -1), corner(i, 1, -1), corner(i, 1, 1), corner(i, -1, 1)]);
  keys.forEach((k: any, i: number) => {
    const { up, side } = k, far = side === undefined ? undefined : keys[side].up;
    if (up !== undefined) pieces.push([corner(i, -1, 1), corner(i, 1, 1), corner(up, 1, -1), corner(up, -1, -1)]);
    if (side !== undefined) pieces.push([corner(i, 1, -1), corner(i, 1, 1), corner(side, -1, 1), corner(side, -1, -1)]);
    if (up !== undefined && side !== undefined && far !== undefined && keys[up].side === far) pieces.push([corner(i, 1, 1), corner(up, 1, -1), corner(far, -1, -1), corner(side, -1, 1)]);
  });
  const drop = (v: [number, number, number]): [number, number, number] => [v[0], v[1], v[2] - BIG];
  const rise = (v: [number, number, number]): [number, number, number] => [v[0], v[1], v[2] + BIG];
  const tops = pieces.map(c => c.map(([i, x, y]) => pt3(frames[i], x, y, 0)));
  const bots = pieces.map(c => c.map(([i, x, y]) => pt3(frames[i], x, y, -TOP)));
  const underSkin = Manifold.union(pieces.map((_, i) => Manifold.hull([...bots[i], ...bots[i].map(drop)])));
  const aboveSkin = Manifold.union(pieces.map((_, i) => Manifold.hull([...tops[i], ...tops[i].map(rise)])));
  return { underSkin, aboveSkin };
}

function buildKeepOuts(p: any, rNew: any, rRef: any, parts: any[], isBox: boolean) {
  const { Manifold, CrossSection } = m;
  const W = (s: any) => s.transform(rNew.plate as never);
  const o = newOpenings.openings(m, parts, p);
  const openingParts = parts.filter((q: any) => q.port);
  const plateSafePorts = o.ports.filter((_: any, i: number) => {
    const q = openingParts[i];
    return !(newOpenings.faceUp(q?.port) && (rRef.warn as string[]).some((w: string) => w.includes('would go through the key plate') && w.startsWith(q.name)));
  });
  const partSolids = [...o.hulls.map(W), ...o.grown.map(W), ...plateSafePorts.map(W)];
  const partsKO = partSolids.length ? Manifold.union(partSolids) : null;

  const sDef = newScrews.SCREWS[p.screw as 'm2' | 'm25' | 'm3'];
  const screwSolids: any[] = [];
  const isPcb = !isBox && newGeom.onPcb(p);
  for (const at of (rNew.screws ?? []) as [number, number][]) {
    if (isPcb) {
      const sw = newGeom.SWITCHES[p.sw as 'low' | 'mx' | 'choc'];
      const pcbHi = -(sw.pcb ?? 0), pcbLo = pcbHi - newGeom.PCB.thick, lift = rNew.plate[14];
      const topZ = p.soft > 0 ? Math.max(lift, rNew.solid.intersect(Manifold.cube([0.2, 0.2, 2 * BIG], true).translate([at[0], at[1], 0])).boundingBox().max[2]) : lift;
      const pcbRoof = p.soft > 0 ? Math.min(1.3, Math.max(0.8, topZ - (pcbHi + lift) - 1.0)) : 0.8;
      const fx = newScrews.throughPcb(m, at, p.floor, sDef, [pcbLo + lift, pcbHi + lift, -p.plate + lift, topZ], pcbRoof);
      screwSolids.push(fx.tap, fx.hole);
      if (fx.clear) screwSolids.push(fx.clear);
    } else {
      const fx = newScrews.screw(m, at, p.floor, !!p.insert, sDef);
      screwSolids.push(fx.tap, fx.hole);
      if (fx.clear) screwSolids.push(fx.clear);
    }
  }
  const screwsKO = screwSolids.length ? Manifold.union(screwSolids) : null;

  if (isBox) return { swPocket: null, swBodies: null, capTravel: null, partsKO, screwsKO, underSkin: null, aboveSkin: null };

  const sw = newGeom.SWITCHES[p.sw as 'low' | 'mx' | 'choc'], TOP = p.plate as number;
  const keys = rNew.keys as any[];
  const tiles = (rNew.all ?? keys) as any[];
  const size = (k: any, one: number): [number, number] => [((k.w ?? 1) - 1) * p.pitch + one, ((k.h ?? 1) - 1) * p.pitch + one];
  const cap = (k: any, grow = 0): [number, number] => k.knob ? [newGeom.KNOB + grow, newGeom.KNOB + grow] : size(k, 0).map((v, i) => v + sw.keycap[i] + grow) as [number, number];
  const box = (k: any, wide: [number, number], lo: number, hi: number) => Manifold.cube([...wide, hi - lo], true).translate([0, 0, (lo + hi) / 2]).transform(k.m as never);
  const stabs = (k: any) => newGeom.stabsOf(k, p.sw);
  const stab = (k: any, x: number, grow: number, lo: number, hi: number) => Manifold.cube([6.75 + grow, 12.3 + grow, hi - lo], true).translate([x, -0.62, (lo + hi) / 2]).transform(k.m as never);

  const swPocket = keys.length ? W(Manifold.union(keys.flatMap((k: any) => [
    box(k, [sw.hole, sw.hole], -TOP - 1, 1),
    box(k, [sw.hole + 2, sw.hole + 2], -TOP - sw.below, -sw.lip),
    ...stabs(k).flatMap((x: number) => [stab(k, x, 0, -TOP - 1, 1), stab(k, x, 2, -TOP - sw.below, -sw.lip)]),
  ]))) : null;

  const board = isPcb ? new CrossSection([newPcbs.PCBS[p.preset].outline as [number, number][]], 'EvenOdd') : undefined;
  const pcbHi = -(sw.pcb ?? 0), pcbLo = pcbHi - newGeom.PCB.thick;
  const slab = (cs: any, lo: number, hi: number) => cs.extrude(hi - lo).translate([0, 0, lo]);
  const swBodies = keys.length ? W(Manifold.union([
    ...keys.flatMap((k: any) => [box(k, [sw.hole + 2, sw.hole + 2], -TOP - sw.below, -TOP), ...stabs(k).map((x: number) => stab(k, x, 2, -TOP - sw.below, -TOP))]),
    ...(board ? [slab(board, pcbLo, pcbHi), slab(board.offset(-0.5), pcbLo - newGeom.PCB.under, pcbLo)] : []),
  ])) : null;

  const capTravel = keys.length ? W(Manifold.union(keys.map((k: any) => box(k, cap(k, 1), 0.01, 40)))) : null;
  const { underSkin, aboveSkin } = tiles.length ? buildSkinRegions(p, tiles, rNew.plate) : { underSkin: null, aboveSkin: null };
  return { swPocket, swBodies, capTravel, partsKO, screwsKO, underSkin, aboveSkin };
}

const raw = JSON.parse(readFileSync(args.cases, 'utf8'));
const cases: RawCase[] = Array.isArray(raw) ? raw : raw.results;
if (!Array.isArray(cases)) throw new Error('Cases JSON must be an array or { results: [...] }');

const BIN_NAMES = ['outsideRef', 'swPocket', 'swBodies', 'capTravel', 'parts', 'screws', 'lipBottom', 'cavity', 'aboveSkin', 'rest'] as const;
const rows: any[] = [];
const round = (v: number, d = 4) => +v.toFixed(d);

for (let idx = 0; idx < cases.length; idx++) {
  const c = cases[idx];
  const name = c.name ?? c.id ?? `case#${idx}`;
  const rawParts = c.parts ?? c.specParts ?? [];
  const f = refGc.mark();

  const pRef = refGeom.settle({ ...refGeom.DEFAULTS, ...c.params });
  const pNew = newGeom.settle({ ...newGeom.DEFAULTS, ...c.params });
  const isBox = pNew.mode === 'box';
  const partsRef = makeParts(rawParts), partsNew = makeParts(rawParts);

  const rRef = isBox ? refBox.box(m, pRef, partsRef) : refGeom.build(m, pRef, partsRef);
  const rNew = isBox ? newBox.box(m, pNew, partsNew) : newGeom.build(m, pNew, partsNew);

  const bodySame = meshHash(rRef.body) === meshHash(rNew.body);
  const bottomSame = meshHash(rRef.bottom) === meshHash(rNew.bottom);
  const hingeSame = (!rRef.tentBase === !rNew.tentBase) && (!rRef.tentBase || (
    meshHash(rRef.tentBase) === meshHash(rNew.tentBase) &&
    meshHash(rRef.stand) === meshHash(rNew.stand) &&
    meshHash(rRef.flap) === meshHash(rNew.flap)
  ));
  const warnSame = JSON.stringify(rRef.warn) === JSON.stringify(rNew.warn);
  const screwsSame = JSON.stringify(rRef.screws ?? []) === JSON.stringify(rNew.screws ?? []);
  const identical = bodySame && bottomSame && hingeSame && warnSame && screwsSame;

  const refVol = rRef.solid.volume(), newVol = rNew.solid.volume();
  const refSilCol = filled2D(rRef.solid.project()).offset(0.01, 'Round').extrude(2 * BIG).translate([0, 0, -BIG]);
  const outsideRef = identical ? 0 : rNew.solid.subtract(refSilCol).volume();

  const overBottomRef = rRef.solid.project().subtract(filled2D(rRef.base.project()).offset(pRef.fit, 'Round')).area();
  const overBottomNew = identical ? overBottomRef : rNew.solid.project().subtract(filled2D(rNew.base.project()).offset(pNew.fit, 'Round')).area();

  const added = identical ? null : rNew.solid.subtract(rRef.solid);
  const removed = identical ? null : rRef.solid.subtract(rNew.solid);
  const addedVol = added ? added.volume() : 0;
  const removedVol = removed ? removed.volume() : 0;

  const bins: Record<(typeof BIN_NAMES)[number], number> = {
    outsideRef: 0, swPocket: 0, swBodies: 0, capTravel: 0, parts: 0, screws: 0, lipBottom: 0, cavity: 0, aboveSkin: 0, rest: 0,
  };
  if (added && addedVol >= 1e-6) {
    const outPart = added.subtract(refSilCol);
    const outVol = outPart.volume();
    bins.outsideRef = outVol >= 1e-6 ? outVol : 0;
    const baseRem = bins.outsideRef > 0 ? added.intersect(refSilCol) : added;
    let rem = baseRem;
    const taken: any[] = [];
    const take = (region: any | null) => {
      if (!region || rem.isEmpty()) return 0;
      const hit = rem.intersect(region);
      const v = hit.volume();
      if (v < 1e-6) return 0;
      taken.push(region);
      rem = baseRem.subtract(m.Manifold.union(taken));
      return v;
    };

    const ko = buildKeepOuts(pNew, rNew, rRef, makeParts(rawParts), isBox);
    bins.swPocket = take(ko.swPocket);
    bins.swBodies = take(ko.swBodies);
    bins.capTravel = take(ko.capTravel);
    bins.parts = take(ko.partsKO);
    bins.screws = take(ko.screwsKO);
    bins.lipBottom = take(rNew.base);
    bins.cavity = take(ko.underSkin);
    bins.aboveSkin = take(ko.aboveSkin);
    bins.rest = taken.length || bins.outsideRef > 0 ? (rem.isEmpty() ? 0 : rem.volume()) : addedVol;
  }
  const binSum = BIN_NAMES.reduce((s, k) => s + bins[k], 0);
  const residual = addedVol - binSum;

  const bodyPieces = rNew.solid.decompose().filter((c: any) => c.volume() > 1e-2).length;
  const bottomPieces = rNew.base.decompose().filter((c: any) => c.volume() > 1e-2).length;
  const bodyBottomOv = rNew.solid.intersect(rNew.base).volume();
  const bodyStatus = String(rNew.solid.status());
  const bottomStatus = String(rNew.base.status());

  const row = {
    name,
    kind: c.kind ?? (isBox ? 'box' : (pNew.soft > 0 ? 'styled' : 'plain')),
    stratum: c.stratum ?? '',
    identical, bodySame, bottomSame, hingeSame, warnSame, screwsSame,
    refVol: round(refVol, 3), newVol: round(newVol, 3), volDelta: round(newVol - refVol, 3),
    outsideRef: round(outsideRef, 4),
    overBottomRef: round(overBottomRef, 3), overBottomNew: round(overBottomNew, 3), overBottomDelta: round(overBottomNew - overBottomRef, 3),
    addedVol: round(addedVol, 4), removedVol: round(removedVol, 4),
    bins: Object.fromEntries(BIN_NAMES.map(k => [k, round(bins[k], 4)])),
    residual: round(residual, 4),
    bodyPieces, bottomPieces, bodyBottomOv: round(bodyBottomOv, 4),
    bodyStatus, bottomStatus,
  };
  rows.push(row);

  const nonZeroBins = BIN_NAMES.filter(k => bins[k] > 1e-3).map(k => `${k}=${bins[k].toFixed(2)}`).join(' ');
  console.log(
    `${name} | id=${identical ? 'EQ' : 'DIFF'}(b=${+bodySame},f=${+bottomSame},h=${+hingeSame},w=${+warnSame},s=${+screwsSame})`
    + ` out=${outsideRef.toFixed(3)} ovB=${overBottomRef.toFixed(2)}->${overBottomNew.toFixed(2)}`
    + ` +${addedVol.toFixed(2)} -${removedVol.toFixed(2)} res=${residual.toFixed(4)}`
    + ` pcs=${bodyPieces}/${bottomPieces} bfOv=${bodyBottomOv.toFixed(3)} st=${bodyStatus}/${bottomStatus}`
    + (nonZeroBins ? ` | bins: ${nonZeroBins}` : ''),
  );

  syncKept();
  refGc.release(f);
}

const outsideOver01 = rows.filter(r => r.outsideRef > 0.1);
const overBottomWorse = rows.filter(r => r.overBottomDelta > 0.05);
const binTotals = Object.fromEntries(BIN_NAMES.map(k => [k, round(rows.reduce((s, r) => s + r.bins[k], 0), 4)]));
const binNonZeroCounts = Object.fromEntries(BIN_NAMES.map(k => [k, rows.filter(r => r.bins[k] > 0.01).length]));
const summary = {
  total: rows.length,
  identical: rows.filter(r => r.identical).length,
  changed: rows.filter(r => !r.identical).length,
  bodySame: rows.filter(r => r.bodySame).length,
  bottomSame: rows.filter(r => r.bottomSame).length,
  hingeSame: rows.filter(r => r.hingeSame).length,
  warnSame: rows.filter(r => r.warnSame).length,
  screwsSame: rows.filter(r => r.screwsSame).length,
  outsideRefOver01: outsideOver01.length,
  outsideRefMax: round(rows.reduce((a, r) => Math.max(a, r.outsideRef), 0), 4),
  overBottomWorse: overBottomWorse.length,
  removedOver01: rows.filter(r => r.removedVol > 0.1).length,
  maxAbsResidual: round(rows.reduce((a, r) => Math.max(a, Math.abs(r.residual)), 0), 4),
  binNonZeroCounts,
  binTotals,
};
console.log('SUMMARY ' + JSON.stringify(summary));
if (args.out) writeFileSync(args.out, JSON.stringify({ ref: args.ref, new: args.next, cases: args.cases, summary, rows }, null, 2));
if (outsideOver01.length > 0) process.exit(1);
