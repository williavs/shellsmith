// node test.ts [part.step]  -- the one check: the case is one solid, every hole is open, nothing touches a part.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import Module from 'manifold-3d';
import { applyHand, boxIn, broken, build, DEFAULTS, hasThumbs, keycaps, layout, meshGuardTrips, nearest, overlap, screwsFor, settle, stabsOf, swapScrews, SWITCHES, THUMB_CTRL, tipped, type Bit, type Params, type Part } from './src/geom.ts';
import { encodeOff, fromLink, isBareBoardLink, isBitOff, parseSaved, presetBase } from './src/state.ts';
import { box } from './src/box.ts';
import { SCREWS, buy, into, screwSpots, threadR } from './src/screws.ts';
import { PCBS } from './src/pcbs.ts';
import { coupon } from './src/coupon.ts';
import { PRESETS } from './src/boards.ts';
import { seat, seated } from './src/hardware.ts';
import { SOCKET_NAMES, bitsOf, covers, glassOf, remeasureBits, socketByShape, headersOf, holesOf, lowFaces, run, wants, withoutSolids, type Solid } from './src/kind.ts';
import { limits, stopAt } from './src/limits.ts';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { QMK_BOARDS, matrix, qmkBoardOf, qmkInfo } from './src/wiring.ts';
import { ZMK_BOARDS, zmkBoardOf, zmkShield, zmkTransform } from './src/zmk.ts';
import { zip } from './src/zip.ts';
import { stl } from './src/stl.ts';
import { step as toStep } from './src/step.ts';
import { bom, check as checkFile, csv, flat, threeMf } from './src/pack.ts';
import { mark, release, track } from './src/gc.ts';
import { CLEAR, SKIN, hullOf, openings } from './src/openings.ts';
import { CAP_PIN, FLANGE_AIR, RIM, capClear, holders } from './src/mount.ts';
import { fit } from './src/fit.ts';
import { clipSpots } from './src/clips.ts';
import { BUILDS, BATTERY, CHARGES } from './src/builds.ts';

const m = await Module(); m.setup(); track(m);
// wall-port flush + boss keep-off rules (src/box.ts, src/screws.ts): run standalone with `node test.ts --wallflush`
function wallflushTests() {
  const { Manifold: M, CrossSection: CS } = m, I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const bx = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) => [x0, x1].flatMap(x => [y0, y1].flatMap(y => [z0, z1].flatMap(z => [x, y, z])));
  const rotM = (deg: number, x = 0, y = 0) => { const c = Math.cos(deg * Math.PI / 180), s = Math.sin(deg * Math.PI / 180); return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, x, y, 0, 1]; };
  const P: Params = { ...DEFAULTS, mode: 'box', shape: 'box', lid: 'screws', screws: 4 };
  const loss = (r: ReturnType<typeof box>, p: Params) => {
    const s = SCREWS[p.screw], rThr = threadR(s, !!p.insert), bore = p.insert ? s.insert : s.tap;
    let boss = 0, thr = 0;
    for (const [x, y] of r.screws) {
      const tap = M.cylinder(s.tall + 2, bore, bore, 24).translate([x, y, -1]);
      boss = Math.max(boss, M.cylinder(s.tall, s.r, s.r, 32).translate([x, y, 0]).subtract(tap).subtract(r.solid).volume());
      thr = Math.max(thr, M.cylinder(s.tall, rThr, rThr, 32).translate([x, y, 0]).subtract(tap).subtract(r.solid).volume());
    }
    return { boss, thr };
  };
  const minPair = (sp: number[][]) => sp.reduce((d, a, i) => sp.slice(i + 1).reduce((e, b) => Math.min(e, Math.hypot(a[0] - b[0], a[1] - b[1])), d), Infinity);
  // 1. part with a side bit and an own port: side bit stays clear of thread walls, own port stays flush, and the outer-boss graze on the own port is NOT needlessly cleared (fails if own-port filter o.code === undefined is removed)
  { const part: Part = { id: 1, name: 'sidebit+own', port: -2, matrix: I, points: new Float32Array(bx(-7, 7, -14, 14, 0, 5)),
      bits: [{ kind: 'socket', wall: -7, plan: [3, -4, 7, -4, 7, 4, 3, 4], lo: 0, hi: 4, past: 2, on: true }] };
    const r = box(m, P, [part]), l = loss(r, P), r0 = box(m, { ...P, screws: 0 }, [{ ...part, hull: undefined }]);
    assert.equal(r.screws.length, 4, `side bit + own port kept ${r.screws.length} of 4 screws`);
    assert.ok(l.thr < 0.05, `side bit + own port cut ${l.thr.toFixed(2)} mm³ of thread wall`);
    assert.ok(r.solid.boundingBox().max[1] - r0.solid.boundingBox().max[1] <= 0.5, 'own port pushed back more than 0.5 mm');
    assert.ok(l.boss > 0.5 && r.size[0] < 32, `own-port outer-boss graze was needlessly pushed out (bossLost=${l.boss.toFixed(2)}, width=${r.size[0].toFixed(2)})`);
    assert.deepEqual(r.warn, [], `side bit + own port warned: ${r.warn}`);
    console.log('ok  wallflush 1: side bit + own port clears bit, keeps port flush, leaves outer-boss graze'); }
  // 2. a post beside its own port keeps its whole thread wall and keeps the port flush
  { const part: Part = { id: 1, name: 'ownport', port: -2, matrix: I, points: new Float32Array(bx(-5, 5, -7, 7, 0, 5)) };
    const r = box(m, P, [part]), l = loss(r, P), r0 = box(m, { ...P, screws: 0 }, [{ ...part, hull: undefined }]);
    assert.ok(r.screws.length >= 3 && l.thr < 0.05, `post beside own port lost ${l.thr.toFixed(2)} mm³ of thread wall (${r.screws.length} screws)`);
    assert.ok(r.solid.boundingBox().max[1] - r0.solid.boundingBox().max[1] <= 0.5, `own port set back ${(r.solid.boundingBox().max[1] - r0.solid.boundingBox().max[1]).toFixed(2)} mm > 0.5`);
    console.log('ok  wallflush 2: post beside its own port keeps its whole thread wall'); }
  // 3. four packed ported walls keep all 4 screws with whole thread walls (both box and hug)
  { const parts = () => [[0, 0, 7], [180, 0, -7], [-90, 7, 0], [90, -7, 0]].map(([deg, x, y], k): Part => ({
      id: k + 1, name: `p${k}`, port: -2, matrix: rotM(deg, x, y), points: new Float32Array(bx(-5, 5, -6, 6, 0, 5)) }));
    for (const shape of ['box', 'hug'] as const) {
      const r = box(m, { ...P, shape }, parts()), l = loss(r, { ...P, shape });
      assert.equal(r.screws.length, 4, `four packed ported walls (${shape}) kept ${r.screws.length} of 4 screws`);
      assert.ok(l.thr < 0.05 && r.solid.decompose().length === 1 && !r.warn.length, `four packed walls (${shape}) cut ${l.thr.toFixed(2)} mm³ or warned: ${r.warn}`);
    }
    console.log('ok  wallflush 3: four packed ported walls keep their 4 screws'); }
  // 4. asked 6 loses at most one screw (and stays thread-whole or warns)
  { const part: Part = { id: 1, name: 'ask6', port: -2, matrix: I, points: new Float32Array(bx(-9, 9, -11, 11, 0, 5)) };
    const p6: Params = { ...P, screws: 6 }, r = box(m, p6, [part]), l = loss(r, p6);
    assert.ok(r.screws.length >= 5, `asked 6 kept only ${r.screws.length} screws (lost > 1)`);
    assert.ok(l.thr < 0.05 || r.warn.includes('A screw post is cut by an opening.'), `asked 6 cut ${l.thr.toFixed(2)} mm³ of thread wall without warning`);
    console.log('ok  wallflush 4: asked 6 loses at most one screw'); }
  // 5. two corner posts never overlap (spacing >= 2 * s.r)
  { const s = SCREWS[P.screw], shallow = CS.square([20, 6.8], true).offset(-0.5, 'Round').offset(0.5, 'Round');
    const line = (shallow.offset(-into(s, P.wall), 'Round').toPolygons() as [number, number][][]).flat(), { min, max } = shallow.bounds();
    const corners = [[min[0], min[1]], [max[0], max[1]], [max[0], min[1]], [min[0], max[1]]].map(c => line.reduce((a, v) => Math.hypot(v[0] - c[0], v[1] - c[1]) < Math.hypot(a[0] - c[0], a[1] - c[1]) ? v : a));
    const sp = screwSpots(shallow, CS.square([2, 2], true), 4, s, P.wall, 2 * s.r + 1, corners);
    assert.ok(minPair(sp) >= 2 * s.r - 1e-4, `two corner posts overlap: minPair ${minPair(sp).toFixed(2)} < ${(2 * s.r).toFixed(2)}`);
    console.log('ok  wallflush 5: two corner posts never overlap'); }
  // 6. case (c) warns on a cut thread wall that cannot be cleared within minScrews; case (a) outer-boss graze does not warn
  { const cPart: Part = { id: 1, name: 'caseC', port: -2, matrix: I, points: new Float32Array(bx(-3.5, 3.5, -2.5, 2.5, 0, 5)) };
    const rc = box(m, P, [cPart]), lc = loss(rc, P);
    assert.ok(lc.thr > 0.05 && rc.warn.includes('A screw post is cut by an opening.'), `case (c) did not warn on cut thread wall (thrLost=${lc.thr.toFixed(2)}, warn=${JSON.stringify(rc.warn)})`);
    const aParts: Part[] = [[0, 0, 6], [180, 0, -6], [-90, 6, 0], [90, -6, 0]].map(([deg, x, y], k) => ({
      id: k + 1, name: `a${k}`, port: -2, matrix: rotM(deg, x, y), points: new Float32Array(bx(-5, 5, -6, 6, 0, 5)) }));
    const ra = box(m, P, aParts), la = loss(ra, P);
    assert.ok(la.boss > 0.5 && la.thr < 0.05 && ra.warn.length === 0, `case (a) outer-boss graze wrong (boss=${la.boss.toFixed(2)}, thr=${la.thr.toFixed(2)}, warn=${JSON.stringify(ra.warn)})`);
    console.log('ok  wallflush 6: case (c) warns on cut thread wall and case (a) outer-boss graze does not'); }
  // 7. low up-facing opening cutting a boss thread wall is cleared or warns (Step 1 defect fix)
  { const upPart: Part = { id: 1, name: 'lowUp', port: 0, matrix: I, points: new Float32Array(bx(-10, 10, -10, 10, 0, 3)),
      bits: [{ kind: 'button', plan: [4, 4, 15, 4, 15, 15, 4, 15], lo: 0, hi: 3, down: true, on: true }] };
    const ru = box(m, P, [upPart]), lu = loss(ru, P);
    assert.ok(lu.thr < 0.05 || ru.warn.includes('A screw post is cut by an opening.'), `low up-facing opening cut ${lu.thr.toFixed(2)} mm³ of thread wall without warning`);
    console.log('ok  wallflush 7: low up-facing opening clears boss thread wall or warns'); }
}
if (process.argv.includes('--wallflush')) { wallflushTests(); console.log('all wallflush checks passed'); process.exit(0); }
function falseBitsTests() {
  const mkNamed = (items: [string, THREE.BufferGeometry][]) => {
    const partsG = items.map(([, g]) => { const ng = g.index ? g.toNonIndexed() : g.clone(); ng.deleteAttribute('uv'); ng.deleteAttribute('normal'); return ng; });
    const geo = mergeGeometries(partsG, false)!; geo.computeBoundingBox();
    let start = 0;
    const solids: Solid[] = items.map(([name], i) => { const count = partsG[i].attributes.position.count; const s = { name, start, count }; start += count; return s; });
    return { geo, solids };
  };
  // 1. G1: CONTACT does not trigger button, SPST_TACTILE_RA still does, MICROBUILDER does not trigger mic
  { const { geo, solids } = mkNamed([
      ['Board', new THREE.BoxGeometry(40, 25, 1.6)],
      ['M22-713_CONTACT', new THREE.BoxGeometry(2, 2, 3).translate(-10, 0, 2.3)],
      ['Contact_transformed', new THREE.BoxGeometry(2, 2, 3).translate(-5, 0, 2.3)],
      ['MICROBUILDER_0805-NO', new THREE.BoxGeometry(2, 1.25, 1).translate(0, 0, -1.3)],
      ['SPST_TACTILE_RA', new THREE.BoxGeometry(4, 3, 2).translate(10, 0, 1.8)],
    ]);
    const f = bitsOf(geo, solids, 0);
    assert.equal(f.bits.length, 1, `expected only SPST_TACTILE_RA, got ${f.bits.length}`);
    assert.equal(f.bits[0].kind, 'button');
    assert.equal(f.bits[0].idx, 2, `SPST_TACTILE_RA must preserve old index 2 after 2 CONTACT bits dropped, got ${f.bits[0].idx}`); }
  // 2. G3: real 3.64x2.65x0.69 MEMS mic and 3.6x2.6x0.85 CO2 sensor (STCC4) kept; 4.0x3.0x0.8 / 3.95x3.1x1.0 crystals dropped
  { const { geo, solids } = mkNamed([
      ['Board', new THREE.BoxGeometry(40, 25, 1.6)],
      ['', new THREE.BoxGeometry(4.0, 3.0, 0.8).translate(-10, 0, 1.2)],
      ['', new THREE.BoxGeometry(3.64, 2.65, 0.69).translate(10, 0, 1.15)],
    ]);
    const f = bitsOf(geo, solids, 0);
    assert.equal(f.bits.length, 1, `expected only real MEMS mic, got ${f.bits.length}`);
    assert.equal(f.bits[0].kind, 'mic');
    assert.equal(f.bits[0].idx, 1, `real MEMS mic must preserve old index 1 after crystal dropped, got ${f.bits[0].idx}`);
    const co2 = mkNamed([['', new THREE.BoxGeometry(4.0, 3.0, 0.3)], ['', new THREE.BoxGeometry(3.6, 2.6, 0.85).translate(0, 0, 0.575)]]);
    assert.equal(bitsOf(co2.geo, co2.solids, 0).bits.filter(b => b.kind === 'mic').length, 1, 'standalone CO2 sensor (STCC4 shape) must keep its top vent'); }
  // 3. Shape-button: dense populated unnamed board keeps stepped BOOT/RST buttons, drops flat SMDs/regulator/LED/2-pin header, and preserves saved link off-masks
  { const items: [string, THREE.BufferGeometry][] = [
      ['', new THREE.BoxGeometry(25.4, 58, 1.6)],                                                // PCB
      ['', new THREE.BoxGeometry(18, 20, 0.5).translate(0, 14, 1.05)],                           // main island (>= 20% board area)
      ['', new THREE.BoxGeometry(3.25, 5.75, 2.0).translate(-6, -4, 1.8)],                       // SOT-223 regulator (flat)
      ['', new THREE.BoxGeometry(4, 4, 1.0).translate(6, -4, 1.3)],                              // QFN LED (flat)
      ['', new THREE.BoxGeometry(4, 3, 1.2).translate(-5, -16, 1.4)],                            // BOOT body
      ['', new THREE.BoxGeometry(2.8, 1.6, 0.9).translate(-5, -16, 2.45)],                       // BOOT plunger (stepped!)
      ['', new THREE.BoxGeometry(4, 3, 1.2).translate(5, -16, 1.4)],                             // RST body
      ['', new THREE.BoxGeometry(2.8, 1.6, 0.9).translate(5, -16, 2.45)],                        // RST plunger (stepped!)
      ['', new THREE.BoxGeometry(5.4, 2.54, 2.5).translate(0, -24, 2.05)],                       // 2-pin header shroud
      ['', new THREE.BoxGeometry(5.4, 2.4, 6.0).translate(0, -24, 6.3)],                         // 2-pin header pins (same span -> not stepped)
      ['', new THREE.BoxGeometry(2.8, 1.2, 1.0).translate(-8, -10, 1.3)],                        // SMD cap
      ['', new THREE.BoxGeometry(2.8, 1.2, 1.0).translate(8, -10, 1.3)],                         // SMD cap
    ];
    const { geo, solids } = mkNamed(items);
    const f = bitsOf(geo, solids, 0);
    assert.equal(f.bits.length, 2, `expected 2 stepped buttons (BOOT & RST), got ${f.bits.length}`);
    assert.ok(f.bits.every(b => b.idx !== undefined), 'kept bits after dropped earlier bits must carry idx');
    const [i0, i1] = f.bits.map(b => b.idx!);
    // Old link turning off first button only:
    const mask0 = 1 << i0;
    const c0 = f.bits.map(b => ({ ...b, on: true }));
    c0.forEach((b, j) => { if (isBitOff(mask0, b.idx ?? j)) b.on = false; });
    assert.deepEqual(c0.map(b => b.on), [false, true], 'old link mask0 turned off wrong button');
    assert.equal(encodeOff(c0), mask0, 'encodeOff did not round-trip stable idx mask');
    // Old link turning off only dropped false bits leaves both real buttons ON:
    const maskFalseOnly = 1 << 0;
    if (i0 > 0) {
      const cF = f.bits.map(b => ({ ...b, on: true }));
      cF.forEach((b, j) => { if (isBitOff(maskFalseOnly, b.idx ?? j)) b.on = false; });
      assert.deepEqual(cF.map(b => b.on), [true, true], 'turning off dropped false bit affected real buttons');
    } }
  // 4. Shape-button rejects full-width body (Keystone 104 / Wurth DITU) and thin high-aspect slivers (EMI tabs / bezel strips)
  { const wide = mkNamed([['', new THREE.BoxGeometry(26, 13, 1.6)], ['', new THREE.BoxGeometry(20, 10, 0.5).translate(0, 0, 1.05)], ['', new THREE.BoxGeometry(25, 2.3, 6).translate(0, 0, 4.3)]]);
    assert.equal(bitsOf(wide.geo, wide.solids, 0).bits.length, 0, 'full-width body must not emit button');
    const sliver = mkNamed([['', new THREE.BoxGeometry(40, 20, 1.6)], ['', new THREE.BoxGeometry(30, 15, 0.5).translate(0, 0, 1.05)], ['', new THREE.BoxGeometry(20, 0.8, 3).translate(0, 0, 2.8)]]);
    assert.equal(bitsOf(sliver.geo, sliver.solids, 0).bits.length, 0, 'high-aspect thin sliver must not emit button'); }
  // 5. Fault A2: headersOf treats pin-shaped *_CONTACT solids the same way as 688ae13 so saved link off-masks stay exact
  { const { geo, solids } = mkNamed([
      ['Board', new THREE.BoxGeometry(40, 25, 1.6)],
      ['M20-79X_CONTACT', new THREE.BoxGeometry(0.64, 0.64, 8).translate(-10, -5, 4.8)],
      ['M20-79X_CONTACT', new THREE.BoxGeometry(0.64, 0.64, 8).translate(-7.46, -5, 4.8)],
      ['SPST_TACTILE_RA', new THREE.BoxGeometry(4, 3, 2).translate(10, 0, 1.8)],
    ]);
    assert.deepEqual(headersOf(geo, solids), [], 'headersOf must not strip *_CONTACT solids that 688ae13 kept');
    const f = bitsOf(geo, solids, 0);
    assert.equal(f.bits.length, 1, `expected 1 kept button, got ${f.bits.length}`);
    assert.equal(f.bits[0].idx, 2, `SPST_TACTILE_RA must keep old index 2, got ${f.bits[0].idx}`);
    assert.equal(isBitOff(4, f.bits[0].idx ?? 0), true, 'saved link off=4 must keep SPST_TACTILE_RA off'); }
  // 6. Fault A1: 5 real identical flat buttons are kept, and candidate count is taken AFTER basic size/shape rejections
  { const flat5 = mkNamed([
      ['', new THREE.BoxGeometry(50.8, 22.9, 1.6)],
      ['', new THREE.BoxGeometry(30, 14, 0.5).translate(6, 0, 1.05)],
      ['', new THREE.BoxGeometry(1.70, 1.69, 1.90).translate(-16.8, 9.1, 2.05)],
      ['', new THREE.BoxGeometry(1.70, 1.69, 1.90).translate(-21.1, 4.4, 2.05)],
      ['', new THREE.BoxGeometry(1.70, 1.69, 1.90).translate(-21.1, 0.0, 2.05)],
      ['', new THREE.BoxGeometry(1.70, 1.69, 1.90).translate(-21.1, -4.4, 2.05)],
      ['', new THREE.BoxGeometry(1.70, 1.69, 1.90).translate(-16.8, -9.1, 2.05)],
    ]);
    assert.equal(bitsOf(flat5.geo, flat5.solids, 0).bits.length, 5, '5 real identical flat buttons must all be kept');
    const fourPlusSlivers = mkNamed([
      ['', new THREE.BoxGeometry(50.8, 22.9, 1.6)],
      ['', new THREE.BoxGeometry(30, 14, 0.5).translate(6, 0, 1.05)],
      ['', new THREE.BoxGeometry(2.0, 2.0, 2.0).translate(-16, 7, 2.1)],
      ['', new THREE.BoxGeometry(3.5, 3.0, 3.5).translate(-16, 2, 2.85)],
      ['', new THREE.BoxGeometry(2.0, 2.0, 2.0).translate(-16, -3, 2.1)],
      ['', new THREE.BoxGeometry(3.5, 3.0, 3.5).translate(-16, -8, 2.85)],
      ['', new THREE.BoxGeometry(0.8, 4.0, 2.0).translate(-22, 5, 2.1)],
      ['', new THREE.BoxGeometry(0.8, 4.0, 2.0).translate(-22, -5, 2.1)],
    ]);
    assert.equal(bitsOf(fourPlusSlivers.geo, fourPlusSlivers.solids, 0).bits.length, 4, '4 varied flat buttons + 2 thin slivers must keep all 4 buttons'); }
  // 7. Fault A3: bare switches and CO2/gas sensors keep their 688ae13 openings via wants().keepBits; battery holders and bare connectors may close
  { const wide = mkNamed([['', new THREE.BoxGeometry(26, 13, 1.6)], ['', new THREE.BoxGeometry(20, 10, 0.5).translate(0, 0, 1.05)], ['', new THREE.BoxGeometry(25, 2.3, 6).translate(0, 0, 4.3)]]);
    const wDip = wants('SW_Wurth_WS-DITU_418217270910A', wide.geo);
    assert.equal(wDip.keepBits, true, 'bare DIP switch must set keepBits');
    assert.equal(bitsOf(wide.geo, wide.solids, wDip.port ?? 0, !!wDip.bare, !!wDip.own, !!wDip.keepBits).bits.length, 1, 'bare DIP switch must keep its opening');
    const wCo2 = wants('4867 Adafruit SCD30', wide.geo);
    assert.equal(wCo2.keepBits, true, 'CO2 sensor must set keepBits');
    assert.equal(bitsOf(wide.geo, wide.solids, wCo2.port ?? 0, !!wCo2.bare, !!wCo2.own, !!wCo2.keepBits).bits.length, 1, 'CO2 sensor must keep its opening');
    const wBat = wants('Battery: BatteryHolder_Keystone_104_1x23mm', wide.geo);
    assert.equal(!!wBat.keepBits, false, 'battery holder must not set keepBits');
    assert.equal(bitsOf(wide.geo, wide.solids, wBat.port ?? 0, !!wBat.bare, !!wBat.own, !!wBat.keepBits).bits.length, 0, 'battery holder may close');
    const wConn = wants('DE9_Header_Horizontal_PTH', wide.geo);
    assert.equal(!!wConn.keepBits, false, 'bare connector must not set keepBits'); }
  // 8. MP34DT family MEMS mic kept by name (Arduino Nicla Vision MP34DT06J, 3x4x1) while unnamed 3x4x1 crystal stays dropped; 12 gas/CO2/dust/air sensors keepBits
  { const { geo, solids } = mkNamed([
      ['Board', new THREE.BoxGeometry(22.86, 22.86, 1.6)],
      ['MP34DT06J', new THREE.BoxGeometry(3.0, 4.0, 1.0).translate(5, 0, 1.3)],
      ['', new THREE.BoxGeometry(3.0, 4.0, 1.0).translate(-5, 0, 1.3)],
    ]);
    const f = bitsOf(geo, solids, 0);
    assert.equal(f.bits.length, 1, `expected only MP34DT06J mic, got ${f.bits.length}`);
    assert.equal(f.bits[0].kind, 'mic');
    assert.equal(f.bits[0].idx, undefined, 'MP34DT06J at index 0 keeps index 0');
    const g = new THREE.BoxGeometry(20, 20, 1.6);
    for (const nm of ['5187 SCD-40 C02 Sensor', 'SCD4x', 'SEN5x', '5964 SEN5X Adapter Breakout', 'SPS30', 'PMS7003', 'BME680', '3660 BME680', '5046 BME688 Sensor', '5606 ENS160 Sensor', 'Arduino Nicla Sense Me', 'Arduino Nicla Sense Env']) {
      assert.equal(wants(nm, g).keepBits, true, `${nm} must set keepBits`);
    } }
  console.log('ok  false-bits: G1 tact boundary, G3 micShaped, stepped shape-button, wide/sliver reject, saved link idx, A1/A2/A3, MP34DT + gas sensors');
}
if (process.argv.includes('--falsebits')) { falseBitsTests(); console.log('all falsebits checks passed'); process.exit(0); }
function bottomsTests() {
  const from = mark();
  const cubeP = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) => [x0, x1].flatMap(x => [y0, y1].flatMap(y => [z0, z1].flatMap(z => [x, y, z])));
  // B1. Plain keyboard + part with a thin nose (< 2 * fit wide, e.g. JST-PH-S2B-R wall-bit overhang): must not poison bottom plate with InvalidConstruction
  { const p: Params = settle({ ...DEFAULTS, ...presetBase('boardsource/microdox/v2'), preset: 'boardsource/microdox/v2', soft: 0, finish: 'organic', floor: 2, lip: 2, fit: 0.25, screws: 0 });
    const thinNose: Part = {
      id: 1, name: 'thin-nose', port: 0, matrix: [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, -18, 57, -6.8, 1],
      points: new Float32Array(cubeP(-3.8, 3.8, -2.5, 2.5, -2.2, 2.2)),
      bits: [{ kind: 'socket', wall: -7, past: 0.1, lo: -2.2, hi: 2.2, plan: [-3.8, 2.2, 3.8, 2.2, 3.8, 2.5, -3.8, 2.5], on: true }],
    };
    const r = build(m, p, [thinNose]);
    assert.equal(r.base.status(), 'NoError', `plain bottom status=${r.base.status()}`);
    assert.ok(!r.base.isEmpty() && r.base.volume() > 15000, `plain bottom emptied by thin nose (vol=${r.base.volume().toFixed(1)})`);
    assert.ok(r.bottom.idx.length > 100, `plain bottom mesh empty (tris=${r.bottom.idx.length / 3})`);
    // Same thin-nose part in an enclosure box: lid must also stay valid and non-empty
    const bPart: Part = { ...thinNose, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 4.2, 1] };
    const rb = box(m, { ...DEFAULTS, mode: 'box', shape: 'box', lid: 'screws', screws: 4 }, [bPart]);
    assert.equal(rb.base.status(), 'NoError', `box lid status=${rb.base.status()}`);
    assert.ok(!rb.base.isEmpty() && rb.base.volume() > 500, `box lid emptied by thin nose (vol=${rb.base.volume().toFixed(1)})`);
    console.log('ok  bottoms B1: thin nose (< 2*fit) does not empty plain keyboard bottom or box lid'); }
  release(from);
}
if (process.argv.includes('--bottoms')) { bottomsTests(); console.log('all bottoms checks passed'); process.exit(0); }
async function wallplaceTests() {
  const from = mark();
  const { registerHooks } = await import('node:module');
  const { existsSync } = await import('node:fs');
  const { fileURLToPath } = await import('node:url');
  registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (ctx.parentURL && spec.startsWith('.')) { const u = new URL(spec + '.ts', ctx.parentURL); if (existsSync(fileURLToPath(u))) return { url: u.href, shortCircuit: true }; } throw e; } } });
  const { FRONT_MAX, frontGrowth, spot } = await import('./src/spot.ts');
  const { settleWall, settleWallAsync, SettleGate, settleKey, hasBuriedAuto, visibleWarnings } = await import('./src/settle.ts');
  const { wallPlug } = await import('./src/openings.ts');
  const { DEEP, buriedWarn } = await import('./src/geom.ts');
  const { S, parts: placedParts } = await import('./src/state.ts');
  const cubeP = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) => [x0, x1].flatMap(x => [y0, y1].flatMap(y => [z0, z1].flatMap(z => [x, y, z])));
  const ringP = (r: number, y: number) => Array.from({ length: 24 }, (_, i) => [r * Math.cos(i * Math.PI / 12), y, r * Math.sin(i * Math.PI / 12)]).flat();
  const discP = (r: number, z0: number, z1: number) => Array.from({ length: 24 }, (_, i) => [r * Math.cos(i * Math.PI / 12), r * Math.sin(i * Math.PI / 12)]).flatMap(([x, y]) => [x, y, z0, x, y, z1]);
  const gemmaPts = new Float32Array(discP(14, -3.18, 3.18));
  const trsPts = new Float32Array([...ringP(4.6, -13.8), ...ringP(4.6, 9.8), ...ringP(3.15, 9.8), ...ringP(3.15, 13.8)]);
  const kbPts = new Float32Array([...cubeP(-15.5, 17.1, -8.9, 8.9, -2.38, 2.38), ...cubeP(-17.1, -15.5, -4.47, 4.47, -0.88, 2.38)]);
  const mkPlaced = (p: Params, bare: ReturnType<typeof build>, specs: { id: number; name: string; pts: Float32Array; port: number; mount?: number[]; role?: 'mcu' | 'jack'; auto?: boolean }[]) => {
    S.p = { ...S.p, ...p }; S.last = { keys: bare.keys, all: bare.all, plate: bare.plate, outline: bare.outline } as typeof S.last; placedParts.length = 0;
    return specs.map(sp => {
      const geo = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(sp.pts, 3));
      geo.computeBoundingBox();
      const msh = new THREE.Mesh(geo); msh.rotation.order = 'ZYX';
      const to = sp.role ? seat(p.preset, PRESETS[p.preset].keys, bare.all ?? bare.keys, p.pitch, sp.role) : undefined;
      spot(msh, { port: sp.port, mount: sp.mount, to });
      msh.updateMatrix();
      const q: Part = { id: sp.id, name: sp.name, points: sp.pts, port: sp.port, mount: sp.mount, matrix: Array.from(msh.matrix.elements), auto: sp.auto ?? true, seated: !!to };
      placedParts.push({ ...q, mesh: msh } as never);
      return q;
    });
  };
  // 1. GEMMA 3501 + TRS Jack on plain charybdis: baseline TRS buried > 20 mm, settleWall moves it <= 10 mm with plug clear and 1-piece body
  { const p: Params = settle({ ...DEFAULTS, ...presetBase('bastardkb/charybdis/3x5/elitec'), preset: 'bastardkb/charybdis/3x5/elitec', soft: 0, finish: 'organic' });
    const bare = build(m, p, []), ps = mkPlaced(p, bare, [{ id: 1, name: '3501 GEMMA M0', pts: gemmaPts, port: -7 }, { id: 2, name: '3692 TRS Jack', pts: trsPts, port: -2, mount: [6.3, 4] }]);
    const r1 = build(m, p, ps);
    assert.ok((r1.wallBores[2] ?? 0) > 20, `expected baseline GEMMA+TRS charybdis TRS bore > 20 mm, got ${r1.wallBores[2]}`);
    let extras = 0;
    const res = settleWall(m, p, ps, r1, undefined, () => (extras++, { r: build(m, p, ps), left: undefined }));
    assert.ok(extras >= 1 && extras <= 3 && !!res.moves?.length, `expected settleWall to move GEMMA+TRS (extras=${extras})`);
    assert.ok(res.r.wallBores[1] <= DEEP && res.r.wallBores[2] <= DEEP, `GEMMA+TRS still buried: ${JSON.stringify(res.r.wallBores)}`);
    assert.ok(!hasBuriedAuto(res.r, ps), `GEMMA+TRS still hasBuriedAuto: ${JSON.stringify(res.r.wallBores)}`);
    assert.ok(!res.r.warn.some(w => w === buriedWarn('3692 TRS Jack', res.r.wallBores[2] ?? 0)), `GEMMA+TRS still warned: ${res.r.warn}`);
    assert.equal(res.r.solid.decompose().length, 1, 'GEMMA+TRS body split');
    assert.equal(res.r.screws.length, r1.screws.length, 'GEMMA+TRS screw count changed');
    const wm = new THREE.Matrix4().fromArray(res.r.plate).multiply(new THREE.Matrix4().fromArray(ps[1].matrix)).toArray();
    const plug = m.Manifold.cylinder(40, 5, 5, 48).rotate([-90, 0, 0]).translate([0, 13.85, 0]).transform(wm as never);
    assert.ok(plug.intersect(res.r.solid).volume() + plug.intersect(res.r.base).volume() <= 0.05, 'GEMMA+TRS plug blocked'); }
  // 2. Styled case (ferris/sweep organic s8 kit): seated KB2040 pushed inward > 10 mm by organic finish, settleWall moves it <= 10 mm
  { const p: Params = settle({ ...DEFAULTS, ...presetBase('ferris/sweep'), preset: 'ferris/sweep', soft: 8, finish: 'organic' });
    const bare = build(m, p, []), ps = mkPlaced(p, bare, [{ id: 1, name: '5302 KB2040', pts: kbPts, port: -3, role: 'mcu' }, { id: 2, name: '3692 TRS Jack', pts: trsPts, port: -2, mount: [6.3, 4], role: 'jack' }]);
    const r1 = build(m, p, ps);
    assert.ok((r1.wallBores[1] ?? 0) > 10, `expected baseline ferris/sweep organic KB2040 bore > 10 mm, got ${r1.wallBores[1]}`);
    const res = settleWall(m, p, ps, r1, undefined, () => ({ r: build(m, p, ps), left: undefined }));
    assert.ok(!!res.moves?.length && res.r.wallBores[1] <= 10 && res.r.wallBores[2] <= 10, `ferris/sweep organic still buried: ${JSON.stringify(res.r.wallBores)}`);
    assert.deepEqual(res.r.warn, [], `ferris/sweep organic warned: ${res.r.warn}`);
    assert.equal(res.r.solid.decompose().length, 1, 'ferris/sweep organic body split');
    assert.equal(res.r.screws.length, r1.screws.length, 'ferris/sweep organic screw count changed'); }
  // 2b. Growth-minimizing outward placement (ferris/sweep poly s2 kit): fails on 92039d1 (+25.2 mm pointed hump); must fix <= 8.6 mm growth and never face front
  { const p: Params = settle({ ...DEFAULTS, ...presetBase('ferris/sweep'), preset: 'ferris/sweep', soft: 2, finish: 'poly' });
    const bare = build(m, p, []), ps = mkPlaced(p, bare, [{ id: 1, name: '5302 KB2040', pts: kbPts, port: -3, role: 'mcu' }, { id: 2, name: '3692 TRS Jack', pts: trsPts, port: -2, mount: [6.3, 4], role: 'jack' }]);
    const r1 = build(m, p, ps);
    assert.ok((r1.wallBores[1] ?? 0) > DEEP, `expected baseline ferris/sweep poly KB2040 bore > 10 mm, got ${r1.wallBores[1]}`);
    const res = settleWall(m, p, ps, r1, undefined, () => ({ r: build(m, p, ps), left: undefined }));
    assert.ok(!!res.moves?.length && res.r.wallBores[1] <= DEEP && res.r.wallBores[2] <= DEEP, `ferris/sweep poly still buried: ${JSON.stringify(res.r.wallBores)}`);
    assert.deepEqual(res.r.warn, [], `ferris/sweep poly warned: ${res.r.warn}`);
    assert.equal(res.r.solid.decompose().length, 1, 'ferris/sweep poly body split');
    assert.equal(res.r.screws.length, r1.screws.length, 'ferris/sweep poly screw count changed');
    const maxGrow = Math.max(0, res.r.size[0] - r1.size[0], res.r.size[1] - r1.size[1], res.r.size[2] - r1.size[2]);
    assert.ok(maxGrow <= 8.6, `ferris/sweep poly grew +${maxGrow.toFixed(2)} mm (hump > 8.6 mm)`);
    const dir = new THREE.Vector3(-1, 0, 0).applyMatrix4(new THREE.Matrix4().extractRotation(new THREE.Matrix4().fromArray(ps[0].matrix)));
    assert.ok(dir.y >= -0.5, `ferris/sweep poly KB2040 faced front wall (dir=${dir.x.toFixed(2)},${dir.y.toFixed(2)})`); }
  // 3. Bad move gets undone: a move that newly buries another part or grows the case more than the depth it removes is reverted byte-identically
  { const p: Params = settle({ ...DEFAULTS, ...presetBase('bastardkb/charybdis/3x5/elitec'), preset: 'bastardkb/charybdis/3x5/elitec', soft: 0, finish: 'organic' });
    const bare = build(m, p, []), ps = mkPlaced(p, bare, [{ id: 1, name: '3501 GEMMA M0', pts: gemmaPts, port: -7 }, { id: 2, name: '3692 TRS Jack', pts: trsPts, port: -2, mount: [6.3, 4] }]);
    const r1 = build(m, p, ps), origMats = ps.map(q => [...q.matrix]);
    // 3a: candidate that drops buried count (2 -> 1) yet newly buries a <= 10 part must be rejected and matrices restored exactly
    const rFake2 = { ...r1, wallBores: { 1: 4.9, 2: 26.0, 3: 22.0 } };
    const farMat = [...ps[1].matrix]; farMat[12] += 150;
    const ps3: Part[] = [...ps, { ...ps[1], id: 3, matrix: farMat, auto: false }];
    const origMats3 = ps3.map(q => [...q.matrix]);
    const resReg = settleWall(m, p, ps3, rFake2, undefined, () => { const c = build(m, p, ps); return { r: { ...c, wallBores: { 1: 15.0, 2: 2.0, 3: 2.0 } }, left: undefined }; });
    assert.equal(resReg.moves, undefined, 'bad move that newly buried companion part was not undone');
    assert.equal(resReg.r, rFake2, 'bad move did not keep baseline build');
    assert.deepEqual(ps3.map(q => q.matrix), origMats3, 'bad move did not restore exact baseline matrices');
    // 3b: candidate that grows case more than depth removed must be rejected and matrices restored exactly
    const resGrow = settleWall(m, p, ps, r1, undefined, () => { const c = build(m, p, ps); return { r: { ...c, size: [r1.size[0] + 40, r1.size[1], r1.size[2]] }, left: undefined }; });
    assert.equal(resGrow.moves, undefined, 'bad move that grew case > depth removed was not undone');
    assert.deepEqual(ps.map(q => q.matrix), origMats, 'excess-growth move did not restore exact matrices'); }
  // 4. Saved, dragged, nudged, turned, flipped parts never move (0 extra builds); unburied designs do 0 extra builds
  { const p: Params = settle({ ...DEFAULTS, ...presetBase('bastardkb/charybdis/3x5/elitec'), preset: 'bastardkb/charybdis/3x5/elitec', soft: 0, finish: 'organic' });
    const bare = build(m, p, []), ps = mkPlaced(p, bare, [{ id: 1, name: '3501 GEMMA M0', pts: gemmaPts, port: -7, auto: false }, { id: 2, name: '3692 TRS Jack', pts: trsPts, port: -2, mount: [6.3, 4], auto: false }]);
    const r1 = build(m, p, ps), origMats = ps.map(q => [...q.matrix]);
    let extras = 0;
    const res = settleWall(m, p, ps, r1, undefined, () => (extras++, { r: build(m, p, ps), left: undefined }));
    assert.equal(extras, 0, 'non-auto (saved/dragged/nudged) part triggered an extra build');
    assert.equal(res.moves, undefined, 'non-auto part moved');
    assert.deepEqual(ps.map(q => q.matrix), origMats, 'non-auto part matrix changed');
    // Verify UI wiring in parts.ts & build.ts: saved link (at), drag, nudge/turn/flip clear auto; stale worker results ignored; single undo step via syncLink
    const partsSrc = readFileSync('./src/parts.ts', 'utf8'), buildSrc = readFileSync('./src/build.ts', 'utf8');
    assert.ok(/auto:\s*auto\s*\?\?\s*\(!at\s*&&\s*!\(to\s*&&\s*to\[3\]\s*!==\s*undefined\)\)/.test(partsSrc), 'saved link (at) or PCB-seated part must set auto=false in parts.ts');
    assert.ok(/dragging-changed[^\n]*\n\s*const q = S\.picked;\n\s*if\s*\(e\.value\)[^\n]*q\.auto\s*=\s*false[^\n]*startDrag\(/.test(partsSrc), 'gizmo drag start must set the held part\'s auto=false and call startDrag in parts.ts');
    assert.ok(/refuse\(q, lifted\)[^\n]*\{ q\.auto = wasAuto; flushSettle\(\); \} else rebuild\(\)/.test(partsSrc), 'a refused or unmoved drag must give auto back and run the stopped settle');
    assert.ok(/function select\([^\n]*\n\s*if \(gizmo\.dragging\)/.test(partsSrc), 'letting go mid-drag (Escape, Delete) must end the drag first');
    assert.ok(/const nudge =[\s\S]{0,220}S\.picked\.auto\s*=\s*false/.test(partsSrc), 'nudge (arrows/PageUp/PageDown/turn R/flip F) must set S.picked.auto=false in parts.ts');
    assert.ok(/const fresh = !stale && r\.n === n/.test(buildSrc) && /if \(fresh && !loading\.size && r\.moves\?\.length\)[\s\S]*?q\.id !== dragId[\s\S]*?syncLink\(\)/.test(buildSrc), 'build.ts must guard r.moves on fresh && !loading.size && q.id !== dragId and call syncLink()');
    assert.ok(/if \(inFlightSettle\) worker\.postMessage\(\{ cancel: n \}\)/.test(buildSrc), 'build.ts must cancel in-flight settle on newer edit');
    // Unburied design: 0 extra builds, byte-identical
    const pOk: Params = settle({ ...DEFAULTS, ...presetBase('lily58/rev1'), preset: 'lily58/rev1', soft: 2, finish: 'classic' });
    const bareOk = build(m, pOk, []), psOk = mkPlaced(pOk, bareOk, [{ id: 1, name: '5302 KB2040', pts: kbPts, port: -3, role: 'mcu' }, { id: 2, name: '3692 TRS Jack', pts: trsPts, port: -2, mount: [6.3, 4], role: 'jack' }]);
    const rOk = build(m, pOk, psOk), origOk = psOk.map(q => [...q.matrix]);
    let okExtras = 0;
    const resOk = settleWall(m, pOk, psOk, rOk, undefined, () => (okExtras++, { r: build(m, pOk, psOk), left: undefined }));
    assert.equal(okExtras, 0, 'unburied design ran an extra build');
    assert.equal(resOk.moves, undefined, 'unburied design moved a part');
    assert.deepEqual(psOk.map(q => q.matrix), origOk, 'unburied design changed a matrix'); }
  // 5. Point 3 & page state logic: SettleGate defers during drag, caches failed designs across non-wall edits, re-enables on wall-relevant edits; visibleWarnings hides auto buried warning only while pending; settleWallAsync cancels before running extra builds; losing candidate solids are freed
  { const p: Params = settle({ ...DEFAULTS, ...presetBase('bastardkb/charybdis/3x5/elitec'), preset: 'bastardkb/charybdis/3x5/elitec', soft: 0, finish: 'organic' });
    const bare = build(m, p, []), ps = mkPlaced(p, bare, [{ id: 1, name: '3501 GEMMA M0', pts: gemmaPts, port: -7 }, { id: 2, name: '3692 TRS Jack', pts: trsPts, port: -2, mount: [6.3, 4] }]);
    const r1 = build(m, p, ps), origMats = ps.map(q => [...q.matrix]);
    const gate = new SettleGate();
    // 5a: dragging (defer=true) never runs settle; loading never runs settle; idle enables settle; flush runs once
    assert.equal(gate.shouldSettle(p, ps, true, false), false, 'drag step must defer settle');
    assert.equal(gate.shouldSettle(p, ps, false, true), false, 'loading must defer settle');
    assert.equal(gate.shouldSettle(p, ps, false, false), true, 'discrete idle edit must allow settle');
    assert.equal(gate.needsFlush(p, ps, r1, false), true, 'buried auto design must need flush once drag ends');
    // 5b: failed settle caches key: same design and non-wall param changes (lip, fit, grill) do not retry; wall/screw edits (soft, wall, screw, screws, insert) retry
    const k0 = settleKey(p, ps);
    gate.noteResult(p, ps, { wallBores: r1.wallBores, settled: true }, k0);
    assert.equal(gate.shouldSettle(p, ps, false, false), false, 'failed design must not retry on identical rebuild');
    assert.equal(gate.needsFlush(p, ps, r1, false), false, 'failed design must not flush again');
    const pUnrelated: Params = { ...p, lip: 3, fit: 0.4, grill: 3 };
    assert.equal(settleKey(pUnrelated, ps), k0, 'non-wall params must not change settleKey');
    assert.equal(gate.shouldSettle(pUnrelated, ps, false, false), false, 'non-wall param edit must not retry failed settle');
    for (const mod of [{ screw: 'm3' as const }, { screws: 5 }, { insert: 1 }, { soft: 4, finish: 'classic' as const }]) {
      const pMod: Params = { ...p, ...mod };
      assert.notEqual(settleKey(pMod, ps), k0, `param change ${JSON.stringify(mod)} must change settleKey`);
      assert.equal(gate.shouldSettle(pMod, ps, false, false), true, `param change ${JSON.stringify(mod)} must re-enable settle`);
    }
    // 5c: visibleWarnings suppresses buried warning for auto parts only while pendingSettle=true; keeps non-buried & manual warnings
    const bw = buriedWarn('3692 TRS Jack', r1.wallBores[2]);
    const otherWarn = 'Only 4 of 7 screws found room.';
    const fakeR = { warn: [otherWarn, bw], wallBores: r1.wallBores };
    assert.deepEqual(visibleWarnings(fakeR, ps, true), [otherWarn], 'pending settle must suppress auto buried warning but keep other warnings');
    assert.deepEqual(visibleWarnings(fakeR, ps, false), [otherWarn, bw], 'settled result must show buried warning if still buried');
    const psManual = ps.map(q => ({ ...q, auto: false }));
    assert.deepEqual(visibleWarnings(fakeR, psManual, true), [otherWarn, bw], 'hand-placed buried warning must not be suppressed');
    // 5d: settleWallAsync stops immediately when cancelled before candidate build (0 extra builds) and restores exact matrices
    let cancelCalls = 0;
    const cancelledRes = await settleWallAsync(m, p, ps, r1, undefined, () => (cancelCalls++, { r: build(m, p, ps), left: undefined }), () => true);
    assert.equal(cancelledRes.cancelled, true, 'cancelled settle must mark cancelled=true');
    assert.equal(cancelCalls, 0, 'cancelled settle ran a candidate build after cancellation');
    assert.deepEqual(ps.map(q => q.matrix), origMats, 'cancelled settle did not restore baseline matrices');
    // 5e: losing candidate WASM solids are freed before next build (Point 4)
    const lostSolids: { isDeleted(): boolean }[] = [];
    const resLost = settleWall(m, p, ps, r1, undefined, () => {
      const c = build(m, p, ps);
      lostSolids.push(c.solid as unknown as { isDeleted(): boolean }, c.base as unknown as { isDeleted(): boolean });
      return { r: { ...c, size: [r1.size[0] + 50, r1.size[1], r1.size[2]] }, left: undefined };
    });
    assert.equal(resLost.moves, undefined, 'excess growth candidate should lose');
    assert.ok(lostSolids.length >= 2 && lostSolids.every(s => s.isDeleted()), 'losing candidate solids were not freed by gc.release'); }
  // 6. Rev174 regression checks (F1 palm-side front growth, F2 0.15 mm radial plug margin & companion non-worsening, F3 Pass 3 termination) — all three fail on c76416e
  { // 6a (F1): concave front (-Y) palm-bay fill > FRONT_MAX (with 0 mm overall bbox Y growth) must be rejected by checkKeep
    const p: Params = settle({ ...DEFAULTS, ...presetBase('ferris/sweep'), preset: 'ferris/sweep', soft: 2, finish: 'poly' });
    const bare = build(m, p, []), ps = mkPlaced(p, bare, [{ id: 1, name: '5302 KB2040', pts: kbPts, port: -3, role: 'mcu' }]);
    const r1 = build(m, p, ps);
    const concaveBase: [number, number][][] = [[[-60, -40], [-10, -40], [-10, -10], [60, -10], [60, 50], [-60, 50]]];
    const palmSlab: [number, number][][] = [[[-60, -40], [60, -40], [60, 50], [-60, 50]]];
    const flatPlate = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    assert.ok(frontGrowth(concaveBase, palmSlab, flatPlate) > 25, 'frontGrowth must detect concave palm-bay slab');
    const rBase = { ...r1, plate: flatPlate, outline: concaveBase, wallBores: { 1: 20.0 } };
    const origMats = ps.map(q => [...q.matrix]);
    const resF1 = settleWall(m, p, ps, rBase, undefined, () => ({
      r: { ...r1, plate: flatPlate, outline: palmSlab, wallBores: { 1: 4.0 } },
      left: undefined,
    }));
    assert.equal(resF1.moves, undefined, 'F1: move filling concave palm bay > FRONT_MAX with 0 bbox growth must be rejected');
    assert.deepEqual(ps.map(q => q.matrix), origMats, 'F1: rejected palm-bay move must restore matrices');
    // Real build check: ferris/sweep poly s8 with unseated KB2040 must not grow front > FRONT_MAX
    const pReal: Params = settle({ ...DEFAULTS, ...presetBase('ferris/sweep'), preset: 'ferris/sweep', soft: 8, finish: 'poly' });
    const bareReal = build(m, pReal, []), psReal = mkPlaced(pReal, bareReal, [{ id: 1, name: '5302 KB2040', pts: kbPts, port: -3 }]);
    const rReal = build(m, pReal, psReal);
    const resReal = settleWall(m, pReal, psReal, rReal, undefined, () => ({ r: build(m, pReal, psReal), left: undefined }));
    const fgReal = frontGrowth(rReal.outline, resReal.r.outline, rReal.plate);
    assert.ok(fgReal <= FRONT_MAX + 0.05, `F1: ferris/sweep poly s8 front growth ${fgReal.toFixed(2)} mm > ${FRONT_MAX} mm`); }
  { // 6a2: a move that frees 16 mm of burial may still grow the case by GROW_MAX (10 mm) at most, in any direction
    const p: Params = settle({ ...DEFAULTS, ...presetBase('ferris/sweep'), preset: 'ferris/sweep', soft: 2, finish: 'poly' });
    const bare = build(m, p, []), ps = mkPlaced(p, bare, [{ id: 1, name: '5302 KB2040', pts: kbPts, port: -3, role: 'mcu' }]);
    const r1 = build(m, p, ps), mats = ps.map(q => [...q.matrix]);
    for (const axis of [0, 1, 2]) for (const [grow, kept] of [[9.9, true], [10.2, false]] as const) {
      const res = settleWall(m, p, ps, { ...r1, wallBores: { 1: 20 } }, undefined, () => ({ r: { ...build(m, p, ps), outline: r1.outline, size: r1.size.map((v, i) => i === axis ? v + grow : v), wallBores: { 1: 4 } }, left: undefined }));
      assert.equal(!!res.moves, kept, `growing ${grow} mm on axis ${axis} must be ${kept ? 'kept' : 'rejected'}`);
      ps.forEach((q, i) => { q.matrix = [...mats[i]]; });
    } }
  { // 6b (F2): moved part with < 0.15 mm radial plug clearance to bottom plate, and companion part whose plain plug overlap grows, must both be rejected
    const p: Params = settle({ ...DEFAULTS, ...presetBase('ferris/sweep'), preset: 'ferris/sweep', soft: 2, finish: 'poly' });
    const bare = build(m, p, []), ps = mkPlaced(p, bare, [{ id: 1, name: '5302 KB2040', pts: kbPts, port: -3, role: 'mcu' }]);
    const r1 = build(m, p, ps);
    const rBase = { ...r1, wallBores: { 1: 20.0 } };
    const origMats = ps.map(q => [...q.matrix]);
    const resPinch = settleWall(m, p, ps, rBase, undefined, () => {
      // Build a bottom-plate pinch 0.05 mm below the moved part's plain plug: 0 mm³ overlap at 0 margin, > 0 at 0.15 mm radial margin
      const world = new THREE.Matrix4().fromArray(r1.plate).multiply(new THREE.Matrix4().fromArray(ps[0].matrix));
      const pb = wallPlug(m, ps[0], 0).transform(world.toArray() as never).boundingBox();
      const pinch = m.Manifold.cube([pb.max[0] - pb.min[0], pb.max[1] - pb.min[1], 1], false).translate([pb.min[0], pb.min[1], pb.min[2] - 1.05]);
      return { r: { ...r1, base: r1.base.add(pinch), wallBores: { 1: 4.0 } }, left: undefined };
    });
    assert.equal(resPinch.moves, undefined, 'F2: moved part with 0.05 mm radial clearance (< 0.15 mm) to base must be rejected');
    assert.deepEqual(ps.map(q => q.matrix), origMats, 'F2: rejected pinched-plug move must restore matrices');
    // Companion part already grazing (> 0.05 mm³) whose plain plug overlap increases must be rejected
    const ps2 = mkPlaced(p, bare, [
      { id: 1, name: '5302 KB2040', pts: kbPts, port: -3, role: 'mcu' },
      { id: 2, name: '3692 TRS Jack', pts: trsPts, port: -2, mount: [6.3, 4], role: 'jack', auto: false },
    ]);
    const r2 = build(m, p, ps2);
    const compWorld = new THREE.Matrix4().fromArray(r2.plate).multiply(new THREE.Matrix4().fromArray(ps2[1].matrix));
    const cb = wallPlug(m, ps2[1], 0).transform(compWorld.toArray() as never).boundingBox();
    const graze0 = m.Manifold.cube([2, 2, 0.08], false).translate([(cb.min[0] + cb.max[0]) / 2 - 1, (cb.min[1] + cb.max[1]) / 2 - 1, cb.min[2] + 0.01]);
    const graze1 = m.Manifold.cube([2, 2, 0.25], false).translate([(cb.min[0] + cb.max[0]) / 2 - 1, (cb.min[1] + cb.max[1]) / 2 - 1, cb.min[2] + 0.01]);
    const rBase2 = { ...r2, base: r2.base.add(graze0), wallBores: { 1: 20.0, 2: 2.0 } };
    const origMats2 = ps2.map(q => [...q.matrix]);
    const resComp = settleWall(m, p, ps2, rBase2, undefined, () => ({
      r: { ...r2, base: r2.base.add(graze1), wallBores: { 1: 4.0, 2: 2.0 } },
      left: undefined,
    }));
    assert.equal(resComp.moves, undefined, 'F2: move worsening companion plain plug overlap must be rejected');
    assert.deepEqual(ps2.map(q => q.matrix), origMats2, 'F2: rejected companion-plug regression must restore matrices'); }
  { // 6c (F3): Pass 3 must terminate when gridOutward finds nothing on remaining untried walls (repro_pass3_loop.ts — hangs forever on c76416e)
    const p: Params = settle({ ...DEFAULTS, ...presetBase('ferris/sweep'), preset: 'ferris/sweep', soft: 2, finish: 'poly' });
    const mkMat = (x: number, y: number, z: number, rz = 0) => {
      const msh = new THREE.Mesh(); msh.rotation.set(0, 0, rz); msh.position.set(x, y, z); msh.updateMatrix();
      return Array.from(msh.matrix.elements);
    };
    const sideBlockPts = new Float32Array(cubeP(-50, 50, -150, 150, -2, 2));
    const psLoop: Part[] = [
      { id: 1, name: '5302 KB2040', points: kbPts, port: -3, matrix: mkMat(35, 30, -6.4, -Math.PI / 2), auto: true, seated: false },
      { id: 2, name: 'LeftBlock', points: sideBlockPts, port: 0, matrix: mkMat(-50, 40, -12, 0), auto: false, seated: false },
      { id: 3, name: 'RightBlock', points: sideBlockPts, port: 0, matrix: mkMat(130, 40, -12, 0), auto: false, seated: false },
    ];
    const rLoop = build(m, p, [psLoop[0]]);
    const rBaseLoop = { ...rLoop, wallBores: { 1: 20.0 }, size: [140, 100, 18] };
    let buildsLoop = 0;
    const resLoop = settleWall(m, p, psLoop, rBaseLoop, undefined, () => {
      buildsLoop++;
      return { r: { ...rLoop, wallBores: { 1: 4.0 }, size: [140, 105, 18] }, left: undefined };
    });
    assert.equal(buildsLoop, 1, `F3: Pass 3 should stop after blocked untried walls, ran ${buildsLoop} builds`);
    assert.ok(!!resLoop.moves?.length, 'F3: Pass 1 valid move should still be kept when Pass 3 finds no alternate wall'); }
  placedParts.length = 0; S.last = undefined;
  release(from);
  console.log('ok  wall-place: GEMMA+TRS plain, ferris organic styled, bad-move undo, saved/dragged/nudged invariance, SettleGate/cancel/GC, F1/F2/F3 regressions');
}
if (process.argv.includes('--wallplace')) { await wallplaceTests(); console.log('all wallplace checks passed'); process.exit(0); }
// what a build makes is freed after it: a static, a method and a constructor are each seen (gc.ts once saw only the statics, and leaked 7 MB a build)
{ const from = mark(), a = m.Manifold.cube([1, 1, 1]), b = a.translate([1, 0, 0]), c = new m.CrossSection([[[0, 0], [1, 0], [0, 1]]]), d = c.extrude(1); release(from); assert.ok(([a, b, c, d] as unknown as { isDeleted(): boolean }[]).every(o => o.isDeleted()), 'gc frees every solid a build makes'); console.log('ok  gc frees statics, methods and constructors'); }
// a stemmed part (a tactile switch: a 6 x 6 body, a 3 x 3 plunger on it) is grown piece by piece: the same solid as growing it whole, which takes manifold ~0.8 s
{ const corners = (w: number, lo: number, hi: number) => [-1, 1].flatMap(x => [-1, 1].flatMap(y => [lo, hi].flatMap(z => [x * w / 2, y * w / 2, z])));
  const c = Math.cos(Math.PI / 6), s = Math.sin(Math.PI / 6), q: Part = { id: 1, name: 'tactile', points: new Float32Array([...corners(6, 0, 3.5), ...corners(3, 3.5, 5)]), stem: 3.5, matrix: [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 10, 20, -3, 1] };
  const grown = openings(m, [q], DEFAULTS).grown[0], whole = hullOf(m, q).transform(q.matrix as never).minkowskiSum(m.Manifold.cube(2 * CLEAR, true));
  const xor = grown.subtract(whole).volume() + whole.subtract(grown).volume();
  assert.ok(xor < 1e-6 && Math.abs(grown.volume() - whole.volume()) < 1e-6, `a stemmed part grown piece by piece is not the part grown whole: xor ${xor}`);
  console.log('ok  a stemmed part grown piece by piece is the part grown whole'); }
// KiCad's SW_PUSH_6mm_H*mm (Button_Switch_THT, CC BY-SA 4.0), cut down to the corners of its pieces as read off the file: a 6 x 6 body
// from 0 to 3.6, its cover narrowing to 5 x 5 at 4.1 (its stem), the 3.5 plunger (square here) to the switch's height, and four legs at
// x 3.0-3.59, y 1.9-2.6 down to 3.5 under, their shoulders out to 3.3 up to 1.5
const cube = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) => [x0, x1].flatMap(x => [y0, y1].flatMap(y => [z0, z1].flatMap(z => [x, y, z])));
const tact6 = (tall: number) => new Float32Array([...cube(-3, 3, -3, 3, 0, 3.6), ...cube(-2.5, 2.5, -2.5, 2.5, 4.1, 4.1), ...cube(-1.75, 1.75, -1.75, 1.75, 4.1, tall),
  ...[-1, 1].flatMap(x => [-1, 1].flatMap(y => [...cube(x * 3, x * 3.59, y * 1.9, y * 2.6, -3.5, -0.46), ...cube(x * 3, x * 3.3, y * 1.9, y * 2.6, -0.46, 1.5)]))]);
// a button's faces under its underside (kind.ts lowFaces, from its mesh): here from its leg boxes' twelve triangles each
const hexTris = (c: number[][]) => [[0, 1, 3, 2], [4, 5, 7, 6], [0, 1, 5, 4], [2, 3, 7, 6], [0, 2, 6, 4], [1, 3, 7, 5]].flatMap(([a, b, d, e]) => [a, b, d, a, d, e].flatMap(k => c[k]));
const lowOf = (boxes: number[][], under = 0) => lowFaces(boxes.flatMap(([x0, x1, y0, y1, z0, z1]) => hexTris(Array.from({ length: 8 }, (_, k) => [k & 1 ? x1 : x0, k & 2 ? y1 : y0, k & 4 ? z1 : z0]))), undefined, under);
const tact6Legs = [-1, 1].flatMap(x => [-1, 1].flatMap(y => [[x * 3, x * 3.59, y * 1.9, y * 2.6, -3.5, -0.46], [x * 3, x * 3.3, y * 1.9, y * 2.6, -0.46, 1.5]]));
// a button is held by its body, not its legs: one post up to its underside between the legs, a collar round the body. A post at each
// corner once ran up the hull to the leg tips, and a press pushed the switch down on its pins
{ const q: Part = { id: 1, name: 'tactile', points: tact6(5), stem: 4.1, under: 0, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 6, 1] };
  const { pillars, rims } = holders(m, [q], 12, 0.2, true, m.Manifold.cube([100, 100, 100], true), m.Manifold.cube([0.01, 0.01, 0.01]).translate([90, 90, 90]));
  assert.equal(pillars.length, 1, `a button got ${pillars.length} posts`);
  const pb = pillars[0].boundingBox(), rb = m.Manifold.union(rims).boundingBox();
  assert.ok(Math.abs(pb.max[2] - 5.9) < 0.01 && Math.abs(pb.min[0] + pb.max[0]) < 0.01, `the post ends at ${pb.max[2]}, centred at ${(pb.min[0] + pb.max[0]) / 2}: not under the body's middle at 5.9`);
  assert.ok(Math.abs(rb.min[2] - 9) < 0.01 && rb.max[0] < 5.4, `the collar runs ${rb.min[2]} to the ceiling, out to ${rb.max[0]}: not 3 mm deep round the body (5.25 round its leg shoulders; round the leg tips it reaches 5.54)`);
  console.log('ok  a button is held by its body: one post under it, a collar round it'); }
// a case too small for a wire clip has none: the room left is empty, and its bounds (±1.8e308) once walked a loop that never ended
assert.deepEqual(clipSpots(m.CrossSection.square([6, 6], true), m.CrossSection.square([1, 1]).translate([50, 50]), 3), [], 'a case with no room for a clip got one');
console.log('ok  a case too small for a wire clip gets none, and is built');
// a socket's wall on the plate is only what stands on the floor. These 6 points are the RAK19003 board's hull cut down to what still split
// its plate, lifted off the floor, USB out an end: the wall under it reached the floor by a sliver along its edge, which the fit trims, and the
// piece above floated ("The bottom plate came out as 2 pieces"). ponytail: float-exact, rounding them to 0.01 mm hides it
{ const r = box(m, { ...DEFAULTS, shape: 'box' }, [{ id: 1, name: 'end', port: -3, matrix: [0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 10.225, 12.45, 1],
    points: new Float32Array([-16.89394760131836, -14.623456001281738, -2.309802293777466, -17.08708953857422, -14.222554206848145, -2.309802293777466, -17.887771606445312, -0.05325031280517578, -1.238644003868103,
      -10.31231689453125, -14.9002103805542, 3.200000047683716, -16.112228393554688, 14.999937057495117, -2.309802293777466, 14.88779067993164, 15.000062942504883, -0.5000004768371582]) }]);
  assert.deepEqual(r.warn, []);   // the plate keeps its biggest piece whatever happens: the warning is what says it split
  console.log('ok  the wall under a socket on the plate stands on the floor: one bottom plate'); }
// a panel-mount jack's tab on the bottom plate stays inside the case outline on all four sides: its nose plan includes the thread rod past the wall (needed to cut the case), which once stood 2.65 mm outside in mid-air
{ const ring = (r: number, y: number) => Array.from({ length: 24 }, (_, i) => [r * Math.cos(i * Math.PI / 12), y, r * Math.sin(i * Math.PI / 12)]).flat();
  const fill = (s: { project(): ReturnType<typeof m.CrossSection.square> }) => new m.CrossSection((s.project().toPolygons() as [number, number][][]).filter(pg => pg.reduce((a, v, i) => a + v[0] * pg[(i + 1) % pg.length][1] - pg[(i + 1) % pg.length][0] * v[1], 0) > 0), 'Positive');
  const jackPts = () => new Float32Array([...ring(4.6, -13.8), ...ring(4.6, 9.8), ...ring(3.15, 9.8), ...ring(3.15, 13.8)]);
  for (const [side, c, s] of [['+y', 1, 0], ['+x', 0, -1], ['-y', -1, 0], ['-x', 0, 1]] as const) {
    const r = box(m, { ...DEFAULTS, mode: 'box', lid: 'snap', screws: 4 }, [{ id: 1, name: '3692 TRS Jack', port: -2, mount: [6.3, 4], points: jackPts(), matrix: [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 5, 1] }]);
    const past = r.base.subtract(fill(r.solid).extrude(200).translate([0, 0, -100])).volume();
    assert.ok(past < 0.01, `side ${side}: bottom plate stands ${past.toFixed(2)} mm³ past the case outline`);
  }
  console.log('ok  a panel-mount jack\'s bottom plate tab stays inside the case outline on all four sides');
  { // a box has no case style: the Flow left over from a styled keyboard must not reach its openings (rev132: 204.6 mm³ of wall lost to a counterbore)
    const jack = [{ id: 1, name: '3692 TRS Jack', port: -2 as const, mount: [6.3, 4] as [number, number], points: jackPts(), matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 5, 1] }];
    const plain = box(m, { ...DEFAULTS, mode: 'box', lid: 'snap', screws: 4, wall: 3.6, soft: 0 }, jack), styled = box(m, { ...DEFAULTS, mode: 'box', lid: 'snap', screws: 4, wall: 3.6, soft: 8, finish: 'organic' }, jack);
    assert.equal(styled.solid.volume(), plain.solid.volume(), 'a box\'s body changed with Flow set');
    assert.equal(styled.base.volume(), plain.base.volume(), 'a box\'s bottom changed with Flow set');
    console.log('ok  a box ignores the case style'); }
  // a block inside the wall that hangs on the part outside it: the plate stays whole (cutting regardless lost 146.37 mm³ of it)
  const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const bridge = box(m, { ...DEFAULTS, mode: 'box', lid: 'press', shape: 'box', tol: -0.2, wall: 2.4, screws: 4, lip: 2 }, [
    { id: 1, name: 'upper_usb', port: -2, matrix: I, points: new Float32Array([...cube(-12, 12, -20, 11.4, 6.0, 7.6), ...cube(4, 10, 10.8, 11.4, 7.6, 10.4)]) },
    { id: 2, name: 'low_left', port: 0, matrix: I, points: new Float32Array(cube(-12.5, -2.1, -20, 10.6, 0, 2.0)), bits: [{ kind: 'socket', plan: [-10, 6, -4, 6, -4, 10.6, -10, 10.6], lo: 0, hi: 1.5, wall: -2, past: 3.2, on: true }] },
    { id: 3, name: 'mid_div', port: 0, matrix: I, points: new Float32Array(cube(-1.5, 1.5, -20, 10.6, 0, 5.5)), bits: [{ kind: 'socket', plan: [-1, 6, 1, 6, 1, 10.6, -1, 10.6], lo: 0, hi: 1.5, wall: -2, past: 3.2, on: true }] },
  ]);
  assert.deepEqual(bridge.warn, [], `bridged nose lump warned: ${bridge.warn.join('; ')}`);   // a lost block says '2 pieces'
  // a 217 mm tall box: the plate's tab under a socket at the top keeps its full height (a cut that ended at z = 200 took 208.85 mm³ of wall)
  const high = box(m, { ...DEFAULTS, mode: 'box', lid: 'press', shape: 'box', screws: 4, wall: 2.4, floor: 2, headroom: 2 }, [
    { id: 1, name: 'board', matrix: I, points: new Float32Array(cube(-15, 15, -15, 12, 0, 200)) }, { id: 2, name: 'usb', port: -2, matrix: I, points: new Float32Array(cube(-8, 8, -10, 14.5, 206, 212)) }]);
  assert.ok(high.base.boundingBox().max[2] > 204, `the tab under a high socket ends at ${high.base.boundingBox().max[2].toFixed(2)}`);
  // a jack over a hole in the floor that leaves no plate inside the wall: it builds, as it did before the plate was cut at the wall
  const y = (r: number, at: number) => Array.from({ length: 24 }, (_, i) => [r * Math.cos(i * Math.PI / 12), at, 6 + r * Math.sin(i * Math.PI / 12)]).flat();
  assert.ok(box(m, { ...DEFAULTS, mode: 'box', lid: 'press', shape: 'box', screws: 0, clips: 0, cradle: 0, lip: 0, wall: 1.6, floor: 1.2 }, [
    { id: 1, name: 'jack', port: -2, mount: [6, 22], matrix: I, points: new Float32Array([...y(4, -6), ...y(4, 6), ...y(3, 6), ...y(3, 28)]) },
    { id: 2, name: 'vent', port: 32, matrix: [1, 0, 0, 0, 0, -1, 0, 0, 0, 0, -1, 0, 0, -1, 15, 1], points: new Float32Array(cube(-3, 3, -3, 3, 0, 4)) }]).base.volume() > 0);
  console.log('ok  a nose lump bridged outside the wall keeps its inside wall material and stays one plate'); }
// three sockets side by side on one wall (an RS-232 level shifter's): the wall under the middle one is cut away on both sides, and a screw boss standing there
// was left on a sill of its own, a second piece. The case keeps its screws off any spot a cut would leave apart
{ const r = box(m, { ...DEFAULTS, mode: 'box' }, [{ id: 1, name: 'three sockets', port: 0, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -16.604, 10.176, 1],
    points: new Float32Array([-15.875, -16.604, -8.176, -15.875, 16.604, -8.176, 15.875, -16.604, -8.176, 15.875, 16.604, -8.176, -15.875, -16.604, 8.176, -15.875, 16.604, 8.176, 15.875, -16.604, 8.176, 15.875, 16.604, 8.176]), bits: [{kind: 'socket', plan: [-15.156, 8.733, -9.844, 8.733, -9.844, 15.604, -15.156, 15.604], lo: -0.399, hi: 4.201, wall: -2, past: 2.87, on: true}, {kind: 'socket', plan: [-7.834, 8.733, 7.834, 8.733, 7.834, 16.604, -7.834, 16.604], lo: -2.049, hi: 5.851, wall: -2, past: 3.87, on: true}, {kind: 'socket', plan: [9.844, 8.733, 15.156, 8.733, 15.156, 15.604, 9.844, 15.604], lo: -0.399, hi: 4.201, wall: -2, past: 2.87, on: true}] }]);
  assert.deepEqual(r.warn, []);
  console.log('ok  a screw boss a socket\'s cut would leave apart is moved: one case'); }
// a flat part's default case has room for its screws: the warning is for a roof the screw's hole would break through (the top over the hole under 0.8), not for a boss taller than the inside
{ const flat = [{ id: 1, name: 'chip', matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], points: new Float32Array([-15, -10, 0, 15, -10, 0, -15, 10, 0, 15, 10, 0, -15, -10, 1, 15, -10, 1, -15, 10, 1, 15, 10, 1]) }];
  const low = (headroom: number) => box(m, { ...DEFAULTS, mode: 'box', headroom }, flat).warn.some(w => /Too low inside/.test(w));
  assert.ok(!low(DEFAULTS.headroom) && !low(2.6) && low(2) && low(0), 'too-low warning follows the roof over the screw hole');
  console.log('ok  a screw hole that would break through the top is said; a default case is not'); }
// a socket on a board stacked under a bigger one (a Feather under an e-ink wing): the wall forms at the bigger board, 14 mm past the socket.
// A USB-C plug's grip (12.35 x 6.5 at most, USB-C spec) has to reach the socket's face all the same: nothing of the case in its way
{ const slab = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) => [x0, x1].flatMap(x => [y0, y1].flatMap(y => [z0, z1].flatMap(z => [x, y, z])));
  const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 3, 1];
  const feather: Part = { id: 1, name: 'feather', port: -2, matrix: I, points: new Float32Array([...slab(-11, 11, -25, 25, 0, 1.6), ...slab(-4.47, 4.47, 24, 26, 1.6, 4.86)]) };
  const wing: Part = { id: 2, name: 'wing', matrix: I, points: new Float32Array(slab(-30, 30, -25, 40, 8, 10)) };
  const r = box(m, { ...DEFAULTS, mode: 'box', shape: 'box' }, [feather, wing]), at = r.parts.find(q => q.id === 1)!.matrix;
  const plug = m.Manifold.cube([12.35, 40, 6.5], true).translate([0, 26 + 20.05, 3.23]).transform(at as never);
  const hit = plug.intersect(r.solid).volume();
  assert.ok(hit < 1e-3, `a USB-C plug cannot reach a socket 14 mm inside the wall: ${hit.toFixed(1)} mm³ of case in its way`);
  console.log('ok  a socket set back behind a bigger board gets a pocket its plug reaches through'); }
// a button too short to push gets a printed cap instead of a warning (unless its flange has no room); a tall one stands out on its own
{ const sw = (tall: number, id = 1, x = 0, name = `switch ${tall}`): Part => ({ id, name, points: tact6(tall), stem: 4.1, under: 0, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 3, 1] });
  const toSolid = (c: { pos: Float32Array; idx: Uint32Array }) => new m.Manifold(new m.Mesh({ numProp: 3, vertProperties: c.pos, triVerts: c.idx }));
  const r = box(m, { ...DEFAULTS, mode: 'box' }, [sw(4.3)]);
  assert.ok(!r.warn.some(w => /too deep/.test(w)), `capped 4.3 mm switch still warned: ${r.warn}`);
  assert.ok(r.caps && r.caps.idx.length > 0, 'no caps mesh for a 4.3 mm switch');
  const cap = toSolid(r.caps);
  const exp = flat(r.caps), expSolid = toSolid(exp);
  assert.ok(expSolid.boundingBox().min[2] >= 0, `exported cap drops below z=0 (${expSolid.boundingBox().min[2].toFixed(3)})`);
  const baseSlice = expSolid.intersect(m.Manifold.cube([100, 100, 0.1]).translate([-50, -50, 0])).volume(), shaftSlice = 0.1 * Math.PI * 2.5 * 2.5;
  assert.ok(Math.abs(baseSlice - shaftSlice) < 0.05 * shaftSlice, `exported cap z 0..0.1 is ${baseSlice.toFixed(3)} mm³, not the shaft (${shaftSlice.toFixed(3)} mm³)`);
  assert.ok(checkFile('button_caps.stl', stl(exp, false)).ok, 'exported button_caps STL is not watertight and outward');
  const proud = cap.boundingBox().max[2] - r.solid.boundingBox().max[2];
  assert.ok(Math.abs(proud - 1) <= 0.2, `cap stands ${proud.toFixed(2)} mm over the outside top, not 1 mm (±0.2)`);
  assert.ok(cap.intersect(r.solid).volume() < 1e-3, `cap intersects the case body (${cap.intersect(r.solid).volume().toFixed(3)} mm³)`);
  // A1: assembly — the cap drops straight down 20 mm through the collar throat without intersecting the case; a too-narrow throat drops the cap
  for (let dz = 0.5; dz <= 20; dz += 0.5) assert.ok(cap.translate([0, 0, -dz]).intersect(r.solid).volume() < 1e-3, `cap jams ${dz} mm down (${cap.translate([0, 0, -dz]).intersect(r.solid).volume().toFixed(3)} mm³)`);
  const narrow = box(m, { ...DEFAULTS, mode: 'box' }, [{ id: 1, name: 'narrow switch', points: new Float32Array([...cube(-2.2, 2.2, -2.2, 2.2, 0, 3.6), ...cube(-1.75, 1.75, -1.75, 1.75, 3.6, 4.3)]), stem: 3.6, under: 0, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 3, 1] }]);
  assert.ok(!narrow.caps && narrow.warn.some(w => /too deep/.test(w)), 'a switch whose throat cannot retain a flange got a cap');
  const btn = hullOf(m, r.parts[0]).transform(r.parts[0].matrix as never);
  assert.ok(cap.intersect(btn).volume() < 1e-3, `cap intersects the button (${cap.intersect(btn).volume().toFixed(3)} mm³)`);
  // A2: press travel — moved down 0.5 mm the cap clears both the case and the switch body around/below the plunger
  const pressed = cap.translate([0, 0, -0.5]);
  assert.ok(pressed.intersect(r.solid).volume() < 1e-3, `pressed cap intersects the case (${pressed.intersect(r.solid).volume().toFixed(3)} mm³)`);
  const plungerCol = m.Manifold.cylinder(30, 1.75, 1.75, 48, true).translate([0, 0, r.parts[0].matrix[14]]);
  assert.ok(pressed.intersect(btn.subtract(plungerCol)).volume() < 1e-3, `pressed cap hits the switch cover (${pressed.intersect(btn.subtract(plungerCol)).volume().toFixed(3)} mm³)`);
  const r47 = box(m, { ...DEFAULTS, mode: 'box' }, [sw(4.7)]), body47 = hullOf(m, r47.parts[0]).trimByPlane([0, 0, -1], -4.1).transform(r47.parts[0].matrix as never);
  assert.ok(toSolid(r47.caps!).translate([0, 0, -0.5]).intersect(body47).volume() < 1e-3, 'pressed cap enters the 4.7 mm switch body below the plunger');
  // third review: a cap keeps out of a hanging part's rim as it is really built, square to the part and mitred (a round display's rim has
  // corners its outline has not, a display turned 45 degrees reaches further along its diagonal): no cap there, or one that touches nothing
  const ringPts = Array.from({ length: 32 }, (_, k) => [10 * Math.cos(k * Math.PI / 16), 10 * Math.sin(k * Math.PI / 16)]).flatMap(([x, y]) => [x, y, -2, x, y, 2]), c45 = Math.SQRT1_2;
  for (const [what, x, y, disp] of [['a round display', 12, 12, { points: new Float32Array(ringPts), matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 4, 1] }],
    ['a display turned 45 degrees', 19.8, 0, { points: new Float32Array(cube(-10, 10, -10, 10, -2, 2)), matrix: [c45, c45, 0, 0, -c45, c45, 0, 0, 0, 0, 1, 0, 0, 0, 4, 1] }]] as [string, number, number, { points: Float32Array; matrix: number[] }][]) {
    const rd = box(m, { ...DEFAULTS, mode: 'box' }, [{ ...sw(4.3), matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, 3, 1] }, { id: 2, name: 'display', port: -1, ...disp }]);
    for (const dz of [0, -0.5]) assert.ok(!rd.caps || toSolid(rd.caps).translate([0, 0, dz]).intersect(rd.solid).volume() < 1e-3, `beside ${what} the cap, ${-dz} mm down, is in the display's rim`);
    assert.ok(rd.caps || rd.warn.some(w => /too deep/.test(w)), `beside ${what} a button left without a cap is not said`);
  }
  // two switches 9 mm apart each keep their cap (their legs and a rim's width once stood in for the neighbour)
  const pair = box(m, { ...DEFAULTS, mode: 'box' }, [sw(4.3), sw(4.3, 3, 9)]);
  assert.ok(pair.caps && toSolid(pair.caps).decompose().length === 2 && [0, -0.5].every(dz => toSolid(pair.caps!).translate([0, 0, dz]).intersect(pair.solid).volume() < 1e-3), 'two switches 9 mm apart lost a cap, or one touches the case');
  // fourth review: a narrow switch alone in its case has its post, in the plate's lip where the lip is all the floor there is (it had none, and
  // nothing said so); over a board there is no room for one, and that is said; and a plate asked for with no lip is still a plate
  const sw35 = (tall: number): Part => ({ id: 1, name: 'tact6x35', points: new Float32Array([...cube(-3, 3, -1.75, 1.75, 0, 3.6), ...cube(-1.5, 1.5, -0.75, 0.75, 3.6, tall), ...[-1, 1].flatMap(x => cube(x * 3, x * 3.5, -0.35, 0.35, -3.5, 0))]), stem: 3.6, under: 0, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 3, 1] });
  const slim = box(m, { ...DEFAULTS, mode: 'box' }, [sw35(4.3)]), slimPost = m.Manifold.cube([1, 1, 1], true).translate([0, 0, slim.parts[0].matrix[14] - 0.6]).intersect(slim.base).volume();
  assert.ok(slim.caps && slimPost > 0.9 && !slim.warn.some(w => /post/.test(w)), `a 6 x 3.5 switch alone: post ${slimPost.toFixed(2)} mm3 of 1, warn ${slim.warn}`);
  const over = box(m, { ...DEFAULTS, mode: 'box' }, [sw(4.3), { id: 2, name: 'board', points: new Float32Array(cube(-15, 15, -15, 15, 0, 3)), matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] }]);
  assert.ok(over.warn.some(w => /no room for a post/.test(w)), 'a button over a board, left without a post, is not said');
  for (const lid of ['screws', 'snap'] as const) assert.ok(box(m, { ...DEFAULTS, mode: 'box', lip: 0, lid }, [sw(5)]).base.volume() > 100, `lip 0, lid ${lid}: the bottom plate is empty`);
  // fifth review: a button's post keeps out of the collar round a lower button beside it (the plate would not go in); a thin sheet across
  // it leaves no post, and that is said (a stub on the floor passed for one)
  const at0 = (x: number, y: number, z: number) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
  const lowSmd: Part = { id: 5, name: 'low smd', points: new Float32Array([...cube(-2.5, 2.5, -2.5, 2.5, 0, 1.5), ...cube(-1.2, 1.2, -1.2, 1.2, 1.5, 4.5)]), stem: 1.5, under: 0, matrix: at0(0, 0, 3) };
  const beside = box(m, { ...DEFAULTS, mode: 'box' }, [lowSmd, sw(8, 6, 6)]);
  assert.ok(beside.solid.intersect(beside.base).volume() < 1e-3, `a post stands ${beside.solid.intersect(beside.base).volume().toFixed(2)} mm3 in the collar of the button beside it`);
  const sheet = box(m, { ...DEFAULTS, mode: 'box' }, [sw(5), { id: 8, name: 'sheet', points: new Float32Array(cube(-6, 6, -6, 6, 1, 1.2)), matrix: at0(0, 0, 0) }, { id: 9, name: 'tall board', points: new Float32Array(cube(-5, 5, -5, 5, 0, 10)), matrix: at0(15, 0, 0) }]);
  assert.ok(sheet.warn.some(w => /no room for a post/.test(w)), 'a post cut through by a thin sheet is not said');
  // sixth review: a display's corner pillars keep off a neighbour's collar (without dropping the pillar when a rim grazes its top); a post cut off
  // the floor warns; a sliding lid warns on a button's plunger instead of carving the lid; and a short tactile switch laid on its side by toGeo is stood back up by wants() and capped like the picker's
  const cornerCollar = box(m, { ...DEFAULTS, mode: 'box' }, [{ ...sw35(4.3), matrix: at0(14.5, 8, 3) }, { id: 2, name: 'disp', port: -1, points: new Float32Array(cube(-10, 10, -10, 10, -2, 2)), matrix: at0(0, 0, 4) }]);
  assert.ok(cornerCollar.solid.intersect(cornerCollar.base).volume() < 1e-3, `a display corner pillar stands ${cornerCollar.solid.intersect(cornerCollar.base).volume().toFixed(2)} mm3 in a button collar`);
  const d = (id: number, w: number, h: number, t: number, x: number, y: number): Part => ({ id, name: `disp${id}`, port: -1, points: new Float32Array(cube(-w / 2, w / 2, -h / 2, h / 2, -t / 2, t / 2)), matrix: at0(x, y, 4) });
  const closeDisp = box(m, { ...DEFAULTS, mode: 'box', shape: 'box' }, [d(1, 12, 12, 1.2, 0, 0), d(2, 12, 12, 1.2, 12.5, 0)]);
  assert.ok(closeDisp.solid.intersect(closeDisp.base).volume() < 1e-3, `close displays: pillar stands ${closeDisp.solid.intersect(closeDisp.base).volume().toFixed(2)} mm3 in a rim`);
  for (const x of [0, 12.5]) for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
    const k = (Math.hypot(6, 6) - 2) / Math.hypot(6, 6), px = x + sx * 6 * k, py = sy * 6 * k;
    assert.ok(m.Manifold.cube([1, 1, 1], true).translate([px, py, 1.5]).intersect(closeDisp.base).volume() > 0.5, `close displays lost corner pillar at (${px.toFixed(2)}, ${py.toFixed(2)})`);
  }
  const cutFoot = box(m, { ...DEFAULTS, mode: 'box' }, [{ ...sw(7.3) }, { id: 2, name: 'slot board', port: -3, points: new Float32Array([...cube(-10, 10, -8, 8, 0, 1.6), ...cube(-11, -9, -4, 4, 0, 0.1)]), matrix: at0(20, 0, 0) }, { id: 3, name: 'tower', points: new Float32Array(cube(-5, 5, -5, 5, 0, 95)), matrix: at0(0, 20, 0) }]);
  assert.ok(cutFoot.warn.some(w => /no room for a post/.test(w)), 'a button post cut off the floor did not warn');
  for (const h of [7.3, 13]) assert.ok(box(m, { ...DEFAULTS, mode: 'box', lid: 'slide' }, [sw(h)]).warn.some(w => /stands up through the sliding lid/.test(w)), `slide lid did not warn on sw(${h})`);
  const slideDisp = box(m, { ...DEFAULTS, mode: 'box', lid: 'slide' }, [{ id: 1, name: 'disp', port: -1, points: new Float32Array(cube(-12.5, 12.5, -10, 10, -1.5, 1.5)), matrix: at0(0, 0, 4) }]);
  assert.ok(!slideDisp.warn.some(w => /stands up through the sliding lid/.test(w)), `slide lid warned on a display: ${slideDisp.warn}`);
  assert.ok(Math.abs(slideDisp.base.volume() - 442.918) < 0.5, `slide lid over display volume ${slideDisp.base.volume().toFixed(3)} mm3, expected 442.918 (f2f5136)`);
  // hanging parts under a sliding lid sit clear of the lid's underside at every tol (and while it slides out), while keeping their opening through it
  for (const [name, port, pts, cut] of [
    ['display', -1, cube(-10, 10, -8, 8, -0.6, 0.6), 570],
    ['grill', -4, cube(-10, 10, -7, 7, -0.6, 0.6), 192],
    ['mic', 2, cube(-5, 5, -5, 5, -1.5, 1.5), 6.265],
  ] as [string, number, number[], number][]) {
    for (const tol of [-0.2, 0, 0.3]) {
      const r = box(m, { ...DEFAULTS, mode: 'box', lid: 'slide', tol }, [{ id: 1, name, port, points: new Float32Array(pts), matrix: at0(0, 0, 4) }]);
      const h = hullOf(m, r.parts[0]).transform(r.parts[0].matrix as never);
      for (const dx of [0, 1, 5, 20]) {
        const hit = h.intersect(r.base.translate([dx, 0, 0])).volume();
        assert.ok(hit <= 1e-3, `${name} under slide lid (tol ${tol}, dx ${dx}): hull intersects lid by ${hit.toFixed(3)} mm3`);
      }
      const open = r.base.hull().volume() - r.base.volume();
      assert.ok(Math.abs(open - cut) < 0.1, `${name} under slide lid (tol ${tol}): opening cut ${open.toFixed(3)} mm3, expected ${cut}`);
    }
  }
  // loose fit does not lift hanging bodies above a shell's roof: a short plunger that cleared the lid at 3999470 still clears it
  for (const [tol, top] of [[0.2, 3.75], [0.3, 3.85]]) {
    const r = box(m, { ...DEFAULTS, mode: 'box', shape: 'box', lid: 'slide', tol }, [{ id: 1, name: `short switch ${top}`, points: new Float32Array([...cube(-3, 3, -3, 3, 0, 3.6), ...cube(-1.75, 1.75, -1.75, 1.75, 3.6, top)]), stem: 3.6, under: 0, matrix: at0(0, 0, 3) }]);
    const hit = hullOf(m, r.parts[0]).transform(r.parts[0].matrix as never).intersect(r.base).volume();
    assert.ok(hit <= 1e-3, `short switch (${top}) under slide lid (tol ${tol}): hull intersects lid by ${hit.toFixed(3)} mm3`);
    assert.ok(!r.warn.some(w => /stands up through the sliding lid/.test(w)), `short switch (${top}) under slide lid (tol ${tol}) warned: ${r.warn}`);
  }
  const shelfGeo = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(tact6(4.3), 3));
  shelfGeo.center().rotateX(Math.PI / 2).computeBoundingBox();
  const swShelf = wants('Button Switch THT: SW_PUSH_6mm_H4.3mm', shelfGeo);
  const shelfCap = box(m, { ...DEFAULTS, mode: 'box' }, [{ id: 1, name: 'Button Switch THT: SW_PUSH_6mm_H4.3mm', points: shelfGeo.attributes.position.array as Float32Array, stem: swShelf.stem, under: -0.4, matrix: at0(0, 0, 3) }]);
  assert.ok(shelfCap.caps && !shelfCap.warn.some(w => /too deep/.test(w)), `shelf 4.3 mm tactile switch not capped: stem=${swShelf.stem}, warn=${shelfCap.warn}`);
  // a box too narrow for its screws' wall line has no corner to put one in: it is built, where it threw
  box(m, { ...DEFAULTS, mode: 'box', shape: 'box', screw: 'm3', wall: 1.6 }, [{ id: 1, name: 'tact6x35', points: new Float32Array([...cube(-3, 3, -1.75, 1.75, 0, 3.6), ...cube(-1.5, 1.5, -0.75, 0.75, 3.6, 8)]), stem: 3.6, under: 0, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 3, 1] }]);
  assert.ok(m.Manifold.cube([1, 1, 1], true).translate([0, 0, r.parts[0].matrix[14] - 0.6]).intersect(r.base).volume() > 0.9, 'lowered button lost its post');
  // collar probe strictly inside the case wall: air at wall level z = 2, solid at collar level
  assert.ok(m.Manifold.cube([0.6, 0.6, 2], true).translate([0, 3.8, 2]).intersect(r.solid).volume() < 1e-3, 'collar probe is inside the case wall');
  assert.ok(m.Manifold.cube([0.6, 0.6, 2], true).translate([0, 3.8, r.parts[0].matrix[14] + 2.5]).intersect(r.solid).volume() > 0.5, 'lowered button lost its collar');
  const tall = box(m, { ...DEFAULTS, mode: 'box' }, [sw(8)]);
  assert.ok(!tall.caps && !tall.warn.some(w => /too deep/.test(w)), 'an 8 mm switch got a cap or a too-deep warning');
  const crowded = box(m, { ...DEFAULTS, mode: 'box' }, [sw(4.3, 1, 0), sw(4.3, 2, 7)]);
  assert.ok(!crowded.caps && crowded.warn.some(w => /too deep for a finger/.test(w)), 'two switches with no room for flanges did not warn');
  // A3: neighbours — two switches side by side (9.3 and 8.4) and a 20 x 20 x 4 display at x = 14.8 never leave a cap intersecting the case; standing boards only clear by CLEAR
  for (const x of [9.3, 8.4]) {
    const pair = box(m, { ...DEFAULTS, mode: 'box' }, [sw(4.3, 1, 0), sw(4.3, 2, x)]);
    if (pair.caps) assert.ok(toSolid(pair.caps).intersect(pair.solid).volume() < 1e-3, `two switches at x=${x}: cap intersects case`);
    if (x === 8.4) assert.ok(!pair.caps && pair.warn.some(w => /too deep/.test(w)), 'switches at x=8.4 whose collars enter each other\'s flange did not drop cap');
  }
  const disp: Part = { id: 2, name: 'disp', points: new Float32Array(cube(-10, 10, -10, 10, -2, 2)), port: -1, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 14.8, 0, 4, 1] };
  const nearDisp = box(m, { ...DEFAULTS, mode: 'box' }, [sw(4.3, 1, 0), disp]);
  assert.ok(!nearDisp.caps && nearDisp.warn.some(w => /too deep/.test(w)), 'switch beside display rim at x=14.8 did not drop cap');
  const stand12: Part = { id: 2, name: 'board12', points: new Float32Array(cube(-10, 10, -10, 10, 0, 12)), matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 15.2, 0, 0, 1] };
  const rStand12 = box(m, { ...DEFAULTS, mode: 'box' }, [sw(4.3, 1, 0), stand12]);
  assert.ok(rStand12.caps && !rStand12.warn.some(w => /too deep/.test(w)), '20×20×12 standing board at x=15.2 dropped cap');
  const stand10: Part = { id: 2, name: 'board10', points: new Float32Array(cube(-10, 10, -10, 10, 0, 10)), matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 13.5, 0, 0, 1] };
  const rStand10 = box(m, { ...DEFAULTS, mode: 'box', headroom: 2 }, [sw(4.3, 1, 0), stand10]);
  assert.ok(rStand10.caps && !rStand10.warn.some(w => /too deep/.test(w)), '20×20×10 standing board at x=13.5 with headroom 2 dropped cap');
  // A4: bottom plate lip — 3D check against ring extruded to lipH (extended 0.8 mm down for press travel); collar erased warns
  const shallow: Part = { id: 1, name: 'shallow', points: new Float32Array([...cube(-3, 3, -3, 3, 0, 1.5), ...cube(-1.75, 1.75, -1.75, 1.75, 1.5, 1.8)]), stem: 1.5, under: 0, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 3, 1] };
  const lipped = box(m, { ...DEFAULTS, mode: 'box', lip: 6 }, [shallow]);
  assert.ok(!lipped.caps && lipped.warn.some(w => /too deep/.test(w)), 'shallow switch with lip 6 kept a cap inside the lip');
  const lip52 = box(m, { ...DEFAULTS, mode: 'box', lip: 5.2 }, [shallow]);
  if (lip52.caps) assert.ok(toSolid(lip52.caps).translate([0, 0, -0.5]).intersect(lip52.base).volume() < 1e-3, 'shallow switch at lip 5.2: pressed cap hits bottom plate lip');
  else assert.ok(lip52.warn.some(w => /too deep/.test(w)), 'shallow switch at lip 5.2 dropped cap without warning');
  const board60: Part = { id: 2, name: 'board', points: new Float32Array(cube(-30, 30, -30, 30, 0, 1)), matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] };
  const lip6ok = box(m, { ...DEFAULTS, mode: 'box', lip: 6 }, [shallow, board60]);
  assert.ok(lip6ok.caps && !lip6ok.warn.some(w => /too deep/.test(w)), 'shallow switch centred in 60×60×1 standing board at lip 6 lost its cap');
  const noCollar = box(m, { ...DEFAULTS, mode: 'box', shape: 'box', lid: 'snap' }, [shallow]);
  assert.ok(noCollar.caps && noCollar.warn.some(w => /has no room for the collar that holds it/.test(w)), 'erased collar on snap box shallow switch did not warn');
  // A5: sliding lid gets no caps and keeps the warning
  const slid = box(m, { ...DEFAULTS, mode: 'box', shape: 'box', lid: 'slide' }, [sw(4.3)]);
  assert.ok(!slid.caps && slid.warn.some(w => /too deep/.test(w)), 'sliding lid got a cap or dropped the warning');
  // A6: deny list skips non-push controls and allows tactile buttons
  for (const name of ['6387 NeoPot', '3221 Toggle Switch', '5743 Mini Gamepad', 'Adafruit NeoTrellis', 'trackball', 'trimpot', 'Nidec_Copal_SH-7010C', 'SW_XKB_DM1', 'EG1224', 'EG2219', '5631 PB86 Breakout', '4431 STEMMA Buttons', 'Arduino Modulino Buttons', 'SW_Tactile_SPST_Angled_PTS645Vx39-2LFS', 'pushbutton-right-angle']) {
    const d = box(m, { ...DEFAULTS, mode: 'box' }, [sw(4.3, 1, 0, name)]);
    assert.ok(!d.caps && d.warn.some(w => /too deep/.test(w)), `${name} got a cap instead of a warning`);
  }
  for (const name of ['Tactile switch', 'SW_PUSH_6mm_H4.3mm', 'SW_Push_6x3.5mm_DIP', 'Omron B3F', 'KSA', 'PTS645', 'button']) {
    const a = box(m, { ...DEFAULTS, mode: 'box' }, [sw(4.3, 1, 0, name)]);
    assert.ok(a.caps && !a.warn.some(w => /too deep/.test(w)), `${name} was denied a cap`);
  }
  console.log('ok  button caps: assemble cleanly, clear 0.5 mm press, respect rims/collars/lip/slide lid, and skip non-push parts'); }
{ // C1-C3: plunger guard (covers) uses the plunger's own box, the other part's turned box, and refuses tops level with the plunger tip
  const mk = (pts: Float32Array, pos: [number, number, number], rotZ = 0, stem?: number) => {
    const g = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(pts, 3)); g.computeBoundingBox();
    const mesh = new THREE.Mesh(g); mesh.position.set(...pos); mesh.rotation.z = rotZ; mesh.updateMatrix();
    return { mesh, points: pts, stem };
  };
  const offBtn = mk(new Float32Array([...cube(-10, 10, -10, 10, 0, 4), ...cube(6, 8, 6, 8, 4, 6)]), [0, 0, 0], 0, 4);
  assert.equal(covers(mk(new Float32Array(cube(-1, 1, -1, 1, 0, 2)), [0, 0, 7]), offBtn), false, 'C1: part over body centre away from off-centre plunger was refused');
  assert.equal(covers(mk(new Float32Array(cube(-1, 1, -1, 1, 0, 2)), [7, 7, 7]), offBtn), true, 'C1: part over off-centre plunger was allowed');
  const cBtn = mk(tact6(5), [0, 0, 0], 0, 4.1);
  assert.equal(covers(mk(new Float32Array(cube(-12, 12, -4, 4, -1, 1)), [11, 0, 6], Math.PI / 4), cBtn), false, 'C2: board turned 45° 11 mm away was refused');
  assert.equal(covers(mk(new Float32Array(cube(-12, 12, -4, 4, -1, 1)), [4, 0, 6], Math.PI / 4), cBtn), true, 'C2: board turned 45° over plunger was allowed');
  const cBtn11 = mk(tact6(5), [0, 0, 6.1], 0, 4.1);
  assert.equal(covers(mk(new Float32Array(cube(-5, 5, -5, 5, -2, 2)), [0, 0, 9.1]), cBtn11), true, 'C3: display level with plunger tip (11.1 vs 11.1) was allowed');
  assert.equal(covers(mk(new Float32Array(cube(-5, 5, -5, 5, -2, 2)), [0, 0, 9.0]), cBtn11), false, 'C3: display below plunger tip (11.0 vs 11.1) was refused');
  console.log('ok  plunger guard: uses plunger box, oriented neighbour box, and refuses equal tops'); }
// a box's screws go in its corners when the corners are free: a board that fills the box pushes the bosses out into ears along its sides,
// the box takes the ears in, and that leaves its corners free (they once stayed mid-wall)
{ const corners = (w: number, l: number, h: number) => [-1, 1].flatMap(x => [-1, 1].flatMap(y => [0, h].flatMap(z => [x * w / 2, y * l / 2, z])));
  const p = { ...DEFAULTS, mode: 'box', shape: 'box', lid: 'screws', screws: 4 } as typeof DEFAULTS;
  const r = box(m, p, [{ id: 1, name: 'board', points: new Float32Array(corners(30, 60, 8)), matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 3, 1] }]);
  const { min, max } = r.solid.boundingBox(), reach = p.wall + into(SCREWS[p.screw], p.wall) + 0.5;
  const inCorner = ([x, y]: number[]) => Math.min(x - min[0], max[0] - x) < reach && Math.min(y - min[1], max[1] - y) < reach;
  assert.ok(r.screws.length === 4 && r.screws.every(inCorner) && new Set(r.screws.map(([x, y]) => `${x > 0}${y > 0}`)).size === 4, `a box's screws are not in its four corners: ${JSON.stringify(r.screws)}`);
  console.log('ok  a box puts its screws in its four corners');
  wallflushTests(); }
// a board's own mounting holes are read off its shape, and an enclosure stands it on a standoff under each, tapped for the screw that size
// takes (a Feather: 2.5 mm holes 45.72 x 17.78 apart, M2.5), standing on the bottom plate as part of it
{ const holes = [-1, 1].flatMap(x => [-1, 1].map(y => [x * 22.86, y * 8.89]));
  const board = m.Manifold.cube([50.8, 22.9, 1.6], true).subtract(m.Manifold.union(holes.map(([x, y]) => m.Manifold.cylinder(4, 1.25, 1.25, 32, true).translate([x, y, 0])))).getMesh();
  const geo = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(board.vertProperties.slice(), 3)).setIndex(new THREE.BufferAttribute(board.triVerts.slice(), 1));
  const h = holesOf(geo), got = Array.from({ length: h.length / 5 }, (_, i) => [...h.slice(5 * i, 5 * i + 5)].map(v => +v.toFixed(2)));
  assert.equal(got.length, 4, `the board's 4 holes were read as ${JSON.stringify(got)}`);
  assert.ok(got.every(([x, y, d, lo, hi]) => holes.some(([a, b]) => Math.abs(a - x) < 0.01 && Math.abs(b - y) < 0.01) && Math.abs(d - 2.5) < 0.01 && lo === -0.8 && hi === 0.8), `holes misread: ${JSON.stringify(got)}`);
  const p = { ...DEFAULTS, mode: 'box', shape: 'box', lid: 'screws', screws: 4 } as typeof DEFAULTS;
  const r = box(m, p, [{ id: 1, name: 'feather', points: board.vertProperties.slice(), holes: h, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 6, 1] }]);
  assert.deepEqual(r.standoffs.map(s => s.size), ['m25', 'm25', 'm25', 'm25'], `the Feather's standoffs: ${JSON.stringify(r.standoffs)}`);
  assert.deepEqual(r.warn, [], 'a board on standoffs builds clean');
  console.log('ok  a board stands on standoffs through its own mounting holes'); }
// a keyboard's case is built once: no screw spot that gets an ear and then finds no wall (a tented Corne struck two and was built 3 times)
{ const r = build(m, { ...DEFAULTS, thumbX: 0, thumbY: 0, thumbRot: 0, preset: 'crkbd/rev1', tent: 14 }, []);
  assert.ok(r.passes === 1 && r.screws.length === 7, `a tented Corne was built ${r.passes} times, ${r.screws.length} screws`);
  console.log('ok  a tented Corne is built in one pass, all 7 screws'); }
const BOARD = { ...DEFAULTS, thumbX: 0, thumbY: 0, thumbRot: 0 };      // a board preset as the page picks it: its thumb cluster where the board has it
const STEP = process.argv[2] ?? `${process.env.HOME}/projects/cad-lab/circuit_sculpture/catalog/raspberry_pi_pico.step`;

function check(name: string, p = DEFAULTS, parts: Part[] = []) {
  const t = performance.now(), r = build(m, p, parts);
  assert.deepEqual(r.warn, [], name);
  assert.ok(r.solid.volume() > 1000 && r.base.volume() > 1000, `${name}: nothing was built`);
  assert.equal(r.keys.length, p.cols * p.rows + p.thumbs, name);
  assert.ok(r.base.intersect(r.solid).volume() < 1e-3, `${name}: the bottom plate is inside the case`);
  for (const k of r.keys) {                                         // a 6 mm rod through every key hole meets no plastic
    const deep = p.plate + SWITCHES[p.sw].below;                      // as deep as the switch goes, and 20 mm up through where the cap travels
    const rod = m.Manifold.cube([6, 6, deep + 20], true).translate([0, 0, 10 - deep / 2]).transform(k.m as never).transform(r.plate as never);
    assert.ok(rod.intersect(r.solid).volume() < 1e-3, `${name}: a key hole is blocked`);
  }
  console.log(`ok  ${name}: ${r.size.map(v => v.toFixed(1)).join(' x ')} mm, ${r.body.idx.length / 3} triangles, ${(performance.now() - t).toFixed(0)} ms`);
  assert.equal(r.screws.length, p.screws, `${name}: screws`);
  for (const [x, y] of r.screws) {                                  // every screw's way in is open, through the plate and up the boss, and the boss is there
    const way = m.Manifold.cylinder(p.floor + 6, 0.9 * SCREWS[p.screw].tap, 0.9 * SCREWS[p.screw].tap, 12).translate([x, y, -p.floor - 0.5]);
    assert.ok(way.intersect(r.solid).volume() < 1e-3 && way.intersect(r.base).volume() < 1e-3, `${name}: a screw hole is blocked`);
    assert.ok(m.Manifold.cylinder(4, 3, 3, 12).translate([x, y, 1]).intersect(r.solid).volume() > 40, `${name}: a screw has no boss`);
  }
  return r;
}

const low = check('low profile');
const mx = check('mx', { ...DEFAULTS, sw: 'mx' });
check('choc, hand-wired at Choc spacing', { ...DEFAULTS, sw: 'choc', pitch: 18 });
for (const screw of ['m25', 'm3'] as const) check(`${SCREWS[screw].name} screws`, { ...BOARD, preset: 'crkbd/rev1', screw });
assert.equal(buy(SCREWS.m2, 2 + SCREWS.m2.tall, true), 'M2 × 6 mm flat head screws, and M2 heat-set inserts (3.2 mm hole)');
console.log('ok  each screw size fits a flat Corne, and says what to buy');
// on its own PCB: every board whose KiCad file matched (MX and Choc) builds with the PCB inside, clear of the case and the bottom plate, its keys
// where the footprints are, and (where the PCB has mounting holes) the screws asked for through its holes, up a post into a boss over it
for (const [id, b] of Object.entries(PCBS)) {
  const from = mark(), p = { ...BOARD, preset: id, wired: 'pcb' as const }, r = build(m, p, []);
  assert.deepEqual(r.warn, [], PRESETS[id].name);
  assert.ok(r.board && r.board.intersect(r.solid).volume() < 1e-3 && r.board.intersect(r.base).volume() < 1e-3, `${PRESETS[id].name}: the PCB is in plastic`);
  assert.equal(r.solid.decompose().length, 1, `${PRESETS[id].name}: case in pieces`);
  assert.equal(r.screws.length, b.holes.length ? Math.min(p.screws, b.holes.length) : p.screws, `${PRESETS[id].name}: screws`);
  for (const [x, y] of b.holes.length ? r.screws : []) assert.ok(m.Manifold.cylinder(r.board!.boundingBox().max[2] + SWITCHES[b.sw].pcb! - 0.9 + p.floor + 0.5, 0.9 * SCREWS[p.screw].tap, 0.9 * SCREWS[p.screw].tap, 12).translate([x, y, -p.floor - 0.5]).intersect(r.base.add(r.solid)).volume() < 1e-3, `${PRESETS[id].name}: a screw's way through the PCB is blocked`);
  const k0 = r.keys[0], [x0, y0] = b.keys[0];
  assert.ok(Math.hypot(k0.x - x0, k0.y - y0) < 1e-6, `${PRESETS[id].name}: keys not on the footprints`);
  release(from);
}
{ // the Corne's own jack (parts.ts pcbJack) on its seat carves the case into one solid and zero-volume fins: the mesh handed out must not keep the fins
  const geo = mergeGeometries([new THREE.BoxGeometry(5.8, 11.75, 5).translate(0, 0.625, 0), new THREE.CylinderGeometry(2.5, 2.5, 1, 24).translate(0, 7, 0)]);
  const at = new THREE.Matrix4().compose(new THREE.Vector3(-8.3, 17.9, -2.5), new THREE.Quaternion(0, 0, 0.7071, 0.7071).normalize(), new THREE.Vector3(1, 1, 1)).toArray();
  const g = build(m, { ...BOARD, preset: 'crkbd/rev1', wired: 'pcb' }, [{ id: 1, name: 'jack', port: -2, matrix: at, points: geo.attributes.position.array as Float32Array }]).body;
  assert.equal(new m.Manifold(new m.Mesh({ numProp: 3, vertProperties: g.pos, triVerts: g.idx })).decompose().length, 1, 'the case mesh carries zero-volume fins');
  console.log('ok  a case mesh is one solid: no zero-volume fins');
}
{ // a PCB with fewer holes than screws asked for takes each hole once (screws.ts spread() used to pick the same hole again)
  for (const [id, holes] of [['lets_split/rev2', 4], ['redox/rev1/base', 4]] as const) {
    const r = build(m, { ...BOARD, preset: id, wired: 'pcb', screws: 7 }, []), at = new Set(r.screws.map(s => s.join()));
    assert.equal(r.screws.length, holes, `${PRESETS[id].name}: ${r.screws.length} screws in ${holes} holes`); assert.equal(at.size, holes, `${PRESETS[id].name}: a hole taken twice`); assert.deepEqual(r.warn, [], PRESETS[id].name);
  }
  console.log("ok  7 screws asked of a 4-hole PCB (Let's Split, Redox): 4, one a hole");
}
// a mounting hole is where its pad is, not its footprint's origin (tools/hardware.py): the Corne's 7th is 10 mm off its origin, the Let's Split's 1.7
assert.equal(PCBS['crkbd/rev1'].holes.length, 7, 'Corne: a hole read off its footprint origin');
assert.deepEqual(PCBS['lets_split/rev2'].holes[0].slice(0, 2), [9.5, 9.5], "Let's Split: a hole read off its footprint origin");
console.log(`ok  on its own PCB: ${Object.keys(PCBS).length} boards, the PCB clear of the plastic, screws through its holes`);
const bare = build(m, { ...DEFAULTS, clips: 0 }, []).base.volume(), clipped = low.base.volume() - bare;
assert.ok(clipped > 150 && clipped < 3 * 150, `three wire clips add ${clipped.toFixed(0)} mm3 to the bottom plate`);      // a clip is 6 x 5 x 5 less its slot
assert.ok(mx.size[2] > low.size[2] + 2, 'the MX case is not deeper');
check('splay 15, tent 30, tilt 10', { ...DEFAULTS, splay: 15, tent: 30, tilt: 10 });
const bowl = check('Dactyl-style bowl 15 / 5', { ...DEFAULTS, rows: 4, bowl: 15, dish: 5, splay: 0, tent: 15 });
assert.ok(Math.max(...bowl.keys.map(k => k.m[14])) > 6, 'the bowl is flat');
const tc = check('Dactyl bowl, thumb cluster dropped 6 and leaned 8 / 15', { ...DEFAULTS, rows: 4, thumbs: 4, bowl: 15, dish: 5, splay: 0, tent: 15, thumbDrop: 6, thumbTilt: 8, thumbRoll: 15 });
assert.ok(bowl.keys.at(-1)!.m[14] - tc.keys.at(-1)!.m[14] > 6, 'the thumb cluster did not drop');
check('thumb cluster raised and leaned the other way, MX', { ...DEFAULTS, sw: 'mx', thumbDrop: -6, thumbTilt: -15, thumbRoll: 15 });
// leaned back toward the fingers instead, its home cap runs into the finger cap beside it (manifold: 5.3 x 1.6 x 2.9 mm, at rest), which a flat footprint test missed
assert.match(build(m, { ...DEFAULTS, sw: 'mx', thumbDrop: -6, thumbTilt: -15, thumbRoll: -15 }, []).warn.join(), /a finger key's cap would hit a thumb key's/, 'a raised thumb cap in a finger cap was not said');
check('thumb cluster at the stops', { ...DEFAULTS, bowl: 10, thumbs: 5, thumbDrop: 25, thumbTilt: 25, thumbRoll: 25 });
check('bowl with a rim and MX', { ...DEFAULTS, sw: 'mx', bowl: 12, dish: 4, rim: 4 });
const well = check('well 6, thick plate, no lip', { ...DEFAULTS, rim: 6, plate: 4.4, lip: 0, gap: 3 });
assert.ok(well.size[2] > low.size[2] + 5, 'the well did not raise the rim');
check('3 x 2, no thumbs', { ...DEFAULTS, cols: 3, rows: 2, thumbs: 0 });
const xs = (s: number) => layout(m, { ...DEFAULTS, splay: s }).map(k => k.x);
{ // a key moved by hand (keyedit.ts): only that key, along its own frame, and turned with it
  const was = layout(m, { ...DEFAULTS, bowl: 15 }), now = layout(m, { ...DEFAULTS, bowl: 15, edits: [[4, 3, 4, 10], [999, 1, 1, 1]] });
  const k = was[4], n = now[4], along = [n.m[12] - k.m[12], n.m[13] - k.m[13], n.m[14] - k.m[14]];
  const x = [k.m[0], k.m[1], k.m[2]], y = [k.m[4], k.m[5], k.m[6]], dot = (a: number[], b: number[]) => a.reduce((s, v, i) => s + v * b[i], 0);
  assert.ok(Math.abs(dot(along, x) - 3) < 1e-9 && Math.abs(dot(along, y) - 4) < 1e-9, `a hand move goes along the key's own rows and columns: ${along}`);
  assert.ok(Math.abs(n.r - k.r - 10) < 1e-9, 'a hand turn turns the key');
  assert.ok(now.every((q, i) => i === 4 || q.m.every((v, j) => v === was[i].m[j])), 'a hand move moves only its own key; one past the last key is ignored');
  console.log('ok  keys moved by hand: only their own, along their own frame');
  // on its own PCB the board puts every key: the hand moves wait, kept, for hand-wiring
  const pcb = { ...BOARD, preset: 'crkbd/rev1', wired: 'pcb' as const };
  assert.deepEqual(layout(m, { ...pcb, edits: [[0, 5, 0, 0]] }).map(k => k.m), layout(m, pcb).map(k => k.m), 'a hand move shifts a key off its PCB footprint');
}
{ // keys removed on the model (gone): fitted layout and Corne hand-wired, removing outer-column top, two inner-column keys, and a thumb
  for (const [name, base, gone] of [['fitted', DEFAULTS, [17, 1, 2, 20]], ['crkbd/rev1', { ...BOARD, preset: 'crkbd/rev1' }, [5, 0, 6, 20]]] as [string, typeof DEFAULTS, number[]][]) {
    const full = layout(m, base), pruned = layout(m, { ...base, gone }), kept = full.filter((_, i) => !gone.includes(i));
    assert.equal(pruned.length, full.length - gone.length, `${name}: key count after removal`);
    pruned.forEach((k, i) => {
      const was = kept[i];
      assert.ok(k.x === was.x && k.y === was.y && k.r === was.r && k.m.every((v, j) => v === was.m[j]), `${name}: remaining key ${i} moved`);
      for (const dir of ['up', 'side'] as const) {
        const oldNb = was[dir] === undefined ? undefined : full[was[dir]!];
        if (was[dir] !== undefined && !gone.includes(was[dir]!)) assert.notEqual(k[dir], undefined, `${name}: key ${i}.${dir} lost surviving neighbour`);
        if (k[dir] !== undefined) { const nb = pruned[k[dir]!]; assert.ok(nb && oldNb && nb.x === oldNb.x && nb.y === oldNb.y, `${name}: key ${i}.${dir} points to wrong neighbour`); }
      }
    });
    const from = mark();
    const fullB = build(m, base, []), r = build(m, { ...base, gone }, []);
    assert.deepEqual(r.warn.filter(w => !fullB.warn.includes(w)), [], `${name}: new warnings: ${r.warn}`);
    assert.ok(r.solid.decompose().length === 1 && r.base.decompose().length === 1, `${name}: case or bottom came out in pieces`);
    const deep = base.plate + SWITCHES[base.sw].below, h = SWITCHES[base.sw].hole - 0.2;
    for (const k of r.keys) assert.ok(m.Manifold.cube([6, 6, deep + 20], true).translate([0, 0, 10 - deep / 2]).transform(k.m as never).transform(r.plate as never).intersect(r.solid).volume() < 1e-3, `${name}: remaining key ${k.id} hole blocked`);
    for (const gi of gone) assert.ok(m.Manifold.cube([h, h, base.plate], true).translate([0, 0, -base.plate / 2]).transform(full[gi].m as never).transform(r.plate as never).intersect(r.solid).volume() > 1, `${name}: removed key ${gi} still has a switch hole`);
    release(from);
  }
  const pcb = { ...BOARD, preset: 'crkbd/rev1', wired: 'pcb' as const };
  assert.equal(layout(m, { ...pcb, gone: [0, 5] }).length, layout(m, pcb).length, 'on its own PCB, gone dropped a key');
  // B1, B2, B3: interior removals keep blank plate tiles (no cavity walls, watertight STL, no switch hole), outer removals shrink cleanly, parts stay seated
  const FLAT = { ...BOARD, tent: 0, tilt: 0 };
  const partBox = (x: number, y: number, z: number): Part => ({ id: 1, name: 'mcu', port: -2, points: new Float32Array([-9, 9].flatMap(a => [-16, 16].flatMap(b => [-1.5, 1.5].flatMap(c => [a, b, c])))), matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1] });
  const cases: [string, Params, number[], number[], ((ks: ReturnType<typeof layout>) => Part[])?][] = [
    ['DEFAULTS [7]', DEFAULTS, [7], [7]],
    ['DEFAULTS [0]', DEFAULTS, [0], [0]],
    ['DEFAULTS [1,4,7,10,13,16]', DEFAULTS, [1, 4, 7, 10, 13, 16], [1, 4, 7, 10, 13, 16]],
    ['DEFAULTS [6,7,8]', DEFAULTS, [6, 7, 8], [6, 7, 8]],
    ['DEFAULTS [0,3,6,9,12,15]', DEFAULTS, [0, 3, 6, 9, 12, 15], [0]],
    ['DEFAULTS checkerboard', DEFAULTS, [0, 2, 4, 6, 8, 10, 12, 14, 16], [0, 4, 6, 8, 10, 12, 14, 16]],
    ['DEFAULTS bowl15/dish5 [7]', { ...DEFAULTS, bowl: 15, dish: 5 }, [7], [7]],
    ['DEFAULTS bowl15/dish5 [1,4,7,10,13,16]', { ...DEFAULTS, bowl: 15, dish: 5 }, [1, 4, 7, 10, 13, 16], [1, 4, 7, 10, 13, 16]],
    ['DEFAULTS bowl15/dish5 [6,7,8]', { ...DEFAULTS, bowl: 15, dish: 5 }, [6, 7, 8], [6, 7, 8]],
    ['crkbd/rev1 [8]', { ...FLAT, preset: 'crkbd/rev1' }, [8], [8]],
    ['ferris/sweep [0]', { ...FLAT, preset: 'ferris/sweep' }, [0], []],
    ['ferris/sweep [7]', { ...FLAT, preset: 'ferris/sweep' }, [7], [7]],
    ['ferris/sweep [15,16]', { ...FLAT, preset: 'ferris/sweep' }, [15, 16], []],
    ['planck/rev6 [17]', { ...FLAT, preset: 'planck/rev6' }, [17], [17]],
    ['dz60 rim0 [20]', { ...FLAT, preset: 'dz60', sw: 'mx', rim: 0 }, [20], [20]],
    ['dz60 rim4 [20]', { ...FLAT, preset: 'dz60', sw: 'mx', rim: 4 }, [20], [20]],
    ['dz60 4 mid cols', { ...FLAT, preset: 'dz60', sw: 'mx' }, [4, 5, 6, 7, 8, 18, 19, 20, 21, 22, 32, 33, 34, 35, 36, 44, 45, 46, 47, 48, 56], [44]],
    ['splitkb/kyria/rev3 [20]', { ...FLAT, preset: 'splitkb/kyria/rev3' }, [20], []],
    ['zmk/glove80 [32]', { ...FLAT, preset: 'zmk/glove80' }, [32], []],
    ['ergodox_ez/base [37]', { ...FLAT, preset: 'ergodox_ez/base' }, [37], []],
    ['ergodox_ez/base [32]', { ...FLAT, preset: 'ergodox_ez/base' }, [32], [32]],
    ['B2 DEFAULTS part@k0 [0]', DEFAULTS, [0], [0], ks => [partBox(ks[0].x, ks[0].y, -14)]],
    ['B2 crkbd part@k6 [6]', { ...FLAT, preset: 'crkbd/rev1' }, [6], [6], ks => [partBox(ks[6].x, ks[6].y, -14)]],
    ['B3 planck 3 mid cols', { ...FLAT, preset: 'planck/rev6' }, [4, 16, 28, 40, 5, 17, 29, 41, 6, 18, 30, 42], [40]],
  ];
  for (const [name, base, gone, blanks, mkParts] of cases) {
    const from = mark();
    const full = layout(m, base), ps = mkParts ? mkParts(full) : [];
    const fullB = build(m, base, ps), r = build(m, { ...base, gone }, ps);
    assert.equal(r.solid.decompose().length, 1, `${name}: body in ${r.solid.decompose().length} pieces`);
    assert.ok(r.base.decompose().length <= fullB.base.decompose().length, `${name}: base in ${r.base.decompose().length} pieces (full ${fullB.base.decompose().length})`);
    assert.deepEqual(r.warn.filter(w => !fullB.warn.includes(w)), [], `${name}: new warnings: ${r.warn}`);
    const fullChk = checkFile('full', stl(fullB.body, false)), chk = checkFile(name, stl(r.body, false));
    const worse = chk.issues.filter(i => !fullChk.issues.some(f => i === f || i.includes('does not fit') && f.includes('does not fit')));
    assert.deepEqual(worse, [], `${name}: body STL worse than full: ${worse.join('; ')}`);
    const deep = base.plate + SWITCHES[base.sw].below, h = SWITCHES[base.sw].hole - 0.2;
    for (const k of r.keys) assert.ok(m.Manifold.cube([6, 6, deep + 20], true).translate([0, 0, 10 - deep / 2]).transform(k.m as never).transform(r.plate as never).intersect(r.solid).volume() < 1e-3, `${name}: kept key ${k.id} switch hole blocked`);
    for (const gi of blanks) {
      const k = full[gi];
      const cav = (b: typeof r) => m.Manifold.cube([h, h, 1], true).transform(k.m as never).transform(b.plate as never).project().extrude(4).translate([0, 0, 0.5]).intersect(b.solid).volume();
      assert.ok(cav(r) <= cav(fullB) + 1e-2, `${name}: blank key ${gi} left ${cav(r).toFixed(1)} mm3 in cavity (full ${cav(fullB).toFixed(1)})`);
      assert.ok(m.Manifold.cube([h, h, base.plate], true).translate([0, 0, -base.plate / 2]).transform(k.m as never).transform(r.plate as never).intersect(r.solid).volume() > 0.9 * h * h * base.plate, `${name}: blank key ${gi} plate is not solid`);
    }
    if (name === 'B3 planck 3 mid cols') assert.equal(r.keys.length, full.length - 11, 'planck 3 mid cols: expected 11 fewer keys (key 42 put back across >48 mm gap)');
    if (name === 'dz60 4 mid cols') assert.ok(r.base.project().offset(-6, 'Round').extrude(4).translate([0, 0, 2]).intersect(r.solid).volume() < 1e-2, 'dz60 4 mid cols: walls left in cavity');
    if (name === 'splitkb/kyria/rev3 [20]') assert.ok(r.size[1] < fullB.size[1] - 5, `kyria [20] did not shrink in Y (${r.size[1].toFixed(1)} vs ${fullB.size[1].toFixed(1)})`);
    if (name === 'zmk/glove80 [32]') assert.ok(r.size[1] < fullB.size[1] - 5, `glove80 [32] did not shrink (${r.size[1].toFixed(1)} vs ${fullB.size[1].toFixed(1)})`);
    if (name === 'ergodox_ez/base [37]') assert.ok(r.base.project().area() < fullB.base.project().area() - 100, 'ergodox [37] did not shrink');
    release(from);
  }
  { // part inside a blank tile's plate warns (keyPlate counts blank tiles too)
    const from = mark(), base = { ...DEFAULTS, tent: 0 }, k7 = layout(m, base)[7];
    const p7: Part = { id: 1, name: 'testpart', points: new Float32Array([-5, 5].flatMap(a => [-5, 5].flatMap(b => [-1.5, 1.5].flatMap(c => [a, b, c])))), matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, k7.x, k7.y, -1.5, 1] };
    const r = build(m, { ...base, gone: [7] }, [p7]);
    assert.ok(r.warn.some(w => w.includes('key plate')), `part in blank tile plate gave no warning: ${r.warn}`);
    release(from);
  }
  { // all three thumbs removed in any order: same 18 keys and same case
    const from = mark();
    const builds = [[18, 19, 20], [19, 18, 20], [20, 19, 18]].map(g => build(m, { ...DEFAULTS, gone: g }, []));
    for (const r of builds) {
      assert.equal(r.keys.length, 18, 'all three thumbs removed did not leave 18 keys');
      assert.ok(r.solid.decompose().length === 1 && r.base.decompose().length === 1, 'thumbs removed came out in pieces');
      assert.deepEqual(r.warn, [], `thumbs removed warnings: ${r.warn}`);
      assert.ok(checkFile('thumbs', stl(r.body, false)).ok, 'thumbs removed body STL failed check');
      assert.deepEqual(r.keys, builds[0].keys);
      assert.deepEqual(r.size, builds[0].size);
      assert.equal(r.solid.volume(), builds[0].solid.volume());
    }
    release(from);
  }
  { // order independence: 5 seeded random sets of 6 removals on DEFAULTS and planck/rev6, 6 permutations each
    let seed = 20261222;
    const rand = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
    const shuf = (a: number[]) => { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; };
    for (const [label, base] of [['DEFAULTS', DEFAULTS], ['planck/rev6', { ...FLAT, preset: 'planck/rev6' }]] as [string, Params][]) {
      const n = layout(m, base).length;
      for (let s = 0; s < 5; s++) {
        const set = shuf(Array.from({ length: n }, (_, i) => i)).slice(0, 6);
        const perms = [set, ...Array.from({ length: 5 }, () => shuf(set))];
        const kepts = perms.map(g => layout(m, { ...base, gone: g }).map(k => k.id));
        const noBack = perms.every((g, i) => g.every(id => !kepts[i].includes(id)));
        if (noBack) for (const k of kepts) assert.deepEqual(k, kepts[0], `${label} set [${set}] differed across permutations`);
      }
    }
  }
  { // outer column gone: case narrows by about a key
    const from = mark();
    const fullB = build(m, DEFAULTS, []), r = build(m, { ...DEFAULTS, gone: [15, 16, 17] }, []);
    assert.ok(fullB.size[0] - r.size[0] > 14 && fullB.size[0] - r.size[0] < 24, `outer column gone narrowed by ${(fullB.size[0] - r.size[0]).toFixed(1)} mm`);
    release(from);
  }
  { // removal list that would split a board (Redox keeping key 0 + thumbs): applied up to the last key that keeps it whole, one piece
    const from = mark();
    const base = { ...FLAT, preset: 'redox/rev1/base' }, full = layout(m, base);
    const gone = full.map((_, i) => i).filter(i => i !== 0 && !full[i].thumb);
    const r = build(m, { ...base, gone }, []);
    assert.ok(r.keys.length > full.filter(k => k.thumb).length + 1 && r.keys.length < full.length, `redox split list kept ${r.keys.length}/${full.length} keys`);
    assert.ok(r.solid.decompose().length === 1 && r.base.decompose().length === 1, 'redox split list broke into pieces');
    assert.deepEqual(r.warn, [], `redox split list warnings: ${r.warn}`);
    release(from);
  }
  { // B5: every finger key in gone -> keys put back from the end until a finger key remains and the board holds together
    for (const [label, p, gone] of [
      ['DEFAULTS outer-in', DEFAULTS, Array.from({ length: DEFAULTS.cols * DEFAULTS.rows }, (_, i) => DEFAULTS.cols * DEFAULTS.rows - 1 - i)],
      ['DEFAULTS no thumbs', { ...DEFAULTS, thumbs: 0 }, Array.from({ length: DEFAULTS.cols * DEFAULTS.rows }, (_, i) => i)],
      ['crkbd/rev1 outer-in', { ...FLAT, preset: 'crkbd/rev1' }, [5, 11, 17, 4, 10, 16, 3, 9, 15, 2, 8, 14, 1, 7, 13, 0, 6, 12]],
    ] as [string, Params, number[]][]) {
      const ks = layout(m, { ...p, gone });
      assert.equal(ks.filter(k => !k.thumb).length, 1, `${label}: expected 1 finger key left, got ${ks.filter(k => !k.thumb).length}`);
    }
    const allF = Array.from({ length: DEFAULTS.cols * DEFAULTS.rows }, (_, i) => i);
    assert.ok(!layout(m, { ...DEFAULTS, gone: [20, ...allF] }).some(k => k.id === 20), 'B5: thumb removal before all finger keys was refused');
    assert.ok(layout(m, { ...DEFAULTS, gone: [...allF, 20] }).filter(k => !k.thumb).length >= 1, 'B5: left no finger key');
  }
  { // B4: zmkShield reads legends by k.id, not pruned position
    const ks = layout(m, { ...DEFAULTS, gone: [0] });
    const right = Array.from({ length: 21 }, (_, i) => String.fromCharCode(65 + i)), left = Array.from({ length: 21 }, (_, i) => String.fromCharCode(65 + i));
    const km = zmkShield(ks, [right, left]).find(f => f.name.endsWith('.keymap'))!.text;
    const binds = km.split('bindings = <')[1].split('>;')[0].match(/&\w+( [A-Z0-9]+)?/g)!;
    assert.equal(binds.length, 40, `zmkShield gone:[0]: expected 40 bindings, got ${binds.length}`);
    assert.ok(!binds.includes('&kp A'), 'zmkShield gone:[0]: removed key 0 legend A still bound');
    assert.ok(binds.includes('&kp U'), 'zmkShield gone:[0]: last key 20 legend U shifted off');
  }
  console.log('ok  keys removed on the model: blank tiles, no islands, outer shrink, parts, B5 and ZMK legends');
}
{ // removed keys inside a column keep the column as one matrix column, zmkShield never throws when wires exceed pins, and legends stay by id
  const dims = (at: [number, number][]) => [Math.max(...at.map(a => a[0])) + 1, Math.max(...at.map(a => a[1])) + 1] as const;
  // (a) Glove80 hand-wired with finger rows 1 and 3 removed: export does not throw and cols <= full board's cols
  const glove = { ...BOARD, preset: 'zmk/glove80', wired: 'hand' as const }, gFull = layout(m, glove), gAtFull = matrix(gFull), [, gColsFull] = dims(gAtFull);
  const gGone = gFull.flatMap((k, i) => !k.thumb && (gAtFull[i][0] === 1 || gAtFull[i][0] === 3) ? [k.id] : []);
  const gPruned = layout(m, { ...glove, gone: gGone }), [, gCols] = dims(matrix(gPruned));
  assert.ok(gCols <= gColsFull, `glove80 rows 1 & 3 gone: expected <= ${gColsFull} cols, got ${gCols}`);
  assert.ok(zmkShield(gPruned).some(f => f.name.endsWith('shellsmith.dtsi')), 'glove80 rows 1 & 3 gone: zmkShield missing dtsi');
  assert.ok(zmkShield(layout(m, { ...BOARD, preset: 'dz60' })).find(f => f.name.endsWith('shellsmith.dtsi'))!.text.includes('more wires than the controller has free pins'), 'zmkShield did not fall back when rows + cols > pins');
  // (b) Corne hand-wired with one middle key of a column removed: cols and rows match full board, every kept key has a distinct (row, col)
  const corne = { ...BOARD, preset: 'crkbd/rev1', wired: 'hand' as const }, cFull = layout(m, corne), cAtFull = matrix(cFull), [cRowsFull, cColsFull] = dims(cAtFull);
  const mid = cFull.find(k => !k.thumb && k.up !== undefined && cFull.some(q => q.up === k.id))!.id;
  const cPruned = layout(m, { ...corne, gone: [mid] }), cAt = matrix(cPruned), [cRows, cCols] = dims(cAt);
  assert.equal(cCols, cColsFull, `crkbd middle key ${mid} gone: expected ${cColsFull} cols, got ${cCols}`);
  assert.equal(cRows, cRowsFull, `crkbd middle key ${mid} gone: expected ${cRowsFull} rows, got ${cRows}`);
  assert.equal(new Set(cAt.map(a => a.join())).size, cPruned.length, `crkbd middle key ${mid} gone: duplicate (row, col)`);
  // (c) legends still go by id: every kept key's binding matches the full board's on both halves
  const right = Array.from({ length: cFull.length }, (_, i) => String.fromCharCode(65 + i));
  const left = Array.from({ length: cFull.length }, (_, i) => i < 10 ? String(i) : String.fromCharCode(65 + i));
  const bindByRC = (files: ReturnType<typeof zmkShield>) => {
    const rcs = files.find(f => f.name.endsWith('shellsmith.dtsi'))!.text.match(/RC\(\d+,\d+\)/g)!;
    const binds = files.find(f => f.name.endsWith('.keymap'))!.text.split('bindings = <')[1].split('>;')[0].match(/&\w+( [A-Z0-9]+)?/g)!;
    return new Map(rcs.map((rc, i) => [rc, binds[i]]));
  };
  const fullMap = bindByRC(zmkShield(cFull, [right, left])), prunedMap = bindByRC(zmkShield(cPruned, [right, left]));
  const fullById = new Map(cFull.map((k, i) => [k.id, [fullMap.get(`RC(${cAtFull[i][0]},${cColsFull - 1 - cAtFull[i][1]})`), fullMap.get(`RC(${cAtFull[i][0]},${cColsFull + cAtFull[i][1]})`)]]));
  cPruned.forEach((k, i) => {
    const got = [prunedMap.get(`RC(${cAt[i][0]},${cCols - 1 - cAt[i][1]})`), prunedMap.get(`RC(${cAt[i][0]},${cCols + cAt[i][1]})`)];
    assert.deepEqual(got, fullById.get(k.id), `crkbd middle key ${mid} gone: key id ${k.id} binding shifted`);
  });
  console.log(`ok  gapped columns stay one matrix column (glove80: ${gCols} cols, crkbd: ${cRows}x${cCols}), zmkShield handles pin overflow, legends stay by id`);
}
{ // interior pinholes in roof + deck are closed without catching perimeter notches (sofle/rev1, gergo tent 14, corner L removal), and
  // closing them leaves no cavity pillar where 949c3c3 stood one (gergoplex, draculad, microdox)
  const FLAT = { ...BOARD, tent: 0, tilt: 0 };
  for (const [name, p, pillar] of [
    ['sofle/rev1 flat', { ...FLAT, preset: 'sofle/rev1' }],
    ['gboards/gergo tent 14', { ...FLAT, preset: 'gboards/gergo', tent: 14 }],
    ['DEFAULTS gone [14,17,16]', { ...DEFAULTS, gone: [14, 17, 16] }],
    ['gboards/gergoplex', { ...FLAT, preset: 'gboards/gergoplex' }, [49.61, 15.48, 3.5]],
    ['draculad', { ...FLAT, preset: 'draculad' }, [29.22, 16.72, 3.5]],
    ['boardsource/microdox/v2', { ...FLAT, preset: 'boardsource/microdox/v2' }, [47.23, 31.34, 3.5]],
  ] as [string, Params, [number, number, number]?][]) {
    const from = mark();
    const r = build(m, p, []), chk = checkFile(name, stl(r.body, false));
    assert.ok(chk.ok, `${name}: body STL failed check: ${chk.issues.join('; ')}`);
    if (pillar) {
      const hit = r.solid.intersect(m.Manifold.cube([4, 4, 4], true).translate(pillar)).volume();
      assert.ok(hit < 1e-3, `${name}: cavity pillar left ${hit.toFixed(1)} mm3 at [${pillar}]`);
    }
    release(from);
  }
  console.log('ok  pinhole closing keeps perimeter notches clean and cavity pillars out');
}
{ // P1: deep wells keep the step wall between key plate and deck (without leaving a curtain under roofW's overhang);
  // ferris/sweep edge removals keep check() clean; jorne PCB rim 4 keeps a closed rim wall and closed controller-bay step wall
  const FLAT = { ...BOARD, tent: 0, tilt: 0 };
  for (const [name, p, minSlab, probe] of [
    ['crkbd/rev1 rim 4', { ...FLAT, preset: 'crkbd/rev1', rim: 4 }, 1120],
    ['crkbd/rev1 pcb rim 4', { ...FLAT, preset: 'crkbd/rev1', wired: 'pcb', rim: 4 }, 1320, true],
    ['redox/rev1/base rim 4', { ...FLAT, preset: 'redox/rev1/base', rim: 4 }, 1400],
    ['DEFAULTS tent 0 rim 6', { ...DEFAULTS, tent: 0, rim: 6 }, 4080],
  ] as [string, Params, number, boolean?][]) {
    const from = mark();
    const r = build(m, p, []), ps = settle(p), n = [r.plate[8], r.plate[9], r.plate[10]], at = n[0] * r.plate[12] + n[1] * r.plate[13] + n[2] * r.plate[14];
    const slab = r.solid.trimByPlane(n as [number, number, number], at).trimByPlane([-n[0], -n[1], -n[2]], -(at + ps.rim - ps.plate)).volume();
    assert.ok(slab > minSlab, `${name}: step wall missing in rim slab (${slab.toFixed(1)} <= ${minSlab} mm³)`);
    if (probe) {
      const hit = m.Manifold.cube([15, 1, 0.8], true).translate([2.5, 35, r.plate[14] + 0.5]).intersect(r.solid).volume();
      assert.ok(hit > 1.5, `${name}: controller bay step wall missing (probe ${hit.toFixed(2)} mm³)`);
    }
    const chk = checkFile(name, stl(r.body, false));
    assert.ok(chk.ok, `${name}: body STL failed check: ${chk.issues.join('; ')}`);
    release(from);
  }
  for (const [name, p] of [
    ['ferris/sweep gone [0]', { ...FLAT, preset: 'ferris/sweep', gone: [0] }],
    ['ferris/sweep gone [15,16]', { ...FLAT, preset: 'ferris/sweep', gone: [15, 16] }],
  ] as [string, Params][]) {
    const from = mark();
    const r = build(m, p, []), chk = checkFile(name, stl(r.body, false));
    assert.ok(chk.ok, `${name}: body STL failed check: ${chk.issues.join('; ')}`);
    release(from);
  }
  {
    const from = mark();
    const r = build(m, { ...FLAT, preset: 'zmk/jorne', wired: 'pcb', rim: 4 }, []);
    const sa = (ring: [number, number][]) => ring.reduce((s, a, i) => s + a[0] * ring[(i + 1) % ring.length][1] - ring[(i + 1) % ring.length][0] * a[1], 0) / 2;
    const holesAt = (z: number) => (r.solid.slice(z).toPolygons() as [number, number][][]).filter(g => sa(g) < -50).map(g => -sa(g)).sort((a, b) => b - a);
    const mid = holesAt(r.plate[14] + 2), step = holesAt(r.plate[14] + 0.5);
    assert.ok(mid.length >= 1 && mid[0] > 8000, `zmk/jorne pcb rim 4: rim wall breached at z+2 (holes: ${JSON.stringify(mid)})`);
    assert.ok(step.length >= 2 && step[1] > 800, `zmk/jorne pcb rim 4: step wall breached at z+0.5 (holes: ${JSON.stringify(step)})`);
    const chk = checkFile('zmk/jorne pcb rim 4', stl(r.body, false));
    assert.ok(chk.ok, `zmk/jorne pcb rim 4: body STL failed check: ${chk.issues.join('; ')}`);
    release(from);
  }
  console.log('ok  deep-well step walls intact, ferris edge removals clean, and jorne PCB rim 4 well closed');
}
{ // F1: tented rim=0 builds export the solid's volume (no z=0 cavity-mouth double sheet); F2/F3: clean meshes across rim/bowl/thumb/PCB cases;
  // F4: out-of-range hand thumb keeps default cluster sliders
  for (const [name, p] of [
    ['F1 ergotravel/rev1 rim 0 tent 14 wall 2.4', { ...DEFAULTS, preset: 'ergotravel/rev1', wired: 'hand', rim: 0, tent: 14, wall: 2.4 }],
    ['F1 ergotravel/rev1 rim 0 tent 14 wall 2', { ...DEFAULTS, preset: 'ergotravel/rev1', wired: 'hand', rim: 0, tent: 14, wall: 2 }],
    ['F1 redox/rev1/base rim 0 tent 14 wall 2', { ...DEFAULTS, preset: 'redox/rev1/base', wired: 'hand', rim: 0, tent: 14, wall: 2 }],
  ] as [string, Params][]) {
    const from = mark();
    const r = build(m, p, []), chk = checkFile(name, stl(r.body, false)), diff = Math.abs(chk.volume - r.solid.volume());
    assert.ok(diff < 1, `${name}: STL volume ${chk.volume} vs solid ${r.solid.volume().toFixed(2)} (diff ${diff.toFixed(2)} mm³)`);
    assert.ok(chk.ok, `${name}: body STL failed check: ${chk.issues.join('; ')}`);
    release(from);
  }
  for (const [name, p] of [
    ['F2a shallow bowl splayed rim 4 wall 2.4', { ...DEFAULTS, cols: 6, rows: 3, thumbs: 3, bowl: 9, dish: 3, splay: 4, tilt: 0, thumbDrop: 3, thumbTilt: 5, thumbRoll: 8, rim: 4, tent: 0, wall: 2.4 }],
    ['F2b DEFAULTS rim 0 tent 0 wall 2', { ...DEFAULTS, rim: 0, tent: 0, wall: 2 }],
    ['F2c DEFAULTS tent 0 thumb [-25,-55,0]', { ...DEFAULTS, tent: 0, thumb: [-25, -55, 0], thumbX: 0, thumbY: 0, thumbRot: 0 }],
    ['F3a lily58/rev1 hand rim 4 tent 14 wall 2.4', { ...DEFAULTS, preset: 'lily58/rev1', wired: 'hand', rim: 4, tent: 14, wall: 2.4 }],
    ['F3b hillside/46/0_1 pcb rim 4 tent 0 wall 2', { ...DEFAULTS, preset: 'hillside/46/0_1', wired: 'pcb', rim: 4, tent: 0, wall: 2 }],
    ['F3c glove80 bowl 15 dish 5 rim 4 gone [5,11,17,26]', { ...DEFAULTS, preset: 'zmk/glove80', bowl: 15, dish: 5, rim: 4, tent: 0, gone: [5, 11, 17, 26] }],
  ] as [string, Params][]) {
    const from = mark();
    const r = build(m, p, []), chk = checkFile(name, stl(r.body, false));
    assert.ok(chk.ok, `${name}: body STL failed check: ${chk.issues.join('; ')}`);
    release(from);
  }
  // F4: state.ts fromLink drops an out-of-range thumb to []; applyHand must zero thumbX/Y/Rot only when thumb survived
  const sanitize = (o: Record<string, unknown>): Params => {
    const p = { ...DEFAULTS, ...(o as Partial<Params>), thumb: [] as number[] };
    const t = o.thumb;
    if (!p.preset && Array.isArray(t) && t.length === 3 && t.every(Number.isFinite) && t[0] >= -110 && t[0] <= 30 && t[1] >= -110 && t[1] <= 20 && t[2] >= -40 && t[2] <= 110) p.thumb = [...t];
    return p;
  };
  const keptThumb = applyHand(DEFAULTS, { middle: 82 }, { at: [-30.14, -58.26], turn: 35.04 }, sanitize);
  assert.deepEqual(keptThumb.thumb, [-30.1, -58.3, 35]);
  assert.deepEqual([keptThumb.thumbX, keptThumb.thumbY, keptThumb.thumbRot], [0, 0, 0], 'F4: in-range thumb did not zero thumb sliders');
  const droppedThumb = applyHand(DEFAULTS, { middle: 82 }, { at: [-150, -58], turn: 35 }, sanitize);
  assert.deepEqual(droppedThumb.thumb, []);
  assert.deepEqual([droppedThumb.thumbX, droppedThumb.thumbY, droppedThumb.thumbRot], [DEFAULTS.thumbX, DEFAULTS.thumbY, DEFAULTS.thumbRot], 'F4: out-of-range thumb zeroed default thumb sliders');
  const noThumb = applyHand({ ...DEFAULTS, thumb: [-30, -58, 35], thumbX: 3, thumbY: -2, thumbRot: 5 }, { middle: 82 }, undefined, sanitize);
  assert.deepEqual([noThumb.thumbX, noThumb.thumbY, noThumb.thumbRot], [3, -2, 5], 'F4: finger-only measure disturbed thumb nudges');
  console.log('ok  F1 volume match, F2/F3 clean meshes, and F4 hand-measure thumb slider guard');
}
{ // mesh() float64 tolerance + volume-guarded rebuild + float32 cleanup: STL matches solid volume within 1 mm³ and passes check()
  // on builds that lost/gained volume or doubled edges at 06d66fb, plus all 9 key removals and bottom-plate micro-segment cases
  for (const [name, p] of [
    ['gboards/gergo hand rim 0 tent 0 wall 2', { ...DEFAULTS, preset: 'gboards/gergo', wired: 'hand', rim: 0, tent: 0, wall: 2 }],
    ['redox/rev1/base pcb rim 0 tent 0 wall 2.4', { ...DEFAULTS, preset: 'redox/rev1/base', wired: 'pcb', rim: 0, tent: 0, wall: 2.4 }],
    ['lily58/rev1 pcb rim 0 tent 0 wall 2.4', { ...DEFAULTS, preset: 'lily58/rev1', wired: 'pcb', rim: 0, tent: 0, wall: 2.4 }],
    ['lily58/rev1 pcb rim 4 tent 0 wall 2', { ...DEFAULTS, preset: 'lily58/rev1', wired: 'pcb', rim: 4, tent: 0, wall: 2 }],
    ['DEFAULTS gone [11,14]', { ...DEFAULTS, gone: [11, 14] }],
    ['DEFAULTS pinky 52 gone [11,14]', { ...DEFAULTS, pinky: 52, gone: [11, 14] }],
    ['DEFAULTS pinky 64 gone [11,14]', { ...DEFAULTS, pinky: 64, gone: [11, 14] }],
    ['DEFAULTS m95/r70/p55 gone [8]', { ...DEFAULTS, middle: 95, ring: 70, pinky: 55, gone: [8] }],
    ['DEFAULTS gone [18]', { ...DEFAULTS, gone: [18] }],
    ['DEFAULTS gone [18] rim 4', { ...DEFAULTS, gone: [18], rim: 4 }],
    ['DEFAULTS gone [0,18]', { ...DEFAULTS, gone: [0, 18] }],
    ['DEFAULTS gone [18,19]', { ...DEFAULTS, gone: [18, 19] }],
    ['DEFAULTS bowl 15 dish 5 gone [3,6,9,12,15]', { ...DEFAULTS, bowl: 15, dish: 5, gone: [3, 6, 9, 12, 15] }],
  ] as [string, Params][]) {
    const from = mark();
    const r = build(m, p, []), chk = checkFile(name, stl(r.body, false)), diff = Math.abs(chk.volume - r.solid.volume());
    assert.ok(diff < 1, `${name}: STL volume ${chk.volume} vs solid ${r.solid.volume().toFixed(2)} (diff ${diff.toFixed(2)} mm³)`);
    assert.ok(chk.ok, `${name}: body STL failed check: ${chk.issues.join('; ')}`);
    release(from);
  }
  for (const [name, p] of [
    ['kyria bottom plate micro-seg', { ...DEFAULTS, preset: 'splitkb/kyria/rev3', wired: 'hand', rim: 0, tent: 0, wall: 2.4 }],
    ['corner edit bottom plate micro-seg', { ...DEFAULTS, tent: 0, wall: 3.6, gap: 0.5, edits: [[0, -8, -18, 60] as [number, number, number, number]] }],
  ] as [string, Params][]) {
    const from = mark();
    const r = build(m, p, []), chk = checkFile(name, stl(r.bottom, false)), diff = Math.abs(chk.volume - r.base.volume());
    assert.ok(diff < 1, `${name}: base STL volume ${chk.volume} vs solid ${r.base.volume().toFixed(2)} (diff ${diff.toFixed(2)} mm³)`);
    assert.ok(chk.ok, `${name}: base STL failed check: ${chk.issues.join('; ')}`);
    release(from);
  }
  for (const [name, p] of [
    ['hinged', { ...DEFAULTS, hinge: 1 }],
    ['hinged6', { ...DEFAULTS, hinge: 1, screws: 6 }],
    ['hinged7', { ...DEFAULTS, hinge: 1, screws: 7 }],
    ['mx_flat', { ...DEFAULTS, sw: 'mx', tent: 0 }],
  ] as [string, Params][]) {
    const from = mark();
    const r = build(m, p, []), tris = r.body.idx.length / 3;
    for (const left of [false, true]) {
      const made = new TextDecoder().decode(toStep(r.body, left, name)).match(/ADVANCED_FACE/g)!.length;
      assert.ok(made < tris, `${name} (${left ? 'left' : 'right'}): STEP fell back to plain triangles (${made} faces for ${tris} triangles)`);
    }
    release(from);
  }
  { // u20 cause 1 (F1_hp): skin.project() 180-deg hairpin slit (<1e-5 mm) closed so body stays clean, matches solid on merged re-read, and exports STEP without throwing
    const from = mark(), trips0 = meshGuardTrips;
    const p: Params = { ...DEFAULTS, preset: '', wired: 'hand', sw: 'choc', screw: 'm2', index: 61, middle: 78, ring: 71, pinky: 38, cols: 5, rows: 2, thumbs: 1, pitch: 18.35, splay: 9.5, tent: 0, tilt: 0, bowl: 6, dish: 0, thumbX: -9, thumbY: -21, thumbRot: 20, thumbFan: 3, thumbDrop: 3.5, thumbTilt: 0, thumbRoll: 11, plate: 5.8, rim: 0, gap: 0.5, wall: 3.8, floor: 1.8, lip: 0, fit: 0.6, cradle: 1, screws: 5, insert: 0, grill: 3.8, clips: 3, rest: 0, restDrop: 8, hinge: 1, tentLo: 27, tentHi: 30, tentSteps: 2, gone: [3, 7, 1, 8] };
    const r = build(m, p, []), chk = checkFile('hairpin', stl(r.body, false));
    assert.ok(chk.ok, `roofW hairpin build failed check: ${chk.issues.join('; ')}`);
    assert.equal(meshGuardTrips, trips0, `roofW hairpin build tripped mesh guard`);
    const me = new m.Mesh({ numProp: 3, vertProperties: r.body.pos, triVerts: r.body.idx }); me.merge();
    const re = new m.Manifold(me), xor = Math.max(0, r.solid.subtract(re).volume()) + Math.max(0, re.subtract(r.solid).volume());
    assert.ok(xor < 1, `roofW hairpin build merged-read XOR ${xor.toFixed(2)} mm³`);
    toStep(r.body, false, 'hairpin');
    release(from);
  }
  { // u20 cause 2 (F4_warp): seat() bottoms overlap z = 0 into the floor so merged-read base matches r.base within 1 mm³
    const from = mark();
    const p: Params = { ...DEFAULTS, preset: '', wired: 'hand', sw: 'choc', screw: 'm3', index: 64, middle: 92, ring: 87, pinky: 36, cols: 6, rows: 4, thumbs: 3, pitch: 21.8, splay: 0, tent: 19, tilt: -13, bowl: 0, dish: 0, thumbX: 23.5, thumbY: -16.5, thumbRot: -30, thumbFan: 30, thumbDrop: 0, thumbTilt: 16, thumbRoll: -21, plate: 3.4, rim: 9, gap: 0.5, wall: 1.8, floor: 1.6, lip: 3, fit: 0.15, cradle: 1, screws: 3, insert: 1, grill: 2.6, clips: 4, rest: 0, restDrop: 2.5, hinge: 0, tentLo: 3, tentHi: 23, tentSteps: 2 };
    const pts: Part[] = [
      { id: 1, name: '938 OLED 128x32', port: -1, points: new Float32Array([-12,-7,0,-12,-7,4,-12,7,0,-12,7,4,12,-7,0,12,-7,4,12,7,0,12,7,4]), matrix: [1,0,0,0,0,1,0,0,0,0,1,0,-20.508545043193244,69.6,-7,1] },
      { id: 2, name: '258 LiPo', points: new Float32Array([-12,-16,0,-12,-16,5,-12,16,0,-12,16,5,12,-16,0,12,-16,5,12,16,0,12,16,5]), matrix: [1,0,0,0,0,1,0,0,0,0,1,0,15.491454956806756,73.6,-8,1] },
    ];
    const r = build(m, p, pts), chk = checkFile('seat_z0', stl(r.bottom, false));
    assert.ok(chk.ok, `seat z=0 base failed check: ${chk.issues.join('; ')}`);
    const me = new m.Mesh({ numProp: 3, vertProperties: r.bottom.pos, triVerts: r.bottom.idx }); me.merge();
    const re = new m.Manifold(me), xor = Math.max(0, r.base.subtract(re).volume()) + Math.max(0, re.subtract(r.base).volume());
    assert.ok(xor < 1, `seat z=0 base merged-read XOR ${xor.toFixed(2)} mm³`);
    release(from);
  }
  { // u20 req B: seed1919#155 and seed1919#140 build clean (check ok, no sliver warning, toStep ok)
    for (const [name, p] of [
      ['seed1919#155', { ...DEFAULTS, sw: 'choc', preset: 'zmk/glove80', tent: 7, tilt: -10, plate: 2, rim: 2, wall: 2, lip: 6, screws: 8 }],
      ['seed1919#140', { ...DEFAULTS, preset: 'ergodox_ez/base', tent: 7, plate: 6, rim: 6, wall: 4, floor: 4, lip: 0, screws: 4, hinge: 1 }],
    ] as [string, Params][]) {
      const from = mark();
      const r = build(m, p, []), chk = checkFile(name, stl(r.body, false));
      assert.ok(chk.ok, `${name}: body failed check: ${chk.issues.join('; ')}`);
      assert.ok(!r.warn.some(w => w.includes('sliver')), `${name}: must not warn user, got: ${r.warn.join('; ')}`);
      toStep(r.body, false, name);
      release(from);
    }
    // u20 req B (guard coverage): when mesh()'s volume guard trips, fall back silently to re-read + simplify (counted in meshGuardTrips, no user warning, no STEP throw, passes check())
    for (const [name, p] of [
      ['r110#50157', { ...DEFAULTS, sw: 'choc', screw: 'm2', preset: 'lets_split/rev2', tent: 21, tilt: 8, bowl: 0, dish: 2, plate: 2.9, rim: 0, wall: 2.17, floor: 2.4, lip: 4.59, fit: 0.05, screws: 1, clips: 1 }],
    ] as [string, Params][]) {
      const from = mark(), trips0 = meshGuardTrips;
      const r = build(m, p, []), chk = checkFile(name, stl(r.body, false));
      assert.ok(chk.ok, `${name}: body failed check: ${chk.issues.join('; ')}`);
      assert.ok(meshGuardTrips > trips0, `${name}: expected meshGuardTrips to increment`);
      assert.ok(!r.warn.some(w => w.includes('sliver')), `${name}: guard fallback must not warn user, got: ${r.warn.join('; ')}`);
      toStep(r.body, false, name);
      release(from);
    }
  }
  { // u20 req C: cleanF32 compacts unreferenced vertices after welding duplicate float32 positions
    for (const [name, p] of [
      ['DEFAULTS gone [18]', { ...DEFAULTS, gone: [18] }],
      ['hinged', { ...DEFAULTS, hinge: 1 }],
    ] as [string, Params][]) {
      const from = mark();
      const r = build(m, p, []), nVert = r.body.pos.length / 3, used = new Uint8Array(nVert);
      for (let i = 0; i < r.body.idx.length; i++) used[r.body.idx[i]] = 1;
      const unref = used.reduce((a, u) => a + (u ? 0 : 1), 0);
      assert.equal(unref, 0, `${name}: cleanF32 left ${unref} unreferenced vertices out of ${nVert}`);
      release(from);
    }
  }
  { // u20 platefix: removing columns keeps body and bottom plate one piece with matching x/y bbox (gapsW zero-area crumbs must not wipe deckW bridges)
    for (const [name, gone] of [
      ['gone [0..13]', [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]],
      ['outer col gone', [20, 21, 22, 23]],
      ['corner L gone', [15, 19, 20, 21, 22, 23]],
      ['inner+thumbs gone', [0, 1, 2, 3, 4, 5, 6, 7, 24, 25, 26]],
    ] as [string, number[]][]) {
      const from = mark();
      const p: Params = { ...DEFAULTS, preset: '', cols: 6, rows: 4, thumbs: 3, gone };
      const r = build(m, p, []), b = r.solid.boundingBox(), f = r.base.boundingBox();
      assert.equal(r.solid.decompose().length, 1, `${name}: body split into ${r.solid.decompose().length} pieces`);
      assert.equal(r.base.decompose().length, 1, `${name}: bottom plate split into ${r.base.decompose().length} pieces`);
      for (const a of [0, 1]) {
        const bw = b.max[a] - b.min[a], fw = f.max[a] - f.min[a];
        assert.ok(Math.abs(bw - fw) <= p.wall, `${name}: axis ${a} body ${bw.toFixed(1)} vs bottom ${fw.toFixed(1)} differs by more than wall ${p.wall}`);
      }
      release(from);
    }
  }
  { // u37: a flat preset with the page's default kit (KB2040 + TRS jack + 5 mm tactile switch whose grown body top lands on z = 0) leaves meshGuardTrips unchanged
    const from = mark(), trips0 = meshGuardTrips;
    const ring = (r: number, y: number) => Array.from({ length: 24 }, (_, i) => [r * Math.cos(i * Math.PI / 12), y, r * Math.sin(i * Math.PI / 12)]).flat();
    const kb: Part = { id: 101, name: '5302 KB2040', port: -2, points: new Float32Array([...cube(-8.89, 8.89, -17.09, 15.5, -2.385, 2.385), ...cube(-4.47, 4.47, 15.5, 17.09, -0.88, 2.385)]), matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -0.95, 70.7, -6.385, 1] };
    const jack: Part = { id: 102, name: '3692 TRS Jack', port: -2, mount: [6.3, 4], points: new Float32Array([...ring(4.6, -13.8), ...ring(4.6, 9.8), ...ring(3.15, 9.8), ...ring(3.15, 13.8)]), matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -14.5, 80.7, -8, 1] };
    const btn: Part = { id: 103, name: 'Tactile switch 6 × 6 mm, 5 mm tall', points: tact6(5), low: lowOf(tact6Legs), stem: 4.1, under: 0, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -2.2, 49.2, -4.5, 1] };
    const r = build(m, { ...BOARD, preset: 'lily58/rev1', tent: 0, tilt: 0, bowl: 0, dish: 0 }, [kb, jack, btn]);
    assert.deepEqual(r.warn, [], `lily58 default kit warned: ${r.warn.join('; ')}`);
    assert.equal(meshGuardTrips, trips0, `lily58 default kit tripped mesh guard (${meshGuardTrips - trips0} times)`);
    assert.ok(checkFile('lily58_default_kit', stl(r.body, false)).ok, 'lily58 default kit body failed check()');
    release(from);
  }
  { // u46: design #274 exports with 0 doubled edges; design #4 (hinge 1) keeps its 8.163 mm³ interior void
    const from = mark();
    const oled = new Float32Array(cube(-12, 12, -7, 7, 0, 4)), slide = new Float32Array(cube(-5.85, 5.85, -4, 4, -2, 2));
    const at = (x: number, y: number, z: number) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
    const r274 = build(m, { ...DEFAULTS, preset: '', sw: 'low', screw: 'm3', index: 81, middle: 69, ring: 54, pinky: 81, cols: 4, rows: 3, thumbs: 4, pitch: 21.3, splay: 7, tent: 2, tilt: 0, bowl: 11, dish: 0, thumbFan: 25, thumbDrop: 21, thumbTilt: 0, thumbRoll: 1, plate: 5.2, rim: 3, gap: 2.5, wall: 3.6, floor: 2, lip: 0, fit: 0.4, screws: 8, insert: 1, grill: 1.6, clips: 3, thumb: [-10.7, -25.6, 70] },
      [{ id: 1, name: 'OLED 128x32', port: -1, points: oled, matrix: at(-29.393310616935103, 55.825282216214106, -10.2) }, { id: 2, name: 'Slide switch', port: -8, points: slide, matrix: at(2.6066893830648965, 55.825282216214106, -10.2) }]);
    const chk274 = checkFile('u46_274', stl(r274.body, false));
    assert.ok(chk274.ok, `u46 #274 body failed check: ${chk274.issues.join('; ')}`);
    toStep(r274.body, false, 'u46_274');
    const r4 = build(m, { ...DEFAULTS, preset: 'boardsource/microdox/v2', sw: 'mx', screw: 'm2', tent: 7, tilt: -15, bowl: 6, dish: 0, thumbX: 0, thumbY: 0, thumbRot: 20, plate: 3.6, rim: 8.5, gap: 4.5, wall: 3, floor: 3.6, lip: 2.5, fit: 0.15, screws: 3, insert: 0, grill: 4.8, clips: 1, hinge: 1, tentLo: 27, tentHi: 32, tentSteps: 5 },
      [{ id: 1, name: 'OLED 128x32', port: -1, points: oled, matrix: at(19.5, 105.70992050745548, -8.6) }, { id: 2, name: 'Slide switch', port: -8, points: slide, matrix: at(51.5, 105.70992050745548, -8.6) }]);
    const chk4 = checkFile('u46_4_base', stl(r4.bottom, false));
    assert.ok(chk4.ok, `u46 #4 base failed check: ${chk4.issues.join('; ')}`);
    const me4 = new m.Mesh({ numProp: 3, vertProperties: r4.bottom.pos, triVerts: r4.bottom.idx }); me4.merge();
    const o4 = new m.Manifold(me4), xor4 = Math.max(0, r4.base.subtract(o4).volume()) + Math.max(0, o4.subtract(r4.base).volume());
    assert.ok(o4.decompose().some(p => p.volume() < -7 && p.volume() > -9), `u46 #4 base lost its ~8.16 mm³ void: pieces ${o4.decompose().map(p => p.volume().toFixed(2))}`);
    assert.ok(xor4 < 1, `u46 #4 base merged-read XOR ${xor4.toFixed(2)} mm³`);
    release(from);
  }
  console.log('ok  mesh export matches solid volume within 1 mm³ and passes check() across 6 off-volume builds, 9 key removals, bottom-plate micro-segments, STEP face merging, and u20 repairs');
}
{ // the fitted layout nearest a board (main.ts unlock): full columns only, the stagger read from each column's top key
  const near = (id: string) => nearest({ ...DEFAULTS, preset: id });
  assert.deepEqual(near('crkbd/rev1'), { cols: 6, rows: 3, thumbs: 3, index: 74, ring: 76, pinky: 68 });
  assert.equal(near('lily58/rev1').cols, 6, "Lily58: its stray inner key is not a column");
  assert.ok(Math.abs(near('redox/rev1/base').index! - DEFAULTS.middle) < 15, `Redox: a short inner column skews the index finger to ${near('redox/rev1/base').index}`);
  console.log('ok  a board unlocks to the fitted layout nearest it');
}
{ // measured thumb: the layout places the resting key at home + at turned to turn, sliders nudge on top, edits / gone do not move it, empty matches today
  const thumb = [-30, -58, 35], c5 = Math.cos(5 * Math.PI / 180), s5 = Math.sin(5 * Math.PI / 180);   // -58 clears the finger rows across all four cases (no push-down)
  for (const p of [DEFAULTS, { ...DEFAULTS, thumbs: 1, thumbFan: 20 }, { ...DEFAULTS, thumbs: 5, thumbFan: 20 }, { ...DEFAULTS, bowl: 15, dish: 5 }]) {
    const zero = { ...p, thumb, thumbX: 0, thumbY: 0, thumbRot: 0 }, ks = layout(m, zero), bt = ks.filter(k => k.thumb);
    const home = ks[Math.min(1, p.cols - 1) * p.rows + Math.min(1, p.rows - 1)], rest = bt[Math.floor((p.thumbs - 1) / 2)];
    assert.ok(Math.abs(rest.x - (home.x + thumb[0])) < 1e-6 && Math.abs(rest.y - (home.y + thumb[1])) < 1e-6, 'resting key not at home + at (or cluster pushed down)');
    assert.ok(Math.abs(rest.r - thumb[2]) < 1e-6, `resting key turned ${rest.r}, expected ${thumb[2]}`);
    const nt = layout(m, { ...zero, thumbX: 3, thumbY: -2, thumbRot: 5 }).filter(k => k.thumb);
    bt.forEach((k, i) => {
      const dx = k.x - rest.x, dy = k.y - rest.y;
      assert.ok(Math.abs(nt[i].x - (rest.x + 3 + dx * c5 - dy * s5)) < 1e-6 && Math.abs(nt[i].y - (rest.y - 2 + dx * s5 + dy * c5)) < 1e-6 && Math.abs(nt[i].r - (k.r + 5)) < 1e-6, 'sliders did not nudge and pivot the measured cluster about the resting key');
    });
    const pose = (ks: typeof bt) => ks.map(k => [k.x, k.y, k.r, k.m]);
    for (const mod of [{ edits: [[0, 6, -5, 15]] }, { gone: [0] }, { gone: [4] }])
      assert.deepEqual(pose(layout(m, { ...zero, ...mod }).filter(k => k.thumb)), pose(bt), 'edits / gone shifted the measured thumb cluster');
    const bare = { ...p }; delete (bare as Partial<Params>).thumb;
    assert.deepEqual(layout(m, { ...p, thumb: [] }), layout(m, bare), 'empty thumb changed the default layout');
  }
  { // Turn pivots about the resting key even at 20 deg with 5 thumbs
    const t5 = [-30, -75, 35], p5 = { ...DEFAULTS, thumbs: 5, thumb: t5, thumbX: 0, thumbY: 0, thumbRot: 20 };
    const ks5 = layout(m, p5), home5 = ks5[p5.rows + 1], rest5 = ks5.filter(k => k.thumb)[2];
    assert.ok(Math.abs(rest5.x - (home5.x + t5[0])) < 1e-6 && Math.abs(rest5.y - (home5.y + t5[1])) < 1e-6, 'thumbRot 20 / thumbs 5 moved the resting key');
    assert.ok(Math.abs(rest5.r - (t5[2] + 20)) < 1e-6, `thumbRot 20 / thumbs 5 turned ${rest5.r}, expected ${t5[2] + 20}`);
  }
  const from = mark(), r = build(m, { ...DEFAULTS, thumb, thumbX: 0, thumbY: 0, thumbRot: 0 }, []);
  assert.ok(r.solid.decompose().length === 1 && r.base.decompose().length === 1, 'measured thumb case came out in pieces');
  assert.deepEqual(r.warn.filter(w => !low.warn.includes(w)), [], `measured thumb warnings: ${r.warn}`);
  release(from);
  console.log('ok  measured thumb places the resting key, takes slider nudges, ignores edits / gone and builds clean');
}
assert.ok(Math.max(...xs(15)) > Math.max(...xs(0)) + 5, 'splay did not push the columns apart');

// a real STEP, read the way the page reads it, parked behind the top row and half way down the wall
const occt = await createRequire(import.meta.url)('occt-import-js')();
const step = occt.ReadStepFile(readFileSync(STEP), null);
assert.ok(step.success, 'the STEP did not load');
const raw = new Float32Array(step.meshes.flatMap((g: any) => g.attributes.position.array));
const span = [0, 1, 2].map(a => { const v = raw.filter((_, i) => i % 3 === a); return [Math.min(...v), Math.max(...v)]; });
const centred = raw.map((v, i) => v - (span[i % 3][0] + span[i % 3][1]) / 2);
const points = centred.map((_, i) => centred[i - i % 3 + [0, 2, 1][i % 3]]);                      // centred and laid flat (thin way up), as the page does
const top = Math.max(...low.keys.map(k => k.y)), deep = span[1][1] - span[1][0], long = span[2][1] - span[2][0];
const part: Part = { id: 1, name: 'part', points, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 40, top + 11 + long / 2, -DEFAULTS.plate - 1 - deep / 2, 1] };
const hull = m.Manifold.hull([...Array(points.length / 3)].map((_, i) => [points[i * 3], points[i * 3 + 1], points[i * 3 + 2]] as [number, number, number]));
const sz = hull.boundingBox();
console.log(`    ${STEP.split('/').pop()}: ${points.length / 3} points, ${sz.max.map((v, i) => (v - sz.min[i]).toFixed(1)).join(' x ')} mm`);
{ // a part standing over the plate's top with no opening asked for (a controller on its PCB's sockets) is covered, not cut a hole for
  const risen = { ...part, id: 5, matrix: part.matrix.map((v, i) => i === 14 ? deep / 2 - 2 : v) }, r = build(m, DEFAULTS, [risen]);
  const at = hull.transform(risen.matrix as never).transform(r.plate as never), b = at.boundingBox(), c = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2];
  assert.deepEqual(r.warn, [], 'risen part');
  assert.ok(at.intersect(r.solid).volume() < 1e-3, 'the cover is in the part');
  assert.ok(m.Manifold.cube([4, 4, 1.5], true).translate([c[0], c[1], b.max[2] + 1.2]).intersect(r.solid).volume() > 20, 'nothing over a part standing over the plate');
  console.log('ok  a part over the plate gets a cover, a wall over its top');
}
// a part hanging under a board's PCB (a controller under the keys) makes the case deeper: the PCB's outline stays keep-off for the wall
// screws at that depth too, as everything under it is room
for (const [id, b] of Object.entries(PCBS)) {
  const from = mark(), p = settle({ ...BOARD, preset: id, wired: 'pcb' }), k = b.keys[3];                     // hung as spot() hangs it under keys: 1 under the switches' pins
  const under = { ...part, id: 6, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, k[0], k[1], -p.plate - SWITCHES[p.sw].below - 1 - deep / 2, 1] }, r = build(m, p, [under]);
  assert.deepEqual(r.warn, [], `${PRESETS[id].name}, a part under its PCB`);
  assert.ok(hull.transform(under.matrix as never).transform(r.plate as never).intersect(r.solid).volume() < 1e-3, `${PRESETS[id].name}: the part under the PCB is in plastic`);
  release(from);
}
console.log(`ok  a part under the PCB: ${Object.keys(PCBS).length} boards, one piece each, every screw held`);
const withPart = check('with the STEP part', DEFAULTS, [part]);
assert.ok(withPart.size[1] > low.size[1] + 5, 'the case did not grow round the part');
const placed = hull.transform(part.matrix as never).transform(withPart.plate as never);
assert.ok(placed.intersect(withPart.solid).volume() < 1e-3, 'the case touches the part');
assert.ok(placed.boundingBox().min[2] > 0.99, 'the part is through the floor');
assert.ok(placed.intersect(withPart.base).volume() < 1e-3, 'the cradle touches the part');
assert.ok(withPart.base.volume() > low.base.volume() + 500, 'no cradle under the part');
for (let up = 1; up <= 60; up++) {                                // assembly: the case lifts straight off the bottom plate and the part
  const lifted = withPart.solid.translate([0, 0, up]);
  assert.ok(lifted.intersect(placed).volume() < 1e-3 && lifted.intersect(withPart.base).volume() < 1e-3, `the case jams ${up} mm up`);
}
console.log('ok  the case lifts 60 mm straight off the bottom and the part');
// openings: a mic's 2 mm sound hole and a 10 mm light, each proven open by a rod along the part's +z
const ring = new Float32Array([...Array(32)].flatMap((_, i) => [-2.5, 2.5].flatMap(z => [5 * Math.cos(i * Math.PI / 16), 5 * Math.sin(i * Math.PI / 16), z])));
const light: Part = { id: 2, name: 'light', points: ring, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, top + 20, -3.5, 1], port: 8, loose: true };
const holed = check('with a sound hole and a light', DEFAULTS, [{ ...part, hull: undefined, port: 2 }, light]);
{ // a deck stopped at the wall's face only touched it: at 7 screws an ear 15 mm off moved the numbers and the light's pod came off
  const from = mark();
  assert.deepEqual(build(m, { ...DEFAULTS, screws: 7 }, [{ ...part, hull: undefined, port: 2 }, light]).warn, [], 'with a light at 7 screws');
  release(from);
}
{ // a filament's slot (3.6 wide channel) takes every grill: the holes shrink to fit it, and each grill cuts less than the open slot
  const fil = new Float32Array([-1, 1].flatMap(a => [-1, 1].flatMap(b => [-1, 1].flatMap(d => [a * 20, b * 1.8, d * 1.5])))), at = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, top + 20, -2.5, 1];
  const vol = (port: number) => build(m, DEFAULTS, [{ id: 7, name: 'filament', points: fil, matrix: at, port, loose: true }]).solid.volume();
  const open = vol(-1), shut = vol(0);
  for (const g of [-4, -5, -6]) { const v = vol(g); assert.ok(v < shut - 0.5 && v > open + 0.5, `grill ${g} over a filament: ${v.toFixed(1)} (open ${open.toFixed(1)}, none ${shut.toFixed(1)})`); }
  console.log('ok  a filament takes a slot, any of three grills, or no opening'); }
{ // a light dropped under a key: the key plate is not cut, and the page says why
  const k = low.keys[1], under = build(m, DEFAULTS, [{ ...light, id: 9, hull: undefined, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, k.x + 4, k.y, -DEFAULTS.plate - 6, 1] }]);
  assert.ok(under.warn.some(w => w.includes('not cut')) && Math.abs(under.solid.volume() - low.solid.volume()) < 0.02 * low.solid.volume(), 'a light under a key cut the key plate');
  console.log('ok  a light under a key leaves the key plate whole and says so'); }
{ // a tactile button standing up through the key plate gets a vertical post on the bottom plate up to its real underside (between its legs),
  // even when tented and tilted; another part under it leaves the post out instead of cutting into it
  const btn: Part = { id: 10, name: 'tactile', points: tact6(5), low: lowOf(tact6Legs), stem: 4.1, under: 0, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, top + 20, -4.5, 1] };
  const p = { ...DEFAULTS, tent: 14, tilt: 5 }, r = build(m, p, [btn]);
  assert.deepEqual(r.warn, [], 'keyboard with a tactile button');
  assert.equal(r.base.decompose().length, 1, 'bottom plate with a button post came out in pieces');
  const P = r.plate, M = btn.matrix, w = [0, 1, 2].map(a => P[a] * M[12] + P[4 + a] * M[13] + P[8 + a] * M[14] + P[12 + a]);
  const probe = m.Manifold.cube([1, 1, 1.5], true).translate([w[0], w[1], w[2] - 1.2]);
  assert.ok(probe.intersect(r.base).volume() > 1.4, `no post under the tactile button's underside (${probe.intersect(r.base).volume().toFixed(2)} mm³)`);
  const bodyBox = m.Manifold.cube([5, 5, 3.6], true).translate([0, 0, 1.8]).transform(M as never).transform(P as never);
  assert.ok(bodyBox.intersect(r.base).volume() < 1e-3, 'the button post enters the button body');
  for (let up = 1; up <= 60; up += 3) assert.ok(r.solid.translate([0, 0, up]).intersect(r.base).volume() < 1e-3, `with a button post the case jams ${up} mm up`);
  const blocker: Part = { id: 11, name: 'blocker', points: new Float32Array(cube(-6, 6, -6, 6, 0, 2)), matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, top + 20, -14, 1], loose: true };
  const blocked = build(m, p, [{ ...btn, hull: undefined }, blocker]);
  const P2 = blocked.plate, w2 = [0, 1, 2].map(a => P2[a] * M[12] + P2[4 + a] * M[13] + P2[8 + a] * M[14] + P2[12 + a]);
  assert.ok(m.Manifold.cube([1, 1, 1.5], true).translate([w2[0], w2[1], w2[2] - 1.2]).intersect(blocked.base).volume() < 1e-3, 'a blocked button post was not left out');
  assert.ok(hullOf(m, blocker).transform(blocker.matrix as never).transform(P2 as never).intersect(blocked.base).volume() < 1e-3, 'the bottom plate enters the part under the button');
  assert.ok(blocked.warn.some(w => /no room for a post/.test(w)), 'a button left without a post is not said');
  // B1: the post on a steep tent (35 / 40) never crosses the 6 x 3.5 switch's legs (gets a post where room allows, else warns); 3-leg and 4-leg switches get a post
  const sw6x35Pts = new Float32Array([...cube(-3, 3, -1.75, 1.75, 0, 3.6), ...cube(-1.5, 1.5, -0.75, 0.75, 3.6, 5), ...[-1, 1].flatMap(x => cube(x * 3, x * 3.5, -0.35, 0.35, -3.5, 0))]);
  const sw35Low = lowOf([-1, 1].map(x => [x * 3, x * 3.5, -0.35, 0.35, -3.5, 0]));
  const legSolid = m.Manifold.union([-1, 1].map(x => m.Manifold.hull(Array.from({ length: 8 }, (_, k) => [k & 1 ? x * 3.5 : x * 3, k & 2 ? 0.35 : -0.35, k & 4 ? 0 : -3.5] as [number, number, number]))));
  // (a leg leaning across the column takes a slot out of the post: 1.1 of the 1.5 mm3 probe is a post with its slot)
  for (const tent of [35, 40]) {
    const Mhi = [...M], tHi = build(m, { ...DEFAULTS, tent, tilt: 0 }, [{ id: 12, name: 'tact6x35', points: sw6x35Pts, low: sw35Low, stem: 3.6, under: 0, matrix: Mhi }]);
    assert.ok(tHi.base.intersect(legSolid.transform(Mhi as never).transform(tHi.plate as never)).volume() < 1e-3, `tent ${tent}: post runs through 6 x 3.5 switch legs`);
    const pHi = m.Manifold.cube([1, 1, 1.5], true).translate([0, 0, -1.2]).transform(Mhi as never).transform(tHi.plate as never).intersect(tHi.base).volume();
    assert.ok(pHi > 1.1 || tHi.warn.some(w => /no room for a post/.test(w)), `tent ${tent}: neither post nor warning`);
    const Mlo = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 80, top + 20, -4.5, 1];
    const tLo = build(m, { ...DEFAULTS, tent, tilt: 0 }, [{ id: 12, name: 'tact6x35', points: sw6x35Pts, low: sw35Low, stem: 3.6, under: 0, matrix: Mlo }]);
    assert.ok(tLo.base.intersect(legSolid.transform(Mlo as never).transform(tLo.plate as never)).volume() < 1e-3, `tent ${tent} low side: post runs through legs`);
    assert.ok(m.Manifold.cube([1, 1, 1.5], true).translate([0, 0, -1.2]).transform(Mlo as never).transform(tLo.plate as never).intersect(tLo.base).volume() > 1.1 && !tLo.warn.length, `tent ${tent} low side: 6 x 3.5 switch did not get a clean post (${tLo.warn})`);
  }
  const leg3: Part = { id: 15, name: '3leg', points: new Float32Array([...cube(-1.5, 1.5, -1.5, 1.5, 0, 3.6), ...cube(-0.8, 0.8, -0.8, 0.8, 3.6, 5),
    ...cube(-1.5, -1.1, -0.5, 0.5, -3, 0), ...cube(-0.5, 0.5, 1.1, 1.5, -3, 0), ...cube(1.1, 1.5, -0.5, 0.5, -3, 0)]), low: lowOf([[-1.5, -1.1, -0.5, 0.5, -3, 0], [-0.5, 0.5, 1.1, 1.5, -3, 0], [1.1, 1.5, -0.5, 0.5, -3, 0]]), stem: 3.6, under: 0, matrix: [...M] };
  const leg4: Part = { id: 16, name: '4leg', points: new Float32Array([...cube(-1.5, 1.5, -1.5, 1.5, 0, 3.6), ...cube(-0.8, 0.8, -0.8, 0.8, 3.6, 5),
    ...cube(-1.5, -1.1, -0.5, 0.5, -3, 0), ...cube(1.1, 1.5, -0.5, 0.5, -3, 0), ...cube(-0.5, 0.5, -1.5, -1.1, -3, 0), ...cube(-0.5, 0.5, 1.1, 1.5, -3, 0)]), low: lowOf([[-1.5, -1.1, -0.5, 0.5, -3, 0], [1.1, 1.5, -0.5, 0.5, -3, 0], [-0.5, 0.5, -1.5, -1.1, -3, 0], [-0.5, 0.5, 1.1, 1.5, -3, 0]]), stem: 3.6, under: 0, matrix: [...M] };
  for (const swLeg of [leg3, leg4]) {
    const rl = build(m, { ...DEFAULTS, tent: 0, tilt: 0 }, [swLeg]);
    const pv = m.Manifold.cube([0.8, 0.8, 1.5], true).translate([0, 0, -1.2]).transform(M as never).transform(rl.plate as never).intersect(rl.base).volume();
    assert.ok(pv > 0.9 && !rl.warn.length, `${swLeg.name} did not get a post (vol ${pv.toFixed(2)}, warn ${rl.warn})`);
  }
  // B2: every missing-post path warns — low underside, narrow button (r <= 0.2), tent 65 (T[10] < 0.5), and 0.45 mm hover over body
  const lowBtn: Part = { id: 13, name: 'low tact', points: new Float32Array([...cube(-3, 3, -3, 3, 0, 3.6), ...cube(-1.75, 1.75, -1.75, 1.75, 3.6, 5)]), stem: 3.6, under: 0, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, top + 20, -10, 1] };
  assert.ok(build(m, { ...DEFAULTS, tent: 0, tilt: 0 }, [lowBtn]).warn.some(w => /no room for a post/.test(w)), 'B2: low underside got no post and no warning');
  const narrowBtn: Part = { id: 17, name: 'narrow tact', points: new Float32Array([...cube(-0.6, 0.6, -0.6, 0.6, 0, 3.6), ...cube(-0.4, 0.4, -0.4, 0.4, 3.6, 5)]), stem: 3.6, under: 0, matrix: [...M] };
  assert.ok(build(m, { ...DEFAULTS, tent: 0, tilt: 0 }, [narrowBtn]).warn.some(w => /no room for a post/.test(w)), 'B2: narrow button silently dropped post');
  assert.ok(build(m, { ...DEFAULTS, tent: 65, tilt: 0 }, [{ ...btn, hull: undefined }]).warn.some(w => /no room for a post/.test(w)), 'B2: tent 65 button silently dropped post');
  const hoverBtn: Part = { id: 18, name: 'hover tact', points: new Float32Array([...cube(-3, 3, -3, 3, 0, 3.6), ...cube(-1.75, 1.75, -1.75, 1.75, 3.6, 5)]), stem: 3.6, under: 0, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, top + 20, 0.45, 1] };
  assert.ok(build(m, { ...DEFAULTS, tent: 0, tilt: 0 }, [hoverBtn]).warn.some(w => /no room for a post/.test(w)), 'B2: 0.45 mm hover over body silently dropped post');
  // B3: a needle left at the top (tent 30) and a notch mid-way up a 20 mm post
  const needle: Part = { id: 14, name: 'neigh', points: new Float32Array(cube(-8, 0.8, -5, 5, -3.5, -0.5)), matrix: [...M], loose: true };
  assert.ok(build(m, { ...DEFAULTS, tent: 30 }, [{ ...btn, hull: undefined }, needle]).warn.some(w => /no room for a post/.test(w)), 'B3: needle-thin clipped post did not warn');
  const spacer: Part = { id: 19, name: 'spacer', points: new Float32Array(cube(-5, 5, -5, 5, -20, -2)), matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 40, top + 20, -4.5, 1], loose: true };
  const midBlk: Part = { id: 20, name: 'midBlk', points: new Float32Array(cube(-10, 0.95, -5, 5, -11, -9.8)), matrix: [...M], loose: true };
  assert.ok(build(m, { ...DEFAULTS, tent: 0, tilt: 0 }, [{ ...btn, hull: undefined }, spacer, midBlk]).warn.some(w => /no room for a post/.test(w)), 'B3: 20 mm post narrowed mid-shaft did not warn');
  // third review: the post is one section all the way up, so these need no slicing. A post with nothing in its way is there wherever the
  // button stands (cut slant at its foot it was once measured there and refused); near the low wall of a steep tent it keeps out of the
  // legs, a 4-leg switch's and a pair set close; a blade 0.1 mm thick across it, or a block just under the body, leaves it out and says so
  const legBoxes = (l: number[][]) => m.Manifold.union(l.map(([x0, x1, y0, y1, z0, z1]) => m.Manifold.cube([x1 - x0, y1 - y0, z1 - z0]).translate([x0, y0, z0])));
  const tactLegs = [-3.59, 3].flatMap(x => [-2.6, 1.9].map(y => [x, x + 0.59, y, y + 0.7, -3.5, 0])), minX = Math.min(...low.keys.map(k => k.x));
  const closeLegs = [[-3.6, -3.11, -0.35, 0.35, -1.5, 0], [3.11, 3.6, -0.35, 0.35, -1.5, 0]];
  const close = new Float32Array([...cube(-3, 3, -3, 3, 0, 3.6), ...cube(-1.75, 1.75, -1.75, 1.75, 3.6, 5), ...closeLegs.flatMap(l => cube(l[0], l[1], l[2], l[3], l[4], l[5]))]);
  for (const [what, tent, x, y, points, legs] of [['foot cut slant', 35, 77, top + 20, tact6(5), tactLegs], ['foot cut slant', 40, 82.5, top + 20, tact6(5), tactLegs],
    ['by the low wall', 35, minX - 8, top + 12, tact6(5), tactLegs], ['legs set close, by the low wall', 40, minX - 8, top + 12, close, closeLegs]] as [string, number, number, number, Float32Array, number[][]][]) {
    const Mq = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, -4.5, 1], rr = build(m, { ...DEFAULTS, tent, tilt: 0 }, [{ id: 21, name: 'tact', points, low: lowOf(legs), stem: points === close ? 3.6 : 4.1, under: 0, matrix: Mq }]);
    assert.deepEqual(rr.warn, [], `tent ${tent}, ${what}: a button with room under it`);
    assert.ok(m.Manifold.cube([1, 1, 1.5], true).translate([0, 0, -1.2]).transform(Mq as never).transform(rr.plate as never).intersect(rr.base).volume() > 1.4, `tent ${tent}, ${what}: no post under the button`);
    assert.ok(rr.base.intersect(legBoxes(legs).transform(Mq as never).transform(rr.plate as never)).volume() < 1e-3, `tent ${tent}, ${what}: the post runs through the legs`);
  }
  const blade: Part = { id: 22, name: 'blade', points: new Float32Array(cube(-10, 1.05, -5, 5, -3.7, -3.6)), matrix: [...M], loose: true };
  assert.ok(build(m, { ...DEFAULTS, tent: 0, tilt: 0 }, [{ ...btn, hull: undefined }, blade]).warn.some(w => /no room for a post/.test(w)), 'a post cut nearly through by a thin blade is not said');
  const M80 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 80, top + 20, -4.5, 1], under35: Part = { id: 23, name: 'under', points: new Float32Array(cube(-10, 1.05, -5, 5, -0.8, -0.45)), matrix: M80, loose: true };
  assert.ok(build(m, { ...DEFAULTS, tent: 35, tilt: 0 }, [{ ...btn, hull: undefined, matrix: M80 }, under35]).warn.some(w => /no room for a post/.test(w)), 'a post cut to a needle just under the body is not said');
  // fourth review: the legs are the button's own faces, so flat tabs 1.6 and 2 mm wide and legs that splay outward are kept out of as they
  // are (known by their corner points alone, a wide tab was left hollow and a splayed leg stood straight); and a button just behind the
  // wall's notch, 87 % of its column clear, has its post, which may stand in the plate's lip
  const flatBody = [...cube(-3, 3, -3, 3, 0, 3.6), ...cube(-1.75, 1.75, -1.75, 1.75, 3.6, 5)], M20a = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, top + 20, -4.5, 1];
  // (fifth review: and legs that cross the underside on the slant, out or in, are cut where they cross it, not pushed straight down to it)
  const slant = (hi: number, lo: number, zHi: number) => [-1, 1].map(x => Array.from({ length: 8 }, (_, k) => [x * ((k & 4 ? hi : lo) + (k & 1 ? 0.4 : 0)), k & 2 ? 0.35 : -0.35, k & 4 ? zHi : -3.5]));
  const hulled = (c: number[][][]) => m.Manifold.union(c.map(h => m.Manifold.hull(h as [number, number, number][]))).trimByPlane([0, 0, -1], 0);
  const M20r = [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 0, top + 20, -4.5, 1];
  for (const [what, tris, solid] of [...[0.8, 1].map(h => [[-3.2, -2.8, -h, h, -3.5, 0], [2.8, 3.2, -h, h, -3.5, 0]]).map(l => [`tabs ${2 * l[0][3]} mm wide`, lowOf(l), legBoxes(l)]),
    ...([['legs splayed outward', slant(1, 3, 0)], ['legs splayed outward across the underside', slant(1, 3, 1.5)], ['legs splayed inward across the underside', slant(3, 1, 1.5)]] as [string, number[][][]][]).map(([n, c]) => [n, lowFaces(c.flatMap(hexTris), undefined, 0), hulled(c)])] as [string, Float32Array, typeof r.base][])
    for (const tent of [0, 14, 25, 35, 40, 50]) for (const M20 of [M20a, M20r]) {
      const from = mark();                                                         // 60 builds: each one's solids are freed, or the heap runs out further on
      const rr = build(m, { ...DEFAULTS, tent, tilt: 0 }, [{ id: 24, name: 'tabbed', points: new Float32Array(flatBody), low: tris, stem: 3.6, under: 0, matrix: M20 }]);
      const hit = rr.base.intersect(solid.transform(M20 as never).transform(rr.plate as never)).volume();
      assert.ok(hit < 1e-3, `tent ${tent}, ${what}: the post is ${hit.toFixed(3)} mm3 into them`);
      const P = rr.plate, at = [0, 1, 2].map(a => P[a] * M20[12] + P[4 + a] * M20[13] + P[8 + a] * M20[14] + P[12 + a]);   // straight down from the underside's middle: the post is upright, the button is not
      const post = m.Manifold.cylinder(1, 1.6, 1.6, 48).translate([at[0], at[1], at[2] - 3]).intersect(rr.base).volume();   // a mm of the column, 2 to 3 under the underside: 0.6 of it is a post
      assert.ok(post > 4.4 || rr.warn.some(w => /no room for a post/.test(w)), `tent ${tent}, ${what}: neither post nor warning (${post.toFixed(2)} mm3 of 8.04)`);
      release(from);
    }
  const notch = build(m, { ...DEFAULTS, tent: 14, tilt: 0 }, [{ ...btn, hull: undefined, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -13, top + 15, -4.5, 1] }]);
  assert.deepEqual(notch.warn, [], 'a button just behind the wall, most of its column clear');
  for (let up = 1; up <= 60; up += 3) assert.ok(notch.solid.translate([0, 0, up]).intersect(notch.base).volume() < 1e-3, `with a post beside the wall the case jams ${up} mm up`);
  console.log('ok  a tactile button in keyboard mode gets a post to its underside, or none when blocked/leg-cut/low/needle-clipped, and says so'); }
for (const q of [part, light]) {
  const rod = m.Manifold.cylinder(50, 0.6, 0.6, 12).transform(q.matrix as never).transform(holed.plate as never);
  assert.ok(rod.intersect(holed.solid).volume() < 1e-3, `the opening over the ${q.name} is blocked`);
  if (q === part) assert.ok(rod.intersect(withPart.solid).volume() > 1, 'the rod test proves nothing');   // the same rod hits the roof when the hole is off
}
// an open end: a rod out of the part's long end (+y here) meets no case, lip or cradle; with the opening off it hits the wall
const ended = check("with the part's end open", DEFAULTS, [{ ...part, hull: undefined, port: -2 }]);
const out = m.Manifold.cylinder(40, 0.6, 0.6, 12).rotate([-90, 0, 0]).transform(part.matrix as never).transform(ended.plate as never);
assert.ok(out.intersect(ended.solid).volume() < 1e-3 && out.intersect(ended.base).volume() < 1e-3, 'the open end is blocked');
assert.ok(out.intersect(withPart.solid).volume() > 1, 'the end rod proves nothing');
const socket = hull.transform(part.matrix as never).transform(ended.plate as never);
assert.ok(ended.solid.boundingBox().max[1] - socket.boundingBox().max[1] < 1, 'the open end is not level with the outside of the wall');
assert.ok(withPart.solid.boundingBox().max[1] - placed.boundingBox().max[1] > 2, 'the flush check proves nothing');     // closed, the wall stands behind it
for (let up = 1; up <= 60; up += 1) { const lifted = ended.solid.translate([0, 0, up]); assert.ok(lifted.intersect(socket).volume() < 1e-3 && lifted.intersect(ended.base).volume() < 1e-3, `with a flush socket the case jams ${up} mm up`); }
// a panel-mount part: a jack-shaped stand-in (8 mm body 16 long, 6 mm thread 4 long, along +y). The thread comes out past the wall, its
// hole is open, the wall right beside the thread is plastic (a nut has something to clamp; with the plain open end that spot is air),
// and the case still lifts straight off
{ const ring = (r: number, y: number) => Array.from({ length: 24 }, (_, i) => [r * Math.cos(i * Math.PI / 12), y, r * Math.sin(i * Math.PI / 12)]).flat();
  const jack: Part = { ...part, hull: undefined, points: new Float32Array([...ring(4, -10), ...ring(4, 6), ...ring(3, 6), ...ring(3, 10)]), port: -2 };
  const nut = check('with a panel-mount part', DEFAULTS, [{ ...jack, mount: [6, 4] }]), plain = build(m, DEFAULTS, [{ ...jack }]);
  const at = (y: number) => { const v = [0, y, 0], M = part.matrix, P = nut.plate, w = [0, 1, 2].map(r => M[r] * v[0] + M[4 + r] * v[1] + M[8 + r] * v[2] + M[12 + r]); return [0, 1, 2].map(r => P[r] * w[0] + P[4 + r] * w[1] + P[8 + r] * w[2] + P[12 + r]); };
  const tip = at(10), wall = nut.solid.boundingBox().max[1];
  assert.ok(tip[1] - wall > 2 && tip[1] - wall < 3, `the thread stands ${(tip[1] - wall).toFixed(1)} mm past the wall, not about 2.4`);
  const axis = m.Manifold.cylinder(30, 0.6, 0.6, 12).rotate([-90, 0, 0]).translate([0, -5, 0]).transform(part.matrix as never).transform(nut.plate as never), whole = nut.solid.add(nut.base);
  assert.ok(axis.intersect(whole).volume() < 1e-3, 'the thread hole is blocked');
  const beside = (wallY: number) => m.Manifold.cube([0.8, 0.6, 0.8], true).translate([tip[0] + 3.9, wallY - 0.5, tip[2]]);   // 3.9 off the axis: outside the 6.3 hole, inside where an 8 mm body's hole would be
  assert.ok(beside(wall).intersect(whole).volume() > 0.3, 'no wall beside the thread for the nut');
  assert.ok(beside(plain.solid.boundingBox().max[1]).intersect(plain.solid.add(plain.base)).volume() < 0.05, 'the nut probe proves nothing');
  for (let up = 1; up <= 60; up += 3) assert.ok(nut.solid.translate([0, 0, up]).intersect(nut.base).volume() < 1e-3, `with a panel-mount part the case jams ${up} mm up`); }
const sb = socket.boundingBox(), under = m.Manifold.cube([4, 1.5, 2]).translate([(sb.min[0] + sb.max[0]) / 2 - 2, sb.max[1] - 2.2, 3]);       // in the wall's thickness, under the socket, above the lip
assert.ok(sb.min[2] > 6 && under.intersect(ended.base).volume() > 11 && under.intersect(ended.solid).volume() < 1e-3, 'the wall under the socket is not on the bottom plate');
// grills: bars left in the window, so each removes plastic but less than the open window; flipped face down it opens the bottom plate instead
const vol = (port: number, matrix = part.matrix) => { const r = check(`with opening ${port}`, DEFAULTS, [{ ...part, hull: undefined, port, matrix }]); return [r.solid.volume(), r.base.volume()]; };
const shut = withPart.solid.volume(), wide = vol(-1)[0];
for (const g of [-4, -5, -6]) { const v = vol(g)[0]; assert.ok(v < shut - 50 && v > wide + 50, `grill ${g} is not a grill: ${shut.toFixed(0)} / ${v.toFixed(0)} / ${wide.toFixed(0)}`); }
const face = part.matrix.map((v, i) => i === 5 || i === 10 ? -v : v);
assert.ok(vol(-6, face)[1] < withPart.base.volume() - 50, 'a grill aimed down did not open the bottom plate');
const sided = check("with the part's side open", DEFAULTS, [{ ...part, hull: undefined, port: -7 }]);      // +x here: the short way
const across = m.Manifold.cylinder(40, 0.6, 0.6, 12).rotate([0, 90, 0]).transform(part.matrix as never).transform(sided.plate as never);
assert.ok(across.intersect(sided.solid).volume() < 1e-3 && across.intersect(withPart.solid).volume() > 1, 'the open side is blocked, or its rod proves nothing');
const lit = m.Manifold.cube(1, true).transform(light.matrix as never).transform(holed.plate as never).boundingBox().min;
assert.ok(m.Manifold.cube([4, 4, lit[2] - 3]).translate([lit[0] - 2, lit[1] - 2, 2.5]).intersect(holed.base).volume() < 1e-3, 'the light got a cradle');
const stabbed = (id: string) => PRESETS[id].keys.filter(k => k[2] >= 2 && !k[4]).length;     // keys that take stabilizers: such a board is built on MX, the only switch they are cut for
const picked = (id: string) => ({ ...BOARD, preset: id, sw: stabbed(id) ? 'mx' as const : DEFAULTS.sw });
for (const id of Object.keys(PRESETS)) for (const bowl of [0, 12]) {
  const from = mark(), r = build(m, { ...picked(id), bowl, dish: bowl / 3 }, []);
  assert.deepEqual(r.warn, [], PRESETS[id].name);                // bowled too: its columns step apart and its thumbs down until no cap meets another (geom.ts laid)
  assert.equal(r.screws.length, DEFAULTS.screws, `${PRESETS[id].name}: screws`);
  // the case as a slicer or CAD reads it is one solid: no boss held to the wall by a pinch, no paper sheet (Redox, Minidox did)
  assert.equal(new m.Manifold(new m.Mesh({ numProp: 3, vertProperties: r.body.pos, triVerts: r.body.idx })).decompose().length, 1, `${PRESETS[id].name}${bowl ? ', bowled' : ''}: the case mesh reads as more than one solid`);
  assert.equal(r.keys.length, PRESETS[id].keys.length);
  assert.ok(r.solid.volume() > 1000, `${PRESETS[id].name}: nothing was built`);
  release(from);
}
for (const id of Object.keys(PRESETS)) {                           // lying flat, a cut through the plate shows the outline and one hole per key: no slits, no pinholes
  const from = mark(), r = build(m, { ...picked(id), tent: 0, tilt: 0 }, []), cut = r.solid.slice(r.plate[14] - DEFAULTS.plate / 2).toPolygons().filter(ring => Math.abs(ring.reduce((s, a, i) => s + a[0] * ring[(i + 1) % ring.length][1] - ring[(i + 1) % ring.length][0] * a[1], 0)) > 0.02);   // under 0.01 mm2 is dust, not a hole
  assert.deepEqual(r.warn, [], PRESETS[id].name + ' flat on the desk');
  { const xs = r.screws.map(c => c[0]), ys = r.screws.map(c => c[1]), span = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)); assert.ok(r.screws.length === DEFAULTS.screws && span > 0.6 * Math.hypot(r.size[0], r.size[1]), `${PRESETS[id].name}: flat, its ${r.screws.length} screws span ${span.toFixed(0)} mm of a ${Math.hypot(r.size[0], r.size[1]).toFixed(0)} mm case`); }
  assert.ok(cut.length <= r.keys.length + 1 + 2 * stabbed(id), `${PRESETS[id].name}: ${cut.length - 1 - r.keys.length - 2 * stabbed(id)} stray holes through the plate`);   // fewer is two keys whose pockets run together
  if (cut.length < r.keys.length + 1 + 2 * stabbed(id)) console.log(`    ${PRESETS[id].name}: ${r.keys.length + 1 + 2 * stabbed(id) - cut.length} switch pockets run into a neighbour`);
  release(from);
}
{ // a 60%'s five long keys each get two stabilizer holes through the plate's top, MX only
  const holes = (sw: 'mx' | 'low') => { const r = build(m, { ...BOARD, preset: 'dz60', sw, tent: 0, tilt: 0 }, []); return [r.solid.slice(r.plate[14] - 0.5).toPolygons().length, r.warn.length]; };
  assert.deepEqual(holes('mx'), [61 + 1 + 10, 0]); assert.deepEqual(holes('low'), [61 + 1, 1]);
}
console.log(`ok  ${Object.keys(PRESETS).length} presets build clean, flat and as a 12 / 4 bowl; a 60% gets its stabilizer holes`);
for (const id of ['kinesis/kint41', 'zmk/glove80']) assert.deepEqual(build(m, { ...BOARD, preset: id, tent: 0, tilt: 0, bowl: 15, dish: 5 }, []).warn, [], PRESETS[id].name + ' as the page opens it: wells, no tent');
// wiring: every key gets its own [row, col], and the QMK file carries both halves on separate rows
for (const p of [DEFAULTS, ...Object.keys(PRESETS).map(preset => ({ ...BOARD, preset }))]) {
  const keys = layout(m, p), at = matrix(keys), info = qmkInfo(keys, p.pitch).layouts.LAYOUT.layout;
  assert.equal(new Set(at.map(a => a.join())).size, keys.length, `${p.preset || 'fitted'}: two keys share a matrix place`);
  assert.equal(new Set(info.map(k => k.matrix.join())).size, 2 * keys.length, `${p.preset || 'fitted'}: the halves share matrix places`);
  assert.ok(info.every(k => k.x >= 0 && k.y >= 0), `${p.preset || 'fitted'}: a key is off the QMK sheet`);
}
assert.deepEqual(matrix(layout(m, DEFAULTS)).slice(0, 4), [[2, 0], [1, 0], [0, 0], [2, 1]]);       // the fitted layout: column by column, bottom key first, so rows count down from the top
const wired = qmkInfo(layout(m, DEFAULTS), DEFAULTS.pitch, true) as any, pins = [...wired.matrix_pins.cols, ...wired.matrix_pins.rows];
assert.ok(wired.development_board === 'kb2040' && pins.length === 10 && new Set(pins).size === 10 && pins.every((p: string) => /^GP\d+$/.test(p) && p !== 'GP0' && p !== wired.split.serial.pin), 'KB2040 pins');
const rc = zmkTransform(layout(m, DEFAULTS)).match(/RC\(\d+,\d+\)/g)!;
assert.ok(rc.length === 42 && new Set(rc).size === 42 && rc[0] === 'RC(0,0)' && rc[11] === 'RC(0,11)' && rc.at(-1) === 'RC(3,8)', `ZMK transform: ${rc.length} places, first ${rc[0]}`);
const shield = Object.fromEntries(zmkShield(layout(m, DEFAULTS), [['N', 'H', 'Y'], ['B', 'G', 'T']]).map(f => [f.name.split('/').pop()!, f.text]));
const header = (s: string) => [...s.matchAll(/&feather_header (\d+)/g)].map(x => +x[1]);
assert.deepEqual(header(shield['shellsmith_left.overlay']), header(shield['shellsmith_right.overlay']).reverse(), 'the left half is not wired as the mirror of the right');
assert.equal(new Set([...header(shield['shellsmith_right.overlay']), ...header(shield['shellsmith.dtsi'])]).size, 10, 'ZMK: a pin is used twice');
const binds = shield['shellsmith.keymap'].split('bindings = <')[1].split('>;')[0].match(/&\w+( [A-Z0-9]+)?/g)!;
assert.ok(binds.length === 42 && binds.filter(b => b === '&none').length === 36 && shield['shellsmith.keymap'].includes('&kp T ') && shield['README.txt'].includes('NOT COMPILED'), `ZMK keymap: ${binds.length} bindings`);
{ const itsy = Object.fromEntries(zmkShield(layout(m, DEFAULTS), [[], []], 'itsybitsy').map(f => [f.name.split('/').pop()!, f.text])), gp = (s: string) => [...s.matchAll(/&gpio[01] \d+/g)].map(x => x[0]);
  assert.ok(new Set([...gp(itsy['shellsmith_right.overlay']), ...gp(itsy['shellsmith.dtsi'])]).size === 10 && !/feather/i.test(Object.values(itsy).join('')) && itsy['build.yaml'].includes('board: adafruit_itsybitsy\n'), 'ZMK on the ItsyBitsy: pins or board name wrong'); }
console.log('ok  wiring: a matrix place for every key, fitted and all presets, both halves');
const turned = build(m, { ...BOARD, preset: 'crkbd/rev1', thumbX: -4, thumbY: -6, thumbRot: 15 }, []), asBuilt = layout(m, { ...BOARD, preset: 'crkbd/rev1' });
assert.deepEqual(turned.warn, [], 'Corne with its thumb cluster turned 15');
assert.ok(turned.keys.filter(k => k.thumb).length === 3 && turned.keys.every((k, i) => k.thumb ? Math.hypot(k.x - asBuilt[i].x, k.y - asBuilt[i].y) > 3 && k.r === asBuilt[i].r + 15 : k.x === asBuilt[i].x), 'the thumb cluster did not move and turn alone');
console.log('ok  a board\'s thumb cluster moves and turns as one, the fingers stay');
const cb = build(m, { ...BOARD, preset: 'bastardkb/charybdis/3x5/elitec', bowl: 15, dish: 5 }, []);
assert.ok(Math.max(...cb.keys.map(k => k.m[14])) - Math.min(...cb.keys.map(k => k.m[14])) > 4, 'a preset does not take the bowl');
// keycaps: body + legend = the blank, exactly (the legend is an inlay, not an add-on)
const allBlanks = JSON.parse(readFileSync(new URL('./public/caps.json', import.meta.url), 'utf8')), blanks = allBlanks.flat;
const bar = [[[-3, -1], [3, -1], [3, 1], [-3, 1]]];
const set = keycaps(m, blanks, [{ w: 1, polys: bar }, { w: 1.5, polys: [] }, { w: 1.25, polys: bar }]);
const [capBodies, capInk] = set.solids;
assert.equal(capBodies.decompose().length, 3); assert.equal(capInk.decompose().length, 2);
assert.ok(Math.abs(capInk.volume() - 2 * 6 * 2 * 0.6) < 0.01, `legend volume ${capInk.volume()}`);
assert.ok(Math.abs(capBodies.volume() + capInk.volume() - set.blankVolume.reduce((s, v) => s + v, 0)) < 0.01, 'body + legend is not the blank');
assert.ok(Math.abs(capBodies.boundingBox().min[2]) < 1e-3 && Math.abs(capInk.boundingBox().min[2]) < 1e-3, 'the tops are not on the bed');
console.log(`ok  keycaps: 3 caps, 2 legends flush in the top, face down`);
for (const shape of ['scooped', 'sculpted']) {                      // a dished top: the legend is still 0.6 deep everywhere, and body + legend is still the blank
  const s = keycaps(m, allBlanks[shape], [{ w: 1, polys: bar }]), [b, ink] = s.solids, flat = 6 * 2 * 0.6;
  assert.ok(Math.abs(ink.volume() - flat) < 0.15 * flat, `${shape}: legend volume ${ink.volume().toFixed(2)}, a flat one is ${flat}`);
  assert.ok(Math.abs(b.volume() + ink.volume() - s.blankVolume[0]) < 0.01, `${shape}: body + legend is not the blank`);
}
console.log('ok  keycaps: scooped and sculpted take a legend 0.6 deep in a dished top');
// the zip: the system's own unzip reads it back, byte for byte
const dir = mkdtempSync(join(tmpdir(), 'kbgen-')), words = new TextEncoder().encode('row 0, column 0\n');
writeFileSync(join(dir, 'k.zip'), zip([{ name: 'a.txt', data: words }, { name: 'case.stl', data: new Uint8Array(1000).fill(7) }]));
execFileSync('unzip', ['-q', join(dir, 'k.zip'), '-d', dir]);
assert.deepEqual([...readFileSync(join(dir, 'a.txt'))], [...words]); assert.equal(readFileSync(join(dir, 'case.stl')).length, 1000);
console.log('ok  zip: unzip reads both files back');
{ // the export check reads each STL back: a real enclosure's pieces pass; one face taken out is an open edge; the 3MF unzips to both pieces
  const e = box(m, { ...DEFAULTS, mode: 'box' }, []), fine = [e.body, e.bottom].map((mesh, i) => checkFile(`p${i}`, stl(mesh, false)));
  for (const c of fine) assert.ok(c.ok, `${c.name}: ${c.issues.join('; ')}`);
  assert.ok(checkFile('l', stl(e.body, true)).ok, 'the mirrored piece fails its check');
  const holed = checkFile('h', stl({ pos: e.body.pos, idx: e.body.idx.slice(3) }, false));
  assert.ok(!holed.ok && holed.issues.some(i => /not watertight/.test(i)), 'a missing face is not caught');
  assert.ok(!checkFile('big', stl(e.body, false), [20, 20, 20]).ok, 'a piece too big for the bed is not caught');
  writeFileSync(join(dir, 'p.3mf'), threeMf([{ name: 'case', mesh: e.body }, { name: 'bottom', mesh: e.bottom }]));
  execFileSync('unzip', ['-q', '-o', join(dir, 'p.3mf'), '-d', join(dir, '3mf')]);
  const model = readFileSync(join(dir, '3mf', '3D', '3dmodel.model'), 'utf8');
  assert.equal(model.match(/<object /g)?.length, 2); assert.equal(model.match(/<triangle /g)?.length, (e.body.idx.length + e.bottom.idx.length) / 3);
  const b = bom([{ name: '3178 Feather M0 RFM95', from: 'Adafruit CAD parts' }, { name: '3178 Feather M0 RFM95', from: 'Adafruit CAD parts' }, { name: 'X, "y"', from: 'KiCad' }], '4 × M2 × 6 mm screws');
  assert.deepEqual(b.map(l => l.qty), [2, 1, 4]); assert.equal(b[0].link, 'https://www.adafruit.com/product/3178'); assert.equal(b[0].part, 'Feather M0 RFM95', 'the BOM still shows the shop number in front');
  assert.ok(csv(b).includes('"X, ""y"""'), 'a comma in a part name breaks the CSV');
  console.log(`ok  export: every piece read back is watertight and outward (${fine.map(c => c.tris).join(' + ')} faces), a hole is caught, the 3MF and BOM hold every piece and part`); }
// a board's controller and jack: every flat board has a seat for both; one that is NOT under the keys on purpose stands clear of every switch
for (const id of Object.keys(PRESETS)) {
  const at = layout(m, { ...BOARD, preset: id }), mcu = seat(id, PRESETS[id].keys, at, DEFAULTS.pitch, 'mcu'), jack = seat(id, PRESETS[id].keys, at, DEFAULTS.pitch, 'jack');
  if (seated(id) === 'under' || seated(id) === 'one') { assert.equal(mcu, undefined); continue; }
  assert.ok(mcu!.every(Number.isFinite) && jack!.every(Number.isFinite), `${PRESETS[id].name}: no seat`);
  if (seated(id) === 'usual') for (const k of at) assert.ok(Math.abs(k.x - mcu![0]) > 8.9 + 7.9 || Math.abs(k.y - mcu![1]) > 16.5 + 7.9, `${PRESETS[id].name}: the controller's usual seat is on a switch`);
}
{ const at = layout(m, { ...BOARD, preset: 'crkbd/rev1' }), s = seat('crkbd/rev1', PRESETS['crkbd/rev1'].keys, at, DEFAULTS.pitch, 'mcu')!; assert.ok(s[0] < Math.min(...at.map(k => k.x)) + 1 && s[2] === 0, 'Corne: controller beside the inner column, USB to the back'); }
console.log(`ok  hardware: a controller and jack seat on every flat board (${Object.keys(PRESETS).filter(id => seated(id) === 'pcb').length} read off the board's PCB)`);
{ const keys = layout(m, { ...BOARD, preset: 'planck/rev6' }), info = qmkInfo(keys, DEFAULTS.pitch, true, true) as any;   // a one-piece board: every key once, no split, all its pins from one KB2040
  assert.ok(keys.length === 48 && info.layouts.LAYOUT.layout.length === 48 && !info.split && info.matrix_pins.cols.length === 12 && info.matrix_pins.rows.length === 4 && new Set([...info.matrix_pins.cols, ...info.matrix_pins.rows]).size === 16, 'Planck as one piece');
  console.log('ok  one-piece board: Planck, 48 keys on 12 + 4 pins of one KB2040, no split'); }
{ // what a part is: boxes stand in for a knob drawn lying on its side and a board with a plug past one end
  const boxes = (...b: number[][]) => { const g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(b.flatMap(([x0, y0, z0, x1, y1, z1]) => [x0, x1].flatMap(x => [y0, y1].flatMap(y => [z0, z1].flatMap(z => [x, y, z])))), 3)); g.computeBoundingBox(); return g; };
  const knob = boxes([-6, -6, -3, 6, 6, 3], [-20, -1.5, -1.5, -6, 1.5, 1.5]), w = wants('Rotary Encoder', knob), size = knob.boundingBox!.getSize(new THREE.Vector3());
  assert.ok(Math.abs(size.z - 26) < 1e-6 && Math.abs(knob.boundingBox!.max.z - w.stem! - 14) < 1e-6, `a knob on its side was not stood stem up: ${size.toArray()}, stem ${w.stem}`);
  assert.equal(wants('some USB board', boxes([-15, -9, 0, 15, 9, 1.6], [15, -4.5, 1.6, 16.2, 4.5, 4.8])).port, -2);
  assert.equal(wants('some USB board', boxes([-15, -9, 0, 15, 9, 1.6], [-16.2, -4.5, 1.6, -15, 4.5, 4.8])).port, -3);
  assert.deepEqual([wants('1578 500mAh battery', knob), wants('931 OLED 128x32 I2C', knob).port, wants('3923 Mini Oval Speaker', knob).port, wants('2900 Feather OLED Wing', knob).port], [{ bare: true }, -1, -4, -1]);
  const shelf = JSON.parse(readFileSync('public/adafruit.json', 'utf8')) as [string, number, number, number][];
  assert.ok(shelf.length > 300 && shelf.every(([path, long, wide, thick]) => /\.ste?p$/i.test(path) && long <= 110 && wide <= 75 && thick <= 30), 'the shelf has a part too big for a keyboard');
  console.log(`ok  parts: a knob stands stem up, a plug end is found, ${shelf.length} parts on the shelf all fit a case`); }
{ // the wrist rest and the hinged tenting base, on typedeck: everything prints as it lies; nothing touches folded, on the way up or at a step; the stand bears on the case
  const p = { ...BOARD, preset: 'willyv3/typedeck', tent: 0, tilt: 0, rest: 60, hinge: 1, floor: 3 }, r = build(m, p, []), h = r.hinged!;
  assert.deepEqual(r.warn, [], 'typedeck, rest and hinge');
  assert.ok(r.base.decompose().length === 1 && h.base.decompose().length === 1 && h.base.volume() > 10000, 'the bottom plate or the base is in pieces');
  assert.ok(r.base.boundingBox().min[2] > -p.floor - 1e-3 && h.base.boundingBox().min[2] > -p.floor - 7.6 - 1e-3, 'something hangs below the bottom plate or the base: it would not print flat');
  { const low = build(m, { ...DEFAULTS, tent: 14, rest: 100, restDrop: 12 }, []);           // the deepest drop under a tented case's low edge: the rest stays a closed block (it put the case in 7 pieces)
    assert.ok(low.warn.length === 0 && low.solid.decompose().length === 1, 'a low, deep wrist rest broke the case: ' + low.warn); }
  const plain = build(m, { ...p, rest: 0, hinge: 0 }, []);
  assert.ok(r.solid.volume() > plain.solid.volume() + 5000 && r.size[1] > plain.size[1] + 50, 'no wrist rest');
  for (const k of r.keys) assert.ok(m.Manifold.cube([6, 6, 30], true).translate([0, 0, 5]).transform(k.m as never).transform(r.plate as never).intersect(r.solid).volume() < 1e-3, 'the rest blocks a key');
  const about = (s: typeof h.base, [x, z]: number[], deg: number) => s.translate([-x, 0, -z]).rotate([0, deg, 0]).translate([x, 0, z]);
  const lifted = r.solid.add(r.base), touch = (a: typeof h.base, b: typeof h.base) => a.intersect(b).volume();
  assert.ok(touch(lifted, h.base) < 0.5 && touch(h.flap, h.base) < 0.5 && touch(h.flap, lifted) < 0.5, 'folded: the case, base and stand overlap');
  for (let deg = 0; deg <= p.tentHi + 4; deg += 2) assert.ok(touch(about(lifted, h.axis, deg), h.base) < 0.5, `the case runs into the base tenting to ${deg} deg`);
  for (const [deg, f] of h.poses) {
    const c = about(lifted, h.axis, deg), stand = about(h.flap, h.pivot, f), a = deg * Math.PI / 180;
    assert.ok(touch(stand, h.base) < 0.5 && touch(stand, c) < 0.5, `${deg} deg: the stand runs into the case or the base`);
    assert.ok(touch(stand.translate([0.4 * Math.sin(a), 0, 0.4 * Math.cos(a)]), c) > 1, `${deg} deg: the stand does not bear on the case`);
  }
  console.log(`ok  typedeck with a 60 mm wrist rest and a hinged base: prints flat, clear folded and on the way up, standing at ${h.poses.map(q => q[0]).join(' / ')} deg`);
  for (const id of ['crkbd/rev1', 'lily58/rev1', 'splitkb/kyria/rev3']) assert.deepEqual(build(m, { ...BOARD, preset: id, tent: 0, rest: 60, hinge: 1, floor: 3 }, []).warn, [], PRESETS[id].name + ' with a rest and a hinge');
  assert.equal(build(m, { ...BOARD, preset: 'crkbd/rev1', tent: 30, hinge: 1, floor: 3 }, []).size[2].toFixed(1), build(m, { ...BOARD, preset: 'crkbd/rev1', tent: 0, hinge: 1, floor: 3 }, []).size[2].toFixed(1), 'the tent slider still tents a hinged case');
  const planck = build(m, { ...BOARD, preset: 'planck/rev6', rest: 60, hinge: 1 }, []);
  assert.ok(!planck.hinged && planck.warn.length === 1, 'a one-piece board was hinged');
  console.log('ok  Corne, Lily58, Kyria take a rest and a hinged base too; a Planck is told no'); }
{ // the enclosure: a Pico (USB out one end) and a display-sized block, every outline and every lid. One case and one lid, apart; the case lifts
  // straight off its bottom plate past the parts, or the sliding lid slides out of its grooves; the socket's way out is clear
  const M = (x: number, y: number, z: number) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
  const block = new Float32Array([-1, 1].flatMap(a => [-1, 1].flatMap(b => [-1, 1].flatMap(d => [a * 17.5, b * 11, d * 2]))));
  const deepP = span[1][1] - span[1][0], pico = (): Part => ({ id: 1, name: 'pico', points, matrix: M(0, 0, 2 + deepP / 2), port: -3 }), oled = (): Part => ({ id: 2, name: 'oled', points: block, matrix: M(45, 0, 4), port: -1 });
  for (const shape of ['hug', 'box'] as const) for (const lid of ['screws', 'snap', 'press', 'slide'] as const) {
    const ps = [pico(), oled()], r = box(m, { ...DEFAULTS, mode: 'box', shape, lid }, ps), name = `enclosure ${shape} / ${lid}`;
    assert.deepEqual(r.warn, lid === 'slide' && shape === 'hug' ? ['A sliding lid needs straight walls: the case is a rounded box.'] : [], name);
    assert.ok(r.solid.decompose().length === 1 && r.base.decompose().length === 1 && r.solid.intersect(r.base).volume() < 1e-3, `${name}: not one case and one lid, apart`);
    assert.equal(r.screws.length, lid === 'screws' ? DEFAULTS.screws : 0, `${name}: ${r.screws.length} screws reported`);
    if (lid === 'screws') assert.ok(r.reach! >= 5, `${name}: screw reach ${r.reach}`);
    const hulls = m.Manifold.union(r.parts.map(q => q.hull!.transform(q.matrix as never)));   // where they sit: the display hangs from the ceiling
    if (lid === 'slide') for (let dx = 0; dx <= 120; dx += 2) assert.ok(r.base.translate([dx, 0, 0]).intersect(r.solid).volume() < 1e-3, `${name}: the lid sticks ${dx} mm out`);
    else for (let dz = 0; dz <= r.height + 6; dz += 1) assert.ok(r.solid.translate([0, 0, dz]).intersect(hulls).volume() < 1e-3, `${name}: the case catches on a part lifting ${dz} mm`);
    assert.ok(r.solid.intersect(hulls).volume() < 1e-3 && r.base.intersect(hulls).volume() < 1e-3, `${name}: a part is inside the plastic: case ${r.solid.intersect(hulls).volume().toFixed(3)}, lid ${r.base.intersect(hulls).volume().toFixed(3)} at ${JSON.stringify(r.base.intersect(hulls).boundingBox())}`);
  }
  // the display hangs: its top in its pocket under the ceiling, 0.1 short of the roof, pillars under it on the bottom plate
  { const r = box(m, { ...DEFAULTS, mode: 'box', shape: 'box' }, [pico(), oled()]), o = r.parts[1].hull!.transform(r.parts[1].matrix as never).boundingBox();
    assert.ok(Math.abs(o.max[2] - (r.height + 0.3)) < 1e-3, `the display's top is at ${o.max[2].toFixed(2)}, not against the ceiling ${r.height.toFixed(2)}`);
    const under = m.Manifold.cube([o.max[0] - o.min[0], o.max[1] - o.min[1], o.min[2]]).translate([o.min[0], o.min[1], 0]);
    assert.ok(r.base.intersect(under).volume() > 2 * Math.PI * 1.6 ** 2 * (o.min[2] - 0.5), 'no pillars under the display');   // a corner may give way to a screw boss
    // over a part that stands under it, the ceiling goes up instead: the display above it, not in it
    const low = box(m, { ...DEFAULTS, mode: 'box', shape: 'box' }, [{ ...pico(), matrix: M(45, 0, 2 + deepP / 2) }, oled()]), lp = low.parts.map(q => q.hull!.transform(q.matrix as never));
    assert.ok(lp[0].intersect(lp[1]).volume() < 1e-3 && low.warn.length === 0, 'a display hangs into the board under it'); }
  // a display's window dresses the top: a pane's recess and a bevel each take plastic off round the plain window, and stay out of the part
  const vol = (port: number) => box(m, { ...DEFAULTS, mode: 'box', shape: 'box' }, [pico(), { ...oled(), port }]);
  const [plain, pane, bevel] = [-1, -9, -10].map(vol);
  assert.ok(pane.solid.volume() < plain.solid.volume() - 20 && bevel.solid.volume() < plain.solid.volume() - 20 && pane.warn.length + bevel.warn.length === 0, 'the pane recess or the bevel cut nothing');
  console.log('ok  enclosures: hugging and boxed, screwed / snapped / pressed / sliding lid; each comes apart and goes together clear of the parts'); }
{ const c = coupon(m, 0), solid = new m.Manifold(new m.Mesh({ numProp: 3, vertProperties: c.pos, triVerts: c.idx }));   // the fit coupon: a plate with four holes, one bigger per fit, and a peg
  assert.ok(solid.decompose().length === 2 && solid.volume() < 4 * 20 * 16 * 4 + 1500, 'the fit coupon is not a holed plate and a peg');
  console.log('ok  fit coupon: a plate with a hole per fit and a peg'); }
{ const l = (await limits(m, DEFAULTS, () => false))!;   // the default board: an 18 mm cap stops the spacing under 18, and every limit is a layout that still works
  assert.ok(l.pitch!.lo >= 18 - 0.05 && l.pitch!.low, `key spacing should stop where 18 mm caps touch, got ${l.pitch!.lo}`);
  assert.ok(Object.values(l).every(x => x!.lo <= x!.hi), 'a limit ran backwards');
  console.log('ok  layout sliders stop where caps would collide'); }
{ for (const [name, b] of Object.entries(BUILDS)) {
    if (b.parts.some(([p]) => BATTERY.test(p))) assert.ok(b.parts.some(([p]) => CHARGES.has(p)), `${name}: has a battery without a charger`);
  }
  console.log(`ok  every build with a battery has a charger (${Object.keys(BUILDS).length} builds)`);
  for (const [name, b] of Object.entries(BUILDS)) for (const [p, , on] of b.parts) assert.ok(on === undefined || !BATTERY.test(b.parts[on][0]), `${name}: ${p} is stacked on a battery`);
  console.log('ok  nothing in a build is stacked on a battery'); }
{ // multi-opening part: a 40x30x1.6 board with a USB-C overhanging +x by 0.5, a 6x6x3.5 tactile button, an 0805 LED and a 30x20x2 display on top.
  // Named solids find every bit and make the display the window; unnamed, the shape fallback still finds the button above the display and the USB at the edge.
  const pieces: [string, THREE.BufferGeometry][] = [
    ['Board', new THREE.BoxGeometry(40, 30, 1.6).translate(0, 0, 0.8)],
    ['USB_C_CUSB31', new THREE.BoxGeometry(9, 7.5, 3.2).translate(16, 0, 3.2)],
    ['6MM_SMT', new THREE.BoxGeometry(6, 6, 3.5).translate(15, 10, 3.35)],
    ['CHIPLED_0805', new THREE.BoxGeometry(1.6, 0.8, 0.6).translate(15, -10, 1.9)],
    ['JD-T1800', new THREE.BoxGeometry(30, 20, 2).translate(-3, 0, 2.6)],
  ];
  const solids: Solid[] = [];
  let start = 0;
  for (const [name, g] of pieces) { const count = g.attributes.position.count; solids.push({ name, start, count }); start += count; }
  const geo = mergeGeometries(pieces.map(([, g]) => g));
  const named = bitsOf(geo, solids, -1);
  const sock = named.bits.find(b => b.kind === 'socket'), btn = named.bits.find(b => b.kind === 'button'), led = named.bits.find(b => b.kind === 'light');
  assert.ok(sock && sock.wall === -2, `named USB socket not found on +x (-2): ${JSON.stringify(named.bits)}`);
  assert.equal(sock.what, 'USB-C', `named USB-C socket not labelled USB-C: ${JSON.stringify(sock)}`);
  // socket names off the shelf's STEPs (Adafruit, Raspberry Pi), and a jack's, each to the label the panel shows
  const what = (n: string) => SOCKET_NAMES.find(([, re]) => re.test(n))?.[0];
  for (const [n, w] of [['USB_C_CUSB31-CFM2AX-01-X', 'USB-C'], ['4UCONN_20329_V2', 'micro-USB'], ['4UCONN_20329_SLIM', 'micro-USB'], ['MICROSD', 'microSD'],
    ['Mini HDMI Receptacle Port, Raspberry Pi Zero 2 W', 'HDMI'], ['PJ-320A', 'audio jack'], ['3692 TRS Jack', 'audio jack'], ['Barrel jack 5.5x2.1', 'barrel jack']] as const) assert.equal(what(n), w, n);
  assert.ok(btn && btn.wall === undefined, `named top button not found: ${JSON.stringify(named.bits)}`);
  assert.ok(led && led.wall === undefined, `named top light not found: ${JSON.stringify(named.bits)}`);
  assert.ok(named.glass && named.glass.length > 0, 'named display gave no window glass');
  const gx = [...named.glass].filter((_, i) => i % 2 === 0), gy = [...named.glass].filter((_, i) => i % 2 === 1);
  assert.ok(Math.abs(Math.max(...gx) - Math.min(...gx) - 30) < 0.01 && Math.abs(Math.max(...gy) - Math.min(...gy) - 20) < 0.01, 'display glass is not the 30x20 screen');
  console.log('ok  bitsOf named solids: finds USB wall bit (-2), top button, top light, and display window');
  // same shapes unnamed: shape fallback finds the button standing higher than the display and the overhanging USB at the +x edge
  const unnamed = bitsOf(geo, solids.map(s => ({ ...s, name: '' })), -1);
  const uSock = unnamed.bits.find(b => b.kind === 'socket'), uBtn = unnamed.bits.find(b => b.kind === 'button');
  assert.ok(uSock && uSock.wall === -2, `unnamed USB socket not found on +x (-2): ${JSON.stringify(unnamed.bits)}`);
  assert.ok(uBtn && uBtn.wall === undefined, `unnamed button above display not found: ${JSON.stringify(unnamed.bits)}`);
  assert.ok(unnamed.glass && unnamed.glass.length > 0, 'unnamed shape fallback gave no display glass');
  const ux = [...unnamed.glass].filter((_, i) => i % 2 === 0), uy = [...unnamed.glass].filter((_, i) => i % 2 === 1);
  assert.ok(Math.abs(Math.max(...ux) - Math.min(...ux) - 30) < 0.01 && Math.abs(Math.max(...uy) - Math.min(...uy) - 20) < 0.01, 'unnamed glass is not the 30x20 screen');
  console.log('ok  bitsOf shape fallback: finds taller button above glass, overhanging USB socket, and display window');
  assert.equal(uSock.what, undefined, 'a 7.5 x 3.2 socket face is neither USB-C nor micro-USB: it stays Socket');
  // unnamed sockets by their face (across x tall), as measured on the shelf: USB-C, micro-USB, and the near misses that stay Socket
  for (const [across, tall, w] of [[8.94, 3.18, 'USB-C'], [8.94, 3.21, 'USB-C'], [8.0, 2.78, 'micro-USB'], [8.07, 2.99, 'micro-USB'], [7.97, 2.74, 'micro-USB'],
    [7.9, 4.8, undefined], [6.0, 2.95, undefined], [11.2, 3.2, undefined], [6.9, 3.7, undefined], [7.25, 3.0, undefined]] as const) assert.equal(socketByShape(across, tall), w, `${across} x ${tall}`);
  { // and through bitsOf: an unnamed board with a USB-C shell flush at +x and a micro-USB flush at -x
    const ps = [new THREE.BoxGeometry(40, 30, 1.6).translate(0, 0, 0.8), new THREE.BoxGeometry(7.35, 8.94, 3.18).translate(20 - 3.675, 5, 1.6 + 1.59), new THREE.BoxGeometry(5, 8, 2.78).translate(-17.5, -5, 1.6 + 1.39)];
    let at = 0; const ss: Solid[] = ps.map(g => { const s = { name: '', start: at, count: g.attributes.position.count }; at += s.count; return s; });
    const got = bitsOf(mergeGeometries(ps), ss).bits.filter(b => b.kind === 'socket').map(b => `${b.what}@${b.wall}`).sort();
    assert.deepEqual(got, ['USB-C@-2', 'micro-USB@-3'], `unnamed USB-C and micro-USB by shape: ${got}`);
  }
  console.log('ok  an unnamed socket is labelled USB-C or micro-USB only when its face is one of theirs');
  // run box() on that part (port -1): probes through the wall at the USB, up over the button, and up over the LED intersect nothing of the case
  const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 3, 1];
  const r = box(m, { ...DEFAULTS, mode: 'box', shape: 'box' }, [{ id: 1, name: 'device', port: -1, matrix: I, points: geo.attributes.position.array as Float32Array, glass: named.glass, bits: named.bits }]);
  assert.deepEqual(r.warn, [], `multi-opening box warnings: ${r.warn}`);
  const at = r.parts[0].matrix, whole = r.solid.add(r.base);
  const usbProbe = m.Manifold.cube([20, 4, 2], true).translate([28, 0, 3.2]).transform(at as never);
  const btnProbe = m.Manifold.cube([4, 4, 20], true).translate([15, 10, 15.2]).transform(at as never);
  const ledProbe = m.Manifold.cube([0.8, 0.8, 20], true).translate([15, -10, 12.3]).transform(at as never);
  const screenProbe = m.Manifold.cube([10, 10, 20], true).translate([-3, 0, 14]).transform(at as never);
  const roofProbe = m.Manifold.cube([2, 2, 20], true).translate([-15, 13, 14]).transform(at as never);
  assert.ok(usbProbe.intersect(whole).volume() < 1e-3, `USB wall opening blocked: ${usbProbe.intersect(whole).volume().toFixed(2)} mm³`);
  assert.ok(btnProbe.intersect(r.solid).volume() < 1e-3, `button opening blocked: ${btnProbe.intersect(r.solid).volume().toFixed(2)} mm³`);
  assert.ok(ledProbe.intersect(r.solid).volume() < 1e-3, `LED opening blocked: ${ledProbe.intersect(r.solid).volume().toFixed(2)} mm³`);
  assert.ok(screenProbe.intersect(r.solid).volume() < 1e-3, `screen window blocked: ${screenProbe.intersect(r.solid).volume().toFixed(2)} mm³`);
  assert.ok(roofProbe.intersect(r.solid).volume() > 5, 'roof probe proves nothing: case top missing over bare board');
  console.log('ok  box() cuts USB wall opening, top button, top LED, and display window clean');
  // a buzzer on the board's back (the PyBadge's BUZZER_SMT_7.5MM, under its board): a down bit, a grill through the floor under it, none in the top
  const back = [...pieces, ['BUZZER_SMT_7.5MM', new THREE.BoxGeometry(7.5, 7.5, 2.7).translate(-12, 8, -1.35)]] as [string, THREE.BufferGeometry][];
  const bs: Solid[] = []; let n0 = 0;
  for (const [name, g] of back) { const count = g.attributes.position.count; bs.push({ name, start: n0, count }); n0 += count; }
  const bgeo = mergeGeometries(back.map(([, g]) => g)), bb = bitsOf(bgeo, bs, -1).bits, buzz = bb.find(b => b.kind === 'sound');
  assert.ok(buzz?.down, `the buzzer under the board is not a down bit: ${JSON.stringify(bb)}`);
  const cased = (on: boolean) => box(m, { ...DEFAULTS, mode: 'box', shape: 'box' }, [{ id: 2, name: 'device', port: -1, matrix: I, points: bgeo.attributes.position.array as Float32Array, glass: named.glass, bits: bb.map(b => b === buzz ? { ...b, on } : b) }]);
  const shut = cased(false), open = cased(true);
  assert.ok(shut.base.volume() - open.base.volume() > 5 && Math.abs(shut.solid.volume() - open.solid.volume()) < 0.5, `the back buzzer's grill is not in the floor alone: floor ${shut.base.volume().toFixed(1)} -> ${open.base.volume().toFixed(1)}, case ${shut.solid.volume().toFixed(1)} -> ${open.solid.volume().toFixed(1)}`);
  console.log(`ok  a buzzer on the board's back is a grill through the floor (${(shut.base.volume() - open.base.volume()).toFixed(0)} mm³ out of it), not the top`); }
{ // reverse-mount light sensor (top 0.15 below board top) + unnamed MEMS mic body vs tactile button and QFN of similar plan
  const pieces: [string, THREE.BufferGeometry][] = [
    ['Board', new THREE.BoxGeometry(40, 30, 1.6).translate(0, 0, 0.8)],
    ['', new THREE.BoxGeometry(3.64, 2.65, 0.69).translate(-10, 0, 1.6 + 0.69 / 2)],
    ['', new THREE.BoxGeometry(3.8, 2.8, 1.4).translate(0, 0, 1.6 + 1.4 / 2)],
    ['', new THREE.BoxGeometry(3, 3, 1).translate(10, 0, 1.6 + 0.5)],
    ['ALS-PT26-21C', new THREE.BoxGeometry(3.2, 1.6, 1.85).translate(0, 8, (-0.4 + 1.45) / 2)],
    // the CLUE's MP34DT01-M on the board's back: a 4 x 3 x 0.37 base, its 3.64 x 2.65 x 0.69 lid under that; a back-side QFN of mic size stays out
    ['', new THREE.BoxGeometry(4, 3, 0.37).translate(10, -8, -0.37 / 2)],
    ['', new THREE.BoxGeometry(3.64, 2.65, 0.69).translate(10, -8, -0.37 - 0.69 / 2)],
    ['', new THREE.BoxGeometry(3.8, 2.8, 1.4).translate(-10, -8, -1.4 / 2)],
  ];
  const solids: Solid[] = [];
  let start = 0;
  for (const [name, g] of pieces) { const count = g.attributes.position.count; solids.push({ name, start, count }); start += count; }
  const geo = mergeGeometries(pieces.map(([, g]) => g));
  const res = bitsOf(geo, solids);
  const mics = res.bits.filter(b => b.kind === 'mic'), sensors = res.bits.filter(b => b.kind === 'sensor');
  assert.equal(mics.length, 2, `expected 2 mic bits, got ${JSON.stringify(res.bits)}`);
  const mid = (b: (typeof mics)[number]) => { const x = b.plan.filter((_, i) => i % 2 === 0), y = b.plan.filter((_, i) => i % 2 === 1); return [(Math.min(...x) + Math.max(...x)) / 2, (Math.min(...y) + Math.max(...y)) / 2]; };
  const [top, back] = [mics.find(b => !b.down), mics.find(b => b.down)];
  assert.ok(top && Math.hypot(mid(top)[0] + 10, mid(top)[1]) < 0.01, `mic bit not over the mic body: ${JSON.stringify(top)}`);
  assert.ok(back && Math.hypot(mid(back)[0] - 10, mid(back)[1] + 8) < 0.01, `the back mic is not heard through the floor under its lid: ${JSON.stringify(back)}`);
  assert.equal(sensors.length, 1, `expected 1 sensor bit, got ${JSON.stringify(res.bits)}`);
  console.log('ok  bitsOf: a reverse-mount light sensor and an unnamed mic body, on the face or the back, are found; a button and a QFN of mic size are not'); }
{ // optional pin headers: 40x20x1.6 PCB, 9x7x3 usb_c on top, 10 unnamed 0.64x0.64x8.5 pins at 2.54 pitch under it and an unnamed 25x2.5x2.5 housing they pass through
  const pieces: [string, THREE.BufferGeometry][] = [
    ['PCB', new THREE.BoxGeometry(40, 20, 1.6).translate(0, 0, 0.8)],
    ['usb_c', new THREE.BoxGeometry(9, 7, 3).translate(16, 0, 3.1)],
    ...Array.from({ length: 10 }, (_, k): [string, THREE.BufferGeometry] => ['', new THREE.BoxGeometry(0.64, 0.64, 8.5).translate((k - 4.5) * 2.54, -7.5, -4.25)]),
    ['', new THREE.BoxGeometry(25, 2.5, 2.5).translate(0, -7.5, -1.25)],
  ];
  const solids: Solid[] = [];
  let start = 0;
  for (const [name, g] of pieces) { const count = g.attributes.position.count; solids.push({ name, start, count }); start += count; }
  const geo = mergeGeometries(pieces.map(([, g]) => g));
  geo.computeBoundingBox();
  const fullTall = geo.boundingBox!.max.z - geo.boundingBox!.min.z;
  const hdr = headersOf(geo, solids);
  assert.deepEqual(hdr, [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], `expected the 10 pins and housing, got ${JSON.stringify(hdr)}`);
  assert.deepEqual(headersOf(geo, [{ name: 'fused', start: 0, count: geo.attributes.position.count }]), [], 'single-solid part should report no headers');
  const bare = withoutSolids(geo, solids, hdr);
  const bareTall = bare.geo.boundingBox!.max.z - bare.geo.boundingBox!.min.z;
  assert.ok(Math.abs(fullTall - 13.1) < 1e-4 && Math.abs(bareTall - (1.6 + 3)) < 1e-4, `height with/without headers: ${fullTall.toFixed(2)} -> ${bareTall.toFixed(2)}`);
  assert.ok(Math.abs(bare.geo.boundingBox!.min.z) < 1e-4, 'removing headers shifted the board frame');
  assert.ok(bitsOf(bare.geo, bare.solids).bits.some(b => b.kind === 'socket' && b.wall === -2), 'remapped solids lost the USB bit');
  console.log(`ok  headersOf: finds 10 unnamed pins + housing, stripping them drops height ${fullTall.toFixed(1)} -> ${bareTall.toFixed(1)} mm`); }
{ // a zipped STEP comes out whole: the Finder's shadow of it is passed over, a deflated entry is inflated, a stored one is taken as it is
  const { deflateRawSync } = await import('node:zlib'), { unzip } = await import('./src/unzip.ts');
  const zipOf = (entries: [string, Buffer, boolean][]) => {
    const locals: Buffer[] = [], dir: Buffer[] = []; let at = 0;
    for (const [name, raw, deflate] of entries) {
      const data = deflate ? deflateRawSync(raw) : raw, head = Buffer.alloc(30), row = Buffer.alloc(46);
      head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(deflate ? 8 : 0, 8); head.writeUInt32LE(data.length, 18); head.writeUInt32LE(raw.length, 22); head.writeUInt16LE(name.length, 26);
      row.writeUInt32LE(0x02014b50, 0); row.writeUInt16LE(deflate ? 8 : 0, 10); row.writeUInt32LE(data.length, 20); row.writeUInt32LE(raw.length, 24); row.writeUInt16LE(name.length, 28); row.writeUInt32LE(at, 42);
      locals.push(head, Buffer.from(name), data); dir.push(row, Buffer.from(name)); at += 30 + name.length + data.length;
    }
    const end = Buffer.alloc(22), dirLen = dir.reduce((n, b) => n + b.length, 0);
    end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(dirLen, 12); end.writeUInt32LE(at, 16);
    const all = Buffer.concat([...locals, ...dir, end]);
    return all.buffer.slice(all.byteOffset, all.byteOffset + all.length) as ArrayBuffer;
  };
  const step = Buffer.from('ISO-10303-21;\n' + 'DATA;'.repeat(500));
  for (const deflate of [true, false]) {
    const got = await unzip(zipOf([['__MACOSX/._board.step', Buffer.from('shadow'), false], ['readme.txt', Buffer.from('hi'), true], ['cad/board.step', step, deflate]]));
    assert.ok(got && Buffer.from(await got.arrayBuffer()).equals(step), `unzip (${deflate ? 'deflated' : 'stored'}) did not give the STEP back`);
  }
  assert.equal(await unzip(zipOf([['readme.txt', Buffer.from('hi'), true]])), undefined, 'a zip with no STEP should give nothing');
  console.log('ok  unzip: the STEP in a zip comes out whole, deflated or stored'); }
{ // a Pro-Micro-size controller (Nice Nano): unnamed solids, a 1.8 mm board, its USB-C 2.64 mm tall from the board's bottom up, 1 mm past its end. The board's own bottom edge
  // (1.8 mm thick, past the 1.75 under its top) and a socket's lower half (under the board's face, not above it) both fooled the shape rule: no socket
  const pieces = [new THREE.BoxGeometry(18, 33.2, 1.8).translate(0, 0, -0.42), new THREE.BoxGeometry(8.98, 6.5, 2.64).translate(0, 14.35, 0)], solids: Solid[] = [];
  let start = 0;
  for (const g of pieces) { solids.push({ name: '', start, count: g.attributes.position.count }); start += g.attributes.position.count; }
  const sock = bitsOf(mergeGeometries(pieces), solids).bits.find(b => b.kind === 'socket');
  assert.ok(sock && sock.wall === -2 && Math.abs(sock.past! - 1) < 0.01 && sock.hi - sock.lo > 2.6, `a thick-boarded controller's USB-C not found: ${JSON.stringify(sock)}`);
  console.log('ok  bitsOf: a socket reaching below the board face on a 1.8 mm board is found'); }
{ // negative bowl and dish (convex): fitted board and preset build clean, one lump, STL passes check(), no switch bodies overlap, middle row caps higher than end rows; +bowl unchanged
  for (const [name, p] of [
    ['fitted', { ...DEFAULTS, bowl: -15, dish: -5 }],
    ['Corne', { ...BOARD, preset: 'crkbd/rev1', bowl: -15, dish: -5 }],
  ] as [string, Params][]) {
    const from = mark();
    const r = build(m, p, []), sw = SWITCHES[p.sw];
    assert.deepEqual(r.warn, [], `${name} at bowl -15 dish -5 warned: ${r.warn}`);
    assert.equal(r.solid.decompose().length, 1, `${name}: body is in pieces`);
    const cb = checkFile(`${name}_body.stl`, stl(r.body, false)), cf = checkFile(`${name}_bottom.stl`, stl(r.bottom, false));
    assert.ok(cb.ok && cf.ok, `${name}: STL check failed: ${[...cb.issues, ...cf.issues].join('; ')}`);
    const bs = r.keys.map(k => boxIn(k.m, sw.hole + 2, sw.hole + 2, -p.plate - sw.below, -p.plate));
    for (let i = 0; i < bs.length; i++) for (let j = i + 1; j < bs.length; j++)
      assert.ok(!overlap(bs[i], bs[j]), `${name}: switch bodies ${i} and ${j} overlap`);
    const fingers = r.keys.filter(k => !k.thumb), capZ = (k: typeof fingers[0]) => k.m[10] * sw.top + k.m[14];
    const col = p.preset ? fingers.filter(k => Math.abs(k.x - fingers[0].x) < 10).sort((a, b) => a.y - b.y) : fingers.slice(0, p.rows);
    assert.ok(capZ(col[1]) > capZ(col[0]) + 1 && capZ(col[1]) > capZ(col[col.length - 1]) + 1, `${name}: middle row cap not higher than ends: ${col.map(k => capZ(k).toFixed(2))}`);
    release(from);
  }
  // +bowl still arches concave (end rows higher than middle)
  const pos = layout(m, { ...DEFAULTS, bowl: 15, dish: 5 }), sw = SWITCHES[DEFAULTS.sw], capZ = (k: typeof pos[0]) => k.m[10] * sw.top + k.m[14];
  assert.ok(capZ(pos[0]) > capZ(pos[1]) + 1 && capZ(pos[2]) > capZ(pos[1]) + 1, '+bowl no longer concave');
  { // steep negative bowl (rev56 ATK2 id 18, formerly 98.44 mm³ lip overlap): bottom plate lip must clear the tilted outer skin straight down and lift straight off
    const from = mark();
    const r = build(m, { ...DEFAULTS, cols: 5, rows: 4, thumbs: 3, sw: 'low', bowl: -25, dish: 0, tent: 0, tilt: 0, plate: 4, rim: 3, wall: 2, lip: 3.5, fit: 0.35 }, []);
    assert.deepEqual(r.warn, [], `steep negative bowl warned: ${r.warn}`);
    const hit0 = r.solid.intersect(r.base).volume();
    assert.ok(hit0 <= 0.05, `steep negative bowl body/bottom overlap: ${hit0.toFixed(2)} mm³`);
    for (const dz of [0.5, 2, 5, 15, 40]) {
      const lh = r.solid.translate([0, 0, dz]).intersect(r.base).volume();
      assert.ok(lh <= 0.05, `steep negative bowl jammed lifting off at dz=${dz}: ${lh.toFixed(2)} mm³`);
    }
    release(from);
  }
  console.log('ok  negative bowl and dish (convex): fitted and Corne build clean, switch bodies clear, middle row stands highest, steep -25 bowl clears lip and lifts off'); }
{ // held case height (lift): automatic moves with the part, held keeps top z constant, held too low builds at need and reports it, fromLink round-trips
  const from = mark();
  const pts = new Float32Array([-1, 1].flatMap(a => [-1, 1].flatMap(b => [-1, 1].flatMap(c => [a * 9, b * 17, c * 2.4]))));
  const at = (x: number): Part => ({ id: 1, name: '5302 KB2040', points: pts, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 60, -6.4, 1] });
  const p: Params = { ...DEFAULTS, tent: 14, bowl: 15, dish: 5 };
  const r20 = build(m, p, [at(20)]), r80 = build(m, p, [at(80)]);
  const top20 = r20.solid.boundingBox().max[2], top80 = r80.solid.boundingBox().max[2];
  assert.ok(Math.abs(top80 - top20) > 10, `automatic did not change height across x 20..80: ${top20.toFixed(2)} vs ${top80.toFixed(2)}`);
  const tall = Math.max(r20.need, r80.need), short = Math.min(r20.need, r80.need);
  const h20 = build(m, { ...p, lift: tall }, [at(20)]), h80 = build(m, { ...p, lift: tall }, [at(80)]);
  const heldTop = h20.solid.boundingBox().max[2];
  assert.ok(Math.abs(heldTop - h80.solid.boundingBox().max[2]) < 1e-3, `held height drifted: ${heldTop.toFixed(2)} vs ${h80.solid.boundingBox().max[2].toFixed(2)}`);
  const low = build(m, { ...p, lift: short }, [at(80)]);
  assert.ok(Math.abs(low.plate[14] - low.need) < 1e-4 && Math.abs(low.need - r80.need) < 1e-4, `held too low did not build at need: plate ${low.plate[14].toFixed(2)}, need ${low.need.toFixed(2)}`);
  assert.equal(low.needBy, 'KB2040', `held too low did not name the part: ${low.needBy}`);
  assert.ok(Math.abs(low.solid.boundingBox().max[2] - top80) < 1e-3, 'held too low did not match automatic height');
  // lift survives fromLink and is range-checked (refuses booleans/objects, matches SLIDERS on numeric strings)
  assert.equal(fromLink({ lift: 42.5 }).lift, 42.5);
  assert.equal(fromLink({ lift: '5' }).lift, 5);
  assert.equal(fromLink({ lift: true }).lift, 0);
  assert.equal(fromLink({ lift: false }).lift, 0);
  assert.equal(fromLink({ lift: [5] }).lift, 0);
  assert.equal(fromLink({ lift: -5 }).lift, 0);
  assert.equal(fromLink({ lift: 9999 }).lift, 300);
  assert.equal(fromLink({}).lift, 0);
  // one-piece board and hinged base work with held lift
  const one = build(m, { ...BOARD, preset: 'planck/rev6', tent: 0, lift: 25 }, []);
  assert.deepEqual(one.warn, []); assert.ok(Math.abs(one.plate[14] - 25) < 1e-4);
  const hng = build(m, { ...BOARD, preset: 'crkbd/rev1', tent: 0, rest: 60, hinge: 1, floor: 3, lift: 25 }, []);
  assert.deepEqual(hng.warn, []); assert.ok(Math.abs(hng.plate[14] - 25) < 1e-4 && !!hng.hinged);
  release(from);
  console.log(`ok  held case height (lift): auto ${top20.toFixed(2)} -> ${top80.toFixed(2)} mm, held constant at ${heldTop.toFixed(2)} mm, low fallback reports ${low.needBy}`); }
{ // brief 45: 8 columns, multi-row thumbs, addThumbs on thumbless split boards, inner partial column, and matrix/QMK/ZMK
  const from = mark();
  const checkWiring = (keys: ReturnType<typeof layout>, pitch: number, tag: string) => {
    const at = matrix(keys);
    assert.equal(new Set(at.map(a => a.join())).size, keys.length, `${tag}: duplicate matrix slot`);
    const qmk = qmkInfo(keys, pitch, true);
    assert.equal(qmk.layouts.LAYOUT.layout.length, 2 * keys.length, `${tag}: QMK key count`);
    const rcs = zmkTransform(keys).match(/RC\(\d+,\d+\)/g) ?? [];
    assert.equal(rcs.length, 2 * keys.length, `${tag}: ZMK transform key count`);
    assert.equal(new Set(rcs).size, 2 * keys.length, `${tag}: ZMK duplicate RC`);
    assert.ok(zmkShield(keys).length > 0, `${tag}: ZMK shield empty`);
  };
  // 8 columns (pinky side) + nearest() up to 8 cols
  const p8: Params = { ...DEFAULTS, cols: 8, rows: 3 };
  const r8 = build(m, p8, []);
  assert.equal(r8.keys.length, 27);
  assert.deepEqual(r8.warn, [], `8 cols warned: ${r8.warn}`);
  assert.equal(r8.solid.decompose().length, 1, '8 cols body in pieces');
  assert.ok(checkFile('c8.stl', stl(r8.body, false)).ok && checkFile('c8b.stl', stl(r8.bottom, false)).ok, '8 cols STL failed');
  assert.equal(nearest({ ...DEFAULTS, preset: 'gboards/gergo' }).cols, 7, 'nearest() dropped 7th col on Gergo');
  assert.equal(fromLink({ cols: 8 }).cols, 8); assert.equal(fromLink({ cols: 12 }).cols, 8);
  checkWiring(r8.keys, p8.pitch, '8 cols');
  // 2 and 3 thumb rows: row 1 ids first, extra rows after, 1 mm cap clearance
  const sw = SWITCHES[DEFAULTS.sw];
  for (const thumbRows of [2, 3]) {
    const pt: Params = { ...DEFAULTS, thumbs: 3, thumbRows };
    const rt = build(m, pt, []);
    assert.equal(rt.keys.length, 18 + 3 * thumbRows);
    assert.deepEqual(rt.warn, [], `thumbRows=${thumbRows} warned: ${rt.warn}`);
    const tks = rt.keys.filter(k => k.thumb);
    assert.deepEqual(tks.map(k => k.id), Array.from({ length: 3 * thumbRows }, (_, i) => 18 + i), `thumbRows=${thumbRows} ids`);
    const grown = tks.map(k => boxIn(k.m, sw.keycap[0] + 1, sw.keycap[1] + 1, sw.top - sw.cap, sw.top));
    for (let i = 0; i < grown.length; i++) for (let j = i + 1; j < grown.length; j++)
      assert.ok(!overlap(grown[i], grown[j], 0.05), `thumbRows=${thumbRows}: thumb caps ${i} & ${j} closer than 1 mm`);
    checkWiring(rt.keys, pt.pitch, `thumbRows=${thumbRows}`);
  }
  // Let's Split keeps its 24 keys exact and gains 3 thumbs; settle() zeroes addThumbs where not offered
  const ls0: Params = { ...BOARD, preset: 'lets_split/rev2', tent: 0, tilt: 0, bowl: 0, dish: 0, thumbX: 0, thumbY: 0, thumbRot: 0 };
  const ls3: Params = { ...ls0, addThumbs: 3 };
  const kLs0 = layout(m, ls0), rLs3 = build(m, ls3, []);
  assert.equal(kLs0.length, 24); assert.equal(rLs3.keys.length, 27);
  assert.deepEqual(rLs3.keys.slice(0, 24), kLs0, 'Let\'s Split 24 keys moved when addThumbs=3');
  assert.deepEqual(rLs3.keys.slice(24).map(k => [k.id, !!k.thumb]), [[24, true], [25, true], [26, true]]);
  assert.deepEqual(rLs3.warn, [], `Let's Split + 3 thumbs warned: ${rLs3.warn}`);
  assert.ok(checkFile('ls3.stl', stl(rLs3.body, false)).ok && checkFile('ls3b.stl', stl(rLs3.bottom, false)).ok);
  for (const off of [
    { ...ls0, preset: 'ergodox_ez/base', addThumbs: 3 },
    { ...ls0, preset: 'crkbd/rev1', addThumbs: 3 },
    { ...ls0, preset: 'planck/rev6', addThumbs: 3 },
    { ...ls0, preset: 'lets_split/rev2', wired: 'pcb' as const, addThumbs: 3 },
    { ...DEFAULTS, addThumbs: 3 },
  ]) assert.equal(settle(off).addThumbs, 0, `settle did not zero addThumbs for ${off.preset}/${off.wired}`);
  checkWiring(rLs3.keys, ls3.pitch, 'lets_split + 3 thumbs');
  // Corne fitted with inner 2: 2 more keys level with the top rows, every old id in place, plus 1-key outer col
  const corneFit: Params = { ...DEFAULTS, ...nearest({ ...DEFAULTS, preset: 'crkbd/rev1' }), preset: '', splay: 0, tent: 0, tilt: 0 };
  const kCf0 = layout(m, corneFit), rCf2 = build(m, { ...corneFit, inner: 2 }, []);
  assert.equal(rCf2.keys.length, kCf0.length + 2);
  for (let i = 0; i < kCf0.length; i++) { assert.equal(rCf2.keys[i].id, kCf0[i].id); assert.deepEqual(rCf2.keys[i].m, kCf0[i].m, `Corne fitted key ${i} moved`); }
  assert.ok(Math.abs(rCf2.keys[kCf0.length].y - rCf2.keys[1].y) < 1e-6 && Math.abs(rCf2.keys[kCf0.length + 1].y - rCf2.keys[2].y) < 1e-6, 'inner 2 not level with top rows');
  assert.deepEqual(rCf2.warn, [], `Corne fitted + inner 2 warned: ${rCf2.warn}`);
  const rOuter1 = build(m, { ...corneFit, inner: 2, gone: [15, 16] }, []);
  assert.equal(rOuter1.keys.length, kCf0.length); assert.deepEqual(rOuter1.warn, []);
  assert.equal(settle({ ...DEFAULTS, rows: 2, inner: 4 }).inner, 2, 'inner not capped at rows');
  assert.equal(fromLink({ rows: 2, inner: 4 }).inner, 2, 'fromLink did not cap inner at rows');
  checkWiring(rCf2.keys, corneFit.pitch, 'corne fitted + inner 2');
  // huge matrix (8 cols + inner 4 + 5x3 thumbs = 51 keys): QMK and ZMK bind every key once and never throw
  checkWiring(layout(m, { ...DEFAULTS, cols: 8, rows: 4, inner: 4, thumbs: 5, thumbRows: 3, splay: 0 }), DEFAULTS.pitch, '51-key layout');
  // hasThumbs() and limits() skip thumb controls when there are no thumb keys; board-own counts ignore addThumbs
  assert.equal(hasThumbs({ ...DEFAULTS, thumbs: 0 }), false);
  assert.equal(hasThumbs({ ...DEFAULTS, thumbs: 3 }), true);
  assert.equal(hasThumbs({ ...ls0, addThumbs: 0 }), false);
  assert.equal(hasThumbs({ ...ls0, addThumbs: 3 }), true);
  assert.equal(hasThumbs({ ...ls0, wired: 'pcb' }), false);
  assert.equal(hasThumbs({ ...BOARD, preset: 'crkbd/rev1' }), true);
  assert.equal(hasThumbs({ ...BOARD, preset: 'planck/rev6' }), false);
  assert.equal(nearest({ ...ls3, addThumbs: 0 }).thumbs, 0, 'board-own counts must ignore addThumbs');
  assert.equal(nearest(ls3).thumbs, 3, 'unlock nearest still carries addThumbs');
  const limNoThumbs = await limits(m, { ...DEFAULTS, thumbs: 0 }, () => false);
  const limLs0 = await limits(m, { ...ls0, addThumbs: 0 }, () => false);
  const limLs3 = await limits(m, { ...ls0, addThumbs: 3 }, () => false);
  for (const k of THUMB_CTRL) {
    assert.equal((limNoThumbs as Record<string, unknown>)[k], undefined, `fitted thumbs=0 walked ${k}`);
    assert.equal((limLs0 as Record<string, unknown>)[k], undefined, `lets_split addThumbs=0 walked ${k}`);
  }
  assert.ok(limLs3 && limLs3.thumbFan && limLs3.thumbDrop, 'lets_split addThumbs=3 must walk thumb-arc sliders');
  // keys tipped near/past upright are caught by broken() / tipped() (manifold-free) and stopped by limits() on tent, tilt, cols, inner
  const pastNeg: Params = { ...DEFAULTS, cols: 7, rows: 4, inner: 0, thumbs: 3, splay: 4, tent: 40, bowl: -25, dish: -12 };
  const pastPos: Params = { ...DEFAULTS, cols: 8, rows: 4, inner: 4, thumbs: 5, thumbRows: 3, pitch: 22, splay: 6, tent: 40, tilt: 15, bowl: 15, dish: 12 };
  assert.match(broken(layout(undefined, pastNeg), pastNeg) ?? '', /tip past upright/);
  assert.match(broken(layout(undefined, pastPos), pastPos) ?? '', /tip past upright/);
  assert.match(tipped(layout(undefined, pastNeg), pastNeg) ?? '', /tip past upright/);
  const rPastNeg = build(m, pastNeg, []);
  assert.ok(rPastNeg.warn.some(w => w.includes('tip past upright')), `expected upright warning, got: ${rPastNeg.warn}`);
  const safeNeg: Params = { ...pastNeg, cols: 6, tent: 32 };
  const limSafeNeg = await limits(m, safeNeg, () => false);
  assert.ok(limSafeNeg && limSafeNeg.cols && limSafeNeg.cols.hi === 6 && limSafeNeg.cols.high?.includes('upright'), `cols limit failed: ${JSON.stringify(limSafeNeg?.cols)}`);
  assert.ok(limSafeNeg && limSafeNeg.tent && limSafeNeg.tent.hi < 40 && limSafeNeg.tent.high?.includes('upright'), `tent limit failed: ${JSON.stringify(limSafeNeg?.tent)}`);
  const safeIn: Params = { ...pastPos, inner: 0, tent: 38 };
  const limSafeIn = await limits(m, safeIn, () => false);
  assert.ok(limSafeIn && limSafeIn.inner && limSafeIn.inner.hi < 4 && limSafeIn.inner.high?.includes('upright'), `inner limit failed: ${JSON.stringify(limSafeIn?.inner)}`);
  // stopAt(): direct layout check for every limited control (sliders, counts, tent/tilt, unlock, gone, already-broken)
  {
    const [tt, ttw] = stopAt(DEFAULTS, 'thumbTilt', -25);
    assert.equal(tt, -13, `stopAt thumbTilt: got ${tt}`);
    assert.match(ttw ?? '', /cap would hit/);
    const [pi, piw] = stopAt(DEFAULTS, 'pitch', 17);
    assert.equal(pi, 17.95, `stopAt pitch: got ${pi}`);
    assert.match(piw ?? '', /cap would hit/);
    const b8: Params = { ...DEFAULTS, cols: 8, rows: 4, thumbs: 3, splay: 4, tent: 35, bowl: 0, dish: -12 };
    const [bw, bww] = stopAt(b8, 'bowl', -25);
    assert.equal(bw, -17, `stopAt 8x4 bowl: got ${bw}`);
    assert.match(bww ?? '', /tip past upright/);
    const [cc, ccw] = stopAt(safeNeg, 'cols', 8);
    assert.equal(cc, 6); assert.match(ccw ?? '', /tip past upright/);
    const [ct, ctw] = stopAt(safeNeg, 'tent', 40);
    assert.equal(ct, limSafeNeg.tent!.hi); assert.match(ctw ?? '', /tip past upright/);
    const [ci, ciw] = stopAt(safeIn, 'inner', 4);
    assert.equal(ci, limSafeIn.inner!.hi); assert.match(ciw ?? '', /tip past upright/);
    // preset unlock check (slider and count)
    const lsSteep: Params = { ...BOARD, preset: 'lets_split/rev2', tent: 36, bowl: -25, dish: -12, splay: 0 };
    const [lsSplay, lsSplayW] = stopAt(lsSteep, 'splay', 15);
    assert.equal(lsSplay, 4.5); assert.match(lsSplayW ?? '', /tip past upright/);
    const corneSteep: Params = { ...BOARD, preset: 'crkbd/rev1', tent: 40, bowl: 25, dish: 12 };
    const [cCols, cColsW] = stopAt(corneSteep, 'cols', 8);
    assert.equal(cCols, 6); assert.ok(cColsW);
    // already-broken design moves freely
    assert.deepEqual(stopAt(pastNeg, 'tent', 30), [30]);
    assert.deepEqual(stopAt(pastNeg, 'cols', 6), [6]);
    assert.deepEqual(stopAt(pastNeg, 'bowl', -10), [-10]);
    // gone keys are left out without manifold, so stopAt judges the keys the person actually gets
    const gBase: Params = { ...DEFAULTS, cols: 6, rows: 4, thumbs: 3, splay: 4, tent: 25, bowl: -25, dish: -12, gone: [0] };
    assert.equal(layout(undefined, gBase).length, layout(undefined, { ...gBase, gone: [] }).length - 1);
    const [gt, gtw] = stopAt(gBase, 'tent', 40);
    assert.ok(gt < 40 && !broken(layout(undefined, { ...gBase, tent: gt }), settle({ ...gBase, tent: gt })), `stopAt with gone failed: gt=${gt}`);
    assert.match(gtw ?? '', /tip past upright/);
  }
  release(from);
  console.log('ok  cols 8, thumbRows 2-3, Let\'s Split + 3 thumbs, Corne fitted + inner 2, matrix/QMK/ZMK'); }
{ // soft case: one closed outer mesh (tangent roll, flared wall, flush foot), clean pockets, deck/wall thickness, all shapes (bowls, presets, one-piece, PCB, rest, hinge, thin wall, no thumbs)
  const from = mark();
  const mul4 = (a: number[], b: number[]) => { const o = Array(16).fill(0); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; };
  const pt4 = (M: number[], x: number, y: number, z: number): [number, number, number] => [M[0] * x + M[4] * y + M[8] * z + M[12], M[1] * x + M[5] * y + M[9] * z + M[13], M[2] * x + M[6] * y + M[10] * z + M[14]];
  const filledCS = (cs: ReturnType<typeof m.CrossSection.square>) => new m.CrossSection((cs.toPolygons() as [number, number][][]).filter(q => q.reduce((s, a, i) => s + a[0] * q[(i + 1) % q.length][1] - q[(i + 1) % q.length][0] * a[1], 0) > 1), 'Positive');
  const softCases: [string, Partial<Params>][] = [
    ['soft std', { tent: 18, soft: 8, rim: 4 }],
    ['soft dactyl', { cols: 6, rows: 4, thumbs: 4, bowl: 15, dish: 5, splay: 0, tent: 15, thumbDrop: 6, thumbTilt: 8, thumbRoll: 15, soft: 8, rim: 2 }],
    ['soft arch', { tent: 14, bowl: -12, dish: -4, soft: 8, rim: 3 }],
    ['soft glove80', { preset: 'zmk/glove80', tent: 10, bowl: 12, dish: 4, thumbX: 0, thumbY: 0, thumbRot: 0, soft: 8, rim: 3 }],
    ['soft flat corne', { preset: 'crkbd/rev1', tent: 0, thumbX: 0, thumbY: 0, thumbRot: 0, soft: 8, rim: 4 }],
    ['soft one-piece planck', { preset: 'planck/rev6', tent: 0, soft: 8, rim: 4 }],
    ['soft pcb holed', { preset: 'crkbd/rev1', wired: 'pcb', soft: 8, rim: 4 }],
    ['soft pcb holeless', { preset: 'ferris/sweep', wired: 'pcb', soft: 8, rim: 2 }],
    ['soft wrist rest', { tent: 14, rest: 60, soft: 8, rim: 4 }],
    ['soft hinged', { preset: 'crkbd/rev1', hinge: 1, floor: 3, tent: 0, thumbX: 0, thumbY: 0, thumbRot: 0, soft: 8, rim: 4 }],
    ['soft thin wall 1.6', { preset: 'redox/rev1/base', tent: 0, thumbX: 0, thumbY: 0, thumbRot: 0, soft: 12, rim: 0, wall: 1.6 }],
    ['soft no thumbs', { preset: 'helix/rev3', tent: 14, thumbX: 0, thumbY: 0, thumbRot: 0, soft: 4, rim: 2, wall: 3.6 }],
  ];
  for (const [name, ov] of softCases) {
    const f = mark(), p = settle({ ...DEFAULTS, ...ov }), sw = SWITCHES[p.sw];
    const r = build(m, p, []);
    assert.deepEqual(r.warn, [], `${name}: unexpected warn ${r.warn}`);
    assert.equal(r.solid.decompose().length, 1, `${name}: body not 1 lump`);
    assert.equal(r.base.decompose().length, 1, `${name}: bottom not 1 lump`);
    assert.ok(checkFile(`${name}_body.stl`, stl(r.body, false), [400, 400, 400]).ok, `${name}: body STL check failed`);
    assert.ok(checkFile(`${name}_bot.stl`, stl(r.bottom, false), [400, 400, 400]).ok, `${name}: bottom STL check failed`);
    assert.ok(r.base.intersect(r.solid).volume() < 1e-3, `${name}: bottom overlaps body`);
    if (r.hinged) assert.ok(r.hinged.base.intersect(r.solid).volume() < 1e-3, `${name}: hinge base overlaps body`);
    for (const dz of [1, 5, 20]) assert.ok(r.solid.translate([0, 0, dz]).intersect(r.base).volume() < 1e-3, `${name}: jams lifting off at +${dz}`);
    // foot flush with bottom plate (within 0.05 mm: symmetric diff area < 0.05 * perimeter)
    const bf = filledCS(r.solid.slice(0.05)), bt = filledCS(r.base.slice(-0.05));
    const perim = (bt.toPolygons() as [number, number][][]).reduce((s, q) => s + q.reduce((t, a, i) => t + Math.hypot(q[(i + 1) % q.length][0] - a[0], q[(i + 1) % q.length][1] - a[1]), 0), 0);
    const footXor = r.hinged ? bf.subtract(bt).area() : bf.subtract(bt).area() + bt.subtract(bf).area();
    assert.ok(footXor < 0.05 * perim, `${name}: foot not flush with bottom plate (avg gap ${(footXor / perim).toFixed(4)} mm)`);
    // screws: full count and open ways
    assert.equal(r.screws.length, p.screws, `${name}: got ${r.screws.length}/${p.screws} screws`);
    for (const [x, y] of r.screws) {
      const way = m.Manifold.cylinder(p.floor + 5, 0.9 * SCREWS[p.screw].tap, 0.9 * SCREWS[p.screw].tap, 12).translate([x, y, -p.floor - 0.5]);
      assert.ok(way.intersect(r.solid).volume() < 1e-3 && way.intersect(r.base).volume() < 1e-3, `${name}: screw hole blocked`);
    }
    // key holes open and nothing over caps (key-frame + world-Z)
    const deep = p.plate + sw.below, capLo = sw.top - sw.cap;
    for (const k of r.keys) {
      const rod = m.Manifold.cube([6, 6, deep + 20], true).translate([0, 0, 10 - deep / 2]).transform(k.m as never).transform(r.plate as never);
      assert.ok(rod.intersect(r.solid).volume() < 1e-3, `${name}: key ${k.id} hole blocked`);
      const M = mul4(r.plate, k.m), w = k.knob ? 14 : ((k.w ?? 1) - 1) * p.pitch + sw.keycap[0], h = k.knob ? 14 : ((k.h ?? 1) - 1) * p.pitch + sw.keycap[1];
      const pts = [[-1, -1], [1, -1], [1, 1], [-1, 1]].flatMap(([a, b]) => [pt4(M, a * w / 2, b * h / 2, capLo), pt4(M, a * w / 2, b * h / 2, sw.top)]);
      const col = m.Manifold.hull([...pts, ...pts.map(([x, y, z]): [number, number, number] => [x, y, z + 40])]);
      assert.ok(col.intersect(r.solid).volume() < 1e-3, `${name}: plastic over cap of key ${k.id}`);
    }
    // no stray see-through holes outside the key pockets
    const proj = r.solid.project(), holes = filledCS(proj).subtract(proj);
    const keyFoot = m.CrossSection.union(r.keys.map(k => {
      const w = k.knob ? 15.6 : ((k.w ?? 1) - 1) * p.pitch + sw.keycap[0] + 1.6, h = k.knob ? 15.6 : ((k.h ?? 1) - 1) * p.pitch + sw.keycap[1] + 1.6;
      return m.Manifold.cube([w, h, p.plate + 2], true).translate([0, 0, -p.plate / 2]).transform(k.m as never).transform(r.plate as never).project();
    }));
    const stray = holes.subtract(keyFoot).decompose().filter(c => c.area() > 0.02);
    assert.equal(stray.length, 0, `${name}: stray see-through holes ${stray.map(c => c.area().toFixed(2))}`);
    // no zero-thickness membrane closing the bottom at z = 0 (would flip OCC STEP shell orientation and block wire clips)
    let z0Up = 0;
    for (let t = 0; t < r.body.idx.length; t += 3) {
      const a = r.body.idx[t] * 3, b = r.body.idx[t + 1] * 3, c = r.body.idx[t + 2] * 3, pos = r.body.pos;
      if (Math.abs(pos[a + 2]) < 1e-4 && Math.abs(pos[b + 2]) < 1e-4 && Math.abs(pos[c + 2]) < 1e-4) {
        const crz = (pos[b] - pos[a]) * (pos[c + 1] - pos[a + 1]) - (pos[b + 1] - pos[a + 1]) * (pos[c] - pos[a]);
        if (crz > 0) z0Up += crz / 2;
      }
    }
    assert.ok(z0Up < 1e-2, `${name}: membrane at z=0 (${z0Up.toFixed(1)} mm²)`);
    release(f);
  }
  release(from);
  console.log(`ok  soft case: ${softCases.length} shapes (bowls, presets, one-piece, PCB, rest, hinge, thin wall, no thumbs)`); }
{ // soft case: link rule, top surface smoothness (dactyl & glove), and parts (wall sockets + real plugs, panel-mount nut wall, deck-through parts, covers, lift-off, no slits)
  const from = mark();
  // 1. Link rule: missing/0/non-positive/invalid -> 0 (Plain); positive clamped to 2..12
  assert.equal(fromLink({}).soft, 0, 'link without soft is Plain');
  assert.equal(fromLink({ tent: 18 }).soft, 0, 'tented link without soft is Plain');
  assert.equal(fromLink({ soft: 0 }).soft, 0);
  assert.equal(fromLink({ soft: -3 }).soft, 0);
  assert.equal(fromLink({ soft: 1 }).soft, 2);
  assert.equal(fromLink({ soft: 8 }).soft, 8);
  assert.equal(fromLink({ soft: '10' }).soft, 10);
  assert.equal(fromLink({ soft: 25 }).soft, 12);
  assert.equal(fromLink({ soft: true as unknown }).soft, 0);
  assert.equal(fromLink({ soft: '' }).soft, 0);
  // 2. Top surface smoothness on dactyl and glove (no dihedral > 15 deg on top away from pockets)
  const mul4 = (a: number[], b: number[]) => { const o = Array(16).fill(0); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; };
  const pt4 = (M: number[], x: number, y: number, z: number): [number, number, number] => [M[0] * x + M[4] * y + M[8] * z + M[12], M[1] * x + M[5] * y + M[9] * z + M[13], M[2] * x + M[6] * y + M[10] * z + M[14]];
  const withinP = (polys: [number, number][][], x: number, y: number) => {
    let ins = false;
    for (const poly of polys) for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
      if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) ins = !ins;
    }
    return ins;
  };
  for (const [nm, ov] of [
    ['dactyl', { cols: 6, rows: 4, thumbs: 4, bowl: 15, dish: 5, splay: 0, tent: 15, thumbDrop: 6, thumbTilt: 8, thumbRoll: 15, soft: 8, rim: 2 }],
    ['glove', { preset: 'zmk/glove80', tent: 10, bowl: 12, dish: 4, thumbX: 0, thumbY: 0, thumbRot: 0, soft: 8, rim: 3 }],
  ] as [string, Partial<Params>][]) {
    const f = mark(), p = settle({ ...DEFAULTS, ...ov }), r = build(m, p, []), sw = SWITCHES[p.sw];
    const kPolys = r.keys.map(k => {
      const M = mul4(r.plate, k.m), w = sw.keycap[0] + 1.6, h = sw.keycap[1] + 1.6;
      return m.CrossSection.hull([[[-1, -1], [1, -1], [1, 1], [-1, 1]].flatMap(([a, b]) => [0, 1].map((z): [number, number] => { const v = pt4(M, a * w / 2, b * h / 2, z); return [v[0], v[1]]; }))]);
    });
    const partsP = [false, true].flatMap(t => { const ps = kPolys.filter((_, i) => !!r.keys[i].thumb === t); return ps.length ? [m.CrossSection.union(ps).offset(3, 'Round', 2, 24).offset(-3, 'Round', 2, 24)] : []; });
    const pocketExcl = (partsP.length > 1 ? m.CrossSection.union(partsP).offset(1.2, 'Round', 2, 16).offset(-1.2, 'Round', 2, 16) : partsP[0]).offset(2.7, 'Round').toPolygons() as [number, number][][];   // pocket (+0.8 rounded corner) + 1.4 bevel rim + 0.5 margin
    const innerRim = r.solid.project().offset(-(Math.min(p.soft * 0.6, 5) + 0.05), 'Round').toPolygons() as [number, number][][];
    const { pos: vp, idx: tv } = r.body, nt = tv.length / 3;
    const fnx = new Float64Array(nt), fny = new Float64Array(nt), fnz = new Float64Array(nt);
    const edges = new Map<string, number[]>();
    for (let t = 0; t < nt; t++) {
      const a = tv[3 * t] * 3, b = tv[3 * t + 1] * 3, c = tv[3 * t + 2] * 3;
      const ux = vp[b] - vp[a], uy = vp[b + 1] - vp[a + 1], uz = vp[b + 2] - vp[a + 2], vx = vp[c] - vp[a], vy = vp[c + 1] - vp[a + 1], vz = vp[c + 2] - vp[a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz);
      if (l > 0) { fnx[t] = nx / l; fny[t] = ny / l; fnz[t] = nz / l; }
      const vs = [tv[3 * t], tv[3 * t + 1], tv[3 * t + 2]];
      for (let k = 0; k < 3; k++) { const u = vs[k], v = vs[(k + 1) % 3], key = u < v ? `${u}_${v}` : `${v}_${u}`; const arr = edges.get(key); if (arr) arr.push(t); else edges.set(key, [t]); }
    }
    let maxDeg = 0;
    for (const [key, tris] of edges) {
      if (tris.length !== 2) continue;
      const [t1, t2] = tris;
      if (fnz[t1] < 0.5 || fnz[t2] < 0.5) continue;
      const [u, v] = key.split('_').map(Number);
      const mx = (vp[u * 3] + vp[v * 3]) / 2, my = (vp[u * 3 + 1] + vp[v * 3 + 1]) / 2, mz = (vp[u * 3 + 2] + vp[v * 3 + 2]) / 2;
      if (mz < 4 || withinP(pocketExcl, mx, my) || !withinP(innerRim, mx, my)) continue;
      const deg = Math.acos(Math.max(-1, Math.min(1, fnx[t1] * fnx[t2] + fny[t1] * fny[t2] + fnz[t1] * fnz[t2]))) * 180 / Math.PI;
      if (deg > maxDeg) maxDeg = deg;
    }
    assert.ok(maxDeg <= 15, `${nm}: top dihedral ${maxDeg.toFixed(1)} > 15 deg`);
    release(f);
  }
  // 3. Parts in soft cases: USB-C + panel-mount TRS + tactile button + OLED + LED + tall cover
  const cubeP = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) => [x0, x1].flatMap(x => [y0, y1].flatMap(y => [z0, z1].flatMap(z => [x, y, z])));
  const ringP = (r: number, y: number) => Array.from({ length: 24 }, (_, i) => [r * Math.cos(i * Math.PI / 12), y, r * Math.sin(i * Math.PI / 12)]).flat();
  const cylP = (r: number, z: number) => Array.from({ length: 16 }, (_, i) => [r * Math.cos(i * Math.PI / 8), r * Math.sin(i * Math.PI / 8), z]).flat();
  const atP = (x: number, y: number, z: number, rot = 0) => [Math.cos(rot), Math.sin(rot), 0, 0, -Math.sin(rot), Math.cos(rot), 0, 0, 0, 0, 1, 0, x, y, z, 1];
  const kbS: Part = { id: 1, name: '5302 KB2040', port: -3, points: new Float32Array([...cubeP(-8.9, 8.9, -15.5, 17.1, -2.4, 2.4), ...cubeP(-4.47, 4.47, -17.1, -15.5, -0.88, 2.38)]), matrix: atP(-5.7, 50, -6.4, Math.PI) };
  const trsS: Part = { id: 2, name: '3692 TRS Jack', port: -2, mount: [6.3, 4], points: new Float32Array([...ringP(4.6, -13.85), ...ringP(4.6, 9.85), ...ringP(3.15, 9.85), ...ringP(3.15, 13.85)]), matrix: atP(-12.5, 18, -8, Math.PI / 2) };
  const btnS: Part = { id: 3, name: 'Tactile switch', stem: 1.0, under: -2.5, points: new Float32Array([...cubeP(-3, 3, -3, 3, -2.5, 1.0), ...cylP(1.6, 1.0), ...cylP(1.6, 2.5)]), matrix: atP(-19.7, 28, -2, 0) };
  const oledS: Part = { id: 4, name: 'OLED', port: -1, points: new Float32Array(cubeP(-10, 10, -6, 6, -2, 2)), matrix: atP(15, 84, -3, 0) };
  const tallS: Part = { id: 5, name: 'Tall module', port: 0, points: new Float32Array(cubeP(-8, 8, -6, 6, -4, 4)), matrix: atP(45, 84, 4, 0) };
  const pCorne: Params = { ...DEFAULTS, preset: 'crkbd/rev1', tent: 14, thumbX: 0, thumbY: 0, thumbRot: 0, soft: 8, rim: 3 };
  const rParts = build(m, pCorne, [kbS, trsS, btnS, oledS, tallS]);
  assert.deepEqual(rParts.warn.filter(w => !/sits \d+ mm inside the case/.test(w)), [], `soft corne parts warn: ${rParts.warn}`);
  assert.equal(rParts.solid.decompose().length, 1, 'soft parts body not 1 lump');
  assert.equal(rParts.base.decompose().length, 1, 'soft parts base not 1 lump');
  assert.ok(rParts.base.intersect(rParts.solid).volume() < 1e-3, 'soft parts body/base overlap');
  // USB-C 12.4 x 6.5 x 25 plug clear
  const usbPlug = m.Manifold.cube([12.4, 25, 6.5], true).translate([0, -17.1 - 12.8, 0.75]).transform(kbS.matrix as never).transform(rParts.plate as never);
  assert.ok(usbPlug.intersect(rParts.solid).volume() < 1e-3, 'USB-C plug blocked in soft case');
  // TRS 10 mm round x 25 plug clear + SKIN nut wall present
  const trsPlug = m.Manifold.cylinder(25, 5, 5, 32).rotate([-90, 0, 0]).translate([0, 9.85 + CLEAR + 1.2 + 0.3, 0]).transform(trsS.matrix as never).transform(rParts.plate as never);
  assert.ok(trsPlug.intersect(rParts.solid).volume() < 1e-3, 'TRS 10 mm plug blocked in soft case');
  const nutProbe = m.Manifold.cylinder(0.6, 4.15, 4.15, 24).subtract(m.Manifold.cylinder(0.8, 3.45, 3.45, 24).translate([0, 0, -0.1])).translate([0, 0, -0.3]).rotate([-90, 0, 0]).translate([0, 9.85 + CLEAR + 0.6, 0]).transform(trsS.matrix as never).transform(rParts.plate as never);
  assert.ok(nutProbe.intersect(rParts.solid.add(rParts.base)).volume() > 0.3 * nutProbe.volume(), 'TRS nut wall missing in soft case');
  // Button stem & OLED window open straight through curved soft top
  const btnProbe = m.Manifold.cylinder(30, 1.2, 1.2, 16).translate([0, 0, 2.8]).transform(btnS.matrix as never).transform(rParts.plate as never);
  assert.ok(btnProbe.intersect(rParts.solid).volume() < 1e-3, 'button buried under soft top');
  const oledProbe = m.Manifold.cylinder(30, 1, 1, 16).translate([0, 0, 2.3]).transform(oledS.matrix as never).transform(rParts.plate as never);
  assert.ok(oledProbe.intersect(rParts.solid).volume() < 1e-3, 'OLED window blocked in soft case');
  // Straight-up lift-off over bottom and parts (stepped solid for panel-mount TRS)
  const trsReal = m.Manifold.cylinder(23.7, 4.6, 4.6, 24).rotate([-90, 0, 0]).translate([0, -13.85, 0]).add(m.Manifold.cylinder(4, 3.15, 3.15, 24).rotate([-90, 0, 0]).translate([0, 9.85, 0]));
  const realParts = [kbS, trsS, btnS, oledS, tallS].map(q => (q === trsS ? trsReal : hullOf(m, q)).transform(q.matrix as never).transform(rParts.plate as never));
  for (const up of [1, 4, 12, 30, 60]) {
    const lifted = rParts.solid.translate([0, 0, up]);
    assert.ok(lifted.intersect(rParts.base).volume() < 1e-3, `soft parts jams on base at +${up} mm`);
    for (let i = 0; i < realParts.length; i++) assert.ok(lifted.intersect(realParts[i]).volume() < 1e-3, `soft parts jams on part ${i} at +${up} mm`);
  }
  release(from);
  console.log('ok  soft case: link rule, smooth top <= 15 deg, parts (USB-C/TRS plugs, nut wall, button/OLED/cover, lift-off)'); }
{ // soft case: outline rule (concR >= 20, convR >= soft - 0.5, convex->concave switches <= bare + 1) and tab rule (no wall piece < 3 mm wide or < wall thick)
  const from = mark();
  const cubeP = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) => [x0, x1].flatMap(x => [y0, y1].flatMap(y => [z0, z1].flatMap(z => [x, y, z])));
  const ringP = (r: number, y: number) => Array.from({ length: 24 }, (_, i) => [r * Math.cos(i * Math.PI / 12), y, r * Math.sin(i * Math.PI / 12)]).flat();
  const atP = (x: number, y: number, z: number, rot = 0) => [Math.cos(rot), Math.sin(rot), 0, 0, -Math.sin(rot), Math.cos(rot), 0, 0, 0, 0, 1, 0, x, y, z, 1];
  const kbPts = new Float32Array([...cubeP(-8.9, 8.9, -15.5, 17.1, -2.4, 2.4), ...cubeP(-4.47, 4.47, -17.1, -15.5, -0.88, 2.38)]);
  const trsPts = new Float32Array([...ringP(4.6, -13.85), ...ringP(4.6, 9.85), ...ringP(3.15, 9.85), ...ringP(3.15, 13.85)]);
  const filledCS = (cs: any) => new m.CrossSection((cs.toPolygons() as [number, number][][]).filter(r => r.reduce((s, a, i) => s + a[0] * r[(i + 1) % r.length][1] - r[(i + 1) % r.length][0] * a[1], 0) > 0), 'Positive');
  const measureOutline = (cs: any) => {
    const polys = (filledCS(cs).toPolygons() as [number, number][][]).sort((a, b) => b.length - a.length), raw = polys[0];
    let perim = 0; const lens: number[] = [];
    for (let i = 0; i < raw.length; i++) { const l = Math.hypot(raw[(i + 1) % raw.length][0] - raw[i][0], raw[(i + 1) % raw.length][1] - raw[i][1]); lens.push(l); perim += l; }
    const N = Math.max(60, Math.round(perim)), step = perim / N, pts: [number, number][] = [];
    let seg = 0, acc = 0;
    for (let k = 0; k < N; k++) { const t0 = k * step; while (seg < raw.length - 1 && acc + lens[seg] < t0) { acc += lens[seg]; seg++; } const t = lens[seg] > 1e-9 ? (t0 - acc) / lens[seg] : 0; pts.push([raw[seg][0] + t * (raw[(seg + 1) % raw.length][0] - raw[seg][0]), raw[seg][1] + t * (raw[(seg + 1) % raw.length][1] - raw[seg][1])]); }
    const curv = (span: number) => Float64Array.from({ length: N }, (_, i) => {
      const a = pts[(i - span + N) % N], b = pts[i], c = pts[(i + span) % N];
      const ab = Math.hypot(b[0] - a[0], b[1] - a[1]), bc = Math.hypot(c[0] - b[0], c[1] - b[1]), ca = Math.hypot(a[0] - c[0], a[1] - c[1]);
      return ab * bc * ca > 1e-9 ? 2 * ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / (ab * bc * ca) : 0;
    });
    const k3 = curv(3), k5 = curv(5);
    let maxPos = 0, maxNeg = 0, state = 0, first = 0, sw = 0;
    for (let i = 0; i < N; i++) {
      if (k3[i] > maxPos) maxPos = k3[i];
      if (k5[i] < maxNeg) maxNeg = k5[i];
      const s = k5[i] > 0.008 ? 1 : k5[i] < -0.008 ? -1 : 0;
      if (!s) continue;
      if (!first) { first = s; state = s; } else if (s !== state) { if (state === 1 && s === -1) sw++; state = s; }
    }
    if (first && state === 1 && first === -1) sw++;
    return { convR: maxPos > 1e-6 ? 1 / maxPos : Infinity, concR: maxNeg < -1e-6 ? -1 / maxNeg : Infinity, sw };
  };
  const checkSet: [string, Partial<Params>, Part[]][] = [
    ['std', { tent: 18, soft: 8, rim: 4 }, [
      { id: 1, name: '5302 KB2040', port: -3, points: kbPts, matrix: atP(-22, 22, -6.4, Math.PI) },
      { id: 2, name: '3692 TRS Jack', port: -2, mount: [6.3, 4], points: trsPts, matrix: atP(-38, 22, -8, 0) },
    ]],
    ['dactyl', { cols: 6, rows: 4, thumbs: 4, bowl: 15, dish: 5, splay: 0, tent: 15, thumbDrop: 6, thumbTilt: 8, thumbRoll: 15, soft: 8, rim: 2 }, [
      { id: 1, name: '5302 KB2040', port: -3, points: kbPts, matrix: atP(-63.8, -21.3, -10.2, Math.PI) },
      { id: 2, name: '3692 TRS Jack', port: -2, mount: [6.3, 4], points: trsPts, matrix: atP(-79.2, -30.9, -8, 0) },
    ]],
    ['lets', { preset: 'lets_split/rev2', addThumbs: 3, tent: 12, thumbX: 0, thumbY: 0, thumbRot: 0, soft: 8, rim: 4 }, [
      { id: 1, name: '5302 KB2040', port: -3, points: kbPts, matrix: atP(76.2, 57.5, -12.2, Math.PI) },
      { id: 2, name: '3692 TRS Jack', port: -2, mount: [6.3, 4], points: trsPts, matrix: atP(-4.9, 67.4, -14.4, 0) },
    ]],
    ['planck', { preset: 'planck/rev6', tent: 0, thumbX: 0, thumbY: 0, thumbRot: 0, soft: 8, rim: 3 }, [
      { id: 1, name: '5302 KB2040', port: -3, points: kbPts, matrix: atP(-19, 48.7, -6.4, Math.PI) },
    ]],
    ['glove', { preset: 'zmk/glove80', tent: 10, bowl: 12, dish: 4, thumbX: 0, thumbY: 0, thumbRot: 0, soft: 8, rim: 3 }, [
      { id: 1, name: '5302 KB2040', port: -3, points: kbPts, matrix: atP(134.2, 127.2, -4.3, Math.PI) },
      { id: 2, name: '3692 TRS Jack', port: -2, mount: [6.3, 4], points: trsPts, matrix: atP(148.8, 130.5, -1.9, 0) },
    ]],
  ];
  for (const [nm, ov, pts] of checkSet) {
    const f = mark(), p = settle({ ...DEFAULTS, ...ov }), bare = build(m, p, []), wp = build(m, p, pts.map(q => ({ ...q, hull: undefined })));
    const bM = measureOutline(bare.solid.project()), pM = measureOutline(wp.solid.project());
    assert.ok(pM.concR >= 20, `${nm}: outline concave radius ${pM.concR.toFixed(1)} < 20 mm`);
    assert.ok(pM.convR >= p.soft - 0.5, `${nm}: outline convex radius ${pM.convR.toFixed(1)} < ${p.soft - 0.5} mm`);
    assert.ok(pM.sw <= bM.sw + 1, `${nm}: outline switches ${pM.sw} > bare ${bM.sw} + 1`);
    // tab rule: no bottom piece in the wall under 3 mm wide or under wall thickness
    const footFull = filledCS(wp.base.trimByPlane([0, 0, -1], 0.05).project());
    const inWall = wp.base.trimByPlane([0, 0, 1], 0.05).subtract(footFull.offset(-p.wall, 'Round').extrude(200).translate([0, 0, -1])).intersect(filledCS(wp.solid.project()).extrude(200).translate([0, 0, -1]));
    for (const l of inWall.decompose()) {
      if (l.volume() < 0.05) continue;
      const h = l.boundingBox().max[2], zs = h > 3 ? [0.25, Math.min(h - 1, h * 0.5)] : [Math.min(0.25, h * 0.5)];
      for (const z of zs) {
        const sl = l.slice(z), ps = (sl.toPolygons() as [number, number][][]).flat();
        if (ps.length < 3) continue;
        const mx = ps.reduce((a, q) => a + q[0], 0) / ps.length, my = ps.reduce((a, q) => a + q[1], 0) / ps.length;
        let sxx = 0, sxy = 0, syy = 0;
        for (const [x, y] of ps) { const dx = x - mx, dy = y - my; sxx += dx * dx; sxy += dx * dy; syy += dy * dy; }
        const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy), ca = Math.cos(ang), sa = Math.sin(ang);
        let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
        for (const [x, y] of ps) { const u = (x - mx) * ca + (y - my) * sa, v = -(x - mx) * sa + (y - my) * ca; if (u < a0) a0 = u; if (u > a1) a1 = u; if (v < b0) b0 = v; if (v > b1) b1 = v; }
        assert.ok(Math.max(a1 - a0, b1 - b0) >= 2.95, `${nm}: wall tab width ${Math.max(a1 - a0, b1 - b0).toFixed(1)} < 3 mm`);
        assert.ok(Math.min(a1 - a0, b1 - b0) >= p.wall - 0.25 && sl.offset(-(p.wall - 0.25) / 2, 'Round').area() > 0.01, `${nm}: wall tab thinner than wall ${p.wall}`);
      }
    }
    for (const up of [1, 4, 15, 40]) assert.ok(wp.solid.translate([0, 0, up]).intersect(wp.base).volume() < 1e-3, `${nm}: base lift jam at +${up} mm`);
    release(f);
  }
  release(from);
  console.log('ok  soft case: outline rule (conc >= 20, conv >= soft - 0.5, switches <= bare + 1) and tab rule (>= 3 mm wide, >= wall thick, clean lift-off)'); }
{ // three finishes (organic, classic, poly): link rules, geometry, hinged poly, parts & plugs per finish
  const from = mark();
  assert.equal(fromLink({ soft: 8, finish: 'classic' }).finish, 'classic');
  assert.equal(fromLink({ soft: 8, finish: 'poly' }).finish, 'poly');
  assert.equal(fromLink({ soft: 8, finish: 'organic' }).finish, 'organic');
  assert.equal(fromLink({ soft: 8, finish: 'ribbed' }).finish, 'organic');
  assert.equal(fromLink({ soft: 8 }).finish, 'organic');
  assert.equal(fromLink({ finish: 'poly' }).soft, 0);
  const cubeP = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) => [x0, x1].flatMap(x => [y0, y1].flatMap(y => [z0, z1].flatMap(z => [x, y, z])));
  const ringP = (r: number, y: number) => Array.from({ length: 24 }, (_, i) => [r * Math.cos(i * Math.PI / 12), y, r * Math.sin(i * Math.PI / 12)]).flat();
  const atP = (x: number, y: number, z: number, rot = 0) => [Math.cos(rot), Math.sin(rot), 0, 0, -Math.sin(rot), Math.cos(rot), 0, 0, 0, 0, 1, 0, x, y, z, 1];
  const kbPts = new Float32Array([...cubeP(-8.9, 8.9, -15.5, 17.1, -2.4, 2.4), ...cubeP(-4.47, 4.47, -17.1, -15.5, -0.88, 2.38)]);
  const trsPts = new Float32Array([...ringP(4.6, -13.85), ...ringP(4.6, 9.85), ...ringP(3.15, 9.85), ...ringP(3.15, 13.85)]);
  for (const finish of ['organic', 'classic', 'poly'] as const) {
    const f = mark(), p = settle({ ...DEFAULTS, preset: 'crkbd/rev1', tent: 14, thumbX: 0, thumbY: 0, thumbRot: 0, soft: 8, rim: 3, finish });
    const kb: Part = { id: 1, name: '5302 KB2040', port: -3, points: kbPts, matrix: atP(-5.7, 50, -6.4, Math.PI) };
    const trs: Part = { id: 2, name: '3692 TRS Jack', port: -2, mount: [6.3, 4], points: trsPts, matrix: atP(-12.5, 18, -8, Math.PI / 2) };
    const r = build(m, p, [kb, trs]);
    assert.deepEqual(r.warn.filter(w => !/sits \d+ mm inside the case/.test(w)), [], `${finish}: unexpected warn ${r.warn}`);
    assert.equal(r.solid.decompose().length, 1, `${finish}: body not 1 lump`);
    assert.equal(r.base.decompose().length, 1, `${finish}: base not 1 lump`);
    assert.ok(checkFile(`${finish}_body.stl`, stl(r.body, false), [400, 400, 400]).ok, `${finish}: body STL check failed`);
    assert.ok(checkFile(`${finish}_bot.stl`, stl(r.bottom, false), [400, 400, 400]).ok, `${finish}: bottom STL check failed`);
    assert.ok(r.base.intersect(r.solid).volume() < 1e-3, `${finish}: body/base overlap`);
    for (const dz of [1, 5, 25]) assert.ok(r.solid.translate([0, 0, dz]).intersect(r.base).volume() < 1e-3, `${finish}: lift jam at +${dz}`);
    const both = r.solid.add(r.base);
    const usbPlug = m.Manifold.cube([12.4, 25, 6.5], true).translate([0, -17.1 - 12.8, 0.75]).transform(kb.matrix as never).transform(r.plate as never);
    assert.ok(usbPlug.intersect(both).volume() < 1e-3, `${finish}: USB-C plug blocked by body+bottom`);
    const trsPlug = m.Manifold.cylinder(25, 5, 5, 32).rotate([-90, 0, 0]).translate([0, 9.85 + CLEAR + 1.2 + 0.3, 0]).transform(trs.matrix as never).transform(r.plate as never);
    assert.ok(trsPlug.intersect(both).volume() < 1e-3, `${finish}: TRS plug blocked by body+bottom`);
    // flush bottom-plate wall piece (<= 0.05 mm at 20 sampled points over the outer face) + merged < 4 mm slots on classic + plug check against body+bottom
    const ps = settle({ ...DEFAULTS, tent: 18, soft: 8, rim: 4, finish }), bareS = build(m, ps, []);
    const sParts: Part[] = finish === 'classic'
      ? [{ id: 1, name: '5302 KB2040', port: -3, points: kbPts, matrix: atP(-31.1, 19.8, -12.2, Math.PI) },
         { id: 2, name: '3692 TRS Jack', port: -2, mount: [6.3, 4], points: trsPts, matrix: atP(-16.5, 25.9, -13.8, 0) }]
      : [{ id: 1, name: '5302 KB2040', port: -3, points: kbPts, matrix: atP(-19.1, 15.0, -12.2, Math.PI) },
         { id: 2, name: '3692 TRS Jack', port: -2, mount: [6.3, 4], points: trsPts, matrix: atP(-34.5, 21.1, -13.8, 0) }];
    const rs = build(m, ps, sParts), bothS = rs.solid.add(rs.base);
    assert.deepEqual(rs.warn, [], `${finish} std flush: unexpected warn ${rs.warn}`);
    const uPlugS = m.Manifold.cube([12.4, 25, 6.5], true).translate([0, -17.1 - 12.8, 0.75]).transform(sParts[0].matrix as never).transform(rs.plate as never);
    assert.ok(uPlugS.intersect(bothS).volume() < 1e-3, `${finish} std: USB-C plug blocked by body+bottom`);
    const tPlugS = m.Manifold.cylinder(25, 5, 5, 32).rotate([-90, 0, 0]).translate([0, 9.85 + CLEAR + 1.2 + 0.3, 0]).transform(sParts[1].matrix as never).transform(rs.plate as never);
    assert.ok(tPlugS.intersect(bothS).volume() < 1e-3, `${finish} std: TRS plug blocked by body+bottom`);
    const fill = (cs: any) => new m.CrossSection((cs.toPolygons() as [number, number][][]).filter(q => q.reduce((s, a, i) => s + a[0] * q[(i + 1) % q.length][1] - q[(i + 1) % q.length][0] * a[1], 0) > 1), 'Positive');
    const footS = fill(rs.base.trimByPlane([0, 0, -1], 0.05).project());
    const wallCut = ps.wall + (finish === 'poly' ? 0.15 * ps.soft * 0.6 : 0);
    const wallTabs = rs.base.trimByPlane([0, 0, 1], 0.1).subtract(footS.offset(-wallCut, 'Round').extrude(200).translate([0, 0, -1])).decompose().filter(l => l.volume() > 5);
    assert.ok(wallTabs.length >= 1, `${finish} std: expected flush wall piece on bottom plate`);
    if (finish === 'classic') assert.equal(wallTabs.length, 1, `classic std: close slots (< 4 mm) should merge into 1 piece, got ${wallTabs.length}`);
    for (const l of wallTabs) {
      const lb = l.boundingBox();
      let maxDev = 0, hits = 0;
      const x0 = lb.min[0] + 0.6, x1 = lb.max[0] - 0.6, z0 = 0.6, z1 = Math.min(lb.max[2] - 0.8, 18);
      for (let ix = 0; ix < 5; ix++) for (let iz = 0; iz < 4; iz++) {
        const x = x0 + (x1 - x0) * ix / 4, z = z0 + (z1 - z0) * iz / 3;
        const ray = m.Manifold.cube([0.1, 40, 0.1], true).translate([x, 30, z]);
        const th = l.intersect(ray), wh = bareS.solid.intersect(ray);
        if (!th.isEmpty() && !wh.isEmpty()) { hits++; maxDev = Math.max(maxDev, Math.abs(th.boundingBox().max[1] - wh.boundingBox().max[1])); }
      }
      assert.ok(hits >= 16 && maxDev <= 0.05, `${finish} std: wall piece not flush (hits=${hits}, maxDev=${maxDev.toFixed(4)} > 0.05 mm)`);
    }
    if (finish === 'classic') {
      // straight walls: outer silhouette matches foot silhouette closely
      const projA = fill(r.solid.project()).area(), footA = fill(r.base.slice(-0.05)).area();
      assert.ok(Math.abs(projA - footA) < 0.02 * projA, `classic: foot (${footA.toFixed(0)}) should match straight wall (${projA.toFixed(0)})`);
    }
    if (finish === 'poly') {
      // hinged poly must build cleanly (regression for FLARE_N when tuck === 0)
      const hp = build(m, settle({ ...DEFAULTS, preset: 'crkbd/rev1', hinge: 1, floor: 3, tent: 0, thumbX: 0, thumbY: 0, thumbRot: 0, soft: 8, rim: 4, finish: 'poly' }), []);
      assert.deepEqual(hp.warn, [], `hinged poly warn: ${hp.warn}`);
      assert.ok(checkFile('poly_hinged.stl', stl(hp.body, false), [400, 400, 400]).ok, 'hinged poly STL failed');
    }
    release(f);
  }
  release(from);
  console.log('ok  three finishes (organic, classic, poly): link rules, STL, plugs, classic straight wall, hinged poly'); }
{ // u105: styled cases with parts — lift-off over threaded TRS jack (with hex nut), deck thickness >= 0.8 mm, and zero stray holes on arched/tented boards
  const from = mark();
  const cubeP = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) => [x0, x1].flatMap(x => [y0, y1].flatMap(y => [z0, z1].flatMap(z => [x, y, z])));
  const ringP = (r: number, y: number) => Array.from({ length: 24 }, (_, i) => [r * Math.cos(i * Math.PI / 12), y, r * Math.sin(i * Math.PI / 12)]).flat();
  const cylP = (r: number, z: number) => Array.from({ length: 16 }, (_, i) => [r * Math.cos(i * Math.PI / 8), r * Math.sin(i * Math.PI / 8), z]).flat();
  const atP = (x: number, y: number, z: number, rot = 0) => [Math.cos(rot), Math.sin(rot), 0, 0, -Math.sin(rot), Math.cos(rot), 0, 0, 0, 0, 1, 0, x, y, z, 1];
  const kbPts = new Float32Array([...cubeP(-8.9, 8.9, -15.5, 17.1, -2.4, 2.4), ...cubeP(-4.47, 4.47, -17.1, -15.5, -0.88, 2.38)]);
  // real 3692 TRS Jack hull includes hex nut (4.6 mm radius at y = 10..12.5) on the 4 mm thread
  const trsNutPts = new Float32Array([...ringP(4.6, -13.8), ...ringP(4.6, 12.2), ...ringP(3.15, 13.8)]);
  const btnPts = new Float32Array([...cubeP(-3, 3, -3, 3, -2.5, 1.0), ...cylP(1.6, 1.0), ...cylP(1.6, 2.5)]);
  const filled = (cs: any) => new m.CrossSection((cs.toPolygons() as [number, number][][]).filter(r => r.reduce((s, a, i) => s + a[0] * r[(i + 1) % r.length][1] - r[(i + 1) % r.length][0] * a[1], 0) > 0), 'Positive');
  // 1. Lift-off over threaded TRS jack (with hex nut) & base across all three finishes
  for (const finish of ['organic', 'classic', 'poly'] as const) {
    const f = mark(), p = settle({ ...DEFAULTS, cols: 8, rows: 3, tent: 20, bowl: 15, soft: 7, rim: 3, finish });
    const parts: Part[] = [
      { id: 1, name: '5302 KB2040', port: -3, points: kbPts, matrix: atP(-20, 18, -10, Math.PI) },
      { id: 2, name: '3692 TRS Jack', port: -2, mount: [6.3, 4], points: trsNutPts, matrix: atP(-38, 22, -10, 0) },
    ];
    const r = build(m, p, parts), W = (x: any) => x.transform(r.plate as never);
    const baseTop = r.base.trimByPlane([0, 0, 1], 0.05);
    const trsW = W(hullOf(m, parts[1]).transform(parts[1].matrix as never));
    for (const dz of [0.5, 2, 6, 16]) {
      assert.ok(r.solid.translate([0, 0, dz]).intersect(baseTop).volume() < 0.1, `${finish}: case jams base at dz=+${dz}`);
      assert.ok(r.solid.translate([0, 0, dz]).intersect(trsW).volume() < 0.15, `${finish}: case jams TRS jack at dz=+${dz}`);
    }
    release(f);
  }
  // 2 & 3. Deck thickness >= 0.8 mm and zero stray holes on arched & tented styled cases with wall port + tactile button
  const inPoly = (polys: [number, number][][], px: number, py: number) => {
    let inside = false;
    for (const poly of polys) for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
      if (((yi > py) !== (yj > py)) && (px < (xj - xi) * (py - yi) / (yj - yi) + xi)) inside = !inside;
    }
    return inside;
  };
  for (const [nm, ov, pts] of [
    ['arched organic', { preset: 'sofle/rev1', thumbX: 0, thumbY: 0, thumbRot: 0, bowl: -12, tent: 0, soft: 10, rim: 3, wall: 3, finish: 'organic' as const }, [
      { id: 1, name: '5302 KB2040', port: -3, points: kbPts, matrix: atP(-4, 42, -10, Math.PI) },
      { id: 2, name: 'Tactile switch', stem: 1.0, under: -2.5, points: btnPts, matrix: atP(-16, 16, -2, 0) },
    ]],
    ['tented poly', { preset: 'zmk/lotus58', thumbX: 0, thumbY: 0, thumbRot: 0, bowl: 0, tent: 30, soft: 8, rim: 6, wall: 2.6, finish: 'poly' as const }, [
      { id: 1, name: '5302 KB2040', port: -3, points: kbPts, matrix: atP(-16, 52, -10, Math.PI) },
      { id: 2, name: 'Tactile switch', stem: 1.0, under: -2.5, points: btnPts, matrix: atP(-19, 48, -2, 0) },
    ]],
  ] as [string, Partial<Params>, Part[]][]) {
    const f = mark(), p = settle({ ...DEFAULTS, ...ov }), r = build(m, p, pts), W = (x: any) => x.transform(r.plate as never);
    const sp = r.solid.project(), sDef = SCREWS[p.screw];
    const keyExcl = r.keys.map(k => m.Manifold.cube([(k.w ?? 1) * p.pitch + 2, (k.h ?? 1) * p.pitch + 2, 4], true).transform(k.m as never).transform(r.plate as never).project());
    const partExcl = pts.map(q => W(hullOf(m, q).transform(q.matrix as never)).project().offset(2));
    const screwExcl = r.screws.map(([x, y]) => m.CrossSection.circle(sDef.r + 2, 16).translate([x, y]));
    const exclAll = m.CrossSection.union([...keyExcl, ...partExcl, ...screwExcl]);
    const stray = filled(sp).subtract(sp).subtract(exclAll).area();
    assert.ok(stray <= 0.05, `${nm}: stray top holes ${stray.toFixed(2)} mm2 > 0.05`);
    const exclDeck = m.CrossSection.union([...partExcl, ...screwExcl, ...r.keys.map(k => m.Manifold.cube([16, 16, 2], true).transform(k.m as never).transform(r.plate as never).project())]).toPolygons() as [number, number][][];
    const { pos, idx: tv } = r.body;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < pos.length; i += 3) { x0 = Math.min(x0, pos[i]); x1 = Math.max(x1, pos[i]); y0 = Math.min(y0, pos[i + 1]); y1 = Math.max(y1, pos[i + 1]); }
    const sliceCache = new Map<number, [number, number][][]>();
    const inEnvAt = (z: number, x: number, y: number) => {
      const zk = Math.round(z * 2) / 2;
      let polys = sliceCache.get(zk);
      if (!polys) { const sl = r.solid.slice(Math.max(0.2, zk)); polys = sl.isEmpty() ? [] : filled(sl).toPolygons() as [number, number][][]; sliceCache.set(zk, polys); }
      return inPoly(polys, x, y);
    };
    let thinCount = 0, minThick = Infinity;
    for (let y = y0 + 2; y <= y1 - 2; y += 5) for (let x = x0 + 2; x <= x1 - 2; x += 5) {
      if (inPoly(exclDeck, x, y)) continue;
      const hits: { z: number; nz: number }[] = [];
      for (let t = 0; t < tv.length; t += 3) {
        const ia = tv[t] * 3, ib = tv[t + 1] * 3, ic = tv[t + 2] * 3;
        const ax = pos[ia], ay = pos[ia + 1], bx = pos[ib], by = pos[ib + 1], cx = pos[ic], cy = pos[ic + 1];
        if (x < Math.min(ax, bx, cx) - 1e-6 || x > Math.max(ax, bx, cx) + 1e-6 || y < Math.min(ay, by, cy) - 1e-6 || y > Math.max(ay, by, cy) + 1e-6) continue;
        const v0x = cx - ax, v0y = cy - ay, v1x = bx - ax, v1y = by - ay, v2x = x - ax, v2y = y - ay, det = v0x * v1y - v1x * v0y;
        if (Math.abs(det) < 1e-9) continue;
        const u = (v2x * v1y - v1x * v2y) / det, v = (v0x * v2y - v2x * v0y) / det;
        if (u >= -1e-6 && v >= -1e-6 && u + v <= 1 + 1e-6) {
          const az = pos[ia + 2], bz = pos[ib + 2], cz = pos[ic + 2], z = az + u * (cz - az) + v * (bz - az);
          const nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay), ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az), nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
          hits.push({ z, nz: nz / (Math.hypot(nx, ny, nz) || 1) });
        }
      }
      if (hits.length < 2) continue;
      hits.sort((a, b) => a.z - b.z);
      const clean: { z: number; nz: number }[] = [];
      for (const h of hits) if (!clean.length || h.z - clean[clean.length - 1].z > 0.02) clean.push(h);
      if (clean.length < 2) continue;
      const top = clean[clean.length - 1], bot = clean[clean.length - 2];
      if (bot.z > 0.6 && top.nz > 0.35 && bot.nz < -0.35) {
        const normT = (top.z - bot.z) * Math.min(top.nz, -bot.nz);
        if (normT > 0.02 && normT < 0.78 && inEnvAt(bot.z - 0.5, x, y)) { thinCount++; if (normT < minThick) minThick = normT; }
      }
    }
    assert.ok(thinCount < 2, `${nm}: deck thin spots (${thinCount} pts, min=${minThick.toFixed(2)} mm < 0.8)`);
    release(f);
  }
  release(from);
  console.log('ok  styled cases with parts: TRS lift-off, deck thickness >= 0.8 mm, zero stray top holes'); }
{ // u116: jack nut bulkhead (thickness, width >= nut + 3 mm each side, ribbed bracing < 10 MPa at 20 N, nut/plug clearance, lift-off with nut on) & 3D walls >= p.wall
  const from = mark();
  const ringP = (r: number, y: number) => Array.from({ length: 24 }, (_, i) => [r * Math.cos(i * Math.PI / 12), y, r * Math.sin(i * Math.PI / 12)]).flat();
  const atP = (x: number, y: number, z: number, rot = 0) => [Math.cos(rot), Math.sin(rot), 0, 0, -Math.sin(rot), Math.cos(rot), 0, 0, 0, 0, 1, 0, x, y, z, 1];
  const mulM = (a: number[], b: number[]) => { const o = new Array(16).fill(0); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; };
  const ptM = (M: number[], x: number, y: number, z: number): [number, number, number] => [M[0] * x + M[4] * y + M[8] * z + M[12], M[1] * x + M[5] * y + M[9] * z + M[13], M[2] * x + M[6] * y + M[10] * z + M[14]];
  const trsPts = new Float32Array([...ringP(4.6, -13.8), ...ringP(4.6, 9.8), ...ringP(3.15, 13.8)]);
  for (const [tag, ov] of [
    ['corne t0 classic', { preset: 'crkbd/rev1', tent: 0, wall: 2.4, lip: 2, floor: 2, finish: 'classic' as const, soft: 8, cradle: 0 }],
    ['corne t14 organic', { preset: 'crkbd/rev1', tent: 14, wall: 2.4, lip: 2, floor: 2, finish: 'organic' as const, soft: 8, cradle: 0 }],
    ['corne t30 poly', { preset: 'crkbd/rev1', tent: 30, wall: 2.4, lip: 2, floor: 2, finish: 'poly' as const, soft: 8, cradle: 0 }],
  ] as [string, Partial<Params>][]) {
    const f = mark(), p = settle({ ...DEFAULTS, thumbX: 0, thumbY: 0, thumbRot: 0, ...ov });
    const q: Part = { id: 1, name: '3692 TRS Jack', port: -2, mount: [6.3, 4], points: trsPts, matrix: atP(-8, 18, -8, Math.PI / 2) };
    const r = build(m, p, [q]), W = (x: any) => x.transform(r.plate as never);
    const h = hullOf(m, q), b = h.boundingBox(), T = mulM(r.plate, q.matrix);
    const shL: [number, number, number] = [0, b.max[1] - (4 - 0.4), 0], fL: [number, number, number] = [0, b.max[1], 0];
    const shW = ptM(T, ...shL), fW = ptM(T, ...fL);
    const ul = Math.hypot(fW[0] - shW[0], fW[1] - shW[1]) || 1, ux = (fW[0] - shW[0]) / ul, uy = (fW[1] - shW[1]) / ul, vx = -uy, vy = ux;
    // clamp thickness & remaining thread at bore
    let baseThick = 0, baseEnd = 0;
    for (let d = 0; d <= 5; d += 0.1) {
      const ringW = W(m.Manifold.cylinder(0.1, 5.35, 5.35, 24).subtract(m.Manifold.cylinder(0.12, 3.45, 3.45, 24).translate([0, 0, -0.01])).rotate([-90, 0, 0]).translate([0, shL[1] + d, 0]).transform(q.matrix as never));
      if (ringW.intersect(r.base).volume() > 0.25 * ringW.volume()) { baseThick += 0.1; baseEnd = d + 0.1; }
    }
    const threadLeft = 4 - 0.4 - baseEnd;
    assert.ok(baseThick >= 1.35 && threadLeft >= 1.5, `${tag}: jack clamp thickness=${baseThick.toFixed(2)}, threadLeft=${threadLeft.toFixed(2)}`);
    // bulkhead width at bore >= nutOD + 6 mm (9.3 + 6 = 15.3 mm)
    const fRoi = m.CrossSection.square([4, 20], true).rotate(Math.atan2(uy, ux) * 180 / Math.PI).translate([shW[0] + ux * 0.5, shW[1] + uy * 0.5]);
    const slBore = r.base.slice(shW[2]).intersect(fRoi);
    let bv0 = Infinity, bv1 = -Infinity;
    for (const poly of slBore.toPolygons() as [number, number][][]) for (const [x, y] of poly) { const pv = (x - shW[0]) * vx + (y - shW[1]) * vy; if (pv < bv0) bv0 = pv; if (pv > bv1) bv1 = pv; }
    assert.ok(bv1 - bv0 >= 15.3, `${tag}: jack bulkhead width ${(bv1 - bv0).toFixed(1)} mm < 15.3`);
    // bracing: exact root section modulus S at z = 0.25 -> bending stress sigma = 20*H/S < 10 MPa
    const roi = m.CrossSection.square([32, 22], true).rotate(Math.atan2(uy, ux) * 180 / Math.PI).translate([shW[0] - ux * 12, shW[1] - uy * 12]);
    const rootSl = r.base.slice(0.25).intersect(roi);
    const comp = rootSl.decompose().find(c => c.intersect(fRoi).area() > 1) ?? rootSl;
    let A = 0, Mu = 0, Iu0 = 0, uMin = Infinity, uMax = -Infinity;
    for (const poly of comp.toPolygons() as [number, number][][]) {
      const pts = poly.map(([x, y]) => [(x - shW[0]) * ux + (y - shW[1]) * uy, (x - shW[0]) * vx + (y - shW[1]) * vy]);
      for (const [u] of pts) { if (u < uMin) uMin = u; if (u > uMax) uMax = u; }
      for (let i = 0; i < pts.length; i++) { const [u0, v0] = pts[i], [u1, v1] = pts[(i + 1) % pts.length], cr = u0 * v1 - u1 * v0; A += cr; Mu += (u0 + u1) * cr; Iu0 += (u0 * u0 + u0 * u1 + u1 * u1) * cr; }
    }
    A /= 2; Mu /= 6; Iu0 /= 12;
    const uBar = A > 1e-6 ? Mu / A : 0, I = Math.max(1e-6, Iu0 - A * uBar * uBar), c = Math.max(Math.abs(uMax - uBar), Math.abs(uBar - uMin)), S = I / c;
    const sigma = (20 * shW[2]) / S;
    assert.ok(sigma < 10, `${tag}: jack root bending stress ${sigma.toFixed(2)} MPa >= 10 MPa (H=${shW[2].toFixed(1)}, S=${S.toFixed(1)})`);
    // nut & 10 mm plug clearance + straight vertical lift-off with jack & nut in place
    const nutW = W(m.Manifold.cylinder(2.0, 4.65, 4.65, 24).rotate([-90, 0, 0]).translate([0, shL[1] + baseEnd + 0.1, 0]).transform(q.matrix as never));
    const plugW = W(m.Manifold.cylinder(40, 5.0, 5.0, 24).rotate([-90, 0, 0]).translate([0, shL[1] + baseEnd + 0.2, 0]).transform(q.matrix as never));
    const hW = W(h.transform(q.matrix as never));
    assert.ok(nutW.intersect(r.solid).volume() < 0.1 && nutW.intersect(r.base).volume() < 0.1, `${tag}: hex nut hits case/base`);
    assert.ok(plugW.intersect(r.solid).volume() < 0.1 && plugW.intersect(r.base).volume() < 0.1, `${tag}: 10 mm plug hits case/base`);
    const swD = (x: any) => m.Manifold.hull([x, x.translate([0, 0, -90])]);
    assert.ok(swD(hW).intersect(r.solid).volume() < 0.1 && swD(nutW).intersect(r.solid).volume() < 0.1, `${tag}: case catches jack or nut on lift-off`);
    release(f);
  }
  // 3D wall thickness every 2 mm (no section worse than plain)
  const fillCS = (cs: any) => new m.CrossSection((cs.toPolygons() as [number, number][][]).filter(r => r.reduce((s, a, i) => s + a[0] * r[(i + 1) % r.length][1] - r[(i + 1) % r.length][0] * a[1], 0) > 0), 'Positive');
  for (const [tag, ov] of [
    ['corne t14 organic s12', { preset: 'crkbd/rev1', tent: 14, wall: 2.4, lip: 2, floor: 2, finish: 'organic' as const, soft: 12 }],
    ['planck t0 poly s8', { preset: 'planck/rev6', tent: 0, wall: 2.4, lip: 2, floor: 2, finish: 'poly' as const, soft: 8 }],
    ['glove80 t14 b15 poly s8', { preset: 'zmk/glove80', tent: 14, bowl: 15, dish: 3, wall: 2.4, lip: 2, floor: 2, finish: 'poly' as const, soft: 8 }],
    ['sofle t20 b15 poly s8', { preset: 'sofle/rev1', tent: 20, bowl: 15, dish: 3, wall: 2.4, lip: 2, floor: 2, finish: 'poly' as const, soft: 8 }],
  ] as [string, Partial<Params>][]) {
    const f = mark(), p = settle({ ...DEFAULTS, ...ov }), rS = build(m, p, []), rP = build(m, { ...p, soft: 0 }, []);
    const worstThin = (r: ReturnType<typeof build>) => {
      const sDef = SCREWS[p.screw];
      const excl = m.CrossSection.union([
        ...r.keys.map(k => m.Manifold.cube([(k.w ?? 1) * p.pitch + 2, (k.h ?? 1) * p.pitch + 2, 4], true).transform(k.m as never).transform(r.plate as never).project()),
        ...r.screws.map(([x, y]) => m.CrossSection.circle(sDef.r + 2, 16).translate([x, y])),
      ]);
      const target = p.wall - 0.18, zMax = r.solid.boundingBox().max[2];
      let wA = 0;
      const zs: number[] = [0.5];
      for (let z = 2; z <= zMax - 2.0; z += 2) zs.push(z);
      for (const z of zs) {
        const sl = r.solid.slice(z), slUp = r.solid.slice(z + 1.5);
        if (sl.isEmpty() || slUp.isEmpty()) continue;
        const a = sl.subtract(sl.offset(-target / 2, 'Round').offset(target / 2, 'Round')).subtract(excl).intersect(fillCS(slUp)).area();
        if (a > wA) wA = a;
      }
      return wA;
    };
    const wS = worstThin(rS), wP = worstThin(rP);
    assert.ok(wS <= Math.max(4.0, wP + 2.0), `${tag}: 2 mm wall slice worse than plain (${wS.toFixed(1)} vs ${wP.toFixed(1)} mm2)`);
    release(f);
  }
  release(from);
  console.log('ok  jack bulkhead (thickness, width, <10 MPa bracing, nut/plug, lift-off) & 3D walls >= p.wall'); }
{ // u118: styled button press post clears body (above under) & corner pins (q.low), stem open above, case lifts off
  const from = mark();
  const boxPts = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) =>
    [x0, x1].flatMap(x => [y0, y1].flatMap(y => [z0, z1].flatMap(z => [x, y, z])));
  const pinTri = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) => [
    x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y0, z0, x1, y1, z0, x0, y1, z0,
    x0, y0, z1, x1, y1, z1, x1, y0, z1, x0, y0, z1, x0, y1, z1, x1, y1, z1,
  ];
  const pins: [number, number][] = [[-2.6, -2.6], [2.6, -2.6], [2.6, 2.6], [-2.6, 2.6]];
  const tacPts = new Float32Array([
    ...boxPts(-3, 3, -3, 3, -1.9, 1.6), ...boxPts(-1.7, 1.7, -1.7, 1.7, 1.6, 5.4),
    ...pins.flatMap(([px, py]) => boxPts(px - 0.35, px + 0.35, py - 0.35, py + 0.35, -5.4, -1.9)),
  ]);
  const tacLow = new Float32Array(pins.flatMap(([px, py]) => pinTri(px - 0.35, px + 0.35, py - 0.35, py + 0.35, -5.4, -1.9)));
  const pinSolids = pins.map(([px, py]) => m.Manifold.cube([0.7, 0.7, 3.5], true).translate([px, py, -3.65]));
  const atB = (x: number, y: number, z: number) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
  for (const [tag, ov, atXY] of [
    ['corne t0 classic', { preset: 'crkbd/rev1', tent: 0, wall: 2.4, finish: 'classic' as const, soft: 8 }, [-18, 22]],
    ['corne t20 organic', { preset: 'crkbd/rev1', tent: 20, wall: 2.6, finish: 'organic' as const, soft: 9 }, [-18, 22]],
    ['fit t14 poly', { preset: '', tent: 14, wall: 2.4, finish: 'poly' as const, soft: 8 }, [-18, 48]],
  ] as [string, Partial<Params>, [number, number]][]) {
    const f = mark(), p = settle({ ...DEFAULTS, ...(ov.preset ? { thumbX: 0, thumbY: 0, thumbRot: 0 } : {}), ...ov });
    const q: Part = { id: 1, name: 'Tactile switch 6 × 6 mm, 7.3 mm tall', points: tacPts, low: tacLow, stem: 1.6, under: -1.9, matrix: atB(atXY[0], atXY[1], -4.9) };
    const r = build(m, p, [q]), W = (x: any) => x.transform(r.plate as never);
    assert.ok(!r.warn.some(w => w.includes('no room for a post')), `${tag}: missing button post (${r.warn.join('; ')})`);
    const hW = W(hullOf(m, q).transform(q.matrix as never));
    const bodyAbove = W(hullOf(m, q).trimByPlane([0, 0, 1], q.under!).transform(q.matrix as never));
    assert.ok(hW.intersect(r.solid).volume() < 0.05, `${tag}: solid cuts tactile switch`);
    assert.ok(bodyAbove.intersect(r.base).volume() < 0.05, `${tag}: base cuts switch body above under`);
    for (const ps of pinSolids) assert.ok(W(ps.transform(q.matrix as never)).intersect(r.base).volume() < 0.05, `${tag}: press post hits a corner pin`);
    // press post actually supports the switch (within 0.3 mm below under) and stem clears upward
    const underDisc = W(m.Manifold.cylinder(1.5, 1.5, 1.5, 24).translate([0, 0, q.under! - 1.6]).transform(q.matrix as never));
    assert.ok(underDisc.intersect(r.base).volume() > 5, `${tag}: no post supporting switch underside`);
    const overStem = W(m.Manifold.cylinder(30, 1.5, 1.5, 16).translate([0, 0, 5.5]).transform(q.matrix as never));
    assert.ok(overStem.intersect(r.solid).volume() < 0.05, `${tag}: solid blocks tactile stem above`);
    for (const dz of [0.5, 2, 8]) assert.ok(r.solid.translate([0, 0, dz]).intersect(hW).volume() < 0.05, `${tag}: case jams tactile at dz=${dz}`);
    release(f);
  }
  release(from);
  console.log('ok  styled button press post: clears body & corner pins, supports underside, stem open, lifts off'); }
{ // u124: styled-only fault regression tests (deck thinness, true seat sweep lift-off, rest back fin, tented TRS roof, tilted stem axis, 2-piece floor tab, build time tail, zero-area face, PCB TRRS plug)
  const from = mark();
  const boxPts = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) =>
    [x0, x1].flatMap(x => [y0, y1].flatMap(y => [z0, z1].flatMap(z => [x, y, z])));
  const ringP = (r: number, y: number) => Array.from({ length: 24 }, (_, i) => [r * Math.cos(i * Math.PI / 12), y, r * Math.sin(i * Math.PI / 12)]).flat();
  const atM = (x: number, y: number, z: number, rot = 0) => [Math.cos(rot), Math.sin(rot), 0, 0, -Math.sin(rot), Math.cos(rot), 0, 0, 0, 0, 1, 0, x, y, z, 1];
  const mcuPts = new Float32Array([...boxPts(-8.9, 8.9, -17, 17, 0, 1.6), ...boxPts(-4.5, 4.5, 10, 17.5, 1.6, 4.8)]);
  const trsPts = new Float32Array([...ringP(4.6, -13.8), ...ringP(4.6, 9.8), ...ringP(3.15, 13.8)]);
  const encPts = new Float32Array([...boxPts(-6, 6, -6, 6, 0, 6.5), ...boxPts(-3, 3, -3, 3, 6.5, 20)]);
  const pcbTrrsPts = new Float32Array(boxPts(-3, 3, -7, 7, 0, 5));

  // 1. Deck thickness: no -TOP-0.1 switch clip shelf, PCB screw tap >= 1.1 mm roof, smooth top over tall USB-C part
  { const f = mark();
    const p1 = settle({ ...DEFAULTS, preset: 'sofle/rev1', finish: 'poly', soft: 10, bowl: 14, dish: 3, rim: 2, wall: 3.6, lip: 0, sw: 'mx', thumbX: 0, thumbY: 0, thumbRot: 0 });
    const r1 = build(m, p1, []);
    for (const k of r1.keys.slice(0, 6)) {
      const probe = m.Manifold.cube([15.4, 15.4, 0.7], true).translate([0, 0, -p1.plate - 0.5]).transform(k.m as never).transform(r1.plate as never);
      assert.ok(probe.intersect(r1.solid).volume() < 0.5, `switch clip shelf left under key ${k.id}`);
    }
    const p2 = settle({ ...DEFAULTS, preset: 'beekeeb/piantor', wired: 'pcb', finish: 'classic', soft: 4, rim: 2, wall: 2, lip: 2, thumbX: 0, thumbY: 0, thumbRot: 0 });
    const r2 = build(m, p2, []);
    for (const [sx, sy] of r2.screws) {
      const topCol = m.Manifold.cylinder(1.1, 0.6, 0.6, 12).translate([sx, sy, r2.plate[14] - 1.1]);
      assert.ok(topCol.intersect(r2.solid).volume() > 0.9 * topCol.volume(), `thin PCB screw tap roof at (${sx.toFixed(1)},${sy.toFixed(1)})`);
    }
    const p3 = settle({ ...DEFAULTS, preset: 'sofle/rev1', finish: 'poly', soft: 9, bowl: -14, rim: 0, wall: 2, floor: 3, lip: 3, hinge: 1, sw: 'mx', thumbX: 0, thumbY: 0, thumbRot: 0 });
    const qMcu: Part = { id: 1, name: '5302 KB2040', port: -3, points: mcuPts, matrix: atM(0, 88, -2, Math.PI) };
    const r3 = build(m, p3, [qMcu]);
    const roofOverMcu = m.Manifold.cube([6, 6, 1.4], true).translate([0, 100, 4.8 + 0.9]).transform(r3.plate as never);
    assert.ok(roofOverMcu.intersect(r3.solid).volume() > 10, 'smooth deck roof missing or thin over USB-C port');
    release(f); }

  // 2. Lift-off jam on bottom seats (bowl < 0): continuous sweep clears every dz including 12 mm
  { const f = mark();
    const p = settle({ ...DEFAULTS, preset: 'ferris/sweep', finish: 'classic', soft: 10, tent: 14, bowl: -14, dish: -5, rim: 0, wall: 3.4, floor: 3, lip: 2, sw: 'choc', screw: 'm3', screws: 4, insert: 1, thumbX: 0, thumbY: 0, thumbRot: 0 });
    const qSpk: Part = { id: 1, name: '3923 Mini Oval Speaker', port: -4, points: new Float32Array(boxPts(-9, 9, -6, 6, 0, 5)), matrix: atM(-10, 45, -10) };
    const r = build(m, p, [qSpk]);
    for (const dz of [0.5, 2, 5, 10, 12, 18, 25]) assert.ok(r.solid.translate([0, 0, dz]).intersect(r.base).volume() < 0.15, `case jams bottom seat at dz=${dz}`);
    release(f); }

  // 3. No 0.50 mm back fin when wrist rest meets negative bowl (bare)
  { const f = mark();
    const p = settle({ ...DEFAULTS, preset: 'kinesis/kint41', finish: 'organic', soft: 10, bowl: -14, dish: -5, rim: 5, wall: 2.4, floor: 3, lip: 0, rest: 60, hinge: 1, sw: 'mx', screw: 'm3', screws: 5, thumbX: 0, thumbY: 0, thumbRot: 0 });
    const r = build(m, p, []), r0 = build(m, { ...p, rest: 0 }, []);
    const bb0 = r0.solid.boundingBox(), added = r.solid.subtract(r0.solid);
    const backAdded = added.trimByPlane([0, 1, 0], (bb0.min[1] + bb0.max[1]) / 2).volume();
    assert.ok(backAdded < 1.0, `wrist rest added ${backAdded.toFixed(1)} mm³ behind the back half of the case`);
    release(f); }

  // 4. No roof hole over tented TRS jack
  { const f = mark();
    const p = settle({ ...DEFAULTS, preset: 'draculad', finish: 'organic', soft: 7, tent: 38, bowl: -6, dish: -3, rim: 8, wall: 4, floor: 2.5, lip: 2, sw: 'mx', addThumbs: 2, screws: 6, insert: 1, clips: 0, thumbX: 0, thumbY: 0, thumbRot: 0 });
    const bare = build(m, p, []), jAt = seat('draculad', PRESETS.draculad.keys, bare.all ?? bare.keys, p.pitch, 'jack')!;
    const qTrs: Part = { id: 1, name: '3692 TRS Jack', port: -2, mount: [6.3, 4], points: trsPts, matrix: atM(jAt[0], jAt[1], -8) };
    const r = build(m, p, [qTrs]);
    const jb = hullOf(m, qTrs).transform(qTrs.matrix as never).transform(r.plate as never).boundingBox();
    const aboveJack = m.Manifold.cube([4, 4, 40], true).translate([(jb.min[0] + jb.max[0]) / 2, (jb.min[1] + jb.max[1]) / 2, jb.max[2] + 20]);
    assert.ok(aboveJack.intersect(r.solid).volume() > 15, `roof hole over tented TRS jack (vol=${aboveJack.intersect(r.solid).volume().toFixed(2)})`);
    release(f); }

  // 5. Tilted stem/shaft cleared along switch's own +Z axis and world +Z
  { const f = mark();
    const p = settle({ ...DEFAULTS, preset: 'cantor', finish: 'poly', soft: 12, bowl: 18, dish: 5, tilt: 12, rim: 5, wall: 1.8, floor: 2.5, lip: 1.5, screw: 'm25', screws: 6, insert: 1, thumbX: 0, thumbY: 0, thumbRot: 0 });
    const qEnc: Part = { id: 1, name: 'Rotary encoder (EC11-style)', stem: 6.5, points: encPts, matrix: atM(-15, 50, -6) };
    const r = build(m, p, [qEnc]);
    const axisCyl = m.Manifold.cylinder(35, 3.2, 3.2, 24).translate([0, 0, 6.8]).transform(qEnc.matrix as never).transform(r.plate as never);
    assert.ok(axisCyl.intersect(r.solid).volume() < 0.08, `tilted encoder shaft blocked along own axis (${axisCyl.intersect(r.solid).volume().toFixed(2)} mm³)`);
    release(f); }

  // 6. Grounded wall pillar between adjacent ports moves to bottom plate instead of 2-piece case warning
  { const f = mark();
    const p = settle({ ...DEFAULTS, preset: 'lily58/rev1', finish: 'classic', soft: 7, tent: 22, bowl: 8, rim: 0, wall: 4, lip: 0, screws: 6, insert: 1, clips: 4, thumbX: 0, thumbY: 0, thumbRot: 0 });
    const qMcu: Part = { id: 1, name: '5302 KB2040', port: -3, points: mcuPts, matrix: atM(-4, 79, -5, Math.PI) };
    const qTrs: Part = { id: 2, name: '3692 TRS Jack', port: -2, mount: [6.3, 4], points: trsPts, matrix: atM(9, 89, -5) };
    const r = build(m, p, [qMcu, qTrs]);
    assert.ok(!r.warn.some(w => w.includes('pieces')), `unexpected 2-piece warning: ${r.warn.join('; ')}`);
    assert.equal(r.solid.decompose().length, 1, 'case should be 1 piece');
    assert.equal(r.base.decompose().length, 1, 'bottom should be 1 piece');
    assert.ok(r.solid.intersect(r.base).volume() < 0.1, 'case/bottom overlap after floor tab');
    release(f); }

  // 7. Tail build time <= 3.15x plain on ergodox_ez classic s8 tent:38 bowl:-14
  //    live 2eefaa6: 2.52-2.81x over 20 fresh-process runs (load 5.5-25.5), 2.96x worst seen inside the full suite.
  //    regression this was written for (81f5376, before 14ed8ce): 3.47-4.05x over 5 runs.
  //    Caveat: this is a ratio, so plain alone getting more than ~11% faster trips it; re-measure both and reset the bound from the numbers, do not just raise it.
  { const f = mark();
    const pS = settle({ ...DEFAULTS, preset: 'ergodox_ez/base', finish: 'classic', soft: 8, tent: 38, bowl: -14, dish: -3, rim: 5, thumbX: 0, thumbY: 0, thumbRot: 0 });
    const pP = { ...pS, soft: 0 };
    const ps: Part[] = [
      { id: 1, name: '5302 KB2040', port: -3, points: mcuPts, matrix: atM(-10, 125, -5, Math.PI) },
      { id: 2, name: '3692 TRS Jack', port: -2, mount: [6.3, 4], points: trsPts, matrix: atM(-25, 130, -5) },
    ];
    build(m, pS, ps); build(m, pP, ps); // warm both paths (shell cache, part hulls, JIT)
    // best of five each, taken in turn, in process CPU ms so shared-machine load scales both together; free solids after each timed build
    const time = (q: Params) => { const t = mark(), u = process.cpuUsage(); build(m, q, ps); const d = process.cpuUsage(u); release(t); return (d.user + d.system) / 1000; };
    let msS = Infinity, msP = Infinity;
    for (let i = 0; i < 5; i++) { msS = Math.min(msS, time(pS)); msP = Math.min(msP, Math.max(1, time(pP))); }
    assert.ok(msS <= 3.15 * msP, `styled build too slow vs plain: ${msS.toFixed(0)} vs ${msP.toFixed(0)} CPU ms (${(msS / msP).toFixed(2)}x)`);
    console.log(`    styled ${msS.toFixed(0)} vs plain ${msP.toFixed(0)} CPU ms (${(msS / msP).toFixed(2)}x, limit 3.15x)`);
    release(f); }

  // 8. Zero-area face eliminated in concave pocket bevel notch (fitted 6x4 inner:2 org s6 tent:30 bowl:-14)
  { const f = mark();
    const p = settle({ ...DEFAULTS, cols: 6, rows: 4, inner: 2, thumbs: 3, finish: 'organic', soft: 6, tent: 30, bowl: -14, rim: 5, wall: 3.2, floor: 3, lip: 2, screw: 'm3', screws: 5, insert: 1, clips: 0 });
    const r = build(m, p, []);
    const c = checkFile('case', stl(r.body, false));
    assert.deepEqual(c.issues.filter(i => !i.includes('does not fit')), [], `zero-area/STL issue: ${c.issues.join('; ')}`);
    release(f); }

  // 9. PCB TRRS plug clears protruding styled bottom ledge (minidox/rev1 pcb org s12)
  { const f = mark();
    const p = settle({ ...DEFAULTS, preset: 'maple_computing/minidox/rev1', wired: 'pcb', finish: 'organic', soft: 12, wall: 2.4, floor: 2.5, lip: 3, sw: 'mx', screws: 5, clips: 0, gone: [0, 3], thumbX: 0, thumbY: 0, thumbRot: 0 });
    const qTrrs: Part = { id: 1, name: 'CON_MJ-4PP-9', port: -2, points: pcbTrrsPts, matrix: atM(19, 96, -7.6) };
    const r = build(m, p, [qTrrs]);
    const plug = m.Manifold.cylinder(25, 4.5, 4.5, 24).rotate([-90, 0, 0]).translate([0, 7.4, 2.5]).transform(qTrrs.matrix as never).transform(r.plate as never);
    assert.ok(plug.intersect(r.base).volume() < 0.1 && plug.intersect(r.solid).volume() < 0.1, `PCB TRRS plug blocked: bot=${plug.intersect(r.base).volume().toFixed(2)} body=${plug.intersect(r.solid).volume().toFixed(2)}`);
    release(f); }

  release(from);
  console.log('ok  u124 styled-only regressions: deck thickness, seat sweep lift, rest fin, tented TRS roof, tilted stem, 2-piece tab, tail speed, zero-area face, PCB TRRS plug'); }
{ // fix128: styled-only thin-wall regression tests (Group 1 panel-jack nut bulkhead, Group 2 oblique USB-C wall-port tunnel)
  const from = mark();
  const boxPts = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) =>
    [x0, x1].flatMap(x => [y0, y1].flatMap(y => [z0, z1].flatMap(z => [x, y, z])));
  const ringP = (r: number, y: number) => Array.from({ length: 24 }, (_, i) => [r * Math.cos(i * Math.PI / 12), y, r * Math.sin(i * Math.PI / 12)]).flat();
  const atM = (x: number, y: number, z: number, rot = 0) => [Math.cos(rot), Math.sin(rot), 0, 0, -Math.sin(rot), Math.cos(rot), 0, 0, 0, 0, 1, 0, x, y, z, 1];
  const trsPts = new Float32Array([...ringP(4.6, -13.8), ...ringP(4.6, 9.8), ...ringP(3.15, 13.8)]);
  const kbPts = new Float32Array([...boxPts(-16.5, 17.09, -8.89, 8.89, -2.385, -0.785), ...boxPts(-17.09, -10, -4.5, 4.5, -0.785, 2.385)]);
  const outerWallThin = (body: { pos: Float32Array; idx: Uint32Array }, bb: [number, number, number, number, number, number]) => {
    const { pos: bp, idx: bi } = body, nTri = bi.length / 3;
    const rayFirst = (ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, tMin: number, tMax: number) => {
      let best = Infinity;
      for (let t = 0; t < nTri; t++) {
        const ia = bi[t * 3] * 3, ib = bi[t * 3 + 1] * 3, ic = bi[t * 3 + 2] * 3;
        const ax = bp[ia], ay = bp[ia + 1], az = bp[ia + 2];
        const e1x = bp[ib] - ax, e1y = bp[ib + 1] - ay, e1z = bp[ib + 2] - az;
        const e2x = bp[ic] - ax, e2y = bp[ic + 1] - ay, e2z = bp[ic + 2] - az;
        const hx = dy * e2z - dz * e2y, hy = dz * e2x - dx * e2z, hz = dx * e2y - dy * e2x;
        const det = e1x * hx + e1y * hy + e1z * hz;
        if (det > -1e-10 && det < 1e-10) continue;
        const inv = 1 / det, sx = ox - ax, sy = oy - ay, sz = oz - az;
        const u = inv * (sx * hx + sy * hy + sz * hz);
        if (u < -1e-6 || u > 1 + 1e-6) continue;
        const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
        const v = inv * (dx * qx + dy * qy + dz * qz);
        if (v < -1e-6 || u + v > 1 + 1e-6) continue;
        const hit = inv * (e2x * qx + e2y * qy + e2z * qz);
        if (hit >= tMin && hit <= tMax && hit < best) best = hit;
      }
      return best;
    };
    let minT = Infinity, thinArea = 0;
    for (let t = 0; t < nTri; t++) {
      const ia = bi[t * 3] * 3, ib = bi[t * 3 + 1] * 3, ic = bi[t * 3 + 2] * 3;
      const ax = bp[ia], ay = bp[ia + 1], az = bp[ia + 2];
      const bx = bp[ib], by = bp[ib + 1], bz = bp[ib + 2];
      const cx = bp[ic], cy = bp[ic + 1], cz = bp[ic + 2];
      const mx = (ax + bx + cx) / 3, my = (ay + by + cy) / 3, mz = (az + bz + cz) / 3;
      if (mx < bb[0] || mx > bb[1] || my < bb[2] || my > bb[3] || mz < bb[4] || mz > bb[5]) continue;
      const e1x = bx - ax, e1y = by - ay, e1z = bz - az, e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
      const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
      const len = Math.hypot(nx, ny, nz);
      if (len < 1e-5 || len * 0.5 < 0.05) continue;
      const unx = nx / len, uny = ny / len, unz = nz / len;
      if (Math.abs(unz) >= 0.72) continue;
      if (rayFirst(mx + unx * 0.05, my + uny * 0.05, mz + unz * 0.05, unx, uny, unz, 0.01, 40) < 40) continue;
      const d = rayFirst(mx - unx * 0.05, my - uny * 0.05, mz - unz * 0.05, -unx, -uny, -unz, 0.02, 50) + 0.05;
      if (Number.isFinite(d) && d < 49) {
        if (d < minT) minT = d;
        if (d < 0.8) thinArea += len * 0.5;
      }
    }
    return { minT, thinArea };
  };

  // Group 1: panel-jack nut bulkhead keeps deep-cavity outer wall intact (kint41 classic s6, repro of s2#83R)
  { const f = mark();
    const p = settle({ ...DEFAULTS, preset: 'kinesis/kint41', finish: 'classic', soft: 6, wall: 3.6, rim: 2, tent: 30, dish: 3, tilt: 6, floor: 3, lip: 2, sw: 'mx', screw: 'm3', screws: 5, thumbX: 0, thumbY: 0, thumbRot: 0 });
    const qTrs: Part = { id: 1, name: '3692 TRS Jack', port: -2, mount: [6.3, 4], points: trsPts, matrix: atM(-16.25, 4.35, -8) };
    const r = build(m, p, [qTrs]);
    const w = outerWallThin(r.body, [-25, 10, 50, 90, 0.8, 95]);
    assert.ok(w.thinArea === 0 && w.minT >= 0.8, `G1 nut bulkhead left thin outer wall: minT=${w.minT.toFixed(2)} area=${w.thinArea.toFixed(2)}`);
    // verify jack nut clamping wall (1.4 mm at shoulder), plug entry, and vertical lift-off still work
    const clampRing = m.Manifold.cylinder(1.2, 4.6, 4.6, 24).subtract(m.Manifold.cylinder(1.4, 3.5, 3.5, 24).translate([0, 0, -0.1]))
      .rotate([-90, 0, 0]).translate([0, 10.3, 0]).transform(qTrs.matrix as never).transform(r.plate as never);
    assert.ok(clampRing.intersect(r.base).volume() > 0.7 * clampRing.volume(), 'G1 TRS nut clamping wall missing on bottom bulkhead');
    const plug = m.Manifold.cylinder(60, 5.0, 5.0, 24).rotate([-90, 0, 0]).translate([0, 14.2, 0]).transform(qTrs.matrix as never).transform(r.plate as never);
    assert.ok(plug.intersect(r.solid).volume() < 0.1 && plug.intersect(r.base).volume() < 0.1, 'G1 TRS plug blocked');
    const nut = m.Manifold.cylinder(1.8, 4.65, 4.65, 6).rotate([-90, 0, 0]).translate([0, 11.75, 0]).transform(qTrs.matrix as never).transform(r.plate as never);
    for (const dz of [0, 1, 4, 12, 32]) assert.ok(r.solid.translate([0, 0, dz]).intersect(nut).volume() < 0.1, `G1 case jams TRS nut at dz=${dz}`);
    release(f); }

  // Group 2: oblique USB-C wall-port tunnel leaves no < 0.8 mm grazing outer wall skin (ferris/sweep poly s12, repro of s1#4R)
  { const f = mark();
    const p = settle({ ...DEFAULTS, preset: 'ferris/sweep', wired: 'pcb', sw: 'choc', finish: 'poly', soft: 12, wall: 3.4, rim: 8, tent: 22, tilt: -6, floor: 2, lip: 2, screw: 'm2', screws: 6, insert: 1, thumbX: 0, thumbY: 0, thumbRot: 0 });
    const qMcu: Part = { id: 1, name: '5302 KB2040', port: -3, points: kbPts, matrix: [0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, -10.751, 30.504, 2.685, 1] };
    const qTrrs: Part = { id: 2, name: 'CON_MJ-4PP-9', port: -2, points: new Float32Array(boxPts(-3, 3, -7, 7, 0, 5)), matrix: [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, -10.751, 9.359, -13.149, 1] };
    const qBtn: Part = { id: 3, name: 'Tactile', stem: 3.5, points: new Float32Array([...boxPts(-3, 3, -3, 3, 0, 3.5), ...boxPts(-1.7, 1.7, -1.7, 1.7, 3.5, 5)]), matrix: [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, -23.838, 29.685, -3.75, 1] };
    const r = build(m, p, [qMcu, qTrrs, qBtn]);
    const w = outerWallThin(r.body, [-24, -12, 62, 80, 12, 26]);
    assert.ok(w.thinArea === 0 && w.minT >= 0.8, `G2 oblique USB-C tunnel left thin outer wall: minT=${w.minT.toFixed(2)} area=${w.thinArea.toFixed(2)}`);
    release(f); }

  release(from);
  console.log('ok  fix128 styled thin-wall regressions: G1 nut bulkhead (clamping/plug/lift/wall), G2 oblique USB-C port flare'); }
{ // fix130: styled review regressions (A: internal nutBulkhead falls back where it strips the wall, B: general zero-area face weld in mesh(), C1: poly switch-plate clips, C2: cradle seats clear keycaps on neg bowls)
  const from = mark();
  const boxPts = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) =>
    [x0, x1].flatMap(x => [y0, y1].flatMap(y => [z0, z1].flatMap(z => [x, y, z])));
  const ringP = (r: number, y: number) => Array.from({ length: 24 }, (_, i) => [r * Math.cos(i * Math.PI / 12), y, r * Math.sin(i * Math.PI / 12)]).flat();
  const ringZ = (r: number, z: number, n = 24) => Array.from({ length: n }, (_, i) => [r * Math.cos(i * 2 * Math.PI / n), r * Math.sin(i * 2 * Math.PI / n), z]).flat();
  const trsPts = new Float32Array([...ringP(4.6, -13.8), ...ringP(4.6, 9.8), ...ringP(3.15, 13.8)]);
  const boxK = (k: { m: number[] }, wide: [number, number], lo: number, hi: number) =>
    m.Manifold.cube([...wide, hi - lo], true).translate([0, 0, (lo + hi) / 2]).transform(k.m as never);

  // A: R171 (fitted Organic s7 bowl -22): the internal bulkhead's nut cut strips the outer wall there (8121 mm3 of base on 9c7ffe4), so it must fall back to the older form
  { const f = mark();
    const p = settle({ ...DEFAULTS, screw: 'm3', cols: 7, rows: 2, inner: 1, thumbs: 2, thumbRows: 2, splay: 1.5, tent: 21, tilt: 11, bowl: -22, thumbX: 0.5, thumbY: -2.5, thumbRot: 12, thumbFan: 9, thumbDrop: 2.5, plate: 2.2, rim: 7, gap: 0.75, wall: 3.6, floor: 3.4, lip: 1.5, fit: 0.4, screws: 5, clips: 6, soft: 7 });
    const encPts = new Float32Array([...boxPts(-7.5, 7.5, -6.1, 6.1, -10.15, -1.55), ...boxPts(-3, 3, -3, 3, -1.55, 10.15)]);
    const parts: Part[] = [
      { id: 1, name: '5302 KB2040', port: -3, points: new Float32Array(boxPts(-17.09, 17.09, -8.89, 8.89, -2.38, 2.38)), matrix: [0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, -25.155, -3.4115, -18.3914, 1] },
      { id: 2, name: '3692 TRS Jack', port: -2, mount: [6.3, 4], points: trsPts, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -40.575, 2.675, -13, 1] },
      { id: 3, name: 'Rotary encoder', port: 0, stem: -1.55, points: encPts, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -58.375, 14.7501, -1.15, 1] },
    ];
    const r = build(m, p, parts);
    const near = m.Manifold.cube([26, 36, 76], true).translate([-42, 17, 34]);
    const nearVol = r.base.intersect(near).volume();
    assert.ok(nearVol > 37000, `A: R171 bulkhead stripped by internal=true (nearVol=${nearVol.toFixed(0)} mm³)`);
    release(f); }

  // B: R165 (fitted Organic s9 rim 10 gone [9]) general zero-area face weld away from 0 in mesh()
  { const f = mark();
    const p = settle({ ...DEFAULTS, sw: 'choc', screw: 'm25', cols: 5, rows: 4, inner: 3, thumbs: 4, thumbRows: 2, splay: 4.5, tent: 18, tilt: -5, dish: 2, thumbX: 0.5, thumbY: -3.5, thumbRot: 2, thumbFan: 13, thumbDrop: 1.5, plate: 2.2, rim: 10, gap: 1.25, wall: 1.8, floor: 1.4, lip: 2.5, fit: 0.45, screws: 6, insert: 1, gone: [9], soft: 9 });
    const qBtn: Part = { id: 1, name: 'Tactile', port: 0, stem: 1.1, points: new Float32Array([...boxPts(-3.58586, 3.58586, -3, 3, -6.5, 1.1), ...ringZ(1.75, 1.0), ...ringZ(1.75, 6.5)]), matrix: [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, -43.8811, 48.4186, -3.8, 1] };
    const r = build(m, p, [qBtn]);
    const c = checkFile('case', stl(r.body, false));
    assert.deepEqual(c.issues.filter(i => !i.includes('does not fit')), [], `B: R165 zero-area face escaped mesh(): ${c.issues.join('; ')}`);
    release(f); }

  // C1: Poly switch plates stay intact on curved/bowled boards (R341 neg bowl + 805 slide switch, T56 positive bowl draculad)
  { const f = mark();
    const pR = settle({ ...DEFAULTS, finish: 'poly', sw: 'mx', screw: 'm3', preset: 'ergodox_ez/base', tent: 23, tilt: -6, bowl: -11, dish: -5, plate: 3.4, rim: 6.5, gap: 2.5, wall: 3.6, floor: 3, lip: 0.5, fit: 0.35, screws: 2, clips: 4, rest: 20, restDrop: 5.5, hinge: 1, soft: 8 });
    const qSw: Part = { id: 1, name: '805 slide switch', port: -8, points: new Float32Array(boxPts(-5.85, 5.85, -4, 4, -2, 2)), matrix: [-1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1, 0, 37.7817, 147.9515, -33.8658, 1] };
    const rR = build(m, pR, [qSw]), swR = SWITCHES[pR.sw];
    for (let ki = 0; ki < rR.keys.length; ki++) {
      const ring = boxK(rR.keys[ki], [swR.hole + 2, swR.hole + 2], -swR.lip + 0.15, -0.15).subtract(boxK(rR.keys[ki], [swR.hole + 0.2, swR.hole + 0.2], -swR.lip, 0)).transform(rR.plate as never);
      const fill = ring.intersect(rR.solid).volume() / ring.volume();
      assert.ok(fill >= 0.9, `C1: R341 key[${ki}] clip lip eaten (fill=${fill.toFixed(3)})`);
    }
    const pT = settle({ ...DEFAULTS, finish: 'poly', preset: 'draculad', splay: 10, tent: 20, bowl: 14, dish: 6, rim: 1, wall: 1.6, lip: 5, screws: 8, rest: 40, soft: 9 });
    const rT = build(m, pT, []), swT = SWITCHES[pT.sw];
    for (let ki = 0; ki < rT.keys.length; ki++) {
      const ring = boxK(rT.keys[ki], [swT.hole + 2, swT.hole + 2], -swT.lip + 0.15, -0.15).subtract(boxK(rT.keys[ki], [swT.hole + 0.2, swT.hole + 0.2], -swT.lip, 0)).transform(rT.plate as never);
      const fill = ring.intersect(rT.solid).volume() / ring.volume();
      assert.ok(fill >= 0.9, `C1: T56 key[${ki}] clip lip eaten (fill=${fill.toFixed(3)})`);
    }
    release(f); }

  // C2: Cradle seats clear overBot & keycaps on negative bowls (R084 lotus58 Organic s9)
  { const f = mark();
    const p = settle({ ...DEFAULTS, sw: 'choc', screw: 'm3', preset: 'zmk/lotus58', tent: 19, tilt: 4, bowl: -13, dish: -6, plate: 3.2, rim: 4.5, gap: 3.25, floor: 2.6, lip: 1, fit: 0.45, screws: 6, insert: 1, clips: 6, soft: 9 });
    const parts: Part[] = [
      { id: 1, name: '5302 KB2040', port: -3, points: new Float32Array(boxPts(-17.09, 17.09, -8.89, 8.89, -2.38, 2.38)), matrix: [0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, -19.9961, 81.2783, -6.585, 1] },
      { id: 2, name: '3692 TRS Jack', port: -2, mount: [6.3, 4], points: trsPts, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -38.0936, 91.1843, -8.2, 1] },
    ];
    const r = build(m, p, parts), sw = SWITCHES[p.sw];
    const capAll = m.Manifold.union(r.keys.map(k => boxK(k, [sw.keycap[0] + 0.4, sw.keycap[1] + 0.4], 0.25, 35))).transform(r.plate as never);
    const hit = capAll.intersect(r.base).volume();
    assert.ok(hit < 0.1, `C2: R084 cradle seat hits keycap (${hit.toFixed(2)} mm³)`);
    release(f); }

  release(from);
  console.log('ok  fix130 styled review regressions: A (R171 internal fallback), B (R165 flat-face weld), C1 (R341/T56 poly clips), C2 (R084 neg-bowl seats)'); }
{ // fix131: styled pocket rim cleanPolys preserves reflex corners so wedge never punches a deck slit outside underTop (R261)
  const from = mark();
  const p = settle({ ...DEFAULTS, screw: 'm3', cols: 7, rows: 4, inner: 3, thumbs: 1, splay: 1.5, tent: 11, tilt: 9, dish: 9, thumbX: 0, thumbY: -2, thumbRot: -4, thumbFan: 10, thumbDrop: 5.5, plate: 2.6, rim: 4, gap: 0.5, wall: 1.6, floor: 1.6, lip: 5, fit: 0.3, insert: 1, clips: 0, gone: [11], soft: 10 });
  const r = build(m, p, []), sw = SWITCHES[p.sw];
  const proj = r.solid.project();
  const outer = new m.CrossSection((proj.toPolygons() as [number, number][][]).filter(ring =>
    ring.reduce((s, a, i) => s + a[0] * ring[(i + 1) % ring.length][1] - ring[(i + 1) % ring.length][0] * a[1], 0) > 0
  ), 'Positive');
  const swU = m.CrossSection.union(r.keys.map(k =>
    m.Manifold.cube([sw.hole + 0.5, sw.hole + 0.5, 24], true).transform(k.m as never).transform(r.plate as never).project()
  ));
  const stray = outer.offset(-0.5, 'Round', 2, 12).subtract(proj).subtract(swU);
  const strayMax = stray.isEmpty() ? 0 : Math.max(...stray.decompose().map(c => c.area()));
  assert.ok(strayMax < 0.005, `fix131 R261 stray deck slit: ${strayMax.toFixed(4)} mm²`);
  // 3D cavity leak check (floor + switches sealed must isolate interior cavity from exterior air)
  const floorSeal = outer.offset(0.5, 'Round', 2, 12).extrude(2).translate([0, 0, -1.85]);
  const swPlugs = r.keys.map(k => m.Manifold.cube([sw.hole + 1, sw.hole + 1, 24], true).transform(k.m as never).transform(r.plate as never));
  const bb = r.solid.boundingBox();
  const env = m.Manifold.cube([bb.max[0] - bb.min[0] + 40, bb.max[1] - bb.min[1] + 40, bb.max[2] - bb.min[2] + 40], true)
    .translate([(bb.min[0] + bb.max[0]) / 2, (bb.min[1] + bb.max[1]) / 2, (bb.min[2] + bb.max[2]) / 2]);
  const airPos = env.subtract(m.Manifold.union([r.solid, floorSeal, ...swPlugs])).decompose().filter(c => c.volume() > 100);
  assert.ok(airPos.length >= 2, `fix131 R261 cavity leaks to exterior (air pieces=${airPos.length})`);
  release(from);
  console.log('ok  fix131 styled pocket cleanPolys preserves reflex corners (R261 slit closed, cavity sealed)'); }
{ // bitcaps: deep on-board 'button' bits with guide tubes, 'shaft' and 'window' bits, Part.pieces, capClear
  const from = mark();
  const M = m.Manifold, I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const bPts = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) =>
    new Float32Array([x0, x1].flatMap(x => [y0, y1].flatMap(y => [z0, z1].flatMap(z => [x, y, z]))));
  const mergePts = (ps: Float32Array[]) => { const out = new Float32Array(ps.reduce((s, p) => s + p.length, 0)); let a = 0; for (const p of ps) { out.set(p, a); a += p.length; } return out; };
  const circ = (cx: number, cy: number, r: number, n = 24) => Array.from({ length: n }, (_, i) => [cx + r * Math.cos(2 * Math.PI * i / n), cy + r * Math.sin(2 * Math.PI * i / n)]).flat();
  const rect = (x0: number, x1: number, y0: number, y1: number) => [x0, y0, x1, y0, x1, y1, x0, y1];
  const toSolid = (g: { pos: Float32Array; idx: Uint32Array }) => new M(new m.Mesh({ numProp: 3, vertProperties: g.pos, triVerts: g.idx }));
  // Part.pieces keeps air over a low box free while single convex hull fills it
  { const tall = bPts(0, 30, 0, 30, 0, 15), low = bPts(50, 70, 0, 30, 0, 4), probe = M.cube([10, 10, 4]).translate([55, 10, 5]);
    const opP = openings(m, [{ id: 1, name: 'p', points: mergePts([tall, low]), pieces: [tall, low], matrix: I }], DEFAULTS);
    const opS = openings(m, [{ id: 2, name: 's', points: mergePts([tall, low]), matrix: I }], DEFAULTS);
    assert.ok(opP.grown[0].intersect(probe).volume() < 1e-3, 'pieces filled air over low box');
    assert.ok(opS.grown[0].intersect(probe).volume() > 50, 'single hull did not fill air over low box'); }
  // perfboard: 4 modules 32x50x15, two 6x6x4.3 tacts (button bits r=1.75, hi=4.3), pot body 9.5x11x6.5 (shaft bit d=6, 6.5..20, not in points)
  const perfPieces = [
    bPts(0, 32, 0, 50, 0, 15), bPts(34, 66, 0, 50, 0, 15), bPts(68, 100, 0, 50, 0, 15), bPts(102, 134, 0, 50, 0, 15),
    bPts(22, 28, -17, -11, 0, 4.3), bPts(52, 58, -17, -11, 0, 4.3), bPts(85.25, 94.75, -19.5, -8.5, 0, 6.5), bPts(0, 134, -22, 50, 0, 1.6),
  ];
  const perfBits: Bit[] = [
    { kind: 'button', plan: circ(25, -14, 1.75), lo: 0, hi: 4.3, what: 'btn A', on: true },
    { kind: 'button', plan: circ(55, -14, 1.75), lo: 0, hi: 4.3, what: 'btn B', on: true },
    { kind: 'shaft', plan: circ(90, -14, 3), lo: 6.5, hi: 20, on: true },
  ];
  const perfP = { ...DEFAULTS, mode: 'box' as const, shape: 'box' as const, wall: 2, headroom: 1 };
  const perfPart = (): Part => ({ id: 1, name: 'perfboard', points: mergePts(perfPieces), pieces: perfPieces, bits: perfBits, matrix: I });
  const r = box(m, perfP, [perfPart()]);
  assert.deepEqual(r.warn, [], `perfboard warnings: ${r.warn}`);
  assert.ok(r.caps, 'perfboard produced no caps');
  assert.deepEqual(r.capped?.map(c => [c.part, perfBits[c.bit].kind, c.d, c.df]), perfBits.flatMap(b => b.kind === 'button' ? [[1, 'button', 5, 8]] : []), 'the record of capped buttons does not name the two buttons');
  assert.equal(r.uncapped, undefined, `perfboard had uncapped: ${JSON.stringify(r.uncapped)}`);
  const lumps = toSolid(r.caps).decompose();
  assert.equal(lumps.length, 2, `expected 2 caps, got ${lumps.length}`);
  assert.ok(Math.abs(r.height - (15 + CLEAR + 1)) < 1e-3, `H=${r.height}, lid height must follow 15 mm modules not 20 mm shaft`);
  const outTop = r.solid.boundingBox().max[2];
  assert.ok(20 > outTop + 1, `shaft top 20 does not stand proud of outside top ${outTop}`);
  const partSolid = r.parts[0].hull!.transform(r.parts[0].matrix as never);
  for (const [bx, by] of [[25, -14], [55, -14]]) {
    const c = lumps.find(l => { const bb = l.boundingBox(); return Math.hypot((bb.min[0] + bb.max[0]) / 2 - bx, (bb.min[1] + bb.max[1]) / 2 - by) < 0.2; })!;
    assert.ok(c, `no cap over (${bx}, ${by})`);
    const pinVol = c.intersect(M.cube([10, 10, 0.2]).translate([bx - 5, by - 5, 4.35])).volume(), wantPin = 0.2 * Math.PI * 1.75 * 1.75;
    assert.ok(Math.abs(pinVol - wantPin) < 0.05 * wantPin && Math.abs(c.boundingBox().min[2] - 4.3) < 0.02, `cap pin not over plunger at (${bx}, ${by})`);
    assert.ok(Math.abs(c.boundingBox().max[2] - (outTop + 1)) < 0.02, 'cap top not outside top + 1');
    assert.ok(c.intersect(r.solid).volume() < 1e-3 && c.intersect(partSolid).volume() < 1e-3, 'cap intersects case or part at rest');
    assert.ok(c.translate([0, 0, FLANGE_AIR - 0.05]).intersect(r.solid).volume() < 1e-3, 'cap hits case inside FLANGE_AIR upward');
    assert.ok(c.translate([0, 0, FLANGE_AIR + 0.2]).intersect(r.solid).volume() > 0.5 && c.translate([0, 0, 5]).intersect(r.solid).volume() > 5, 'cap leaves upward past FLANGE_AIR');
    const plunger = M.cylinder(20, 1.75, 1.75, 48).translate([bx, by, 0]);
    assert.ok(c.translate([0, 0, -0.5]).intersect(r.solid).volume() < 1e-3 && c.translate([0, 0, -0.5]).intersect(partSolid.subtract(plunger)).volume() < 1e-3, '0.5 mm press hits case or tact cover');
    assert.ok(c.translate([0, 0, -0.5]).intersect(partSolid).volume() > 1, 'pressed pin misses plunger');
    assert.ok(c.translate([0, 0, -(CAP_PIN + 0.4)]).intersect(partSolid.subtract(plunger)).volume() > 1, 'cap leaves downward past travel');
    // guide tube & roof bore uses fit('slide', 0) = 0.3 -> rBore = 2.5 + 0.3 = 2.8, rTube = 2.8 + 1.2 = 4.0
    assert.ok(M.cylinder(14, 2.75, 2.75, 48).translate([bx, by, 6.2]).intersect(r.solid).volume() < 1e-3, 'guide bore tighter than slide fit (2.8)');
    assert.ok(M.cylinder(8, 2.9, 2.9, 48).translate([bx, by, 8]).intersect(r.solid).volume() > 1, 'guide bore wider than slide fit (2.8)');
  }
  const partWithShaft = partSolid.add(M.cylinder(13.5, 3, 3, 32).translate([90, -14, 6.5]));
  for (let dz = 0; dz <= 24; dz += 2) assert.ok(r.solid.translate([0, 0, dz]).intersect(partWithShaft).volume() < 1e-3, `case catches on part/shaft lifting ${dz} mm`);
  assert.ok(M.cylinder(20, 3 + CLEAR - 0.05, 3 + CLEAR - 0.05, 48).translate([90, -14, 6.5]).intersect(r.solid).volume() < 1e-3, 'shaft roof hole missing or tight');
  assert.ok(M.cylinder(2, 3 + CLEAR + 0.4, 3 + CLEAR + 0.4, 48).translate([90, -14, r.height]).intersect(r.solid).volume() > 1, 'shaft roof hole too wide');
  assert.ok(checkFile('perf_case.stl', stl(r.body, false)).ok && checkFile('perf_lid.stl', stl(r.bottom, false)).ok && checkFile('perf_caps.stl', stl(flat(r.caps), false)).ok, 'perfboard STLs invalid');
  // a part without pieces (single convex hull) keeps plain hole with no cap and no warning
  { const rNoP = box(m, perfP, [{ id: 1, name: 'singlehull', points: mergePts(perfPieces), bits: perfBits, matrix: I }]);
    assert.ok(!rNoP.caps && rNoP.warn.length === 0, `single-hull part got cap or warn: ${rNoP.warn}`); }
  // sliding lid sees 'shaft' bit and refuses caps
  { const rs = box(m, { ...perfP, lid: 'slide' }, [perfPart()]);
    assert.ok(rs.warn.some(w => /stands up through the sliding lid/.test(w)) && !rs.caps && rs.warn.some(w => /btn A.*sliding lid/.test(w)), `slide lid shaft/cap: ${rs.warn}`);
    assert.deepEqual(rs.uncapped, [{ part: 1, bit: 0, by: 'the sliding lid' }, { part: 1, bit: 1, by: 'the sliding lid' }], `slide uncapped: ${JSON.stringify(rs.uncapped)}`); }
  // 'window' rect bit: cut straight up (grown 0.4), never capped
  { const rw = box(m, { ...DEFAULTS, mode: 'box', shape: 'box' }, [{ id: 1, name: 'win', points: bPts(-25, 25, -15, 15, 0, 10), matrix: I, bits: [{ kind: 'window', plan: rect(-10, 10, -5, 5), lo: 2, hi: 2.5, on: true }] }]);
    assert.ok(!rw.caps && rw.warn.length === 0, `window bit capped or warned: ${rw.warn}`);
    assert.ok(M.cube([20 + 2 * CLEAR - 0.1, 9, 20], true).translate([0, 0, rw.height + 1]).intersect(rw.solid).volume() < 1e-3 && M.cube([19, 10 + 2 * CLEAR - 0.1, 20], true).translate([0, 0, rw.height + 1]).intersect(rw.solid).volume() < 1e-3, 'window cut blocked');
    assert.ok(M.cube([20 + 2 * CLEAR + 1, 10 + 2 * CLEAR + 1, 2], true).translate([0, 0, rw.height + 1]).intersect(rw.solid).volume() > 5, 'window cut too wide'); }
  // crowded variants: no cap, plain hole stays, warning names button and blocker (own piece, other part, another opening, another cap)
  { const cp = [...perfPieces]; cp[4] = bPts(22, 28, -6, 0, 0, 4.3);
    const rc = box(m, perfP, [{ id: 1, name: 'perfboard', points: mergePts(cp), pieces: cp, bits: [{ kind: 'button', plan: circ(25, -3, 1.75), lo: 0, hi: 4.3, what: 'btn A', on: true }, perfBits[1], perfBits[2]], matrix: I }]);
    assert.ok(rc.caps && toSolid(rc.caps).decompose().length === 1 && rc.warn.some(w => /btn A/.test(w) && /piece 0 of Perfboard/.test(w)), `own-piece blocker: ${rc.warn}`);
    assert.deepEqual(rc.uncapped, [{ part: 1, bit: 0, by: 'piece 0 of Perfboard', piece: 0 }], `own-piece uncapped: ${JSON.stringify(rc.uncapped)}`);
    assert.ok(M.cylinder(20, 1.75, 1.75, 32).translate([25, -3, 4.3]).intersect(rc.solid).volume() < 1e-3, 'crowded button lost plain hole');
    const ro = box(m, perfP, [{ id: 1, name: 'btnboard', points: bPts(0, 30, 0, 30, 0, 4.3), pieces: [bPts(0, 30, 0, 30, 0, 4.3)], matrix: I, bits: [{ kind: 'button', plan: circ(15, 15, 1.75), lo: 0, hi: 4.3, what: 'reset', on: true }] }, { id: 2, name: 'tall tower', points: bPts(18.5, 28, 10, 20, 0, 15), matrix: I }]);
    assert.ok(!ro.caps && ro.warn.some(w => /reset/.test(w) && /Tall tower/.test(w)), `other-part blocker: ${ro.warn}`);
    assert.deepEqual(ro.uncapped, [{ part: 1, bit: 0, by: 'Tall tower' }], `other-part uncapped: ${JSON.stringify(ro.uncapped)}`);
    const rOpen = box(m, perfP, [{ id: 1, name: 'board', points: bPts(0, 40, 0, 40, 0, 15), pieces: [bPts(0, 40, 0, 10, 0, 15), bPts(0, 40, 10, 40, 0, 4.3)], matrix: I, bits: [{ kind: 'button', plan: circ(20, 25, 1.75), lo: 0, hi: 4.3, what: 'sw1', on: true }, { kind: 'window', plan: rect(24, 30, 22, 28), lo: 4.3, hi: 5, on: true }] }]);
    assert.ok(!rOpen.caps && rOpen.warn.some(w => /sw1/.test(w) && /another opening/.test(w)), `opening blocker: ${rOpen.warn}`);
    assert.deepEqual(rOpen.uncapped, [{ part: 1, bit: 0, by: 'another opening' }], `opening uncapped: ${JSON.stringify(rOpen.uncapped)}`);
    // two buttons at 6.5 mm: both blocked, uncapped names both with by 'another cap'
    const rCap = box(m, perfP, [{ id: 1, name: 'board', points: bPts(0, 40, 0, 40, 0, 15), pieces: [bPts(0, 40, 0, 10, 0, 15), bPts(0, 40, 10, 40, 0, 4.3)], matrix: I, bits: [{ kind: 'button', plan: circ(16, 25, 1.75), lo: 0, hi: 4.3, what: 'left', on: true }, { kind: 'button', plan: circ(22.5, 25, 1.75), lo: 0, hi: 4.3, what: 'right', on: true }] }]);
    assert.ok(!rCap.caps && !rCap.capped && rCap.warn.some(w => /left/.test(w) && /another cap/.test(w)) && rCap.warn.some(w => /right/.test(w) && /another cap/.test(w)), `cap blocker: ${rCap.warn}`);
    assert.deepEqual(rCap.uncapped, [{ part: 1, bit: 0, by: 'another cap' }, { part: 1, bit: 1, by: 'another cap' }], `cap blocker uncapped: ${JSON.stringify(rCap.uncapped)}`); }
  // lone button cap unchanged from 2fa8a06 (flange and volume)
  { const soloP = [bPts(0, 40, 0, 10, 0, 15), bPts(0, 40, -20, 10, 0, 1.6), bPts(17, 23, -13, -7, 0, 3.5)];
    const rSolo = box(m, perfP, [{ id: 1, name: 'solo', points: mergePts(soloP), pieces: soloP, bits: [{ kind: 'button', plan: circ(20, -10, 1.75), lo: 3.5, hi: 4.3, what: 'solo', on: true }], matrix: I }]);
    assert.deepEqual(rSolo.warn, []); assert.equal(rSolo.uncapped, undefined); assert.ok(rSolo.caps && rSolo.capped?.length === 1);
    const soloSolid = toSolid(rSolo.caps), sb = soloSolid.boundingBox();
    assert.ok(Math.abs(rSolo.capped[0].df - 8) < 1e-6 && Math.abs((sb.max[0] - sb.min[0]) - 8) < 1e-4, `lone cap flange changed: ${rSolo.capped[0].df}`);
    assert.ok(Math.abs(soloSolid.volume() - 320.19380321955356) < 1e-3, `lone cap volume changed: ${soloSolid.volume()}`); }
  // 8-button row at 7.62 mm (3-hole perfboard pitch): merged guide tubes, narrowed flanges, all 8 capped
  { const pitch = 7.62, xs = Array.from({ length: 8 }, (_, k) => 10 + k * pitch);
    const cylPts = (cx: number, cy: number, r: number, z0: number, z1: number, n = 24) => {
      const pts: number[] = [];
      for (const z of [z0, z1]) for (let i = 0; i < n; i++) pts.push(cx + r * Math.cos(2 * Math.PI * i / n), cy + r * Math.sin(2 * Math.PI * i / n), z);
      return new Float32Array(pts);
    };
    const rowPieces = [
      bPts(0, 74, -22, 30, 0, 1.6), bPts(0, 74, 0, 30, 0, 15),
      ...xs.map(bx => bPts(bx - 3, bx + 3, -17, -11, 0, 3.5)),
      ...xs.map(bx => cylPts(bx, -14, 1.75, 3.5, 4.3)),
    ];
    const rowBits: Bit[] = xs.map((bx, k) => ({ kind: 'button', plan: circ(bx, -14, 1.75), lo: 3.5, hi: 4.3, what: `btn ${k + 1}`, on: true }));
    const rRow = box(m, perfP, [{ id: 1, name: 'row8', points: mergePts(rowPieces), pieces: rowPieces, bits: rowBits, matrix: I }]);
    assert.deepEqual(rRow.warn, [], `8-button row warnings: ${rRow.warn}`);
    assert.equal(rRow.uncapped, undefined, `8-button row uncapped: ${JSON.stringify(rRow.uncapped)}`);
    assert.ok(rRow.caps && rRow.capped?.length === 8, `expected 8 capped, got ${rRow.capped?.length}`);
    const wantDf = pitch - 2 * fit('slide', 0);
    for (const c of rRow.capped) assert.ok(Math.abs(c.df - wantDf) < 1e-6, `row cap df=${c.df} expected ${wantDf}`);
    const rowLumps = toSolid(rRow.caps).decompose();
    assert.equal(rowLumps.length, 8, `expected 8 cap solids, got ${rowLumps.length}`);
    const minGap = 2 * fit('slide', 0) - 0.01;
    const rowProjs = rowLumps.map(l => l.project());
    for (let i = 0; i < rowLumps.length; i++) for (let j = i + 1; j < rowLumps.length; j++)
      assert.ok(rowProjs[i].offset(minGap, 'Round').intersect(rowProjs[j]).area() < 1e-6, `caps ${i} and ${j} closer than ${minGap} mm`);
    for (const c of rowLumps) {
      assert.ok(c.intersect(rRow.solid).volume() < 1e-3, 'row cap intersects case at rest');
      assert.ok(c.translate([0, 0, FLANGE_AIR - 0.05]).intersect(rRow.solid).volume() < 1e-3, 'row cap hits case inside FLANGE_AIR');
      assert.ok(c.translate([0, 0, FLANGE_AIR + 0.2]).intersect(rRow.solid).volume() > 0.5, 'row cap leaves upward past FLANGE_AIR');
    }
    for (let k = 0; k < xs.length - 1; k++) {
      const wall = rRow.solid.intersect(M.cube([pitch, 0.1, 1]).translate([xs[k], -14.05, 10])).volume() / 0.1;
      assert.ok(wall >= RIM.wide && Math.abs(wall - (pitch - 2 * 2.8)) < 0.05, `bore wall between ${k} and ${k + 1}: ${wall.toFixed(3)} mm`);
    } }
  // shallow button (top within w*w/64): no cap, no warning
  { const rSh = box(m, { ...DEFAULTS, mode: 'box', shape: 'box', headroom: 0, wall: 1.6 }, [{ id: 1, name: 'shallow', points: bPts(-20, 20, -20, 20, 0, 10), pieces: [bPts(-20, 20, -20, 20, 0, 10)], matrix: I, bits: [{ kind: 'button', plan: rect(-6, 6, -6, 6), lo: 0, hi: 10, on: true }] }]);
    assert.ok(!rSh.caps && rSh.warn.length === 0, `shallow button: caps=${!!rSh.caps} warn=${rSh.warn}`); }
  // capClear keeps octagonal wire-room cutout clear of tube and flange (and grows with tol when rTube > df/2)
  { const rc = capClear(3.5, 0), wedges: Float32Array[] = [];
    assert.ok(Math.abs(rc - (4.55 + Math.SQRT2 * CLEAR)) < 1e-6 && Math.abs(capClear(3.5, 0.2) - (4.95 + Math.SQRT2 * CLEAR)) < 1e-6, `capClear values: ${rc}, ${capClear(3.5, 0.2)}`);
    for (let k = 0; k < 8; k++) {
      const a0 = k * Math.PI / 4, a1 = (k + 1) * Math.PI / 4, rIn = rc / Math.cos(Math.PI / 8), pts: number[] = [];
      for (const z of [4.3, 14]) for (const [a, rad] of [[a0, rIn], [a1, rIn], [a1, 20], [a0, 20]]) pts.push(20 + rad * Math.cos(a), 25 + rad * Math.sin(a), z);
      wedges.push(new Float32Array(pts));
    }
    const wp = [bPts(0, 40, 0, 10, 0, 15), bPts(0, 40, 10, 40, 0, 4.3), ...wedges];
    const rw = box(m, perfP, [{ id: 1, name: 'wired', points: mergePts(wp), pieces: wp, matrix: I, bits: [{ kind: 'button', plan: circ(20, 25, 1.75), lo: 0, hi: 4.3, what: 'ok', on: true }] }]);
    assert.ok(rw.caps && rw.warn.length === 0, `capClear cutout failed: ${rw.warn}`); }
  release(from);
  console.log('ok  bitcaps: perfboard caps + guide tubes + shaft + window + pieces + crowded blockers + shallow + capClear'); }
{ // fix134: (1) Organic & Classic curved rows keep switch plates / clip seats whole (R087, R223 bare); (2) button / encoder press posts stay clear of keycaps on reverse bowls (R234, R055)
  const from = mark();
  const boxPts = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) =>
    [x0, x1].flatMap(x => [y0, y1].flatMap(y => [z0, z1].flatMap(z => [x, y, z])));
  const boxK = (k: { m: number[] }, wide: [number, number], lo: number, hi: number) =>
    m.Manifold.cube([...wide, hi - lo], true).translate([0, 0, (lo + hi) / 2]).transform(k.m as never);

  // Item 1: Organic (R087) and Classic (R223) bare + Poly with overhanging part (R191) — every key's clip collar and N/S clip ledges stay as whole as soft 0
  for (const { name, p, ps } of [
    { name: 'R087', p: settle({ ...DEFAULTS, finish: 'organic', sw: 'choc', screw: 'm2', preset: 'preonic/rev3', tent: 0, tilt: 14, bowl: -25, dish: -6, plate: 3.6, rim: 5.5, gap: 1.5, wall: 2.2, floor: 2.2, lip: 4, fit: 0.4, screws: 2, clips: 4, soft: 4 }), ps: [] as Part[] },
    { name: 'R223', p: settle({ ...DEFAULTS, finish: 'classic', sw: 'mx', screw: 'm2', preset: 'shellsmith/deck', tent: 0, tilt: 5, bowl: -19, dish: -7, plate: 3.6, rim: 0, gap: 1.25, wall: 3.6, floor: 3.4, lip: 3, fit: 0.25, screws: 6, insert: 1, clips: 4, soft: 2 }), ps: [] as Part[] },
    { name: 'R191', p: settle({ ...DEFAULTS, finish: 'poly', sw: 'mx', screw: 'm2', preset: 'shellsmith/deck', tent: 0, tilt: 14, bowl: -19, dish: -9, plate: 4, rim: 1.5, gap: 1.75, wall: 2, floor: 2.2, lip: 6, fit: 0.15, screws: 3, insert: 1, clips: 6, soft: 6 }),
      ps: [{ id: 1, name: '3xAA Battery', port: 0, points: new Float32Array(boxPts(-28.702, 28.702, -24.511, 24.511, -8.255, 8.255)), matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 35.195, 117.208, -13.255, 1] }] as Part[] },
  ]) {
    const f = mark();
    const rS = build(m, p, ps.map(q => ({ ...q, hull: undefined }))), r0 = build(m, { ...p, soft: 0 }, ps.map(q => ({ ...q, hull: undefined }))), sw = SWITCHES[p.sw], h2 = sw.hole / 2;
    for (let ki = 0; ki < rS.keys.length; ki++) {
      const kS = rS.keys[ki], k0 = r0.keys[ki];
      const collar = (k: { m: number[] }, pl: number[]) =>
        boxK(k, [sw.hole + 1.9, sw.hole + 1.9], -sw.lip, -0.05)
          .subtract(boxK(k, [sw.hole + 0.1, sw.hole + 0.1], -sw.lip - 0.1, 0.05))
          .transform(pl as never);
      const cS = collar(kS, rS.plate), c0 = collar(k0, r0.plate);
      const fS = rS.solid.intersect(cS).volume() / cS.volume(), f0 = r0.solid.intersect(c0).volume() / c0.volume();
      assert.ok(fS >= f0 - 0.02, `fix134 ${name} key[${ki}] clip collar eaten: ${fS.toFixed(3)} vs plain ${f0.toFixed(3)}`);
      for (const sy of [1, -1]) {
        const ledge = (k: { m: number[] }, pl: number[]) =>
          m.Manifold.cube([sw.hole - 1, 0.9, sw.lip - 0.05], true)
            .translate([0, sy * (h2 + 0.5), -(sw.lip + 0.05) / 2])
            .transform(k.m as never).transform(pl as never);
        const lS = ledge(kS, rS.plate), l0 = ledge(k0, r0.plate);
        const lfS = rS.solid.intersect(lS).volume() / lS.volume(), lf0 = r0.solid.intersect(l0).volume() / l0.volume();
        assert.ok(lfS >= lf0 - 0.02, `fix134 ${name} key[${ki}] clip ledge eaten: ${lfS.toFixed(3)} vs plain ${lf0.toFixed(3)}`);
      }
    }
    release(f);
  }

  // Item 2: Button / encoder press posts clear keycaps on reverse bowls (R234 Organic, R055 Classic)
  { const f = mark();
    const p = settle({ ...DEFAULTS, finish: 'organic', sw: 'mx', screw: 'm2', preset: 'zsa/moonlander', tent: 16, tilt: -12, bowl: -25, dish: 0, plate: 4, rim: 0.5, gap: 3.25, wall: 2.8, floor: 3.6, lip: 4, fit: 0.15, screws: 6, insert: 1, clips: 5, hinge: 1, soft: 11 });
    const qBtn: Part = {
      id: 1, name: 'Tactile switch 6x6', port: 0, stem: 2.2, under: -1.9,
      points: new Float32Array([...boxPts(-3.586, 3.586, -3, 3, -5.4, 2.2), ...boxPts(-1.7, 1.7, -1.7, 1.7, 2.2, 5.4)]),
      matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 12.841, 122.27, -4.9, 1],
    };
    const r = build(m, p, [qBtn]), sw = SWITCHES[p.sw];
    let hit = 0;
    for (const k of r.keys) {
      const c = boxK(k, [sw.keycap[0] + ((k.w ?? 1) - 1) * p.pitch + 0.2, sw.keycap[1] + ((k.h ?? 1) - 1) * p.pitch + 0.2], 0.05, sw.top + 8).transform(r.plate as never);
      hit += r.base.intersect(c).volume();
    }
    assert.ok(hit < 0.05, `fix134 R234 press post hits keycap (${hit.toFixed(2)} mm³)`);
    assert.ok(r.warn.some(w => w.includes('has no room for a post under it')), `fix134 R234 missing noPost warning: ${JSON.stringify(r.warn)}`);
    release(f); }
  { const f = mark();
    const p = settle({ ...DEFAULTS, finish: 'classic', sw: 'mx', screw: 'm25', preset: 'preonic/rev3', tent: 0, tilt: 12, bowl: 0, dish: -9, plate: 2, rim: 8.5, gap: 2.5, wall: 3.4, floor: 1.8, lip: 3, fit: 0.2, screws: 7, insert: 1, clips: 6, soft: 12 });
    const qBtn: Part = {
      id: 1, name: 'Tactile switch 12x12', port: 0, stem: 1.529, under: -2.371,
      points: new Float32Array([...boxPts(-6.97, 6.97, -6, 6, -6.029, 1.529), ...boxPts(-2.2, 2.2, -2.2, 2.2, 1.529, 6.029)]),
      matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 223.822, 37.95, -4.029, 1],
    };
    const qEnc: Part = {
      id: 2, name: 'Rotary encoder', port: 0, stem: -1.55, under: -6.15,
      points: new Float32Array([...boxPts(-7.5, 7.5, -6.1, 6.1, -10.15, -1.55), ...boxPts(-3, 3, -3, 3, -1.55, 10.15)]),
      matrix: [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 222.562, 22.95, -0.95, 1],
    };
    const r = build(m, p, [qBtn, qEnc]), sw = SWITCHES[p.sw];
    let hit = 0;
    for (const k of r.keys) {
      const c = boxK(k, [sw.keycap[0] + ((k.w ?? 1) - 1) * p.pitch + 0.2, sw.keycap[1] + ((k.h ?? 1) - 1) * p.pitch + 0.2], 0.05, sw.top + 8).transform(r.plate as never);
      hit += r.base.intersect(c).volume();
    }
    assert.ok(hit < 0.05, `fix134 R055 press post hits keycap (${hit.toFixed(2)} mm³)`);
    assert.equal(r.warn.filter(w => w.includes('has no room for a post under it')).length, 2, `fix134 R055 expected 2 noPost warnings: ${JSON.stringify(r.warn)}`);
    release(f); }

  release(from);
  console.log('ok  fix134 styled curved-row clips (R087/R223) and reverse-bowl press posts (R234/R055)'); }
{ // fix136: (item 6) styled bottom screw tap stays under solid roof (R081); (item 4) panel jack nut bulkhead leaves no <0.8 mm roll skin or U-channel curtain (TA004/TA014); (item 5) low horizontal port opens cleanly to z=0 without a thin bed bridge (TD106/R196)
  const from = mark();
  const boxPts = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) =>
    new Float32Array([x0, x1].flatMap(x => [y0, y1].flatMap(y => [z0, z1].flatMap(z => [x, y, z]))));
  const trsPts = () => {
    const pts: number[] = [];
    for (const y of [-13.8, 9.8]) for (const [x, z] of [[-4.6, -2.5], [4.6, -2.5], [4.6, 2.5], [-4.6, 2.5], [-2.5, -4], [2.5, -4], [2.5, 4], [-2.5, 4]]) pts.push(x, y, z);
    for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2; pts.push(Math.cos(a) * 3.15, 13.8, Math.sin(a) * 3.15); }
    return new Float32Array(pts);
  };
  // Item 6: R081 organic s7 with tilted E-Ink window — every screw tap has solid roof above it
  { const f = mark();
    const p = settle({ ...DEFAULTS, finish: 'organic', sw: 'low', screw: 'm3', preset: 'maple_computing/minidox/rev1', tent: 13, tilt: 15, bowl: 9, dish: 12, plate: 4, rim: 0, gap: 1, wall: 1.6, floor: 3.2, lip: 3.5, fit: 0.3, screws: 7, clips: 3, gone: [15], soft: 7 });
    const r = build(m, p, [{ id: 1, name: '4778 2.9 inch E-Ink Featherwing', port: -1, points: boxPts(-41.03, 41.03, -23.62, 23.62, -2.84, 3.34), matrix: [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, -32.019, 88.612, -4.335, 1] }]);
    const sDef = SCREWS[p.screw], pr = Math.max(0.35, sDef.tap * 0.6);
    assert.equal(r.screws.length, 7, `fix136 R081 screws=${r.screws.length}`);
    for (const [x, y] of r.screws) {
      const rv = r.solid.intersect(m.Manifold.cylinder(200, pr, pr, 16).translate([x, y, sDef.tall + 0.5])).volume();
      assert.ok(rv >= 0.5 * Math.PI * pr * pr, `fix136 R081 screw at (${x.toFixed(1)},${y.toFixed(1)}) has no roof (${rv.toFixed(3)} mm³)`);
    }
    release(f); }
  // Item 4: TA004 top-roll skin & TA014 U-channel curtain around panel-mount TRS jack
  { const f = mark();
    const p = settle({ ...DEFAULTS, finish: 'organic', sw: 'low', screw: 'm3', preset: 'splitkb/kyria/rev3', tent: 27, tilt: 8, bowl: -9, dish: 6, plate: 3, rim: 5, gap: 1, wall: 3.2, floor: 1.8, lip: 5, fit: 0.25, screws: 6, clips: 3, soft: 7 });
    const r = build(m, p, [{ id: 1, name: '3692 TRS Jack', port: -2, mount: [6.3, 4], points: trsPts(), matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 3.334, 94.298, -8, 1] }]);
    const sl = r.solid.slice(75.5).intersect(m.CrossSection.square([34, 34], true).translate([5, 100]));
    const a = sl.isEmpty() ? 0 : sl.subtract(sl.offset(-0.4, 'Miter', 2).offset(0.4, 'Miter', 2)).area();
    assert.ok(a < 0.5, `fix136 TA004 top-roll thin wall: ${a.toFixed(2)} mm²`);
    release(f); }
  { const f = mark();
    const p = settle({ ...DEFAULTS, finish: 'organic', sw: 'mx', screw: 'm3', preset: 'draculad', tent: 10, tilt: 1, bowl: -21, dish: -2, plate: 3, rim: 7, gap: 1, wall: 1.8, floor: 3.2, lip: 4.5, fit: 0.25, screws: 5, clips: 3, soft: 10 });
    const r = build(m, p, [{ id: 1, name: '3692 TRS Jack', port: -2, mount: [6.3, 4], points: trsPts(), matrix: [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, -23.134, -0.611, -8, 1] }]);
    const box2 = m.CrossSection.square([36, 36], true).translate([-24, -0.5]);
    for (const z of [43, 46, 47.5, 48.5]) {
      const sl = r.solid.slice(z).intersect(box2);
      const a = sl.isEmpty() ? 0 : sl.subtract(sl.offset(-0.4, 'Miter', 2).offset(0.4, 'Miter', 2)).area();
      assert.ok(a < 0.5, `fix136 TA014 U-channel curtain at z=${z}: ${a.toFixed(2)} mm²`);
    }
    release(f); }
  // Item 5: TD106 & R196 low horizontal USB port opens cleanly to z=0 (no <0.8 mm bed bridge)
  { const f = mark();
    const kbPts = boxPts(-17.09, 17.09, -8.89, 8.89, -2.38, 2.38);
    const p106 = settle({ ...DEFAULTS, finish: 'poly', sw: 'low', screw: 'm2', preset: '', cols: 7, rows: 3, inner: 3, thumbs: 1, splay: 7.5, tent: 0, tilt: -2, bowl: -8, dish: -2, plate: 3, rim: 10, gap: 1.5, wall: 1.6, floor: 2, lip: 2, fit: 0.25, screws: 7, clips: 3, gone: [2], soft: 5, lift: 22.8 });
    const r106 = build(m, p106, [{ id: 1, name: '5302 KB2040', port: -3, points: kbPts, matrix: [0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 39.151, 14.594, -16.718, 1] }]);
    const br106 = r106.solid.slice(0.15).subtract(r106.solid.slice(1.2)).intersect(m.CrossSection.square([40, 40], true).translate([37, 35])).area();
    assert.ok(br106 < 1.5, `fix136 TD106 z=0 port bridge: ${br106.toFixed(2)} mm²`);
    const p196 = settle({ ...DEFAULTS, finish: 'classic', sw: 'low', screw: 'm25', preset: 'ferris/sweep', tent: 0, tilt: -2, bowl: 18, dish: 0, plate: 2.2, rim: 10, gap: 2, wall: 3.2, floor: 2.4, lip: 3.5, fit: 0.3, cradle: 0, screws: 2, clips: 4, hinge: 1, soft: 5 });
    const r196 = build(m, p196, [
      { id: 1, name: '5302 KB2040', port: -3, points: kbPts, matrix: [0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, -10.255, 36.622, -5.585, 1] },
      { id: 2, name: '3692 TRS Jack', port: -2, mount: [6.3, 4], points: trsPts(), matrix: [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, -18.255, 10.476, -7.2, 1] },
    ]);
    const br196 = r196.solid.slice(0.15).subtract(r196.solid.slice(1.2)).area();
    assert.ok(br196 < 0.1, `fix136 R196 z=0 port bridge: ${br196.toFixed(2)} mm²`);
    release(f); }
  release(from);
  console.log('ok  fix136 styled screw roof (R081), jack bulkhead walls (TA004/TA014), and z=0 port sills (TD106/R196)'); }
{ // fix138 item 1: button(q) keepClips (R137), stabilizer seats in keyClipBoxes (R191), bare Poly/Organic bowl clip seats (R167, R402)
  const from = mark();
  const boxPts = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) =>
    [x0, x1].flatMap(x => [y0, y1].flatMap(y => [z0, z1].flatMap(z => [x, y, z])));
  const minClipStab = (p: Params, ps: Part[]) => {
    const r = build(m, p, ps.map(q => ({ ...q, hull: undefined }))), sw = SWITCHES[p.sw], hs = sw.hole / 2;
    let minC = 1, minS = 1;
    for (const k of r.keys) {
      for (const [w, h, ox, oy] of [[1, sw.hole - 0.4, -(hs + 0.5), 0], [1, sw.hole - 0.4, hs + 0.5, 0], [sw.hole - 0.4, 1, 0, -(hs + 0.5)], [sw.hole - 0.4, 1, 0, hs + 0.5]]) {
        const s = m.Manifold.cube([w, h, sw.lip], true).translate([ox, oy, -sw.lip / 2]).transform(k.m as never).transform(r.plate as never);
        minC = Math.min(minC, r.solid.intersect(s).volume() / s.volume());
      }
      for (const sx of stabsOf(k, p.sw)) {
        for (const oy of [-0.62 - 12.3 / 2 - 0.5, -0.62 + 12.3 / 2 + 0.5]) {
          const s = m.Manifold.cube([6.75 - 0.4, 1, sw.lip], true).translate([sx, oy, -sw.lip / 2]).transform(k.m as never).transform(r.plate as never);
          minS = Math.min(minS, r.solid.intersect(s).volume() / s.volume());
        }
      }
    }
    return { minC, minS };
  };
  // R137: button(q) EC11 encoder must not eat switch clip seat below it
  { const f = mark();
    const p = settle({ ...DEFAULTS, finish: 'poly', sw: 'choc', screw: 'm3', preset: 'ergodox_ez/base', tent: 34, tilt: 4, dish: -8.5, plate: 3.2, rim: 0, gap: 2.25, wall: 2.2, floor: 3.6, lip: 2, fit: 0.15, screws: 8, insert: 1, clips: 5, soft: 8 });
    const enc: Part = { id: 1, name: 'Rotary encoder (EC11-style)', port: 0, stem: -1.55, under: -6.15,
      points: new Float32Array([...boxPts(-7.5, 7.5, -6.1, 6.1, -10.15, -1.55), ...boxPts(-3, 3, -3, 3, -1.55, 10.15)]),
      matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -11.142, 105.149, -2.15, 1] };
    const { minC } = minClipStab(p, [enc]);
    assert.ok(minC >= 0.90, `fix138 item1 R137 EC11 clip=${minC.toFixed(3)}`);
    release(f); }
  // R191: stabilizer seats kept under overhanging part
  { const f = mark();
    const p = settle({ ...DEFAULTS, finish: 'poly', sw: 'mx', screw: 'm2', preset: 'shellsmith/deck', tent: 0, tilt: 14, bowl: -19, dish: -9, plate: 4, rim: 1.5, gap: 1.75, wall: 2, floor: 2.2, lip: 6, fit: 0.15, screws: 3, insert: 1, clips: 6, soft: 6 });
    const feather: Part = { id: 1, name: 'Feather', port: -3, points: new Float32Array(boxPts(-25.4, 25.4, -11.4, 11.4, -4, 4)),
      matrix: [0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 241.624, 120.825, -8.495, 1] };
    const { minS } = minClipStab(p, [feather]);
    assert.ok(minS >= 0.90, `fix138 item1 R191 stab=${minS.toFixed(3)}`);
    release(f); }
  // R167 bare Poly & R402 bare Organic bowls keep clip seats >= 0.90
  { const f = mark();
    const p167 = settle({ ...DEFAULTS, finish: 'poly', sw: 'choc', screw: 'm25', preset: 'keebio/iris/rev4', tent: 32, tilt: -14, bowl: -18, dish: -11, plate: 3.6, rim: 2.5, gap: 1.25, wall: 3.8, floor: 1.6, lip: 4.5, fit: 0.45, screws: 2, insert: 1, clips: 6, soft: 8 });
    assert.ok(minClipStab(p167, []).minC >= 0.90, 'fix138 item1 R167 bare poly clip');
    const p402 = settle({ ...DEFAULTS, finish: 'organic', sw: 'mx', screw: 'm3', preset: '', cols: 7, rows: 3, inner: 1, thumbs: 3, thumbRows: 3, splay: 2.5, tent: 0, tilt: 20, bowl: 24, dish: 8.5, thumbX: -2, thumbY: 6, thumbRot: 16, thumbFan: 3, thumbDrop: 12, plate: 3.4, rim: 0, gap: 2.75, wall: 3, floor: 2, lip: 0, fit: 0.3, screws: 6, insert: 1, clips: 2, soft: 11 });
    assert.ok(minClipStab(p402, []).minC >= 0.90, 'fix138 item1 R402 bare organic clip');
    release(f); }
  release(from);
  console.log('ok  fix138 item 1: button/stab keepClips (R137/R191) and bare bowl clip seats (R167/R402)'); }
{ // fix138 item 2: styled bottom lip never clashes with or jams against low body (R226)
  const from = mark();
  const boxPts = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) =>
    new Float32Array([x0, x1].flatMap(x => [y0, y1].flatMap(y => [z0, z1].flatMap(z => [x, y, z]))));
  const p = settle({ ...DEFAULTS, finish: 'classic', sw: 'low', screw: 'm3', preset: 'lily58/rev1', tent: 0, tilt: 4, bowl: 24, dish: 0, plate: 2, rim: 1.5, gap: 1, wall: 3, floor: 1.8, lip: 5, fit: 0.5, screws: 1, clips: 1, soft: 3 });
  const feather: Part = { id: 1, name: 'Feather', port: -3, points: boxPts(-25.4, 25.4, -11.4, 11.4, -4, 4), matrix: [0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, -2.9275, 75.956, -6.495, 1] };
  const r = build(m, p, [feather]);
  assert.ok(r.solid.intersect(r.base).volume() < 1e-3, `fix138 item2 R226 body∩bot=${r.solid.intersect(r.base).volume().toFixed(3)}`);
  for (const dz of [0.5, 2, 5]) assert.ok(r.solid.translate([0, 0, dz]).intersect(r.base).volume() < 1e-3, `fix138 item2 R226 lift jam at dz=+${dz}`);
  release(from);
  console.log('ok  fix138 item 2: styled bottom lip clears low body (R226)'); }
{ // fix138 item 3: panel jack bulkhead keeps clamping ring under negative bowl where overBot was cut by the jack (R339)
  const from = mark();
  const trsPts = (() => {
    const pts: number[] = [];
    for (const y of [-13.8, 9.8]) for (const [x, z] of [[-4.6, -2.5], [4.6, -2.5], [4.6, 2.5], [-4.6, 2.5], [-2.5, -4], [2.5, -4], [2.5, 4], [-2.5, 4]]) pts.push(x, y, z);
    for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2; pts.push(Math.cos(a) * 3.15, 13.8, Math.sin(a) * 3.15); }
    return new Float32Array(pts);
  })();
  const p = settle({ ...DEFAULTS, finish: 'organic', sw: 'mx', screw: 'm25', preset: '', cols: 7, rows: 4, thumbs: 3, thumbRows: 3, splay: 10.5, tent: 0, tilt: -13, bowl: -8, dish: 0, thumbX: 8.5, thumbY: -3.5, thumbRot: -14, thumbFan: 21, thumbDrop: 9.5, thumbRoll: 12, plate: 3.2, rim: 5.5, gap: 2.75, wall: 3.2, floor: 2.4, lip: 2, fit: 0.15, screws: 6, insert: 1, clips: 3, soft: 10 });
  const trs: Part = { id: 1, name: '3692 TRS Jack', port: -2, mount: [6.3, 4], points: trsPts, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -14.76, 45.558, -8.2, 1] };
  const r = build(m, p, [trs]);
  const ring = m.Manifold.cylinder(1.2, 5.15, 5.15, 32).subtract(m.Manifold.cylinder(1.4, 3.5, 3.5, 32).translate([0, 0, -0.1]))
    .rotate([-90, 0, 0]).translate([0, 13.8 - (4 - 0.35) + 0.1, 0]).transform(trs.matrix as never).transform(r.plate as never);
  const clampFrac = r.solid.add(r.base).intersect(ring).volume() / ring.volume();
  assert.ok(clampFrac >= 0.90, `fix138 item3 R339 clampFrac=${clampFrac.toFixed(3)}`);
  assert.ok(r.solid.intersect(r.base).volume() < 1e-3, 'fix138 item3 R339 body∩bot');
  release(from);
  console.log('ok  fix138 item 3: panel jack bulkhead keeps clamping ring under negative bowl (R339)'); }
{ // fix138 item 4: keepClips only keeps seats where plain has them so styled lift-off never jams worse than plain (R193)
  const from = mark();
  const boxPts = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) =>
    new Float32Array([x0, x1].flatMap(x => [y0, y1].flatMap(y => [z0, z1].flatMap(z => [x, y, z]))));
  const p = settle({ ...DEFAULTS, finish: 'classic', sw: 'choc', screw: 'm2', preset: 'sofle/rev1', tent: 19, tilt: -3, bowl: -17, dish: 2.5, thumbX: -2, thumbY: -4.5, thumbRot: -13, thumbFan: 5, thumbDrop: 0, thumbTilt: 0, thumbRoll: 0, plate: 2.6, rim: 0, gap: 1, wall: 1.6, floor: 3, lip: 4.5, fit: 0.25, cradle: 0, screws: 6, insert: 1, clips: 6, soft: 9 });
  const q: Part = { id: 1, name: '4481 ItsyBitsy nRF52840', port: -3, points: boxPts(-18.11, 18.11, -8.89, 8.89, -2.87, 2.87), matrix: [2.220446049250313e-16, -1, 0, 0, 1, 2.220446049250313e-16, 0, 0, 0, 0, 1, 0, -2.814838, 86.577715, -6.47, 1] };
  const r = build(m, p, [{ ...q, hull: undefined }]);
  const qw = hullOf(m, q).transform(q.matrix as never).transform(r.plate as never);
  const down = m.Manifold.hull([qw, qw.translate([0, 0, -(qw.boundingBox().max[2] + 5)])]);
  const jam = r.solid.intersect(down).volume();
  assert.ok(jam < 0.05, `fix138 item4 R193 lift jam=${jam.toFixed(3)} mm³`);
  release(from);
  console.log('ok  fix138 item 4: keepClips yields to lift-off where plain has no seat (R193)'); }
{ // fix138 item 5: propNearCaps tests real cap travel (sw.top + 3.5), not a 40 mm column, so posts with room are kept (R338)
  const from = mark();
  const boxPts = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) =>
    [x0, x1].flatMap(x => [y0, y1].flatMap(y => [z0, z1].flatMap(z => [x, y, z])));
  const p = settle({ ...DEFAULTS, finish: 'poly', sw: 'choc', screw: 'm3', preset: '', cols: 3, rows: 4, inner: 2, thumbs: 4, thumbRows: 3, splay: 2, tent: 0, tilt: 0, bowl: -21, dish: 10.5, thumbX: 5, thumbY: -8, thumbRot: -13, thumbFan: 22, thumbDrop: 10.5, thumbTilt: 0, thumbRoll: 3, plate: 2.2, rim: 4, gap: 0.75, wall: 3.8, floor: 3, lip: 5, fit: 0.35, screws: 5, clips: 3, rest: 30, restDrop: 5, soft: 6 });
  const enc: Part = { id: 1, name: 'Rotary encoder (EC11-style)', port: 0, stem: -1.55, under: -6.15,
    points: new Float32Array([...boxPts(-7.5, 7.5, -6.1, 6.1, -10.15, -1.55), ...boxPts(-3, 3, -3, 3, -1.55, 10.15)]),
    matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -0.588, 58.879, -1.15, 1] };
  const r = build(m, p, [enc]);
  assert.ok(!r.warn.some(w => w.includes('has no room for a post under it')), `fix138 item5 R338 dropped post with room: ${JSON.stringify(r.warn)}`);
  release(from);
  console.log('ok  fix138 item 5: propNearCaps uses real cap travel so posts with room stay (R338)'); }
{ // fix138 item 6: panel-jack frontWall back-edge curtain cleared into cavity (R133)
  const from = mark();
  const trsPts = (() => {
    const pts: number[] = [];
    for (const y of [-13.8, 9.8]) for (const [x, z] of [[-4.6, -2.5], [4.6, -2.5], [4.6, 2.5], [-4.6, 2.5], [-2.5, -4], [2.5, -4], [2.5, 4], [-2.5, 4]]) pts.push(x, y, z);
    for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2; pts.push(Math.cos(a) * 3.15, 13.8, Math.sin(a) * 3.15); }
    return new Float32Array(pts);
  })();
  const p = settle({ ...DEFAULTS, finish: 'classic', sw: 'low', screw: 'm3', preset: 'cantor', tent: 0, tilt: -6, bowl: 21, dish: 0, thumbX: -12, thumbY: -1, thumbRot: 25, thumbFan: 14, thumbDrop: -0.5, thumbTilt: 0, thumbRoll: 0, plate: 4.2, rim: 9.5, gap: 2.25, wall: 3, floor: 3.2, lip: 0.5, fit: 0.4, screws: 8, clips: 2, soft: 4 });
  const trs: Part = { id: 1, name: '3692 TRS Jack', port: -2, mount: [6.3, 4], points: trsPts, matrix: [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, -20.298, 13.131, -9.2, 1] };
  const r = build(m, p, [trs]);
  const sl = r.solid.slice(8.5).intersect(m.CrossSection.square([30, 30], true).translate([-30, 13]));
  const thin = sl.isEmpty() ? 0 : sl.subtract(sl.offset(-0.4, 'Miter', 2).offset(0.4, 'Miter', 2)).area();
  assert.ok(thin < 0.5, `fix138 item6 R133 back-curtain thin wall=${thin.toFixed(2)} mm²`);
  release(from);
  console.log('ok  fix138 item 6: panel-jack frontWall back curtain and flared side wedge cleared (R133)'); }
{ // fix138 item 7: portSillCuts opens <0.85 mm bed bridge under threaded jacks (R096) and Poly swing<=0.95 avoids 0.02 mm outward bed flange (R212)
  const from = mark();
  const trsPts = (() => {
    const pts: number[] = [];
    for (const y of [-13.8, 9.8]) for (const [x, z] of [[-4.6, -2.5], [4.6, -2.5], [4.6, 2.5], [-4.6, 2.5], [-2.5, -4], [2.5, -4], [2.5, 4], [-2.5, 4]]) pts.push(x, y, z);
    for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2; pts.push(Math.cos(a) * 3.15, 13.8, Math.sin(a) * 3.15); }
    return new Float32Array(pts);
  })();
  const p96 = settle({ ...DEFAULTS, finish: 'organic', sw: 'choc', screw: 'm25', preset: 'crkbd/rev1', tent: 0, tilt: 7, bowl: -15, dish: 5.5, thumbX: -4.5, thumbY: 4, thumbRot: 2, thumbDrop: 5.5, thumbTilt: 0, thumbRoll: 0, plate: 2.8, rim: 0, gap: 2.5, wall: 3.8, floor: 1.4, lip: 1.5, fit: 0.35, screws: 2, insert: 1, clips: 2, soft: 7 });
  const r96 = build(m, p96, [{ id: 1, name: '3692 TRS Jack', port: -2, mount: [6.3, 4], points: trsPts, matrix: [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, -18.841, 16.482, -7.8, 1] }]);
  const br96 = r96.solid.slice(0.15).subtract(r96.solid.slice(0.85)).area();
  assert.ok(br96 < 1.0, `fix138 item7 R096 TRS bed bridge=${br96.toFixed(2)} mm²`);
  const p212 = settle({ ...DEFAULTS, finish: 'poly', sw: 'low', screw: 'm2', preset: 'lets_split/rev2', tent: 28, tilt: 18, bowl: 0, dish: 0, plate: 2, rim: 1, gap: 2.5, wall: 3.2, floor: 2.2, lip: 0, fit: 0.4, screws: 8, clips: 6, rest: 40, restDrop: 3.5, soft: 12 });
  const r212 = build(m, p212, []);
  const br212 = r212.solid.slice(0.05).subtract(r212.solid.slice(0.85)).area();
  assert.ok(br212 < 0.5, `fix138 item7 R212 poly bed flange=${br212.toFixed(2)} mm²`);
  release(from);
  console.log('ok  fix138 item 7: low z=0 bed bridges opened under TRS jacks (R096) and Poly bed flange removed (R212)'); }
{ // fix138 item 8: merged multi-slot reaches through curved inner wall so no detached bed nubs remain (TB18)
  const from = mark();
  const boxPts = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) =>
    new Float32Array([x0, x1].flatMap(x => [y0, y1].flatMap(y => [z0, z1].flatMap(z => [x, y, z]))));
  const p = settle({ ...DEFAULTS, finish: 'organic', sw: 'low', screw: 'm25', preset: '', cols: 7, rows: 3, thumbs: 2, thumbRows: 1, splay: 4, tent: 10, tilt: -10, bowl: 11, dish: 1, thumbX: -6, thumbY: -3, thumbRot: 10, thumbFan: 12, thumbDrop: 7, thumbTilt: -17, thumbRoll: -24, plate: 2, rim: 1.5, gap: 1, wall: 1.6, floor: 2, lip: 2, fit: 0.25, screws: 5, clips: 3, soft: 3 });
  const parts: Part[] = [
    { id: 1, name: '4062-nRF52830-Feather', port: -3, points: boxPts(-25.4, 25.4, -11.4, 11.4, -4, 4), matrix: [2.220446049250313e-16, -1, 0, 0, 1, 2.220446049250313e-16, 0, 0, 0, 0, 1, 0, -21.33, 5.103, -12.295, 1] },
    { id: 2, name: '805 slide switch', port: -8, points: boxPts(-5.8, 5.8, -2.8, 2.8, -2.5, 2.5), matrix: [-1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1, 0, -40.17, 26.83, -10.217, 1] },
  ];
  const r = build(m, p, parts);
  const bedLumps = r.solid.slice(0.25).decompose().map(l => l.area());
  assert.ok(bedLumps.every(a => a >= 10), `fix138 item8 TB18 detached bed nubs=${JSON.stringify(bedLumps.map(a => +a.toFixed(1)))}`);
  release(from);
  console.log('ok  fix138 item 8: merged multi-slot leaves no detached bed nubs (TB18)'); }
{ // fix138 item 9: bottom screw tap roof test requires >=0.35 mm solid roof over the whole bore circle, not a volume sliver (TA29)
  const from = mark();
  const boxPts = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) =>
    new Float32Array([x0, x1].flatMap(x => [y0, y1].flatMap(y => [z0, z1].flatMap(z => [x, y, z]))));
  const p = settle({ ...DEFAULTS, finish: 'poly', sw: 'low', screw: 'm25', preset: 'preonic/rev3', tent: 0, tilt: -4, bowl: 15, dish: 11.5, plate: 2.4, rim: 3.5, gap: 1.75, wall: 1.8, floor: 3.4, lip: 4, fit: 0.25, screws: 3, insert: 1, clips: 3, soft: 12 });
  const eink: Part = { id: 1, name: '4778 2.9 inch E-Ink Featherwing', port: -1, points: boxPts(-41.03, 41.03, -23.62, 23.62, -2.84, 3.34), matrix: [2.220446049250313e-16, 1, 0, 0, -1, 2.220446049250313e-16, 0, 0, 0, 0, 1, 0, 255.009, 28.335, -4.335, 1] };
  const r = build(m, p, [eink]);
  const sDef = SCREWS[p.screw], bore = sDef.insert;
  const above = r.solid.trimByPlane([0, 0, 1], sDef.tall + 0.5).project();
  assert.equal(r.screws.length, 3, `fix138 item9 TA29 screws=${r.screws.length}`);
  for (const [x, y] of r.screws) {
    const sky = m.CrossSection.circle(bore, 32).translate([x, y]).subtract(above).area();
    assert.ok(sky < 0.02, `fix138 item9 TA29 screw at (${x.toFixed(1)},${y.toFixed(1)}) open sky=${sky.toFixed(2)} mm²`);
  }
  release(from);
  console.log('ok  fix138 item 9: screw tap roof covers whole bore circle (TA29)'); }
{ // halves that differ: a key removed from one half only (state.ts goneL), styled finishes, slider limits, hinged stands, ZMK/QMK, STEP
  const { fromLink: fl, UNKEYED, leftShape, ownKeys } = await import('./src/state.ts');
  const { unlocked } = await import('./src/limits.ts');
  const from = mark(), outer = layout(m, DEFAULTS).filter(k => !k.thumb).sort((a, b) => b.x - a.x || a.y - b.y)[0].id;   // the outer column's bottom key
  // (1) a link from before: no goneL, so no left half of its own, and the shape it always was
  const old = fl(JSON.parse(JSON.stringify({ ...DEFAULTS, gone: [outer] })));
  assert.ok(!('goneL' in old), `a link without goneL grew one: ${JSON.stringify(old.goneL)}`);
  assert.deepEqual(old, { ...DEFAULTS, gone: [outer] }, 'a link without goneL did not open as the shape it was');
  // (2) the left loses the key, the right keeps it; every piece of both halves reads back closed
  const p = fl({ gone: [], goneL: [outer] }), R = build(m, p, []), L = build(m, { ...p, gone: p.goneL! }, []);
  assert.ok(R.keys.some(k => k.id === outer) && !L.keys.some(k => k.id === outer) && L.keys.length === R.keys.length - 1, `left ${L.keys.length} keys, right ${R.keys.length}: key ${outer} not removed from the left only`);
  for (const [name, mesh, left] of [['case_right', R.body, false], ['bottom_right', R.bottom, false], ['case_left', L.body, true], ['bottom_left', L.bottom, true]] as const) {
    const c = checkFile(name, stl(mesh, left)); assert.ok(c.ok, `${name} with a key removed from the left only: ${c.issues.join('; ')}`); }
  // (3) the link keeps goneL; a link where both lists remove the same keys does not carry it
  assert.deepEqual(fl(JSON.parse(JSON.stringify(p))).goneL, [outer], 'goneL lost on a link round trip');
  assert.ok(!JSON.stringify(fl({ gone: [outer, 3], goneL: [3, outer] })).includes('goneL'), 'a link with equal lists carries goneL');
  // (4) firmware: each half binds its own kept keys once, none twice, the left wired on its own matrix
  const rc = (t: string) => [...t.split('map = <')[1].split('>;')[0].matchAll(/RC\((\d+),(\d+)\)/g)].map(x => [+x[1], +x[2]]);
  const files = Object.fromEntries(zmkShield(R.keys, [[], []], 'feather', L.keys).map(f => [f.name.split('/').pop()!, f.text])), cols = +files['shellsmith_right.overlay'].match(/col-offset = <(\d+)>/)![1];
  for (const map of [rc(files['shellsmith.dtsi']), rc(zmkTransform(R.keys, L.keys))]) {
    assert.equal(map.filter(([, c]) => c < cols).length, L.keys.length, 'ZMK: the left half does not bind its own keys');
    assert.equal(map.filter(([, c]) => c >= cols).length, R.keys.length, 'ZMK: the right half does not bind its own keys');
    assert.equal(new Set(map.map(String)).size, map.length, 'ZMK: a (row, col) bound twice'); }
  assert.match(files['README.txt'], new RegExp(`${L.keys.length} keys on the left half and ${R.keys.length} on the right`));
  for (const kb of [false, true]) {
    const q = qmkInfo(R.keys, p.pitch, kb, false, L.keys) as any, rows = q.matrix_pins.rows.length, lay: { matrix: number[] }[] = q.layouts.LAYOUT.layout;
    assert.equal(lay.filter(k => k.matrix[0] < rows).length, L.keys.length, 'QMK: the left half does not bind its own keys');
    assert.equal(lay.filter(k => k.matrix[0] >= rows).length, R.keys.length, 'QMK: the right half does not bind its own keys');
    assert.equal(new Set(lay.map(k => String(k.matrix))).size, lay.length, 'QMK: a (row, col) bound twice'); }
  // (5) a new preset, counts, reset and unlock clear the left's list with the right's
  const picked = fl({ ...p, preset: 'crkbd/rev1', ...UNKEYED });
  assert.ok(picked.goneL === undefined && !('goneL' in unlocked({ ...p, preset: 'crkbd/rev1' })) && !picked.gone.length && !JSON.stringify(Object.assign({ ...p }, UNKEYED)).includes('goneL'), 'changing preset or unlocking kept goneL');
  // (6) invalid goneL, out-of-range ids, one-piece boards, and PCB builds produce no leftShape
  assert.equal(fl({ gone: [1], goneL: [999, -1, 1.5, 'a', null] }).goneL, undefined, 'an invalid goneL was read as a list');
  assert.equal(leftShape(m, fl({ gone: [], goneL: [150] }), R.keys), undefined, 'goneL past the layout forced a left half');
  assert.ok(leftShape(m, p, R.keys), 'a left-only removal built no left half');
  const deck = fl({ preset: 'shellsmith/deck', gone: [], goneL: [3, 4] }), wired = { ...p, wired: 'pcb' as const, preset: 'crkbd/rev1' };
  assert.equal(leftShape(m, deck, layout(m, deck)), undefined, 'a one-piece board built a left half');
  assert.equal(leftShape(m, wired, layout(m, settle(wired))), undefined, 'a board on its own PCB built a left half');
  // (7) ownKeys detects sets of equal count that differ
  const R3 = layout(m, { ...DEFAULTS, gone: [3] }), L5 = layout(m, { ...DEFAULTS, gone: [5] }), half = (keys: typeof R3) => ({ keys }) as never;
  assert.ok(ownKeys({ keys: R3, left: half(L5) } as never) && !ownKeys({ keys: R3, left: half(R3) } as never) && !ownKeys({ keys: R3 } as never), 'ownKeys missed key sets of the same size that differ');
  // (8) equal halves write the ZMK text they always did, and a one-piece board's link carries no goneL
  assert.equal(zmkShield(R.keys)[0].text.split('\n')[0], `shellsmith ZMK shield: ${R.keys.length} keys a half on a pair of Adafruit Feather nRF52840s.`, 'equal halves changed the ZMK README');
  assert.ok(!JSON.stringify(fl({ preset: 'planck/rev6', gone: [1], goneL: [3, 4] })).includes('goneL'), 'a one-piece board kept goneL from its link');
  // (9) styled finishes (organic, classic, poly) with asymmetric halves: both halves closed, valid STEP, equal halves byte-identical
  for (const [finish, soft] of [['organic', 8], ['classic', 2], ['poly', 2]] as const) {
    const ps = fl({ preset: 'crkbd/rev1', tent: 14, thumbX: 0, thumbY: 0, thumbRot: 0, soft, finish, gone: [5, 11, 17], goneL: [20] });
    const ls = leftShape(m, ps, layout(m, settle(ps)))!;
    assert.ok(ls, `${finish}: leftShape missing`);
    const rS = build(m, ps, []), lS = build(m, ls, []);
    assert.ok(rS.keys.length === 18 && lS.keys.length === 20 && rS.size[0] < lS.size[0] - 10, `${finish}: unexpected sizes R=${rS.size} L=${lS.size}`);
    assert.deepEqual([...rS.warn, ...lS.warn], [], `${finish}: unexpected warnings R=${rS.warn} L=${lS.warn}`);
    for (const [nm, g, lf] of [[finish + '_R', rS.body, false], [finish + '_R_bot', rS.bottom, false], [finish + '_L', lS.body, true], [finish + '_L_bot', lS.bottom, true]] as const) {
      assert.ok(checkFile(nm, stl(g, lf)).ok, `${nm} failed checkFile`);
      assert.ok(toStep(g, lf, nm).byteLength > 1000, `${nm} STEP empty`);
    }
  }
  // (10) slider limits (stopAt and limits) protect keys present only on the left half
  const thumbIds = layout(m, DEFAULTS).filter(k => k.thumb).map(k => k.id);
  const pRightThumbless = fl({ ...DEFAULTS, gone: thumbIds }), pLeftHasThumbs = fl({ ...DEFAULTS, gone: thumbIds, goneL: [] });
  const [freeTilt] = stopAt(pRightThumbless, 'thumbTilt', -25), [stoppedTilt, whyTilt] = stopAt(pLeftHasThumbs, 'thumbTilt', -25);
  assert.equal(freeTilt, -25, 'both halves thumbless should let thumbTilt reach -25');
  assert.ok(stoppedTilt > -25 && whyTilt, `left-only thumbs did not stop thumbTilt: got ${stoppedTilt}, ${whyTilt}`);
  const limAsym = (await limits(m, pLeftHasThumbs, () => false))!;
  assert.equal(limAsym.thumbTilt?.lo, stoppedTilt, `limits() and stopAt() disagreed on left-only thumbTilt lo: ${limAsym.thumbTilt?.lo} vs ${stoppedTilt}`);
  // (11) hinged asymmetric halves: narrowed left half produces its own stand, all 6 pieces closed and valid STEP
  const pH = fl({ ...DEFAULTS, hinge: 1, floor: 3, gone: [], goneL: [12, 13, 14, 15, 16, 17] });
  const rH = build(m, pH, []), lH = build(m, leftShape(m, pH, rH.keys)!, []);
  assert.ok(rH.stand && lH.stand && (rH.stand.pos.length !== lH.stand.pos.length || rH.stand.pos.some((v, i) => v !== lH.stand!.pos[i])), 'narrowed hinged left half did not get its own stand');
  for (const [nm, g, lf] of [['h_tb_R', rH.tentBase!, false], ['h_tb_L', lH.tentBase!, true], ['h_st_R', rH.stand!, false], ['h_st_L', lH.stand!, false]] as const) {
    assert.ok(checkFile(nm, stl(g, lf)).ok, `${nm} failed checkFile`);
    assert.ok(toStep(g, lf, nm).byteLength > 1000, `${nm} STEP empty`);
  }
  release(from);
  console.log(`ok  halves that differ: key ${outer} gone from left only (${L.keys.length} left, ${R.keys.length} right), styled finishes, left-half slider stops, hinged stands, ZMK/QMK`); }

{ // >30-bit openings mask round-trip (64-LED matrix, bit 31 and bit 32 without mod-32 wraparound, <=31-bit links stay numeric, crafted values rejected)
  assert.equal(encodeOff([]), 0);
  assert.equal(encodeOff([{ on: true }, { on: false }, { on: true }, { on: false }]), 0b1010);
  const bits31 = Array.from({ length: 31 }, (_, i) => ({ on: i !== 30 }));
  assert.equal(encodeOff(bits31), 1 << 30);
  assert.equal(typeof encodeOff(bits31), 'number');
  for (let i = 0; i < 31; i++) assert.equal(isBitOff(encodeOff(bits31), i), i === 30);

  // Bit 31 (sign bit in 32-bit JS) and bit 32 (which wrapped to bit 0 under 1 << 32) round-trip as hex without touching bit 0
  const bits64 = Array.from({ length: 64 }, (_, i) => ({ on: i !== 31 && i !== 32 && i !== 63 }));
  const hex = encodeOff(bits64);
  assert.equal(typeof hex, 'string');
  for (let i = 0; i < 64; i++) assert.equal(isBitOff(hex, i), i === 31 || i === 32 || i === 63, `bit ${i} wrong under ${hex}`);

  // parseSaved accepts <=31-bit numbers and hex masks, and rejects non-hex strings or out-of-bounds positions
  const goodNum = ['5646 NeoPixel Grid 5x5 BFF', -9, 0, 0, 2, 0, 0, 0, 1, 0, 0, 10];
  const goodHex = ['64-LED Matrix', -1, 0, 0, 2, 0, 0, 0, 1, 0, 0, hex];
  const badStr = ['64-LED Matrix', -1, 0, 0, 2, 0, 0, 0, 1, 0, 0, 'not-hex!'];
  const badPos = ['64-LED Matrix', -1, 5000, 0, 2, 0, 0, 0, 1, 0, 0, hex];
  const parsed = parseSaved([goodNum, goodHex, badStr, badPos]);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0][11], 10);
  assert.equal(parsed[1][11], hex);
  assert.equal(isBitOff(-1, 5), false, 'negative crafted number must not sign-extend');
  console.log('ok  >30-bit openings mask round-trips 64+ openings without mod-32 wraparound'); }
{ // ZMK controllers (nice!nano v2, Seeed XIAO BLE), one-piece ZMK shields (Planck, Preonic, Atreus), and QMK Pro Micro RP2040 pins
  const from = mark();
  assert.equal(zmkBoardOf(['Nice Nano', '1578 500mAh battery']), 'nice_nano');
  assert.equal(zmkBoardOf(['ScottoKeebs nice!nano v2']), 'nice_nano');
  assert.equal(zmkBoardOf(['Seeed XIAO (SAMD21, RP2040, nRF52840, ESP32-C3 / S3 outline)']), 'xiao_ble');
  assert.equal(zmkBoardOf(['4481 ItsyBitsy nRF52840']), 'itsybitsy');
  assert.equal(zmkBoardOf(['4062-nRF52830-Feather']), 'feather');
  assert.equal(ZMK_BOARDS.nice_nano.pins.length, 18);
  assert.equal(ZMK_BOARDS.xiao_ble.pins.length, 11);

  const crkbd = layout(m, { ...DEFAULTS, preset: 'crkbd/rev1', tent: 0, tilt: 0 });
  // Split Corne on nice!nano: 6 cols (&pro_micro 21..14) + 4 rows = 10 wires; I2C pins 2 and 3 stay unused
  const nn = zmkShield(crkbd, [['Q', 'W'], ['P', 'O']], 'nice_nano');
  const nnLeft = nn.find(f => f.name.endsWith('shellsmith_left.overlay'))!.text;
  const nnDtsi = nn.find(f => f.name.endsWith('shellsmith.dtsi'))!.text;
  const nnBuild = nn.find(f => f.name === 'build.yaml')!.text;
  assert.ok(nnBuild.includes('board: nice_nano//zmk\n') && nnBuild.includes('shield: shellsmith_left') && nnBuild.includes('shield: shellsmith_right'));
  for (const p of [21, 20, 19, 18, 15, 14]) assert.ok(nnLeft.includes(`<&pro_micro ${p} GPIO_ACTIVE_HIGH>`), `missing pro_micro ${p}`);
  assert.ok(!nnLeft.includes('&pro_micro 2 ') && !nnDtsi.includes('&pro_micro 2 ') && !nnDtsi.includes('&pro_micro 3 '), 'Corne should leave nice!nano I2C pins 2/3 free');

  // Split Sweep (5x4=9 wires) and Corne (6x4=10 wires) fit on XIAO BLE (&xiao_d); Glove80 (13 wires) overflows cleanly without throwing
  const sweep = layout(m, { ...DEFAULTS, preset: 'ferris/sweep', tent: 0, tilt: 0 });
  const xiaoSweep = zmkShield(sweep, [[], []], 'xiao_ble');
  const xsText = xiaoSweep.map(f => f.text).join('\n');
  assert.ok(xsText.includes('board: xiao_ble//zmk\n') && xsText.includes('Pinned for the Seeed XIAO nRF52840 (XIAO BLE) only') && xsText.includes('<&xiao_d 0 GPIO_ACTIVE_HIGH>') && !xsText.includes('&xiao_d 4 ') && !xsText.includes('&xiao_d 5 '));
  assert.ok(zmkShield(sweep).find(f => f.name === 'build.yaml')!.text.includes('board: adafruit_feather_nrf52840/nrf52840/uf2\n'));   // Zephyr 4.1 ids (zmk.ts)
  const xiaoCorne = zmkShield(crkbd, [[], []], 'xiao_ble');
  assert.ok(xiaoCorne.find(f => f.name.endsWith('shellsmith.dtsi'))!.text.includes('<&xiao_d 4 (GPIO_ACTIVE_HIGH | GPIO_PULL_DOWN)>'));
  const glove = layout(m, { ...DEFAULTS, preset: 'zmk/glove80', tent: 0, tilt: 0 });
  const xiaoGlove = zmkShield(glove, [[], []], 'xiao_ble');
  assert.ok(xiaoGlove.find(f => f.name.endsWith('shellsmith.dtsi'))!.text.includes('more wires than the controller has free pins'));

  // One-piece ZMK shield: Planck (48 keys = 12 cols x 4 rows = 16 wires) fits on nice!nano, Feather, and ItsyBitsy
  const planck = layout(m, { ...DEFAULTS, preset: 'planck/rev6', tent: 0, tilt: 0 });
  const tfOne = zmkTransform(planck, undefined, true);
  assert.ok(tfOne.includes('columns = <12>;') && tfOne.includes('rows = <4>;') && !tfOne.includes('col-offset'));
  const oneFiles = zmkShield(planck, [Array.from({ length: 48 }, (_, i) => i === 0 ? 'Q' : ''), []], 'nice_nano', undefined, true);
  assert.ok(!oneFiles.some(f => f.name.includes('_left') || f.name.includes('_right')));
  const oneOv = oneFiles.find(f => f.name.endsWith('shellsmith.overlay'))!.text;
  const oneDef = oneFiles.find(f => f.name.endsWith('Kconfig.defconfig'))!.text;
  const oneYml = oneFiles.find(f => f.name.endsWith('shellsmith.zmk.yml'))!.text;
  const oneKm = oneFiles.find(f => f.name.endsWith('shellsmith.keymap'))!.text;
  assert.ok(oneOv.includes('columns = <12>;') && oneOv.includes('col-gpios') && oneOv.includes('row-gpios') && oneOv.includes('<&pro_micro 21 GPIO_ACTIVE_HIGH>'));
  assert.ok(!oneDef.includes('ZMK_SPLIT') && !oneYml.includes('siblings') && oneKm.includes('&kp Q'));
  assert.equal((oneOv.match(/RC\(\d+,\d+\)/g) ?? []).length, 48);

  // QMK Pro Micro RP2040 pin mapping and backward compatibility with kb2040 boolean
  assert.equal(qmkBoardOf(['rroels/kicad_pro_micro_rp2040', 'pro_micro_rp2040']), 'promicro_rp2040');
  assert.equal(qmkBoardOf(['5302 KB2040']), 'kb2040');
  assert.equal(qmkBoardOf(['Nice Nano']), false);
  assert.deepEqual(qmkInfo(crkbd, 19.05, true), qmkInfo(crkbd, 19.05, 'kb2040'));
  const pmSplit = qmkInfo(crkbd, 19.05, 'promicro_rp2040', false) as { development_board?: string; matrix_pins: { cols: string[]; rows: string[] } };
  assert.equal(pmSplit.development_board, 'promicro_rp2040');
  assert.equal(pmSplit.matrix_pins.cols.length + pmSplit.matrix_pins.rows.length, 10);
  const pmPlanck = qmkInfo(planck, 19.05, 'promicro_rp2040', true) as { development_board?: string; matrix_pins: { cols: string[]; rows: string[] } };
  assert.equal(pmPlanck.development_board, 'promicro_rp2040');
  assert.deepEqual([...pmPlanck.matrix_pins.cols, ...pmPlanck.matrix_pins.rows], QMK_BOARDS.promicro_rp2040.slice(0, 16));
  release(from);
  console.log('ok  ZMK nice!nano v2, XIAO BLE, one-piece shields (Planck), and QMK Pro Micro RP2040'); }
// part analysis on a dense dimpled board (holesOf spatial grid + progressive slab run + window AABB pre-filter): exact 4 mounting holes, sub-second
{ const from = mark();
  const holes = [[-36, -16], [-36, 16], [36, -16], [36, 16]];
  const dimples = Array.from({ length: 16 }, (_, ix) => Array.from({ length: 8 }, (_, iy) => m.Manifold.cylinder(0.2, 1.1, 1.1, 12).translate([-30 + ix * 4, -14 + iy * 4, 0.7]))).flat();
  const noseTab = m.Manifold.cube([8, 3, 2], true).translate([0, 21.5, 1.8]);
  const solid = m.Manifold.cube([80, 40, 1.6], true).add(noseTab)
    .subtract(m.Manifold.union([...holes.map(([x, y]) => m.Manifold.cylinder(4, 1.25, 1.25, 24, true).translate([x, y, 0])), ...dimples]));
  const gm = solid.getMesh();
  const geo = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(gm.vertProperties.slice(), 3)).setIndex(new THREE.BufferAttribute(gm.triVerts.slice(), 1));
  geo.computeBoundingBox();
  const c0 = process.cpuUsage(), h = holesOf(geo), rY = run(geo, 1, 1, ([u]) => u < 0.8), g = glassOf(geo), cpu = process.cpuUsage(c0), elapsed = (cpu.user + cpu.system) / 1000;   // CPU time, not wall clock: a loaded machine does not fail it
  assert.equal(h.length / 5, 4, `expected 4 through-holes among 128 dimples, got ${h.length / 5}`);
  assert.ok(Math.abs(rY - 3) < 0.05, `expected 3 mm nose run, got ${rY}`);
  assert.ok(elapsed < 400, `dense board analysis took ${elapsed.toFixed(0)} ms of CPU`);
  const wOpen = openings(m, [{ id: 1, name: 'panel', points: gm.vertProperties.slice(), glass: g, port: -1, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0.8, 1] }], DEFAULTS);
  assert.ok(wOpen.ports[0].volume() > 1000, 'window opening over small top islands falls back to board outline');
  release(from);
  console.log('ok  dense dimpled board holesOf, run and window island pre-filter'); }
// multi-socket enclosure bosses keep off severed sills and low openings at box/wall 1.2/7 and hug/10-16; slide DIPs, trimmers and bare buzzers get no false sockets
{ const from = mark();
  const mk3 = (): Part => ({
    id: 1, name: 'three sockets', port: 0, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -16.604, 10.176, 1],
    points: new Float32Array([-15.875, -16.604, -8.176, -15.875, 16.604, -8.176, 15.875, -16.604, -8.176, 15.875, 16.604, -8.176, -15.875, -16.604, 8.176, -15.875, 16.604, 8.176, 15.875, -16.604, 8.176, 15.875, 16.604, 8.176]),
    bits: [
      { kind: 'socket', plan: [-15.156, 8.733, -9.844, 8.733, -9.844, 15.604, -15.156, 15.604], lo: -0.399, hi: 4.201, wall: -2, past: 2.87, on: true },
      { kind: 'socket', plan: [-7.834, 8.733, 7.834, 8.733, 7.834, 16.604, -7.834, 16.604], lo: -2.049, hi: 5.851, wall: -2, past: 3.87, on: true },
      { kind: 'socket', plan: [9.844, 8.733, 15.156, 8.733, 15.156, 15.604, 9.844, 15.604], lo: -0.399, hi: 4.201, wall: -2, past: 2.87, on: true },
    ],
  });
  for (const [shape, wall, screws] of [['box', 1.2, 7], ['hug', 1.2, 12], ['hug', 2, 16]] as const) {
    const r = box(m, { ...DEFAULTS, mode: 'box', shape, wall, screws }, [mk3()]);
    assert.ok(!r.warn.some(w => w.includes('pieces')), `${shape} wall=${wall} screws=${screws} split: ${JSON.stringify(r.warn)}`);
  }
  // the flag itself: a board with a block past its edge (the shape rule's socket) gives that socket unless its kind is bare
  const eb = [new THREE.BoxGeometry(18, 33.2, 1.8).translate(0, 0, -0.42), new THREE.BoxGeometry(8.98, 6.5, 2.64).translate(0, 14.35, 0)], es: Solid[] = [];
  for (let at = 0, i = 0; i < eb.length; at += eb[i].attributes.position.count, i++) es.push({ name: '', start: at, count: eb[i].attributes.position.count });
  const edged = mergeGeometries(eb);
  assert.equal(bitsOf(edged, es, 0, false).bits.filter(b => b.kind === 'socket').length, 1, 'an edge block is a socket on a part that is not bare');
  assert.equal(bitsOf(edged, es, 0, true).bits.filter(b => b.kind === 'socket').length, 0, 'a bare part still got the edge socket');
  for (const n of ['Button Switch THT: SW_DIP_SPSTx04_Slide_9.78x12.34mm_W7.62mm_P2.54mm', 'Potentiometer THT: Potentiometer_Bourns_3009P_Horizontal', 'Battery: BatteryHolder_Keystone_2993']) assert.deepEqual(wants(n, edged.clone()), { bare: true }, n);
  assert.equal(wants('JS202011JCQN', edged.clone()).bare, true);
  // split & new bare WANTS entries drop the edge overhang socket while keeping real audio/display/wing/connector boards non-bare
  for (const [n, port] of [
    ['MLX90614-TemperatureIR', undefined], ['Choc_Stem_Choc_Size_Normal', undefined], ['2831 Photo Transistor Light Sensor', undefined],
    ['Buzzer Beeper: PUIAudio_SMT_0825_S_4_R', -4], ['3923 Mini Oval Speaker', -4], ['Display 7Segment: DA04-11CGKWA', -1], ['OLED-128x32', -1],
    ['Relay THT: Relay_DPDT_FRT5', undefined], ['Relay_10.0x6.5mm_SMD', undefined], ['AGQ200', undefined],
    ['Converter DCDC: Converter_DCDC_RECOM_R-78E-0.5_THT', undefined], ['Fuse: Fuseholder_Blade_Mini_Keystone_3568', undefined], ['Fuse_3522-2', undefined],
    ['NEO-F9P', undefined], ['SW_Wurth_WS-DISV_416131160804', undefined], ['DS04-254-2-04BK-SMT', undefined], ['CMI-1275C-050', undefined],
    ['LED_PTH_5mm_Red', undefined], ['ATtiny85', undefined], ['ROB-12100', undefined],
  ] as const) {
    const w = wants(n, edged.clone());
    assert.equal(w.port, port, `${n} port`);
    assert.equal(bitsOf(edged, es, w.port ?? 0, !!w.bare).bits.filter(b => b.kind === 'socket').length, 0, `${n} still got an edge socket`);
    assert.equal(w.bare, true, `${n} must be bare`);
  }
  // toggle / actuator switches excluded from bare keep their 8c56745 lever-end wall opening
  const totv = mergeGeometries([
    new THREE.BoxGeometry(12.7, 9.3, 6.6),
    new THREE.BoxGeometry(0.8, 6.1, 1.2).translate(-4.7, 7.7, 0),
    new THREE.BoxGeometry(0.8, 6.1, 1.2).translate(0, 7.7, 0),
    new THREE.BoxGeometry(0.8, 6.1, 1.2).translate(4.7, 7.7, 0),
    new THREE.BoxGeometry(6, 19.7, 6).translate(0, -14.5, 0),
  ]);
  totv.center().computeBoundingBox();
  const wTotv = wants('SW_Wurth_WS-TOTV_472123010111', totv.clone());
  assert.deepEqual(bitsOf(totv, [], wTotv.port ?? 0, !!wTotv.bare).bits.filter(b => b.kind === 'socket').map(b => b.wall), [-3], 'SW_Wurth_WS-TOTV_472123010111 must keep its single lever-end (-3) wall opening');
  for (const [n, port] of [
    ['3346 Adafruit Speaker Bonnet for Pi Rev D', -4], ['3885 STEMMA Speaker rev A', -4], ['Arduino Modulino Buzzer', -4],
    ['3502 Sharp Memory Display Breakout', -1], ['3191 Power Relay FeatherWing', undefined], ['relay board with screw terminals', undefined],
    ['fuse holder with a terminal', undefined], ['Screw_Terminal_3.5mm_2P_Black', undefined],
    ['SW_Wurth_WS-TOTV_472123010111', undefined], ['SW_Wurth_WS-PBTV_465031172506', undefined], ['SW_Wurth_WS-MITV_463093370402', undefined],
    ['SW_Wurth_WS-TATV_4301X61307X6', undefined], ['SW_Wurth_WS-TASV_430152130826', undefined], ['ESE-24MV1', undefined],
    ['SW_XKB_DM1-16UP-1', undefined], ['Tact Switch SMD 6x6x9.5mm', undefined],
    ['HC-SR04', undefined], ['endstop-v1-2-makerbot', undefined],
  ] as const) {
    const w = wants(n, edged.clone());
    assert.equal(w.port, port, `${n} port`);
    assert.equal(w.bare, undefined, `${n} must not be bare`);
    assert.equal(bitsOf(edged, es, w.port ?? 0, !!w.bare).bits.filter(b => b.kind === 'socket').length, 1, `${n} lost its edge socket`);
  }
  assert.equal(wants('fuse holder with a jack', edged.clone()).bare, undefined, 'fuse holder with a jack must not be bare');
  release(from);
  console.log('ok  multi-socket enclosure boss keep-out, bare WANTS flags on DIPs, trimmers, batteries, slides, buzzers, keycaps, relays, DCDC, fuses, displays, switches, sensors and hardware'); }
{ // seam outline clip: crkbd/rev1@t0 rim=3 stays inside the rim=4 (thinSeam=false) plan silhouette, does not overhang bottom plate, and keeps >= 1.2 mm join height on flat boards
  const from = mark();
  const inv = (M: number[]) => [M[0], M[4], M[8], 0, M[1], M[5], M[9], 0, M[2], M[6], M[10], 0, -(M[0] * M[12] + M[1] * M[13] + M[2] * M[14]), -(M[4] * M[12] + M[5] * M[13] + M[6] * M[14]), -(M[8] * M[12] + M[9] * M[13] + M[10] * M[14]), 1];
  const fill2 = (cs: ReturnType<typeof m.CrossSection.square>) => new m.CrossSection((cs.toPolygons() as [number, number][][]).filter(pg => pg.reduce((s, a, i) => s + a[0] * pg[(i + 1) % pg.length][1] - pg[(i + 1) % pg.length][0] * a[1], 0) > 0), 'Positive');
  const ring = (r: number, y: number) => Array.from({ length: 24 }, (_, i) => [r * Math.cos(i * Math.PI / 12), y, r * Math.sin(i * Math.PI / 12)]).flat();
  const kbP = new Float32Array(cube(-17.09, 17.09, -8.89, 8.89, -2.38, 2.38));
  const trsP = new Float32Array([...cube(-4, 4, -13.8, 9.8, -4, 4), ...ring(3.15, 9.8), ...ring(3.15, 13.8)]);
  const crkbdPs = (): Part[] => [
    { id: 1, name: '5302 KB2040', port: -3, points: kbP, matrix: [0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, -5.6769, 46.53915, -6.38, 1] },
    { id: 2, name: '3692 TRS Jack', port: -2, mount: [6.3, 4], points: trsP, matrix: [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, -9.3439, 17.96415, -8, 1] },
  ];
  const p = settle({ ...BOARD, preset: 'crkbd/rev1', tent: 0, tilt: 0, bowl: 0, dish: 0, plate: 3, rim: 3 });
  const r = build(m, p, crkbdPs()), rRef = build(m, settle({ ...p, rim: 4 }), crkbdPs());
  // Independent outline reference: same board built with rim=4 (level > TOP so thinSeam is false)
  const sil = fill2(rRef.solid.project()).offset(0.01, 'Round').extrude(400).translate([0, 0, -200]);
  const outVol = r.solid.subtract(sil).volume();
  assert.ok(outVol < 0.1, `seam outline clip: crkbd@t0 rim=3 has ${outVol.toFixed(2)} mm³ outside rim=4 plan silhouette`);
  const overBot = r.solid.project().subtract(fill2(r.base.project()).offset(p.fit, 'Round')).area();
  assert.ok(overBot < 0.05, `seam outline clip: crkbd@t0 rim=3 overhangs bottom plate by ${overBot.toFixed(2)} mm²`);
  // Seam trim: seam must not reach below 1.2 mm under plate top (removing .trimByPlane(..., at - 1.2) adds 741.68 mm³ below z=-1.25 vs rim=4)
  const belowSeam = r.solid.transform(inv(r.plate) as never).trimByPlane([0, 0, -1], 1.25).subtract(rRef.solid.transform(inv(rRef.plate) as never)).volume();
  assert.ok(belowSeam < 0.1, `seam trim: crkbd@t0 rim=3 has ${belowSeam.toFixed(2)} mm³ below z=-1.25 vs rim=4`);
  // Non-thinSeam bounds untouched (volumes recorded from 2eefaa6): rim=4 (level > TOP) moves +366.85 mm³ if thinSeam is forced true;
  // crkbd@t14 rim=1 no parts (level <= TOP - 1.2) moves +0.215 mm³ if forced true (flat crkbd@t0 rim=1 has seam [-1.2,1] inside deck [-2,1], so forced thinSeam is 0.000 mm³ there)
  assert.ok(Math.abs(rRef.solid.volume() - 33854.351606) < 1e-3, `rim=4 untouched: crkbd@t0 rim=4 volume ${rRef.solid.volume().toFixed(4)} != 2eefaa6 33854.3516`);
  const rR1 = build(m, settle({ ...DEFAULTS, preset: 'crkbd/rev1', tent: 14, tilt: 0, bowl: 0, dish: 0, plate: 3, rim: 1, wall: 2.4 }), []);
  assert.ok(Math.abs(rR1.solid.volume() - 47747.661548) < 1e-3, `rim=1 untouched: crkbd@t14 rim=1 volume ${rR1.solid.volume().toFixed(4)} != 2eefaa6 47747.6615`);
  // Join height >= 1.2 mm: flat crkbd@t0 (rim=3, rim=2.5 with KB2040 + TRS) and tented crkbd/rev1@t14 (rim=3, plate=3, wall=2.4, no parts:
  // every key lies in one plane and the notch/ear deck sits at plate top, so thinSeam is true). The sofle@t14 case that stood here before
  // passed with the seam switched off: plate-frame projection smeared its tilted walls over the deck into a 0.036 mm² wall/plate sliver
  // reading 2.08 mm, and its two parts occluded the whole deck-to-roof strip. Here deck and roof come from the built solid itself (plate
  // frame sheared along world Z so vertical walls align, sliced above the plate and below the seam), so no-part boards are measurable too.
  const mul4 = (A: number[], B: number[]) => Array.from({ length: 16 }, (_, k) => {
    const r = k & 3, c = k >> 2;
    return A[r] * B[c * 4] + A[r + 4] * B[c * 4 + 1] + A[r + 8] * B[c * 4 + 2] + A[r + 12] * B[c * 4 + 3];
  });
  const counts: number[] = [];
  for (const [tag, pp, mk] of [
    ['crkbd@t0 rim=3', settle({ ...p, rim: 3 }), crkbdPs],
    ['crkbd@t0 rim=2.5', settle({ ...p, rim: 2.5 }), crkbdPs],
    ['crkbd@t14 rim=3', settle({ ...DEFAULTS, preset: 'crkbd/rev1', tent: 14, tilt: 0, bowl: 0, dish: 0, plate: 3, rim: 3, wall: 2.4 }), () => []],
  ] as [string, Params, () => Part[]][]) {
    const f = mark(), rr = build(m, pp, mk()), o = openings(m, mk(), pp);
    const M = rr.plate, T = mul4([1, 0, 0, 0, 0, 1, 0, 0, -M[2] / M[10], -M[6] / M[10], 1, 0, 0, 0, 0, 1], inv(M));
    const cS = rr.solid.transform(T as never);
    const sHi = cS.slice(Math.max(0.15, Math.min(0.3, (pp.plate - 1.2) * 0.5))), sLo = cS.slice(-(pp.plate + 1.2) / 2);
    const inner = fill2(cS.project()).offset(-pp.wall - 0.3, 'Round');
    const deck = sHi.subtract(sLo).intersect(inner);
    const roof = m.CrossSection.union(sLo.intersect(inner).decompose().filter(c => c.area() > 50));
    const excl = m.CrossSection.union([...o.grown.map(g => g.transform(M as never).transform(T as never).project()), ...o.ports.map(g => g.transform(M as never).transform(T as never).project())]).offset(0.5, 'Round');
    const strip = deck.intersect(roof.offset(0.7, 'Round')).subtract(roof.offset(0.3, 'Round')).subtract(excl);
    let minH = Infinity, seen = 0;
    for (const poly of strip.toPolygons() as [number, number][][]) for (let i = 0; i < poly.length; i += Math.max(1, Math.floor(poly.length / 16))) {
      const hD = cS.intersect(m.Manifold.cube([0.08, 0.08, 30], true).translate([poly[i][0], poly[i][1], 0]));
      if (hD.isEmpty() || hD.volume() < 1e-4) continue;
      const inPl = hD.trimByPlane([0, 0, -1], 0).trimByPlane([0, 0, 1], -pp.plate).volume() / (0.08 * 0.08);
      if (inPl < minH) minH = inPl; seen++;
    }
    assert.ok(seen > 0, `${tag}: no point along the seam to measure`);
    assert.ok(minH >= 1.19, `${tag} join height ${minH.toFixed(3)} < 1.2`);
    assert.ok(checkFile(`kh_${tag.replace(/[^a-z0-9]/g, '_')}`, stl(rr.body, false)).ok, `${tag} failed check()`);
    counts.push(seen);
    release(f);
  }
  release(from);
  console.log(`ok  seam outline clip: crkbd@t0 rim=3 stays inside rim=4 silhouette, zero bottom overhang; join >= 1.2 mm flat and tented (crkbd@t14) on ${counts.join('/')} points`); }
{ // level0 gate: a bowled board that would take the seam (splitkb/kyria/rev3 bowl=-20) keeps its no-seam body volume
  const from = mark();
  const p: Params = { ...DEFAULTS, preset: 'splitkb/kyria/rev3', sw: 'low', screw: 'm2', plate: 2, rim: 2, wall: 2, floor: 2, lip: 2, tent: 20, bowl: -20, screws: 7, insert: 1, clips: 0 };
  const r = build(m, p, []);
  // Recorded from 97eb63e (thumb push-down moves kyria bowl=-20 thumbs -1 mm to clear K17/K24 SKIN wall, moving 2eefaa6's 70636.663 to 71001.217 mm³).
  // Removing the level0 gate moves it to 71033.735068 (+32.518 mm³); tolerance is ~1/10 of that movement (3 mm³)
  assert.ok(Math.abs(r.solid.volume() - 71001.216918) < 3, `level0 gate: bowled kyria volume ${r.solid.volume().toFixed(3)} != 97eb63e 71001.217 (±3)`);
  release(from);
  console.log('ok  level0 gate: a bowled board gets no seam (body volume as on 97eb63e)'); }
{ // ring thinSeam branch: reverting (level > TOP || thinSeam) in ring cuts a 1.38 mm horizontal slit through the step wall on crkbd@t14 rim=3
  const from = mark();
  const p = settle({ ...DEFAULTS, preset: 'crkbd/rev1', tent: 14, tilt: 0, bowl: 0, dish: 0, plate: 3, rim: 3, wall: 2.4 });
  const r = build(m, p, []);
  const pcs = r.solid.intersect(m.Manifold.cube([0.08, 0.08, 200], true).translate([-1.90, 11.85, 50])).decompose();
  assert.equal(pcs.length, 1, `ring thinSeam branch: crkbd@t14 rim=3 step wall at (-1.90,11.85) split into ${pcs.length} pieces (${pcs.map(c => c.boundingBox().min[2].toFixed(2) + '..' + c.boundingBox().max[2].toFixed(2)).join(', ')})`);
  release(from);
  console.log('ok  ring thinSeam branch: crkbd@t14 rim=3 step wall stays continuous (no horizontal slit)'); }
{ // seamClear: reverting seamClear puts 9.23 mm³ of seam plastic under a stem part hull's vertical lift-off sweep beside crkbd@t0 rim=3
  const from = mark();
  const p = settle({ ...BOARD, preset: 'crkbd/rev1', tent: 0, tilt: 0, bowl: 0, dish: 0, plate: 3, rim: 3, wall: 2.4 });
  const partPts = new Float32Array(cube(-5, 5, -5, 5, -1, 1));
  const ps: Part[] = [{ id: 1, name: 'pod', port: 0, stem: 1, points: partPts, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 38.7, 83, 0.8, 1] }];
  const r = build(m, p, ps);
  const hw = openings(m, ps, p).hulls[0].transform(r.plate as never);
  const sweep = m.Manifold.hull([hw, hw.project().extrude(1e-3)]);
  const inSweep = sweep.intersect(r.solid).volume();
  assert.ok(inSweep < 0.05, `seamClear: ${inSweep.toFixed(2)} mm³ of seam plastic under part hull lift-off sweep (expected 0)`);
  release(from);
  console.log('ok  seamClear: seam clears part hull downward lift-off sweep'); }
// bare preset link uses the shared preset base (zeroed thumb nudge, board BODY overrides), builds warn-free, and keeps link overrides
{ const from = mark();
  const corne = fromLink({ preset: 'crkbd/rev1' });
  assert.deepEqual(corne, { ...DEFAULTS, ...presetBase('crkbd/rev1'), preset: 'crkbd/rev1' }, 'bare crkbd link did not match presetBase');
  assert.deepEqual(build(m, corne, []).warn, [], 'bare crkbd/rev1 link warned');
  const kint = fromLink({ preset: 'kinesis/kint41' });
  assert.equal(kint.bowl, 15); assert.equal(kint.dish, 5); assert.equal(kint.tent, 0);
  assert.equal(fromLink({ preset: 'crkbd/rev1', tent: 20 }).tent, 20);
  assert.equal(fromLink({}).thumbX, DEFAULTS.thumbX);
  // style-default lock: bare board links unlock style default; pre-styled saved links (full JSON without soft/finish) and shaped links stay locked plain
  assert.equal(isBareBoardLink({ preset: 'crkbd/rev1' }), true);
  assert.equal(isBareBoardLink({ preset: 'kinesis/kint41' }), true);
  assert.equal(isBareBoardLink({ preset: 'crkbd/rev1', tent: 20 }), false);
  assert.equal(isBareBoardLink({}), false);
  assert.equal(isBareBoardLink({ tent: 20 }), false);
  for (const old of [
    { ...DEFAULTS, ...presetBase('crkbd/rev1'), preset: 'crkbd/rev1', tent: 14 },
    { ...DEFAULTS, ...presetBase('kinesis/kint41'), preset: 'kinesis/kint41' },
  ]) {
    const raw = JSON.parse(JSON.stringify(old)); delete raw.soft; delete raw.finish;
    assert.equal(isBareBoardLink(raw), false, `old-style saved link for ${old.preset} should stay style-locked`);
    assert.equal(fromLink(raw).soft, 0);
  }
  release(from);
  console.log('ok  bare preset link matches presetBase and builds warn-free'); }
// capRimCuts stays inside per-key vertical cap columns so merged thumb lumps do not thin a neighbouring finger's recess wall
{ const from = mark();
  // thumbY -3.5 puts the k26/k27 rim lump where the bowled push leaves it, without thumb-wall
  const p = settle({ ...DEFAULTS, ...presetBase('lily58/rev1'), preset: 'lily58/rev1', bowl: 15, thumbY: -3.5, finish: 'organic', soft: 8, fit: 0.25 } as Params);
  const r = build(m, p, []), sw = SWITCHES[p.sw], W = (s: any) => s.transform(r.plate as never);
  assert.deepEqual(r.warn, [], 'lily58 b15 organic warned');
  const k19 = r.keys[19], k26 = r.keys[26];
  const lb = (k: typeof k19, w: number, h: number, x: number, y: number, lo: number, hi: number) =>
    m.Manifold.cube([w, h, hi - lo], true).translate([x, y, (lo + hi) / 2]).transform(k.m as never);
  const plugs = W(m.Manifold.union(r.keys.map(k => lb(k, sw.hole + 0.04, sw.hole + 0.04, 0, 0, -p.plate - 0.1, 0.2))));
  const projPolys = (r.solid.project().toPolygons() as [number, number][][]).filter(ring => ring.reduce((s, a, i) => s + a[0] * ring[(i + 1) % ring.length][1] - ring[(i + 1) % ring.length][0] * a[1], 0) > 0);
  const fl = new m.CrossSection(projPolys, 'Positive').offset(0.5, 'Round').extrude(p.floor + p.lip + 1.3).translate([0, 0, -1]);
  const S = m.Manifold.union([r.solid, r.base, fl, plugs]), bb = S.boundingBox();
  const env = m.Manifold.cube([bb.max[0] - bb.min[0] + 10, bb.max[1] - bb.min[1] + 10, bb.max[2] - bb.min[2] + 10]).translate([bb.min[0] - 5, bb.min[1] - 5, bb.min[2] - 5]);
  const air = env.subtract(S), inner = air.decompose().filter(c => c.volume() > 1000 && c.boundingBox().min[0] > bb.min[0] - 4);
  assert.ok(inner.length > 0, 'lily58 b15 organic cavity not sealed');
  const cav = m.Manifold.union(inner), outV = air.subtract(cav);
  const P = new THREE.Matrix4().fromArray(r.plate);
  const p19 = new THREE.Vector3(0, -sw.hole / 2, -p.plate - sw.below / 2).applyMatrix4(new THREE.Matrix4().fromArray(k19.m)).applyMatrix4(P);
  const p26 = new THREE.Vector3(0, (sw.keycap[1] + 1) / 2, 0).applyMatrix4(new THREE.Matrix4().fromArray(k26.m)).applyMatrix4(P);
  const mid = p19.clone().add(p26).multiplyScalar(0.5);
  const crop = m.Manifold.cube([16, 16, 16], true).translate([mid.x, mid.y, mid.z]);
  const cavC = cav.intersect(crop), outC = outV.intersect(crop), bodyC = r.solid.intersect(crop);
  assert.ok(Number.isFinite(bodyC.volume()) && bodyC.volume() > 10 && cavC.volume() > 10 && outC.volume() > 10, 'lily58 k19/k26 crop empty');
  const s2 = Math.SQRT1_2, dirs = [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1],[s2,s2,0],[s2,-s2,0],[-s2,s2,0],[-s2,-s2,0],[s2,0,s2],[s2,0,-s2],[-s2,0,s2],[-s2,0,-s2],[0,s2,s2],[0,s2,-s2],[0,-s2,s2],[0,-s2,-s2]];
  const flTop = p.floor + p.lip + 0.3;
  const thinAt = (d: number) => dirs.some(([dx, dy, dz]) => {
    const h = cavC.translate([dx * d, dy * d, dz * d]).intersect(outC);
    return !h.isEmpty() && h.volume() > 0.003 && h.decompose().some(c => c.volume() > 0.003 && c.boundingBox().max[2] >= flTop + 0.15);
  });
  let wall = SKIN;
  if (thinAt(SKIN)) { let lo = 0, hi = SKIN; for (let it = 0; it < 7; it++) { const d = (lo + hi) / 2; if (thinAt(d)) hi = d; else lo = d; } wall = hi; }
  assert.ok(Number.isFinite(wall) && wall >= SKIN, `lily58 b15 organic k19/k26 wall ${wall.toFixed(2)} mm < SKIN (${SKIN} mm)`);
  release(from);
  console.log(`ok  lily58 b15 organic k19/k26 rim-cut wall >= ${SKIN} mm (${wall.toFixed(2)} mm)`); }
// bowled thumb push-down leaves >= SKIN between thumb cap columns and finger switch recesses, independent of finish
{ const from = mark();
  const base = { ...DEFAULTS, ...presetBase('kinesis/kint41'), preset: 'kinesis/kint41', fit: 0.25 } as Params;
  const plain = settle({ ...base, soft: 0 }), org = settle({ ...base, finish: 'organic', soft: 8 });
  const kPlain = layout(m, plain), kOrg = layout(m, org);
  const tPlain = kPlain.filter(k => k.thumb), tOrg = kOrg.filter(k => k.thumb);
  assert.equal(tPlain.length, tOrg.length, 'kint41 thumb count differed between plain and organic');
  for (let i = 0; i < tPlain.length; i++) assert.deepEqual(tPlain[i].m, tOrg[i].m, `kint41 thumb key ${tPlain[i].id} moved between plain and organic`);
  const s2 = Math.SQRT1_2, dirs: [number, number, number][] = [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1],[s2,s2,0],[s2,-s2,0],[-s2,s2,0],[-s2,-s2,0],[s2,0,s2],[s2,0,-s2],[-s2,0,s2],[-s2,0,-s2],[0,s2,s2],[0,s2,-s2],[0,-s2,s2],[0,-s2,-s2]];
  const checkFinish = (tag: string, p: Params, keys: typeof kPlain) => {
    const sw = SWITCHES[p.sw], recW = sw.hole + 2, recLo = -p.plate - sw.below, recHi = -sw.lip;
    const thumbs = keys.filter(k => k.thumb), fingers = keys.filter(k => !k.thumb);
    for (const t of thumbs) {
      const cw = ((t.w ?? 1) - 1) * p.pitch + sw.keycap[0] + 1, ch = ((t.h ?? 1) - 1) * p.pitch + sw.keycap[1] + 1;
      const roomB = boxIn(t.m, cw, ch, 0.01, 40);
      const roomM = m.Manifold.cube([cw, ch, 40 - 0.01], true).translate([0, 0, (40 + 0.01) / 2]).transform(t.m as never);
      for (const f of fingers) {
        const recB = boxIn(f.m, recW, recW, recLo, recHi);
        assert.ok(!overlap(roomB, recB, -SKIN), `kint41 ${tag}: thumb k${t.id} cap column within SKIN (${SKIN} mm) of finger k${f.id} recess`);
        const recM = m.Manifold.cube([recW, recW, recHi - recLo], true).translate([0, 0, (recLo + recHi) / 2]).transform(f.m as never);
        assert.ok(recM.intersect(roomM).isEmpty(), `kint41 ${tag}: thumb k${t.id} cap column intersects finger k${f.id} recess`);
        for (const [dx, dy, dz] of dirs) {
          assert.ok(recM.translate([dx * (SKIN - 1e-3), dy * (SKIN - 1e-3), dz * (SKIN - 1e-3)]).intersect(roomM).isEmpty(),
            `kint41 ${tag}: thumb k${t.id} cap column < SKIN (${SKIN} mm) from finger k${f.id} recess along (${dx.toFixed(2)},${dy.toFixed(2)},${dz.toFixed(2)})`);
        }
      }
    }
  };
  checkFinish('plain', plain, kPlain);
  checkFinish('organic', org, kOrg);
  release(from);
  console.log(`ok  kint41 thumb push-down keeps >= ${SKIN} mm cap-to-recess wall, identical in plain and organic`); }
// thumb-wall all-or-nothing 5 mm cap + 2 mm pure-X sideways shift, knob exclusion, tent invariance, and unclearable warning
{ const from = mark();
  const s2 = Math.SQRT1_2, dirs18: [number, number, number][] = [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1],[s2,s2,0],[s2,-s2,0],[-s2,s2,0],[-s2,-s2,0],[s2,0,s2],[s2,0,-s2],[-s2,0,s2],[-s2,0,-s2],[0,s2,s2],[0,s2,-s2],[0,-s2,s2],[0,-s2,-s2]];
  const pairWall18 = (r: ReturnType<typeof build>, p: Params, pair: [number, number]) => {
    const sw = SWITCHES[p.sw], W = (s: any) => s.transform(r.plate as never), flTop = p.floor + p.lip + 0.3;
    const lb = (k: typeof r.keys[0], w: number, h: number, x: number, y: number, lo: number, hi: number) =>
      m.Manifold.cube([w, h, hi - lo], true).translate([x, y, (lo + hi) / 2]).transform(k.m as never);
    const plugs = W(m.Manifold.union(r.keys.flatMap(k => [lb(k, sw.hole + 0.04, sw.hole + 0.04, 0, 0, -p.plate - 0.1, 0.2), ...stabsOf(k, p.sw).map(x => lb(k, 6.79, 12.34, x, -0.62, -p.plate - 0.1, 0.2))])));
    const polys = (r.solid.project().toPolygons() as [number, number][][]).filter(ring => ring.reduce((s, a, i) => s + a[0] * ring[(i + 1) % ring.length][1] - ring[(i + 1) % ring.length][0] * a[1], 0) > 0);
    const fl = new m.CrossSection(polys, 'Positive').offset(0.5, 'Round').extrude(p.floor + p.lip + 1.3).translate([0, 0, -1]);
    const S = m.Manifold.union([r.solid, r.base, fl, plugs]), bb = S.boundingBox();
    const env = m.Manifold.cube([bb.max[0] - bb.min[0] + 10, bb.max[1] - bb.min[1] + 10, bb.max[2] - bb.min[2] + 10]).translate([bb.min[0] - 5, bb.min[1] - 5, bb.min[2] - 5]);
    const air = env.subtract(S), inner = air.decompose().filter(c => c.volume() > 1000 && c.boundingBox().min[0] > bb.min[0] - 4);
    assert.ok(inner.length > 0, `${p.preset}: cavity not sealed`);
    const cav = m.Manifold.union(inner), outV = air.subtract(cav);
    const P = new THREE.Matrix4().fromArray(r.plate), kt = r.keys[pair[0]], kf = r.keys[pair[1]];
    const ptT = new THREE.Vector3(0, 0, -p.plate).applyMatrix4(new THREE.Matrix4().fromArray(kt.m)).applyMatrix4(P);
    const ptF = new THREE.Vector3(0, 0, -p.plate).applyMatrix4(new THREE.Matrix4().fromArray(kf.m)).applyMatrix4(P);
    const mid = ptT.clone().add(ptF).multiplyScalar(0.5);
    const crop = m.Manifold.cube([Math.abs(ptT.x - ptF.x) + 18, Math.abs(ptT.y - ptF.y) + 18, Math.abs(ptT.z - ptF.z) + 22], true).translate([mid.x, mid.y, mid.z]);
    const cavC = cav.intersect(crop), outC = outV.intersect(crop);
    const hit = (d: number) => dirs18.some(([dx, dy, dz]) => { const h = cavC.translate([dx * d, dy * d, dz * d]).intersect(outC); return !h.isEmpty() && h.volume() > 0.003 && h.decompose().some(c => c.volume() > 0.003 && c.boundingBox().max[2] >= flTop + 0.15); });
    if (!hit(SKIN)) return SKIN;
    let lo = 0, hi = SKIN; for (let it = 0; it < 6; it++) { const midD = (lo + hi) / 2; if (hit(midD)) hi = midD; else lo = midD; }
    return hi;
  };
  // 1. Both bowl-12 presets (moonlander, gergoplex) clear sideways <= 2 mm pure X, warn-free, built pair wall >= SKIN
  for (const [id, pair] of [['zsa/moonlander', [27, 28]], ['gboards/gergoplex', [15, 10]]] as [string, [number, number]][]) {
    const bp = settle({ ...BOARD, preset: id, bowl: 12, dish: 4, fit: 0.25 } as Params);
    const flatT = layout(m, settle({ ...bp, bowl: 0, dish: 0 }))[pair[0]];
    const rPln = build(m, bp, []);
    const dx = rPln.keys[pair[0]].m[12] - flatT.m[12], dy = rPln.keys[pair[0]].m[13] - flatT.m[13];
    assert.ok(Math.abs(dx) > 0 && Math.abs(dx) <= 2 + 1e-6 && Math.abs(dy) < 1e-6, `${id} b12 d4 expected pure-X shift <= 2 mm, got (${dx.toFixed(2)},${dy.toFixed(2)})`);
    assert.deepEqual(rPln.warn, [], `${id} b12 d4 plain warned`);
    assert.ok(pairWall18(rPln, bp, pair) >= SKIN, `${id} b12 d4 plain pair wall < SKIN`);
  }
  // 2. Tent invariance & visitor thumbX respected in layout frame
  const mp0 = settle({ ...DEFAULTS, ...presetBase('zsa/moonlander'), preset: 'zsa/moonlander', bowl: 15, dish: 5, tent: 0, fit: 0.25 } as Params);
  const kT0 = layout(m, mp0), kT20 = layout(m, settle({ ...mp0, tent: 20 }));
  assert.deepEqual(kT0.map(k => k.m), kT20.map(k => k.m), 'moonlander b15 d5 sideways shift varied with tent');
  const kTx = layout(m, settle({ ...mp0, thumbX: -0.5 }));
  assert.ok(Math.abs(kTx[27].m[12] - kT0[27].m[12]) < 1e-6, 'visitor thumbX did not combine with sideways shift');
  // 3. Unclearable case: redox b15 d5 stays unpushed (identical to 1c72506) and warns
  const rp = settle({ ...DEFAULTS, ...presetBase('redox/rev1/base'), preset: 'redox/rev1/base', bowl: 15, dish: 5, finish: 'organic', soft: 8, fit: 0.25 } as Params);
  const rFlat = layout(m, settle({ ...rp, bowl: 0, dish: 0 }));
  const rr = build(m, rp, []);
  assert.deepEqual(rr.keys.filter(k => k.thumb).map(k => k.m), rFlat.filter(k => k.thumb).map(k => k.m), 'redox b15 d5 unclearable thumbs moved');
  assert.ok(rr.warn.some(w => /Thumb key K21 sits too close beside K22/.test(w)), `redox b15 d5 missing warning: ${JSON.stringify(rr.warn)}`);
  // 4. Sofle dish -5 organic — encoder k18 (knob) does not drive push, move <= 2 mm
  const sp = settle({ ...DEFAULTS, ...presetBase('sofle/rev1'), preset: 'sofle/rev1', bowl: 0, dish: -5, finish: 'organic', soft: 8, fit: 0.25 } as Params);
  const sFlat = layout(m, settle({ ...sp, bowl: 0, dish: 0 }));
  const sr = build(m, sp, []);
  const sMove = sFlat.find(k => k.thumb)!.m[13] - sr.keys.find(k => k.thumb)!.m[13];
  assert.ok(sMove <= 2 + 1e-6, `sofle dish -5 move ${sMove.toFixed(2)} mm > 2 mm (encoder k18 drove push)`);
  assert.ok(sr.keys[18].knob && sr.keys[18].thumb, 'sofle k18 expected knob+thumb');
  const sSw = SWITCHES[sp.sw];
  assert.ok(overlap(boxIn(sr.keys[19].m, sSw.keycap[0] + 1, sSw.keycap[1] + 1, 0.01, 40), boxIn(sr.keys[18].m, sSw.hole + 2, sSw.hole + 2, -sp.plate - sSw.below, -sSw.lip), -SKIN), 'sofle k18/k19 should stay within SKIN without driving push');
  assert.ok(!sr.warn.some(w => /Thumb key K18/.test(w)), `sofle k18 emitted recess warning: ${JSON.stringify(sr.warn)}`);
  // 5. None of the 32 page defaults emits the capped-wall warning
  for (const id of Object.keys(PRESETS)) {
    const f2 = mark(), pb = { ...DEFAULTS, ...presetBase(id), preset: id, fit: 0.25 } as Params;
    const wantsSoft = pb.tent !== 0 || pb.bowl !== 0 || pb.dish !== 0;
    const r = build(m, settle({ ...pb, ...(wantsSoft ? { finish: 'organic', soft: 8 } : { soft: 0 }) } as Params), []);
    assert.ok(!r.warn.some(w => /sits too close beside/.test(w)), `${id} page default emitted capped-wall warning: ${JSON.stringify(r.warn)}`);
    release(f2);
  }
  release(from);
  console.log(`ok  thumb-wall pure-X sideways shift <= 2 mm (moonlander/gergoplex b12d4 clear >= 1.2 mm, tent-invariant, redox unpushed+warned), sofle knob skip (${sMove.toFixed(2)} mm), 0/32 page-default warnings`); }
// actuator openings for encoders (ROT_EC11*, SW_Wurth_WS-ENTV_*) and T1_34 LED lens (-2)
{ const from = mark();
  const encGeo = () => {
    const g = mergeGeometries([new THREE.BoxGeometry(12, 12, 6), new THREE.CylinderGeometry(3, 3, 18, 24).rotateX(Math.PI / 2).translate(0, 0, 12)]);
    g.rotateY(Math.PI / 2).center().computeBoundingBox();
    return g;
  };
  for (const name of ['ROT_EC11E', 'ROT_EC11N', 'ROT_EC11', 'ROT_EC11_SMD', 'SW_Wurth_WS-ENTV_482012714003', 'SW_Wurth_WS-ENTV_482016564002', 'SW_Wurth_WS-ENTV_482024764004', 'SW_Wurth_WS-ENTV_4820XX514001']) {
    const g = encGeo(), w = wants(name, g);
    assert.ok(w.stem !== undefined && Number.isFinite(w.stem), `${name} must get a stem opening, got ${JSON.stringify(w)}`);
    const bb = g.boundingBox!;
    const r = box(m, { ...DEFAULTS, mode: 'box', screws: 4 }, [{ id: 1, name, points: g.attributes.position.array as Float32Array, port: 0, stem: w.stem, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -bb.min.z + 2, 1] }]);
    assert.deepEqual(r.warn, [], `${name} box warned`);
    assert.equal(r.solid.slice(r.solid.boundingBox().max[2] - 0.5).toPolygons().length, 2, `${name} shaft did not open the enclosure roof`);
  }
  const ledGeo = mergeGeometries([new THREE.BoxGeometry(25, 1.5, 0.8).translate(-12.5, 0, 0), new THREE.BoxGeometry(1, 5.9, 5.9).translate(0.5, 0, 0), new THREE.CylinderGeometry(2.5, 2.5, 7.6, 24).rotateZ(Math.PI / 2).translate(4.8, 0, 0)]);
  ledGeo.center().computeBoundingBox();
  const wLed = wants('T1_34', ledGeo);
  assert.deepEqual(wLed, { port: -2, bare: true, snug: true }, 'T1_34 must open end A (-2) snugly for its 5 mm lens');
  assert.equal(openings(m, [{ id: 1, name: 'T1_34', points: ledGeo.attributes.position.array as Float32Array, port: wLed.port!, snug: wLed.snug, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 5.0, 1] }], DEFAULTS).ports.length, 1);
  release(from);
  console.log('ok  actuator openings for ROT_EC11*, SW_Wurth_WS-ENTV_* and T1_34'); }
// lone standalone connectors carry own: true so parts.ts measure() strips false named and shape-fallback socket bits
{ const from = mark();
  const body = new THREE.BoxGeometry(14, 9, 5);
  const mouth = new THREE.BoxGeometry(3, 5, 4).translate(8.5, 0, 0);
  const lug = new THREE.BoxGeometry(7, 2, 4).translate(0, 5.5, 0);
  const connGeo = mergeGeometries([body, mouth, lug])!;
  connGeo.center().computeBoundingBox();
  const n0 = body.attributes.position.count, n1 = mouth.attributes.position.count, n2 = lug.attributes.position.count;
  const connSolids: Solid[] = [{ name: 'Body', start: 0, count: n0 }, { name: 'Mouth', start: n0, count: n1 }, { name: 'USB', start: n0 + n1, count: n2 }];
  for (const name of ['Connector BarrelJack: BarrelJack_Horizontal', '5412 Mag Connector (USB Connector)', '3-5mm-audio-jack']) {
    const w = wants(name, connGeo.clone());
    assert.equal(w.own, true, `${name}: expected own: true`);
    assert.ok([-2, -3, -7, -8].includes(w.port!), `${name}: expected wall port, got ${w.port}`);
  }
  for (const name of ['usb-c-breakout', '5302 KB2040']) {
    assert.equal(wants(name, connGeo.clone()).own, undefined, `${name}: must not get own: true`);
  }
  const partsSrc = readFileSync(new URL('./src/parts.ts', import.meta.url), 'utf8');
  const mCalls = partsSrc.split('\n').filter(l => /\bmeasure\(/.test(l) && !/function measure\(/.test(l));
  assert.ok(mCalls.length === 2 && mCalls.every(c => /\bown\b/.test(c)), `parts.ts measure() call sites do not wire own into jack: ${JSON.stringify(mCalls)}`);
  const wOwn = wants('3-5mm-audio-jack', connGeo.clone());
  const gb = connGeo.boundingBox!, sz = gb.getSize(new THREE.Vector3());
  const ox = (wOwn.port! > -4) === (sz.x > sz.y), sg = wOwn.port === -2 || wOwn.port === -7 ? 1 : -1;
  const fa = ox ? sg * Math.PI / 2 : sg > 0 ? 0 : Math.PI;
  const mh = new THREE.Mesh(connGeo); mh.rotation.order = 'ZYX'; mh.rotation.set(0, 0, fa);
  mh.position.set(0, -(Math.abs(Math.sin(fa)) > 0.5 ? sz.x : sz.y) / 2, 2 - gb.min.z); mh.updateMatrix();
  for (const [tag, solids] of [['named-solid', connSolids], ['shape-fallback', []]] as [string, Solid[]][]) {
    const raw = bitsOf(connGeo, solids, wOwn.port!, !!wOwn.bare);
    assert.ok(raw.bits.some(b => b.kind === 'socket' && b.wall), `${tag}: synthetic connector did not reproduce extra socket bit`);
    const kept = wOwn.own ? raw.bits.filter(b => b.kind !== 'socket') : raw.bits;
    const part: Part = { id: 1, name: '3-5mm-audio-jack', points: connGeo.attributes.position.array as Float32Array, port: wOwn.port!, bits: kept.length ? kept : undefined, matrix: mh.matrix.toArray() };
    const op = openings(m, [part], { grill: 2, wall: DEFAULTS.wall, soft: 0 });
    assert.equal(op.opens.filter(o => !o.up).length, 1, `${tag}: expected exactly 1 wall opening, got ${op.opens.filter(o => !o.up).length}`);
    const r = box(m, { ...DEFAULTS, mode: 'box', shape: 'box', screws: 0 }, [part]);
    assert.equal(r.solid.decompose().filter(c => c.volume() > 1e-2).length, 1, `${tag}: body is not 1 piece`);
    assert.deepEqual(r.warn, [], `${tag}: unexpected warnings ${JSON.stringify(r.warn)}`);
  }
  release(from);
  console.log('ok  lone connectors carry own: true and strip named + shape-fallback false socket bits'); }
// soft-port hood routes the bottom lip round hoodKeepOut instead of notching it into a flat tab or breaking a closed run
{ const from = mark();
  const cubeP = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) => [x0, x1].flatMap(x => [y0, y1].flatMap(y => [z0, z1].flatMap(z => [x, y, z])));
  const ringP = (r: number, y: number) => Array.from({ length: 24 }, (_, i) => [r * Math.cos(i * Math.PI / 12), y, r * Math.sin(i * Math.PI / 12)]).flat();
  const parts: Part[] = [
    { id: 1, name: '5302 KB2040', port: -3, points: new Float32Array([...cubeP(-8.9, 8.9, -15.5, 17.1, -2.4, 2.4), ...cubeP(-4.47, 4.47, -17.1, -15.5, -0.88, 2.38)]), matrix: [-1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1, 0, -0.9275, 73.9497, -6.4, 1] },
    { id: 2, name: '3692 TRS Jack', port: -2, mount: [6.3, 4], points: new Float32Array([...ringP(4.6, -13.85), ...ringP(4.6, 9.85), ...ringP(3.15, 9.85), ...ringP(3.15, 13.85)]), matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 13.725, 82.1397, -14.4, 1] },
    { id: 3, name: 'OLED', port: -1, points: new Float32Array(cubeP(-13.5, 13.5, -14, 14, -1.9, 1.9)), glass: new Float32Array([-12, -8, 12, -8, 12, 8, -12, -8, 12, 8, -12, 8]), matrix: [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 57.15, 105.2897, 9.1, 1] },
  ];
  const baseP: Params = { ...DEFAULTS, preset: 'lily58/rev1', finish: 'organic', soft: 8, thumbX: 0, thumbY: 0, thumbRot: 0 };
  const r0 = build(m, { ...baseP, screws: 0, cradle: 0, clips: 0 }, parts);
  const lip0 = r0.base.trimByPlane([0, 0, 1], 0.1), lip0P = lip0.decompose();
  assert.equal(lip0P.length, 1, `hood split unbroken organic lip into ${lip0P.length} pieces`);
  assert.equal(lip0.slice(baseP.lip / 2).toPolygons().length, 2, `hood notched closed organic lip open (${lip0.slice(baseP.lip / 2).toPolygons().length} rings, want 2)`);
  assert.equal(lip0.intersect(r0.solid).volume(), 0, 'organic lip overlaps body');
  const r7 = build(m, { ...baseP, screws: 7, cradle: 0, clips: 0 }, parts);
  const lip7 = r7.base.trimByPlane([0, 0, 1], 0.1), lip7P = lip7.decompose();
  assert.equal(lip7P.length, 7, `hood notched organic lip into ${lip7P.length} runs (want 7)`);
  for (const l of lip7P) assert.ok(l.volume() / (1.5 * (baseP.lip - 0.1)) >= 6, `short lip piece under hood: ${(l.volume() / (1.5 * (baseP.lip - 0.1))).toFixed(1)} mm`);
  assert.equal(lip7.intersect(r7.solid).volume(), 0, 'organic 7-screw lip overlaps body');
  const rFull = build(m, baseP, parts);
  assert.deepEqual(rFull.warn.filter(w => !/sits \d+ mm inside the case/.test(w)), [], `organic raised-display warn: ${rFull.warn}`);
  assert.equal(rFull.solid.decompose().length, 1, 'organic raised-display body split');
  assert.equal(rFull.base.decompose().length, 1, 'organic raised-display base split');
  assert.ok(rFull.base.intersect(rFull.solid).volume() < 1e-3, 'organic raised-display body/base overlap');
  release(from);
  console.log('ok  organic soft-port hood routes bottom lip round hoodKeepOut without notching or splitting runs'); }
// soft outline ring uses 6 mm resampling whenever part bumps exist, eliminating 49-64 deg boundary-chord folds beside raised displays
{ const from = mark();
  const cubeP = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) => [x0, x1].flatMap(x => [y0, y1].flatMap(y => [z0, z1].flatMap(z => [x, y, z])));
  const ringP = (r: number, y: number) => Array.from({ length: 24 }, (_, i) => [r * Math.cos(i * Math.PI / 12), y, r * Math.sin(i * Math.PI / 12)]).flat();
  const mkParts = (): Part[] => [
    { id: 1, name: '5302 KB2040', port: -3, points: new Float32Array([...cubeP(-8.9, 8.9, -15.5, 17.1, -2.4, 2.4), ...cubeP(-4.47, 4.47, -17.1, -15.5, -0.88, 2.38)]), matrix: [-1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1, 0, -0.9275, 73.9497, -6.4, 1] },
    { id: 2, name: '3692 TRS Jack', port: -2, mount: [6.3, 4], points: new Float32Array([...ringP(4.6, -13.85), ...ringP(4.6, 9.85), ...ringP(3.15, 9.85), ...ringP(3.15, 13.85)]), matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 13.725, 82.1397, -14.4, 1] },
    { id: 3, name: 'OLED', port: -1, points: new Float32Array(cubeP(-13.5, 13.5, -14, 14, -1.9, 1.9)), glass: new Float32Array([-12, -8, 12, -8, 12, 8, -12, -8, 12, 8, -12, 8]), matrix: [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 57.15, 105.2897, 9.1, 1] },
  ];
  const topCreases = ({ pos: vp, idx: tv }: { pos: Float32Array; idx: Uint32Array }) => {
    const nt = tv.length / 3, fnx = new Float64Array(nt), fny = new Float64Array(nt), fnz = new Float64Array(nt);
    const edges = new Map<string, number[]>();
    for (let t = 0; t < nt; t++) {
      const ia = tv[3 * t], ib = tv[3 * t + 1], ic = tv[3 * t + 2], a = ia * 3, b = ib * 3, c = ic * 3;
      const ux = vp[b] - vp[a], uy = vp[b + 1] - vp[a + 1], uz = vp[b + 2] - vp[a + 2];
      const vx = vp[c] - vp[a], vy = vp[c + 1] - vp[a + 1], vz = vp[c + 2] - vp[a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz);
      if (l > 0) { fnx[t] = nx / l; fny[t] = ny / l; fnz[t] = nz / l; }
      for (const [u, v] of [[ia, ib], [ib, ic], [ic, ia]]) {
        const k = u < v ? `${u}_${v}` : `${v}_${u}`;
        const arr = edges.get(k); if (arr) arr.push(t); else edges.set(k, [t]);
      }
    }
    let c15 = 0, c30 = 0, maxDeg = 0;
    for (const [k, tris] of edges) {
      if (tris.length !== 2) continue;
      const [t1, t2] = tris;
      if (!(fnz[t1] > 0.3 && fnz[t2] > 0.3)) continue;
      const [u, v] = k.split('_').map(Number);
      const mx = (vp[u * 3] + vp[v * 3]) / 2, my = (vp[u * 3 + 1] + vp[v * 3 + 1]) / 2, mz = (vp[u * 3 + 2] + vp[v * 3 + 2]) / 2;
      if (mz < 15 || my < 93 || (mx > 42 && mx < 73 && my > 91 && my < 120)) continue;
      const deg = Math.acos(Math.max(-1, Math.min(1, fnx[t1] * fnx[t2] + fny[t1] * fny[t2] + fnz[t1] * fnz[t2]))) * 180 / Math.PI;
      if (deg > maxDeg) maxDeg = deg;
      if (deg >= 15) c15++;
      if (deg >= 30) c30++;
    }
    return { c15, c30, maxDeg };
  };
  const baseP: Params = { ...DEFAULTS, preset: 'lily58/rev1', finish: 'organic', soft: 8, thumbX: 0, thumbY: 0, thumbRot: 0 };
  const cKit = topCreases(build(m, baseP, mkParts()).body);
  assert.ok(cKit.maxDeg < 30 && cKit.c30 === 0 && cKit.c15 < 20, `lily58 organic +12 kit top-skin crease: max=${cKit.maxDeg.toFixed(1)} deg, >=30:${cKit.c30}, >=15:${cKit.c15}`);
  const cOled = topCreases(build(m, baseP, [mkParts()[2]]).body);
  assert.ok(cOled.maxDeg < 20 && cOled.c30 === 0 && cOled.c15 < 5, `lily58 organic +12 OLED top-skin crease: max=${cOled.maxDeg.toFixed(1)} deg, >=30:${cOled.c30}, >=15:${cOled.c15}`);
  release(from);
  console.log('ok  organic part-bump outline resampling eliminates boundary-chord creases beside raised display'); }
// soft flare wall uses one span (FLARE_N) per column eased to z=0.02 at foot, eliminating 63 deg vertical thumb-corner folds
{ const from = mark();
  const outsideFoot = (polys: [number, number][][], x: number, y: number) => {
    let c = 0;
    for (const poly of polys) for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i], [xj, yj] = poly[j];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c++;
    }
    return c % 2 === 0;
  };
  const flareMaxDeg = (r: ReturnType<typeof build>) => {
    const footOut = r.base.project().offset(0.05).toPolygons() as [number, number][][];
    const { pos: vp, idx: tv } = r.body, nt = tv.length / 3;
    const fnx = new Float64Array(nt), fny = new Float64Array(nt), fnz = new Float64Array(nt), onFlare = new Uint8Array(nt);
    const edges = new Map<string, number[]>();
    for (let t = 0; t < nt; t++) {
      const ia = tv[3 * t], ib = tv[3 * t + 1], ic = tv[3 * t + 2], a = ia * 3, b = ib * 3, c = ic * 3;
      const ux = vp[b] - vp[a], uy = vp[b + 1] - vp[a + 1], uz = vp[b + 2] - vp[a + 2];
      const vx = vp[c] - vp[a], vy = vp[c + 1] - vp[a + 1], vz = vp[c + 2] - vp[a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz);
      if (l > 0) { fnx[t] = nx / l; fny[t] = ny / l; fnz[t] = nz / l; }
      const cx = (vp[a] + vp[b] + vp[c]) / 3, cy = (vp[a + 1] + vp[b + 1] + vp[c + 1]) / 3, cz = (vp[a + 2] + vp[b + 2] + vp[c + 2]) / 3;
      if (cz > 0.05 && fnz[t] < -0.01 && fnz[t] > -0.99 && outsideFoot(footOut, cx, cy)) onFlare[t] = 1;
      for (const [u, v] of [[ia, ib], [ib, ic], [ic, ia]]) {
        const k = u < v ? `${u}_${v}` : `${v}_${u}`;
        const arr = edges.get(k); if (arr) arr.push(t); else edges.set(k, [t]);
      }
    }
    let maxDeg = 0;
    for (const tris of edges.values()) {
      if (tris.length !== 2 || !onFlare[tris[0]] || !onFlare[tris[1]]) continue;
      const [t1, t2] = tris;
      const deg = Math.acos(Math.max(-1, Math.min(1, fnx[t1] * fnx[t2] + fny[t1] * fny[t2] + fnz[t1] * fnz[t2]))) * 180 / Math.PI;
      if (deg > maxDeg) maxDeg = deg;
    }
    return maxDeg;
  };
  for (const preset of ['crkbd/rev1', 'lily58/rev1', 'sofle/rev1']) {
    const deg = flareMaxDeg(build(m, { ...DEFAULTS, preset, finish: 'organic', soft: 8, thumbX: 0, thumbY: 0, thumbRot: 0 }, []));
    assert.ok(deg < 42, `${preset} organic flare-wall max dihedral ${deg.toFixed(1)} deg >= 42 deg`);
  }
  const rPoly = build(m, { ...DEFAULTS, preset: 'crkbd/rev1', finish: 'poly', soft: 8, thumbX: 0, thumbY: 0, thumbRot: 0 }, []);
  const botPolys = rPoly.base.project().toPolygons() as [number, number][][];
  let polyOverhang = 0;
  for (const poly of rPoly.solid.slice(0.5).toPolygons() as [number, number][][]) {
    let area = 0; for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length]; area += a[0] * b[1] - b[0] * a[1]; }
    if (area <= 0) continue;
    for (const [px, py] of poly) if (outsideFoot(botPolys, px, py)) {
      let d = Infinity;
      for (const bp of botPolys) for (let i = 0; i < bp.length; i++) {
        const a = bp[i], b = bp[(i + 1) % bp.length], dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
        const t = l2 > 1e-12 ? Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / l2)) : 0;
        d = Math.min(d, Math.hypot(px - (a[0] + t * dx), py - (a[1] + t * dy)));
      }
      if (d > polyOverhang) polyOverhang = d;
    }
  }
  assert.ok(polyOverhang < 1.8, `crkbd/rev1 poly z=0.5 foot overhang ${polyOverhang.toFixed(2)} mm >= 1.8 mm (pre-B 1.57 mm)`);
  release(from);
  console.log('ok  organic uniform flare span eliminates 63 deg vertical thumb-corner folds'); }
// soft pBumps use 2 mm cells and sample triangle interiors, eliminating flat-top display rim cusps, roof sag and slope ripple
{ const from = mark();
  const cubeP = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) => [x0, x1].flatMap(x => [y0, y1].flatMap(y => [z0, z1].flatMap(z => [x, y, z])));
  const ringP = (r: number, y: number) => Array.from({ length: 24 }, (_, i) => [r * Math.cos(i * Math.PI / 12), y, r * Math.sin(i * Math.PI / 12)]).flat();
  const parts: Part[] = [
    { id: 1, name: '5302 KB2040', port: -3, points: new Float32Array([...cubeP(-8.9, 8.9, -15.5, 17.1, -2.4, 2.4), ...cubeP(-4.47, 4.47, -17.1, -15.5, -0.88, 2.38)]), matrix: [-1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1, 0, -0.9275, 73.9497, -6.4, 1] },
    { id: 2, name: '3692 TRS Jack', port: -2, mount: [6.3, 4], points: new Float32Array([...ringP(4.6, -13.85), ...ringP(4.6, 9.85), ...ringP(3.15, 9.85), ...ringP(3.15, 13.85)]), matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 13.725, 82.1397, -14.4, 1] },
    { id: 3, name: 'OLED', port: -1, points: new Float32Array(cubeP(-13.5, 13.5, -14, 14, -1.9, 1.9)), glass: new Float32Array([-12, -8, 12, -8, 12, 8, -12, -8, 12, 8, -12, 8]), matrix: [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 57.15, 105.2897, 9.1, 1] },
  ];
  const rayTopZ = (pos: Float32Array, idx: Uint32Array, x: number, y: number) => {
    let best = -Infinity;
    for (let t = 0; t < idx.length; t += 3) {
      const ia = idx[t] * 3, ib = idx[t + 1] * 3, ic = idx[t + 2] * 3;
      const ax = pos[ia], ay = pos[ia + 1], az = pos[ia + 2], bx = pos[ib], by = pos[ib + 1], bz = pos[ib + 2], cx = pos[ic], cy = pos[ic + 1], cz = pos[ic + 2];
      if (x < Math.min(ax, bx, cx) - 1e-6 || x > Math.max(ax, bx, cx) + 1e-6 || y < Math.min(ay, by, cy) - 1e-6 || y > Math.max(ay, by, cy) + 1e-6) continue;
      const d00 = bx - ax, d01 = cx - ax, d10 = by - ay, d11 = cy - ay, det = d00 * d11 - d01 * d10;
      if (Math.abs(det) < 1e-12) continue;
      const u = ((x - ax) * d11 - d01 * (y - ay)) / det, v = (d00 * (y - ay) - (x - ax) * d10) / det;
      if (u >= -1e-6 && v >= -1e-6 && u + v <= 1 + 1e-6) {
        const z = az + u * (bz - az) + v * (cz - az), e1z = bz - az, e2z = cz - az;
        const nx = d10 * e2z - e1z * d11, ny = e1z * d01 - d00 * e2z, nl = Math.hypot(nx, ny, det);
        if (nl > 1e-12 && det / nl > 0.3 && z > best) best = z;
      }
    }
    return best > -Infinity ? best : null;
  };
  const p: Params = { ...DEFAULTS, preset: 'lily58/rev1', finish: 'organic', soft: 8, thumbX: 0, thumbY: 0, thumbRot: 0 };
  const r = build(m, p, parts), roofNeed = Math.max(1.6, Math.min(p.wall, p.plate));
  const oledW = hullOf(m, parts[2]).transform(parts[2].matrix as never).transform(r.plate as never);
  const obb = oledW.boundingBox(), om = oledW.getMesh();
  let minClr = Infinity, maxClr = -Infinity;
  for (let x = obb.min[0] + 0.5; x <= obb.max[0] - 0.5; x += 1) for (let y = obb.min[1] + 0.5; y <= obb.max[1] - 0.5; y += 1) {
    const oz = rayTopZ(om.vertProperties, om.triVerts, x, y);
    if (oz === null) continue;
    const bz = rayTopZ(r.body.pos, r.body.idx, x, y);
    if (bz === null || bz <= oz) continue;
    const c = bz - oz;
    if (c < minClr) minClr = c;
    if (c > maxClr) maxClr = c;
  }
  const slopeYs: number[] = [];
  for (let y = obb.min[1] + 4; y <= obb.max[1] - 4; y += 0.5) { const z = rayTopZ(r.body.pos, r.body.idx, obb.max[0] + 9, y); if (z !== null) slopeYs.push(z); }
  const peaks: number[] = [], troughs: number[] = [];
  for (let i = 1; i < slopeYs.length - 1; i++) {
    if (slopeYs[i] > slopeYs[i - 1] && slopeYs[i] >= slopeYs[i + 1]) peaks.push(slopeYs[i]);
    if (slopeYs[i] < slopeYs[i - 1] && slopeYs[i] <= slopeYs[i + 1]) troughs.push(slopeYs[i]);
  }
  const ripple = peaks.length && troughs.length ? Math.max(...peaks) - Math.min(...troughs) : 0;
  const { pos: vp, idx: tv } = r.body, nt = tv.length / 3, fnx = new Float64Array(nt), fny = new Float64Array(nt), fnz = new Float64Array(nt);
  const edges = new Map<string, number[]>();
  for (let t = 0; t < nt; t++) {
    const ia = tv[3 * t], ib = tv[3 * t + 1], ic = tv[3 * t + 2], a = ia * 3, b = ib * 3, c = ic * 3;
    const ux = vp[b] - vp[a], uy = vp[b + 1] - vp[a + 1], uz = vp[b + 2] - vp[a + 2], vx = vp[c] - vp[a], vy = vp[c + 1] - vp[a + 1], vz = vp[c + 2] - vp[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz);
    if (l > 0) { fnx[t] = nx / l; fny[t] = ny / l; fnz[t] = nz / l; }
    for (const [u, v] of [[ia, ib], [ib, ic], [ic, ia]]) { const k = u < v ? `${u}_${v}` : `${v}_${u}`, arr = edges.get(k); if (arr) arr.push(t); else edges.set(k, [t]); }
  }
  let maxRimDih = 0;
  for (const [k, ts] of edges) {
    if (ts.length !== 2) continue;
    const [t1, t2] = ts;
    if (!(fnz[t1] > 0.5 && fnz[t2] > 0.5)) continue;
    const [u, v] = k.split('_').map(Number), mx = (vp[u * 3] + vp[v * 3]) / 2, my = (vp[u * 3 + 1] + vp[v * 3 + 1]) / 2, mz = (vp[u * 3 + 2] + vp[v * 3 + 2]) / 2;
    if (mx < obb.min[0] - 2 || mx > obb.max[0] + 2 || my < obb.min[1] + 2 || my > obb.max[1] - 2 || mz < obb.min[2] + 2) continue;
    const deg = Math.acos(Math.max(-1, Math.min(1, fnx[t1] * fnx[t2] + fny[t1] * fny[t2] + fnz[t1] * fnz[t2]))) * 180 / Math.PI;
    if (deg > maxRimDih) maxRimDih = deg;
  }
  const dip = maxClr - minClr;
  assert.ok(minClr >= roofNeed && dip < 0.25 && maxRimDih < 15 && ripple < 0.03,
    `lily58 organic +12 display rim cusp/ripple: minClr=${minClr.toFixed(2)} (need>=${roofNeed}), dip=${dip.toFixed(2)} mm (<0.25), rimDih=${maxRimDih.toFixed(1)} deg (<15), ripple=${ripple.toFixed(3)} mm (<0.03)`);
  release(from);
  console.log('ok  organic 2 mm pBumps + interior triangle sampling eliminate raised-display rim cusp, roof sag and slope ripple'); }
// soft top grid refines to 1.5 mm (G/2) under part bumps while keeping 3 mm elsewhere, halving slope strip band dihedral without cracks
{ const from = mark();
  const cubeP = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) => [x0, x1].flatMap(x => [y0, y1].flatMap(y => [z0, z1].flatMap(z => [x, y, z])));
  const ringP = (r: number, y: number) => Array.from({ length: 24 }, (_, i) => [r * Math.cos(i * Math.PI / 12), y, r * Math.sin(i * Math.PI / 12)]).flat();
  const parts: Part[] = [
    { id: 1, name: '5302 KB2040', port: -3, points: new Float32Array([...cubeP(-8.9, 8.9, -15.5, 17.1, -2.4, 2.4), ...cubeP(-4.47, 4.47, -17.1, -15.5, -0.88, 2.38)]), matrix: [-1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1, 0, -0.9275, 73.9497, -6.4, 1] },
    { id: 2, name: '3692 TRS Jack', port: -2, mount: [6.3, 4], points: new Float32Array([...ringP(4.6, -13.85), ...ringP(4.6, 9.85), ...ringP(3.15, 9.85), ...ringP(3.15, 13.85)]), matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 13.725, 82.1397, -14.4, 1] },
    { id: 3, name: 'OLED', port: -1, points: new Float32Array(cubeP(-13.5, 13.5, -14, 14, -1.9, 1.9)), glass: new Float32Array([-12, -8, 12, -8, 12, 8, -12, -8, 12, 8, -12, 8]), matrix: [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 57.15, 105.2897, 9.1, 1] },
  ];
  const p: Params = { ...DEFAULTS, preset: 'lily58/rev1', finish: 'organic', soft: 8, thumbX: 0, thumbY: 0, thumbRot: 0 };
  const r = build(m, p, parts);
  assert.equal(String(r.solid.status()), 'NoError', `lily58 organic +12 solid status: ${r.solid.status()}`);
  assert.equal(r.solid.decompose().length, 1, `lily58 organic +12 lump count: ${r.solid.decompose().length}`);
  const obb = hullOf(m, parts[2]).transform(parts[2].matrix as never).transform(r.plate as never).boundingBox();
  const yMid = (obb.min[1] + obb.max[1]) / 2, { pos, idx } = r.body;
  const hitNormal = (x: number, y: number): [number, number, number] | null => {
    let bestZ = -Infinity, bn: [number, number, number] | null = null;
    for (let t = 0; t < idx.length; t += 3) {
      const ia = idx[t] * 3, ib = idx[t + 1] * 3, ic = idx[t + 2] * 3;
      const ax = pos[ia], ay = pos[ia + 1], az = pos[ia + 2], bx = pos[ib], by = pos[ib + 1], bz = pos[ib + 2], cx = pos[ic], cy = pos[ic + 1], cz = pos[ic + 2];
      if (x < Math.min(ax, bx, cx) - 1e-6 || x > Math.max(ax, bx, cx) + 1e-6 || y < Math.min(ay, by, cy) - 1e-6 || y > Math.max(ay, by, cy) + 1e-6) continue;
      const d00 = bx - ax, d01 = cx - ax, d10 = by - ay, d11 = cy - ay, det = d00 * d11 - d01 * d10;
      if (Math.abs(det) < 1e-12) continue;
      const u = ((x - ax) * d11 - d01 * (y - ay)) / det, v = (d00 * (y - ay) - (x - ax) * d10) / det;
      if (u >= -1e-6 && v >= -1e-6 && u + v <= 1 + 1e-6) {
        const z = az + u * (bz - az) + v * (cz - az), e1z = bz - az, e2z = cz - az;
        const nx = d10 * e2z - e1z * d11, ny = e1z * d01 - d00 * e2z, nl = Math.hypot(nx, ny, det);
        if (nl > 1e-12 && det / nl > 0.5 && z > bestZ) { bestZ = z; bn = [nx / nl, ny / nl, det / nl]; }
      }
    }
    return bn;
  };
  let maxBandDeg = 0, prevN: [number, number, number] | null = null;
  for (let x = obb.max[0] + 2; x <= obb.max[0] + 28; x += 0.1) {
    const n = hitNormal(x, yMid);
    if (!n) { prevN = null; continue; }
    if (prevN) {
      const deg = Math.acos(Math.max(-1, Math.min(1, prevN[0] * n[0] + prevN[1] * n[1] + prevN[2] * n[2]))) * 180 / Math.PI;
      if (deg > maxBandDeg) maxBandDeg = deg;
    }
    prevN = n;
  }
  assert.ok(maxBandDeg > 0 && maxBandDeg < 7, `lily58 organic +12 slope band dihedral ${maxBandDeg.toFixed(1)} deg (need < 7 deg)`);
  release(from);
  console.log('ok  organic 1.5 mm local bump grid halves raised-display slope band dihedral without T-junction cracks'); }
// capRimCuts hulls stay clipped to per-key vertical cap columns so adjacent curved-row keys cannot bridge over a raised OLED roof (oc_41)
{ const from = mark();
  const cubeP = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) => [x0, x1].flatMap(x => [y0, y1].flatMap(y => [z0, z1].flatMap(z => [x, y, z])));
  const parts: Part[] = [
    { id: 1, name: '4600 QT Py', port: -3, points: new Float32Array([...cubeP(-8.9, 8.9, -9.3, 10.9, -3.15, 3.15), ...cubeP(-4.5, 4.5, -10.9, -9.3, -0.6, 3.15)]), matrix: [-1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1, 0, 23.86773119705751, 162.50827656159007, -6.55, 1] },
    { id: 2, name: '931 OLED 128x32 I2C', port: -1, points: new Float32Array(cubeP(-17, 17, -10.3, 10.3, -1.3, 1.3)), glass: new Float32Array([-13, -5, 13, -5, 13, 5, -13, -5, 13, 5, -13, 5]), matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 66.29925332515975, 158.00827656159007, 9.7, 1] },
  ];
  const rayTopZ = (pos: Float32Array, idx: Uint32Array, x: number, y: number) => {
    let best = -Infinity;
    for (let t = 0; t < idx.length; t += 3) {
      const ia = idx[t] * 3, ib = idx[t + 1] * 3, ic = idx[t + 2] * 3;
      const ax = pos[ia], ay = pos[ia + 1], az = pos[ia + 2], bx = pos[ib], by = pos[ib + 1], bz = pos[ib + 2], cx = pos[ic], cy = pos[ic + 1], cz = pos[ic + 2];
      if (x < Math.min(ax, bx, cx) - 1e-6 || x > Math.max(ax, bx, cx) + 1e-6 || y < Math.min(ay, by, cy) - 1e-6 || y > Math.max(ay, by, cy) + 1e-6) continue;
      const d00 = bx - ax, d01 = cx - ax, d10 = by - ay, d11 = cy - ay, det = d00 * d11 - d01 * d10;
      if (Math.abs(det) < 1e-12) continue;
      const u = ((x - ax) * d11 - d01 * (y - ay)) / det, v = (d00 * (y - ay) - (x - ax) * d10) / det;
      if (u >= -1e-6 && v >= -1e-6 && u + v <= 1 + 1e-6) {
        const z = az + u * (bz - az) + v * (cz - az), e1z = bz - az, e2z = cz - az;
        const nx = d10 * e2z - e1z * d11, ny = e1z * d01 - d00 * e2z, nl = Math.hypot(nx, ny, det);
        if (nl > 1e-12 && det / nl > 0.01 && z > best) best = z;
      }
    }
    return best > -Infinity ? best : null;
  };
  const p: Params = { ...DEFAULTS, sw: 'mx', preset: 'ergodox_ez/base', finish: 'organic', soft: 11, tent: 12, bowl: -6, dish: 4, plate: 2.4, wall: 3, floor: 2.4, lip: 2.5, cradle: 0, screws: 0, clips: 0, thumbX: 0, thumbY: 0, thumbRot: 0 };
  const r = build(m, p, parts), roofNeed = Math.max(1.6, Math.min(p.wall, p.plate));
  const [qx, qy] = [81.5, 151.2];
  const gm = openings(m, [parts[1]], p).grown[0].transform(r.plate as never).getMesh();
  const gz = rayTopZ(gm.vertProperties, gm.triVerts, qx, qy);
  const bz = rayTopZ(r.body.pos, r.body.idx, qx, qy);
  const skin = bz !== null && gz !== null ? bz - gz : -Infinity;
  assert.ok(skin >= roofNeed, `ergodox_ez organic oc_41 skin over OLED at (${qx}, ${qy}) is ${skin.toFixed(2)} mm (< roofNeed ${roofNeed} mm)`);
  release(from);
  console.log(`ok  capRimCuts clip preserves raised-OLED roof skin on ergodox_ez organic (${skin.toFixed(2)} mm >= ${roofNeed} mm)`); }
// dropping an earlier face-up port through the key plate must not shift plateSafe's pairing with parts in softPortMeta / softPorts / nutBulkheads
{ const from = mark();
  const cubeP = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) => [x0, x1].flatMap(x => [y0, y1].flatMap(y => [z0, z1].flatMap(z => [x, y, z])));
  const ringP = (r: number, y: number) => Array.from({ length: 24 }, (_, i) => [r * Math.cos(i * Math.PI / 12), y, r * Math.sin(i * Math.PI / 12)]).flat();
  const parts: Part[] = [
    { id: 1, name: 'OLED', port: -1, points: new Float32Array(cubeP(-13.5, 13.5, -14, 14, -1.9, 1.9)), glass: new Float32Array([-12, -8, 12, -8, 12, 8, -12, -8, 12, 8, -12, 8]), matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -0.9, 70.7, -2.3, 1] },
    { id: 2, name: '5302 KB2040', port: -3, points: new Float32Array([...cubeP(-8.9, 8.9, -15.5, 17.1, -2.4, 2.4), ...cubeP(-4.47, 4.47, -17.1, -15.5, -0.88, 2.38)]), matrix: [-1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1, 0, -27.9, 25.8, -6.4, 1] },
    { id: 3, name: '3692 TRS Jack', port: -2, mount: [6.3, 4], points: new Float32Array([...ringP(4.6, -13.85), ...ringP(4.6, 9.85), ...ringP(3.15, 9.85), ...ringP(3.15, 13.85)]), matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 130.7, 22.5, -8.0, 1] },
  ];
  const r = build(m, { ...DEFAULTS, preset: 'lily58/rev1', finish: 'classic', soft: 6, rim: 3, wall: 2, thumbX: 0, thumbY: 0, thumbRot: 0 }, parts);
  assert.ok(r.warn.some(w => w.includes('its opening would go through the key plate')), `expected dropped key-plate port warning, got: ${r.warn}`);
  const kbSleeveVol = r.solid.intersect(m.Manifold.cube([18, 36, 12]).translate([-37, 48, 1])).volume();
  assert.ok(kbSleeveVol > 2000, `KB2040 backing sleeve missing after dropped earlier port (vol=${kbSleeveVol.toFixed(1)} mm3)`);
  const trsSpuriousVol = r.solid.intersect(m.Manifold.cube([16, 36, 11]).translate([122.5, 48, 1])).volume();
  assert.ok(trsSpuriousVol < 500, `TRS Jack got spurious hood/sleeve after dropped earlier port (vol=${trsSpuriousVol.toFixed(1)} mm3)`);
  const trsBulkVol = r.base.intersect(m.Manifold.cube([30, 80, 12]).translate([115, 15, 0.5])).volume();
  assert.ok(trsBulkVol > 6000, `TRS Jack nut bulkhead crippled by shifted spIdx (vol=${trsBulkVol.toFixed(1)} mm3)`);
  release(from);
  console.log('ok  dropped key-plate port preserves plateSafe/part pairing for later softPorts and nutBulkheads'); }
// part sitting in the keycap travel volume above the plate warns once (oc_41); default crkbd/rev1 kit gets none of the three key warnings
{ const from = mark();
  const cubeP = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) => [x0, x1].flatMap(x => [y0, y1].flatMap(y => [z0, z1].flatMap(z => [x, y, z])));
  const ringP = (r: number, y: number) => Array.from({ length: 24 }, (_, i) => [r * Math.cos(i * Math.PI / 12), y, r * Math.sin(i * Math.PI / 12)]).flat();
  const oc41Parts: Part[] = [
    { id: 1, name: '4600 QT Py', port: -3, points: new Float32Array([...cubeP(-8.9, 8.9, -9.3, 10.9, -3.15, 3.15), ...cubeP(-4.5, 4.5, -10.9, -9.3, -0.6, 3.15)]), matrix: [-1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1, 0, 23.86773119705751, 162.50827656159007, -6.55, 1] },
    { id: 2, name: '931 OLED 128x32 I2C', port: -1, points: new Float32Array(cubeP(-17, 17, -10.3, 10.3, -1.3, 1.3)), glass: new Float32Array([-13, -5, 13, -5, 13, 5, -13, -5, 13, 5, -13, 5]), matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 66.29925332515975, 158.00827656159007, 9.7, 1] },
  ];
  const oc41P: Params = { ...DEFAULTS, sw: 'mx', preset: 'ergodox_ez/base', finish: 'organic', soft: 11, tent: 12, bowl: -6, dish: 4, plate: 2.4, wall: 3, floor: 2.4, lip: 2.5, cradle: 0, screws: 0, clips: 0, thumbX: 0, thumbY: 0, thumbRot: 0 };
  const rOc = build(m, oc41P, oc41Parts);
  const capWarn = rOc.warn.filter(w => w.includes('sits under the keycaps'));
  assert.deepEqual(capWarn, ['OLED 128x32 I2C sits under the keycaps: move it clear of the keys.'], `oc_41 cap-travel warning: ${JSON.stringify(rOc.warn)}`);
  const isKeyWarn = (w: string) => w.includes('key plate') || w.includes('sits under the keycaps');
  assert.equal(rOc.warn.filter(isKeyWarn).length, 1, `oc_41 expected exactly 1 key warning, got: ${JSON.stringify(rOc.warn)}`);
  const kitP: Params = { ...DEFAULTS, preset: 'crkbd/rev1', thumbX: 0, thumbY: 0, thumbRot: 0 };
  const ks = layout(m, kitP), mcuAt = seat('crkbd/rev1', PRESETS['crkbd/rev1'].keys, ks, kitP.pitch, 'mcu')!, jackAt = seat('crkbd/rev1', PRESETS['crkbd/rev1'].keys, ks, kitP.pitch, 'jack')!;
  const xs = ks.map(k => k.x), ys = ks.map(k => k.y), oledX = (Math.min(...xs) + Math.max(...xs)) / 2, oledY = Math.max(...ys) + kitP.pitch / 2 + 2 + 13.5;
  const kitParts: Part[] = [
    { id: 1, name: '5302 KB2040', port: -3, points: new Float32Array([...cubeP(-8.9, 8.9, -15.5, 17.1, -2.4, 2.4), ...cubeP(-4.47, 4.47, -17.1, -15.5, -0.88, 2.38)]), matrix: [-1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1, 0, mcuAt[0], mcuAt[1], -kitP.plate - 1 - 2.4, 1] },
    { id: 2, name: '3692 TRS Jack', port: -2, mount: [6.3, 4], points: new Float32Array([...ringP(4.6, -13.85), ...ringP(4.6, 9.85), ...ringP(3.15, 9.85), ...ringP(3.15, 13.85)]), matrix: [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, jackAt[0] - 1, jackAt[1], -kitP.plate - 1 - 4.6, 1] },
    { id: 3, name: 'OLED', port: -1, points: new Float32Array(cubeP(-13.5, 13.5, -14, 14, -1.9, 1.9)), glass: new Float32Array([-12, -8, 12, -8, 12, 8, -12, -8, 12, 8, -12, 8]), matrix: [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, oledX, oledY, -1 - 1.9, 1] },
  ];
  const rKit = build(m, kitP, kitParts);
  assert.deepEqual(rKit.warn.filter(isKeyWarn), [], `crkbd/rev1 default kit got key warnings: ${JSON.stringify(rKit.warn)}`);
  release(from);
  console.log('ok  part in keycap travel volume warns once (oc_41) and default crkbd/rev1 kit gets no key warnings'); }
// snug wall opening (T1_34 5 mm LED): set-back box, lens-in-wall box and styled keyboard all cut a 5.4 mm round hole with flange stop
{ const from = mark();
  const ledGeo = mergeGeometries([
    new THREE.BoxGeometry(25, 1.5, 0.8).translate(-12.5, 0, 0),
    new THREE.CylinderGeometry(2.95, 2.95, 1.0, 48).rotateZ(Math.PI / 2).translate(0.5, 0, 0),
    new THREE.BoxGeometry(1.0, 6.45, 5.0).translate(0.5, 0, 0),
    new THREE.CylinderGeometry(2.5, 2.5, 7.6, 48).rotateZ(Math.PI / 2).translate(4.8, 0, 0),
  ])!;
  ledGeo.center().computeBoundingBox();
  const wLed = wants('T1_34', ledGeo);
  assert.equal(wLed.snug, true, 'T1_34 must carry snug: true');
  const gb = ledGeo.boundingBox!, sz = gb.getSize(new THREE.Vector3()), pts = ledGeo.attributes.position.array as Float32Array;
  const ptsArr = Array.from({ length: pts.length / 3 }, (_, i) => [pts[i * 3], pts[i * 3 + 1], pts[i * 3 + 2]] as [number, number, number]);
  const xEnd = gb.max.x;
  const lensLocal = m.Manifold.cylinder(7.6, 2.5, 2.5, 48).rotate([0, 90, 0]).translate([xEnd - 7.6, 0, 0]);
  const flangeLocal = m.Manifold.hull(ptsArr.filter(v => v[0] >= xEnd - 8.65 && v[0] <= xEnd - 7.55));
  const mkMat = (x: number, y: number, z: number) => [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, x, y, z, 1];
  const mul4 = (A: number[], B: number[]) => { const C = new Array(16).fill(0); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) C[c * 4 + r] += A[k * 4 + r] * B[c * 4 + k]; return C; };
  const polyArea = (pg: [number, number][]) => pg.reduce((s, a, i) => s + a[0] * pg[(i + 1) % pg.length][1] - pg[(i + 1) % pg.length][0] * a[1], 0) / 2;
  const kbP: Params = { ...DEFAULTS, cols: 3, rows: 2, thumbs: 0, tent: 0, splay: 0, soft: 4, finish: 'classic', clips: 0, screws: 4 };
  const kbBare = build(m, kbP, []).solid.boundingBox(), kbMat = mkMat((kbBare.min[0] + kbBare.max[0]) / 2, kbBare.max[1] - 0.5 - sz.x / 2, -10 - gb.max.z);
  const boxMat = mkMat(0, -sz.x / 2, 2 - gb.min.z);
  const cases: [string, () => { solid: ReturnType<typeof m.Manifold.cube>; base: ReturnType<typeof m.Manifold.cube>; warn: string[]; mat: number[]; wall: number }][] = [
    ['set-back box', () => { const r = box(m, { ...DEFAULTS, mode: 'box', shape: 'box', screws: 4 }, [{ id: 1, name: 'T1_34', points: pts, port: wLed.port!, snug: wLed.snug, matrix: boxMat }]); return { solid: r.solid, base: r.base, warn: r.warn, mat: boxMat, wall: DEFAULTS.wall }; }],
    ['lens-in-wall box', () => { const r = box(m, { ...DEFAULTS, mode: 'box', shape: 'box', screws: 0 }, [{ id: 1, name: 'T1_34', points: pts, port: wLed.port!, snug: wLed.snug, matrix: boxMat }]); return { solid: r.solid, base: r.base, warn: r.warn, mat: boxMat, wall: DEFAULTS.wall }; }],
    ['styled keyboard (soft=4 classic)', () => { const r = build(m, kbP, [{ id: 1, name: 'T1_34', points: pts, port: wLed.port!, snug: wLed.snug, matrix: kbMat }]); return { solid: r.solid, base: r.base, warn: r.warn, mat: mul4(r.plate, kbMat), wall: kbP.wall }; }],
  ];
  for (const [label, runCase] of cases) {
    const { solid, base, warn, mat, wall } = runCase(), full = solid.add(base), yMid = solid.boundingBox().max[1] - wall / 2;
    const holes = (full.rotate([90, 0, 0]).slice(yMid).toPolygons() as [number, number][][]).filter(pg => polyArea(pg) < 0);
    assert.ok(holes.length >= 1, `${label}: no closed hole at wall mid y=${yMid.toFixed(2)}`);
    const hpg = holes.sort((a, b) => Math.abs(polyArea(b)) - Math.abs(polyArea(a)))[0];
    const holeCS = new m.CrossSection([[...hpg].reverse()], 'Positive'), hb = holeCS.bounds();
    const hw = hb.max[0] - hb.min[0], hh = hb.max[1] - hb.min[1];
    assert.ok(Math.abs(hw - 5.4) <= 0.02 && Math.abs(hh - 5.4) <= 0.02, `${label}: hole ${hw.toFixed(3)} x ${hh.toFixed(3)} mm != 5.40 +- 0.02`);
    const flangeProj = flangeLocal.transform(mat as never).rotate([90, 0, 0]).project(), lensWorld = lensLocal.transform(mat as never), lpb = lensWorld.rotate([90, 0, 0]).project().bounds();
    const cx = (lpb.min[0] + lpb.max[0]) / 2, cy = (lpb.min[1] + lpb.max[1]) / 2;
    const rayR = (cs: ReturnType<typeof m.CrossSection.square>, ang: number) => {
      let lo = 0, hi = 10;
      for (let i = 0; i < 18; i++) { const mid = (lo + hi) / 2; if (!cs.intersect(m.CrossSection.square([0.005, 0.005], true).translate([cx + mid * Math.cos(ang), cy + mid * Math.sin(ang)])).isEmpty()) lo = mid; else hi = mid; }
      return lo;
    };
    let minOverlap = Infinity;
    for (let k = 0; k < 72; k++) { const ang = k * 2 * Math.PI / 72; minOverlap = Math.min(minOverlap, rayR(flangeProj, ang) - rayR(holeCS, ang)); }
    assert.ok(minOverlap > 0 && holeCS.subtract(flangeProj).area() < 1e-3, `${label}: flange does not overlap wall inside all round (minOverlap=${minOverlap.toFixed(3)} mm)`);
    assert.ok(lensWorld.intersect(full).volume() < 1e-4, `${label}: plastic in lens (${lensWorld.intersect(full).volume().toFixed(4)} mm3)`);
    assert.equal(solid.decompose().filter(c => c.volume() > 1e-2).length, 1, `${label}: body is not 1 piece`);
    assert.deepEqual(warn, [], `${label}: unexpected warnings ${JSON.stringify(warn)}`);
  }
  release(from);
  console.log('ok  snug wall opening (T1_34) gives 5.4 mm hole with flange stop in set-back box, lens-in-wall box and styled keyboard'); }
// slide switches open on the face their knob sits on (long side -8 and end B -3), not the pins/body end nose() picks
{ const from = mark();
  const cqnGeo = mergeGeometries([
    new THREE.BoxGeometry(9, 4, 3.6).translate(0, -0.25, 0),
    new THREE.BoxGeometry(7, 2.5, 1.0).translate(0, 3.0, 0),
    new THREE.BoxGeometry(1.5, 2.0, 1.5).translate(1.0, -3.25, 0),
  ])!;
  cqnGeo.center().computeBoundingBox();
  const pthGeo = mergeGeometries([
    new THREE.BoxGeometry(11.6, 5.4, 4.0).translate(0, -1.35, 0),
    new THREE.BoxGeometry(5.6, 4.7, 0.5).translate(0, 3.7, 0),
    new THREE.BoxGeometry(2.0, 2.0, 2.0).translate(1.0, -5.05, 0),
  ])!;
  pthGeo.center().computeBoundingBox();
  const sliders: [string, THREE.BufferGeometry, number, number, [number, number, number], [number, number, number]][] = [
    ['Button Switch THT: SW_CK_JS202011CQN_DPDT_Straight', cqnGeo, -8, -3, [1.5, 2.0, 1.5], [1.0, -3.25, 0]],
    ['Slide_SPDT_PTH_11.6x4.0mm', pthGeo, -3, -2, [2.0, 2.0, 2.0], [1.0, -5.05, 0]],
  ];
  for (const [name, geo, wantPort, oldPort, kSz, kAt] of sliders) {
    const w = wants(name, geo.clone());
    assert.equal(w.port, wantPort, `${name}: port ${w.port} !== ${wantPort} (old ${oldPort})`);
    assert.equal(w.bare, true, `${name}: must stay bare`);
    const gb = geo.boundingBox!, sz = gb.getSize(new THREE.Vector3());
    const ox = (w.port! > -4) === (sz.x > sz.y), sg = w.port === -2 || w.port === -7 ? 1 : -1;
    const fa = ox ? sg * Math.PI / 2 : sg > 0 ? 0 : Math.PI;
    const mh = new THREE.Mesh(geo); mh.rotation.order = 'ZYX'; mh.rotation.set(0, 0, fa);
    mh.position.set(0, -(Math.abs(Math.sin(fa)) > 0.5 ? sz.x : sz.y) / 2, 2 - gb.min.z); mh.updateMatrix();
    const mat = mh.matrix.toArray();
    const part: Part = { id: 1, name, points: geo.attributes.position.array as Float32Array, port: w.port!, matrix: mat };
    const op = openings(m, [part], { grill: 2, wall: DEFAULTS.wall, soft: 0 });
    const knobW = m.Manifold.cube(kSz, true).translate(kAt).transform(mat as never);
    assert.ok(knobW.intersect(op.ports[0]).volume() > 0, `${name}: knob does not meet opening (port=${w.port})`);
    const r = box(m, { ...DEFAULTS, mode: 'box', shape: 'box', screws: 0 }, [part]);
    assert.ok(knobW.boundingBox().max[1] > r.solid.boundingBox().max[1], `${name}: knob tip stays behind opened wall`);
    assert.equal(r.solid.decompose().filter(c => c.volume() > 1e-2).length, 1, `${name}: body is not 1 piece`);
    assert.deepEqual(r.warn, [], `${name}: unexpected warnings ${JSON.stringify(r.warn)}`);
  }
  release(from);
  console.log('ok  slide switches open on knob face (long side -8 and end B -3) with knob meeting opening'); }
// Würth WS-ROTU coded rotary switches: 4284 flips dial-up (UPSIDE) into a top window (-1), 4294 opens side B (-8)
{ const from = mark();
  const make4284 = () => {
    const g = mergeGeometries([
      new THREE.BoxGeometry(3.2, 3.0, 1.3).translate(0, -1.75, -4.25),   // dial on -z (index 0..23)
      new THREE.BoxGeometry(10, 13.5, 8.5).translate(0, 0, 0.65),        // body: bigger flat +z back fools screenUp()
    ]);
    g.computeBoundingBox();
    return g;
  };
  const make4294 = () => {
    const g = mergeGeometries([
      new THREE.BoxGeometry(3.0, 1.3, 3.2).translate(1.75, -5.5, 0),     // dial on side B (-y)
      new THREE.BoxGeometry(13.5, 11.0, 10.0).translate(0, 0.65, 0),     // body (long=x 13.5, short=y 12.3, thin=z 10)
    ]);
    g.computeBoundingBox();
    return g;
  };
  const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  for (const name of [
    'SW_Wurth_WS-ROTU_42842732091X_10POS', 'SW_Wurth_WS-ROTU_42842732091X_16POS',
    'SW_Wurth_WS-ROTU_42842752091X_10POS', 'SW_Wurth_WS-ROTU_42842752091X_16POS',
  ]) {
    const g = make4284(), w = wants(name, g);
    g.computeBoundingBox();
    assert.deepEqual(w, { port: -1, bare: true }, `${name} must want top window (-1, bare)`);
    assert.ok(g.attributes.position.getZ(0) > 3.5, `${name} UPSIDE turn must move -z dial to +z, got z=${g.attributes.position.getZ(0)}`);
    const op = openings(m, [{ id: 1, name, points: g.attributes.position.array as Float32Array, glass: glassOf(g), port: w.port!, matrix: I }], DEFAULTS);
    assert.equal(op.opens.length, 1, `${name} must produce one opening`);
    const dial = m.Manifold.cube([3.2, 3.0, 1.3], true).translate([0, 1.75, 4.25]);
    assert.ok(Math.abs(dial.intersect(op.opens[0].solid).volume() - dial.volume()) < 1e-3, `${name} opening must cover full +z dial`);
  }
  for (const name of [
    'SW_Wurth_WS-ROTU_42942732091X_10POS', 'SW_Wurth_WS-ROTU_42942732091X_16POS',
    'SW_Wurth_WS-ROTU_42942752091X_10POS', 'SW_Wurth_WS-ROTU_42942752091X_16POS',
  ]) {
    const g = make4294(), w = wants(name, g);
    g.computeBoundingBox();
    assert.deepEqual(w, { port: -8, bare: true }, `${name} must want side B (-8, bare)`);
    const op = openings(m, [{ id: 1, name, points: g.attributes.position.array as Float32Array, port: w.port!, matrix: I }], DEFAULTS);
    assert.equal(op.ports.length, 1, `${name} must produce one wall port`);
    const dial = m.Manifold.cube([3.0, 1.3, 3.2], true).translate([1.75, -5.5, 0]);
    assert.ok(Math.abs(dial.intersect(op.opens[0].solid).volume() - dial.volume()) < 1e-3, `${name} opening must cover full side B dial`);
  }
  release(from);
  console.log('ok  Würth WS-ROTU 4284 flips dial-up into -1 window and 4294 opens side B (-8)'); }
// styled pocket stays inside topsIn so it does not cut into the tilted-key overhang fringe and leave a paper-thin wall to the inner hollow
{ const from = mark(), p = settle({ ...DEFAULTS, finish: 'organic', soft: 8, tent: 14, fit: 0.25 }), sw = SWITCHES[p.sw], r = build(m, p, []);
  const k12 = r.keys.find(k => k.id === 12);
  assert.ok(k12, 'fitted default missing key 12');
  assert.ok(r.keys.every(k => stabsOf(k, p.sw).length === 0), 'fitted default takes no stabilizers');
  const W = (s: typeof r.solid) => s.transform(r.plate as never);
  const plugs = W(m.Manifold.union(r.keys.map(k =>
    m.Manifold.cube([sw.hole + 0.04, sw.hole + 0.04, p.plate + 0.3], true).translate([0, 0, (-p.plate + 0.1) / 2]).transform(k.m as never),
  )));
  const polys = (r.solid.project().toPolygons() as [number, number][][]).filter(q => q.reduce((s, a, i) => s + a[0] * q[(i + 1) % q.length][1] - q[(i + 1) % q.length][0] * a[1], 0) > 0);
  const fl = new m.CrossSection(polys, 'Positive').offset(0.5, 'Round').extrude(p.floor + p.lip + 1.3).translate([0, 0, -1]);
  const S = m.Manifold.union([r.solid, r.base, fl, plugs]), bb = S.boundingBox();
  const env = m.Manifold.cube([bb.max[0] - bb.min[0] + 10, bb.max[1] - bb.min[1] + 10, bb.max[2] - bb.min[2] + 10]).translate([bb.min[0] - 5, bb.min[1] - 5, bb.min[2] - 5]);
  const air = env.subtract(S), cav = m.Manifold.union(air.decompose().filter(c => c.volume() > 1000 && c.boundingBox().min[0] > bb.min[0] - 4));
  const outV = air.subtract(cav);
  const k12At = new THREE.Vector3().applyMatrix4(new THREE.Matrix4().fromArray(k12.m)).applyMatrix4(new THREE.Matrix4().fromArray(r.plate));
  const crop = m.Manifold.cube([36, 36, 32], true).translate([k12At.x, k12At.y, k12At.z]);
  const cavK = cav.intersect(crop), outK = outV.intersect(crop), s2 = Math.SQRT1_2;
  assert.ok(cavK.volume() > 0, 'cropped cavity at k12 must be non-empty');
  const dirs: [number, number, number][] = [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1],[s2,s2,0],[s2,-s2,0],[-s2,s2,0],[-s2,-s2,0],[s2,0,s2],[s2,0,-s2],[-s2,0,s2],[-s2,0,-s2],[0,s2,s2],[0,s2,-s2],[0,-s2,s2],[0,-s2,-s2]];
  const hitAt = (d: number) => dirs.some(([dx, dy, dz]) => { const h = cavK.translate([dx * d, dy * d, dz * d]).intersect(outK); return h.volume() > 0.003 && h.decompose().some(c => c.volume() > 0.003 && c.boundingBox().max[2] >= 5); });
  let wall = SKIN;
  if (hitAt(SKIN)) { let lo = 0, hi = SKIN; for (let i = 0; i < 7; i++) { const mid = (lo + hi) / 2; if (hitAt(mid)) hi = mid; else lo = mid; } wall = +hi.toFixed(2); }
  assert.ok(Number.isFinite(wall) && wall >= SKIN, `fitted default organic soft=8 tent=14 fit=0.25 k12 corner wall ${wall} mm < SKIN (${SKIN} mm)`);
  release(from);
  console.log(`ok  styled pocket k12 corner wall >= ${SKIN} mm (${wall} mm)`); }
// styled pocket reflex split corners leave zero standing corner fins above the keyplate inside the pocket plan
{ const from = mark(), p = settle({ ...DEFAULTS, ...presetBase('lily58/rev1'), preset: 'lily58/rev1', finish: 'organic', soft: 8, tent: 14, bowl: 0, dish: 0 });
  const sw = SWITCHES[p.sw], r = build(m, p, []), pl = r.plate;
  const ptW = (M: number[], x: number, y: number, z: number): [number, number, number] => [M[0]*x+M[4]*y+M[8]*z+M[12], M[1]*x+M[5]*y+M[9]*z+M[13], M[2]*x+M[6]*y+M[10]*z+M[14]];
  const mul4 = (a: number[], b: number[]) => Array.from({ length: 16 }, (_, k) => { const c = (k >> 2) * 4, rw = k & 3; return a[rw]*b[c]+a[rw+4]*b[c+1]+a[rw+8]*b[c+2]+a[rw+12]*b[c+3]; });
  const ks = r.keys, frames = ks.map(k => mul4(pl, k.m));
  const free = ks.map((_, i) => [!ks.some(q => q.side === i), ks[i].side === undefined, !ks.some(q => q.up === i), ks[i].up === undefined]);
  const margin = (i: number) => { const up = frames[i][10]; return p.gap + 0.6 + Math.min(15, (p.plate + sw.below) * Math.sqrt(1 - up * up) / up); };
  const corner = (i: number, sx: number, sy: number): [number, number, number] => {
    const k = ks[i], out = (s: number) => free[i][s] ? margin(i) + p.wall : 0.02;
    return [i, sx * ((k.w ?? 1) * p.pitch / 2 + out(sx < 0 ? 0 : 1)), sy * ((k.h ?? 1) * p.pitch / 2 + out(sy < 0 ? 2 : 3))];
  };
  const pcs = ks.map((_, i) => [corner(i,-1,-1), corner(i,1,-1), corner(i,1,1), corner(i,-1,1)]);
  ks.forEach((k, i) => {
    const { up, side } = k, far = side === undefined ? undefined : ks[side].up;
    if (up !== undefined) pcs.push([corner(i,-1,1), corner(i,1,1), corner(up,1,-1), corner(up,-1,-1)]);
    if (side !== undefined) pcs.push([corner(i,1,-1), corner(i,1,1), corner(side,-1,1), corner(side,-1,-1)]);
    if (up !== undefined && side !== undefined && far !== undefined && ks[up].side === far) pcs.push([corner(i,1,1), corner(up,1,-1), corner(far,-1,-1), corner(side,-1,1)]);
  });
  const tops = pcs.map(q => q.map(([i, x, y]) => ptW(frames[i], x, y, 0))), bots = pcs.map(q => q.map(([i, x, y]) => ptW(frames[i], x, y, -p.plate)));
  const roofW = m.Manifold.union(pcs.map((_, i) => m.Manifold.hull([...tops[i], ...bots[i]]))).project(), roofIn = roofW.offset(-0.1);
  const cTop = m.CrossSection.union(tops.map(q => m.CrossSection.hull([q.map(([x, y]): [number, number] => [x, y])]))).offset(0.05, 'Miter', 10);
  const keep = (cTop.toPolygons() as [number, number][][]).filter(rg => { const a2 = rg.reduce((s, a, i) => s + a[0]*rg[(i+1)%rg.length][1] - rg[(i+1)%rg.length][0]*a[1], 0); return a2 > 0 || -a2 >= 2 * sw.hole * sw.hole; });
  const topsIn = new m.CrossSection(keep, 'Positive').offset(-0.05, 'Miter', 10).offset(-0.1).intersect(roofIn);
  const kPolys = ks.map((k, i) => {
    const w = ((k.w ?? 1) - 1) * p.pitch + sw.keycap[0] + 1.6, h = ((k.h ?? 1) - 1) * p.pitch + sw.keycap[1] + 1.6;
    return m.CrossSection.hull([[[-1,-1],[1,-1],[1,1],[-1,1]].flatMap(([a,b]) => [0,1].map((z): [number, number] => { const v = ptW(frames[i], a*w/2, b*h/2, z); return [v[0], v[1]]; }))]);
  });
  const partsP = [false, true].flatMap(t => { const ps = kPolys.filter((_, i) => !!ks[i].thumb === t); return ps.length ? [m.CrossSection.union(ps).offset(3, 'Round', 2, 24).offset(-3, 'Round', 2, 24)] : []; });
  const merged = m.CrossSection.union(partsP).offset(1.2, 'Round', 2, 16).offset(-1.2, 'Round', 2, 16).intersect(roofIn);
  const pkt = merged.offset(-0.8, 'Round', 2, 16).offset(0.8, 'Round', 2, 16).add(m.CrossSection.union(kPolys).intersect(roofIn)).offset(0.8, 'Round', 2, 16).intersect(topsIn).simplify(0.05);
  const n = [pl[8], pl[9], pl[10]], at = n[0]*pl[12] + n[1]*pl[13] + n[2]*pl[14];
  const standing = r.solid.trimByPlane(n as [number, number, number], at + 0.05).intersect(pkt.offset(-0.05).extrude(200).translate([0, 0, -50]));
  const area = standing.isEmpty() ? 0 : standing.project().area();
  assert.ok(area < 1e-4, `lily58/rev1 organic soft=8 tent=14 standing pocket-corner fins ${area.toFixed(4)} mm2 (${standing.volume().toFixed(4)} mm3) != 0`);
  release(from);
  console.log(`ok  styled pocket reflex corners leave 0 standing area (${area.toFixed(4)} mm2)`); }
// plain cases mend every through-plate pinhole in holesW (including sub-0.02 mm² pinholes like redox/rev1/base) so the cavity seals
{ const from = mark(), p = settle({ ...DEFAULTS, ...presetBase('redox/rev1/base'), preset: 'redox/rev1/base', soft: 0 }), sw = SWITCHES[p.sw], r = build(m, p, []);
  const W = (s: typeof r.solid) => s.transform(r.plate as never);
  const plugs = W(m.Manifold.union(r.keys.map(k =>
    m.Manifold.cube([sw.hole + 0.06, sw.hole + 0.06, p.plate + 0.35], true).translate([0, 0, (-p.plate + 0.05) / 2]).transform(k.m as never),
  )));
  const polys = (r.solid.project().toPolygons() as [number, number][][]).filter(q => q.reduce((s, a, i) => s + a[0] * q[(i + 1) % q.length][1] - q[(i + 1) % q.length][0] * a[1], 0) > 0);
  const fl = new m.CrossSection(polys, 'Positive').offset(0.5, 'Round').extrude(p.floor + p.lip + 1.3).translate([0, 0, -1]);
  const S = m.Manifold.union([r.solid, r.base, fl, plugs]), bb = S.boundingBox();
  const env = m.Manifold.cube([bb.max[0] - bb.min[0] + 12, bb.max[1] - bb.min[1] + 12, bb.max[2] - bb.min[2] + 12]).translate([bb.min[0] - 6, bb.min[1] - 6, bb.min[2] - 6]);
  const cavs = env.subtract(S).decompose().filter(c => c.volume() > 50 && c.boundingBox().min[0] > bb.min[0] - 4);
  assert.ok(cavs.length >= 1 && cavs[0].volume() > 1000, `redox/rev1/base plain default cavity must be sealed (got ${cavs.length} cavity pieces)`);
  const cavVol = cavs[0].volume();
  release(from);
  console.log(`ok  plain through-plate pinholes mended: redox/rev1/base sealed (${cavVol.toFixed(0)} mm3 cavity)`); }
// styled cleanPocket preserves reflex corners on any leak outside roofM (no 1e-4 area cutoff): hillside/46/0_1 organic & classic seal
{ const from = mark();
  for (const finish of ['organic', 'classic'] as const) {
    const p = settle({ ...DEFAULTS, ...presetBase('hillside/46/0_1'), preset: 'hillside/46/0_1', finish, soft: 8 }), sw = SWITCHES[p.sw], r = build(m, p, []);
    const W = (s: typeof r.solid) => s.transform(r.plate as never);
    const plugs = W(m.Manifold.union(r.keys.map(k =>
      m.Manifold.cube([sw.hole + 0.06, sw.hole + 0.06, p.plate + 0.35], true).translate([0, 0, (-p.plate + 0.05) / 2]).transform(k.m as never),
    )));
    const polys = (r.solid.project().toPolygons() as [number, number][][]).filter(q => q.reduce((s, a, i) => s + a[0] * q[(i + 1) % q.length][1] - q[(i + 1) % q.length][0] * a[1], 0) > 0);
    const fl = new m.CrossSection(polys, 'Positive').offset(0.5, 'Round').extrude(p.floor + p.lip + 1.3).translate([0, 0, -1]);
    const S = m.Manifold.union([r.solid, r.base, fl, plugs]), bb = S.boundingBox();
    const env = m.Manifold.cube([bb.max[0] - bb.min[0] + 12, bb.max[1] - bb.min[1] + 12, bb.max[2] - bb.min[2] + 12]).translate([bb.min[0] - 6, bb.min[1] - 6, bb.min[2] - 6]);
    const cavs = env.subtract(S).decompose().filter(c => c.volume() > 50 && c.boundingBox().min[0] > bb.min[0] - 4);
    assert.ok(cavs.length >= 1 && cavs[0].volume() > 1000, `hillside/46/0_1 ${finish} soft=8 cavity must be sealed (got ${cavs.length} cavity pieces)`);
  }
  release(from);
  console.log('ok  styled cleanPocket preserves reflex corners on sub-1e-4 roofM leaks (hillside/46/0_1 organic & classic sealed)'); }
// plain cases carry the vertical wall down under mended holesW outside innerW: no thin z=5.55 outer wall on ergodox/kyria and no trapped wall pockets on draculad/ferris
{ const from = mark(), s2 = Math.SQRT1_2;
  const dirs: [number, number, number][] = [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[s2,s2,0],[s2,-s2,0],[-s2,s2,0],[-s2,-s2,0]];
  for (const preset of ['draculad', 'ferris/sweep', 'ergodox_ez/base', 'splitkb/kyria/rev3']) {
    const p = settle({ ...DEFAULTS, ...presetBase(preset), preset, soft: 0 }), sw = SWITCHES[p.sw], r = build(m, p, []);
    const W = (s: typeof r.solid) => s.transform(r.plate as never);
    const plugs = W(m.Manifold.union(r.keys.flatMap(k => [
      m.Manifold.cube([sw.hole + 0.06, sw.hole + 0.06, p.plate + 0.35], true).translate([0, 0, (-p.plate + 0.05) / 2]).transform(k.m as never),
      ...stabsOf(k, p.sw).map(x => m.Manifold.cube([6.75 + 0.06, 12.3 + 0.06, p.plate + 0.35], true).translate([x, -0.62, (-p.plate + 0.05) / 2]).transform(k.m as never)),
    ])));
    const polys = (r.solid.project().toPolygons() as [number, number][][]).filter(q => q.reduce((s, a, i) => s + a[0] * q[(i + 1) % q.length][1] - q[(i + 1) % q.length][0] * a[1], 0) > 0);
    const fl = new m.CrossSection(polys, 'Positive').offset(0.5, 'Round').extrude(p.floor + p.lip + 1.3).translate([0, 0, -1]);
    const S = m.Manifold.union([r.solid, r.base, fl, plugs]), bb = S.boundingBox();
    const env = m.Manifold.cube([bb.max[0] - bb.min[0] + 12, bb.max[1] - bb.min[1] + 12, bb.max[2] - bb.min[2] + 12]).translate([bb.min[0] - 6, bb.min[1] - 6, bb.min[2] - 6]);
    const air = env.subtract(S), inner = air.decompose().filter(c => c.volume() > 1e-4 && c.boundingBox().min[0] > bb.min[0] - 4);
    assert.equal(inner.length, 1, `${preset} plain default has ${inner.length - 1} enclosed wall void(s)`);
    const cav = inner[0], outV = air.subtract(cav), plateUnder = r.plate[14] - p.plate;
    const cavWall = cav.trimByPlane([0, 0, 1], 5.6).trimByPlane([0, 0, -1], -(plateUnder - 0.1));
    const hitAt = (d: number) => dirs.some(([dx, dy, dz]) => cavWall.translate([dx * d, dy * d, dz * d]).intersect(outV).volume() > 0.001);
    const minNeed = preset === 'ergodox_ez/base' ? p.wall - 0.1 : 1.6;
    assert.ok(!hitAt(minNeed), `${preset} plain default vertical outer wall below plate < ${minNeed.toFixed(2)} mm`);
  }
  release(from);
  console.log('ok  plain wall under holesW: 0 enclosed wall voids and full p.wall on draculad/ferris/ergodox/kyria'); }
// box mode defaults to 4 screws (kb to 7) through screwsFor / fromLink; explicit counts survive and mode swap preserves user counts
{ assert.equal(screwsFor('kb'), 7);
  assert.equal(screwsFor('box'), 4);
  const bNo = fromLink({ mode: 'box' }), b7 = fromLink({ mode: 'box', screws: 7 }), b0 = fromLink({ mode: 'box', screws: 0 });
  const kbBare = fromLink({}), kbOld = fromLink({ preset: 'crkbd/rev1', tent: 14, wall: 2.4 });
  assert.deepEqual([bNo.mode, bNo.screws], ['box', 4], 'box link without screws must default to 4');
  assert.deepEqual([b7.mode, b7.screws], ['box', 7], 'box link stating screws=7 must keep 7');
  assert.deepEqual([b0.mode, b0.screws], ['box', 0], 'box link stating screws=0 must keep 0');
  assert.deepEqual([kbBare.mode, kbBare.screws], ['kb', 7], 'link without mode must default to kb with 7 screws');
  assert.deepEqual([kbOld.mode, kbOld.screws], ['kb', 7], 'pre-box link must default to kb with 7 screws');
  assert.equal(swapScrews('kb', 'box', 7), 4, 'kb->box default swap 7->4');
  assert.equal(swapScrews('box', 'kb', 4), 7, 'box->kb default swap 4->7');
  assert.equal(swapScrews('kb', 'box', 5), 5, 'kb->box keeps user count 5');
  assert.equal(swapScrews('box', 'kb', 5), 5, 'box->kb keeps user count 5');
  // box link without screws builds a small 6x6 tactile box cleanly (4/4, no warning); explicit screws=7 keeps the warning
  const from = mark(), cube = (w: number, h: number, d: number) => new Float32Array([-w/2, w/2].flatMap(x => [-h/2, h/2].flatMap(y => [0, d].flatMap(z => [x, y, z]))));
  const tact: Part = { id: 1, name: 'Tactile', port: 0, points: cube(6, 6, 4), matrix: [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1] };
  const r4 = box(m, bNo, [{ ...tact }]), r7 = box(m, b7, [{ ...tact }]);
  assert.equal(r4.screws.length, 4);
  assert.ok(!r4.warn.some(w => /screws found room/.test(w)), `default box link should not warn: ${r4.warn}`);
  assert.ok(r7.warn.some(w => /Only 4 of 7 screws found room/.test(w)), `explicit box screws=7 should keep warning: ${r7.warn}`);
  release(from);
  console.log('ok  box mode screws default to 4 via screwsFor / fromLink (swap verified)'); }
// soft-case given seat blocked by another part slides along the same wall instead of falling to the grid (lily58/rev1 classic s2 default kit)
{ const from = mark();
  const { registerHooks } = await import('node:module');
  const { existsSync } = await import('node:fs');
  const { fileURLToPath } = await import('node:url');
  registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (ctx.parentURL && spec.startsWith('.')) { const u = new URL(spec + '.ts', ctx.parentURL); if (existsSync(fileURLToPath(u))) return { url: u.href, shortCircuit: true }; } throw e; } } });
  const { spot } = await import('./src/spot.ts');
  const { S, parts: placedParts } = await import('./src/state.ts');
  const cubeP = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) => [x0, x1].flatMap(x => [y0, y1].flatMap(y => [z0, z1].flatMap(z => [x, y, z])));
  const ringP = (r: number, y: number) => Array.from({ length: 24 }, (_, i) => [r * Math.cos(i * Math.PI / 12), y, r * Math.sin(i * Math.PI / 12)]).flat();
  const kbPts = new Float32Array([...cubeP(-8.9, 8.9, -15.5, 17.1, -2.4, 2.4), ...cubeP(-4.47, 4.47, -17.1, -15.5, -0.88, 2.38)]);
  const trsPts = new Float32Array([...ringP(4.6, -13.85), ...ringP(4.6, 9.85), ...ringP(3.15, 9.85), ...ringP(3.15, 13.85)]);
  const p: Params = { ...DEFAULTS, ...presetBase('lily58/rev1'), preset: 'lily58/rev1', finish: 'classic', soft: 2 };
  const bare = build(m, p, []);
  S.p = { ...S.p, ...p }; S.last = { keys: bare.keys, all: bare.all, plate: bare.plate } as typeof S.last; placedParts.length = 0;
  const placeKit = (id: number, name: string, pts: Float32Array, port: number, role: 'mcu' | 'jack', mount?: [number, number]) => {
    const geo = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(pts, 3));
    geo.computeBoundingBox();
    const msh = new THREE.Mesh(geo); msh.rotation.order = 'ZYX';
    const to = seat(p.preset, PRESETS[p.preset].keys, bare.all ?? bare.keys, p.pitch, role);
    spot(msh, { port, mount, to });
    msh.updateMatrix();
    const q: Part = { id, name, points: pts, port, mount, matrix: Array.from(msh.matrix.elements) };
    placedParts.push({ ...q, mesh: msh } as never);
    return { q, msh, to: to! };
  };
  const kb = placeKit(1, '5302 KB2040', kbPts, -3, 'mcu');
  const trs = placeKit(2, '3692 TRS Jack', trsPts, -2, 'jack', [6.3, 4]);
  assert.ok(Math.abs(kb.msh.position.x - kb.to[0]) < 1e-6 && Math.abs(kb.msh.position.y - (kb.to[1] + p.soft)) < 1e-6 && Math.abs(kb.msh.position.z - (-p.plate - 1 - 2.4)) < 1e-6, `KB2040 seat changed: ${kb.msh.position.toArray()}`);
  const r = build(m, p, [kb.q, trs.q]);
  assert.deepEqual(r.warn, [], `lily58 classic s2 default kit warned: ${r.warn.join('; ')}`);
  assert.equal(r.solid.decompose().length, 1, 'lily58 classic s2 body split');
  const T = new THREE.Matrix4().fromArray(r.plate).multiply(trs.msh.matrix).elements;
  const mouth: [number, number, number] = [T[4] * 13.85 + T[12], T[5] * 13.85 + T[13], T[6] * 13.85 + T[14]];
  const U = [T[4], T[5], T[6]], ul = Math.hypot(...U), V = [-T[0], -T[1], -T[2]], vl = Math.hypot(...V), H = [T[8], T[9], T[10]], hl = Math.hypot(...H);
  const u = U.map(c => c / ul), v = V.map(c => c / vl), h = H.map(c => c / hl);
  const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const w2p = [v[0], h[0], u[0], 0, v[1], h[1], u[1], 0, v[2], h[2], u[2], 0, -dot(v, mouth), -dot(h, mouth), -dot(u, mouth), 1];
  const outer = new m.CrossSection((r.solid.project().toPolygons() as [number, number][][]).filter(pg => pg.reduce((a, q, i) => a + q[0] * pg[(i + 1) % pg.length][1] - pg[(i + 1) % pg.length][0] * q[1], 0) > 0), 'Positive').extrude(200).translate([0, 0, -100]);
  const hit = outer.transform(w2p as never).intersect(m.Manifold.cube([0.04, 0.04, 160], true).translate([0, 0, 40]));
  assert.ok(!hit.isEmpty(), 'TRS jack outer wall missing');
  const bore = hit.boundingBox().max[2];
  assert.ok(bore < 5, `lily58 classic s2 TRS jack bore ${bore.toFixed(2)} mm >= 5 mm`);
  placedParts.length = 0; S.last = undefined;
  release(from);
  console.log('ok  soft-case blocked seat slides along wall (lily58/rev1 classic s2 TRS bore < 5 mm)'); }
// next10: buried-part warning (>10 mm bore), whole-word mic rule, own connectors drop button bits, keyboard hides "Also opens"
{ const from = mark();
  const { spot } = await import('./src/spot.ts');
  const { S, parts: placedParts } = await import('./src/state.ts');
  const cubeP = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) => [x0, x1].flatMap(x => [y0, y1].flatMap(y => [z0, z1].flatMap(z => [x, y, z])));
  const ringP = (r: number, y: number) => Array.from({ length: 24 }, (_, i) => [r * Math.cos(i * Math.PI / 12), y, r * Math.sin(i * Math.PI / 12)]).flat();
  const kbPts = new Float32Array([...cubeP(-8.9, 8.9, -15.5, 17.1, -2.4, 2.4), ...cubeP(-4.47, 4.47, -17.1, -15.5, -0.88, 2.38)]);
  const trsPts = new Float32Array([...ringP(4.6, -13.85), ...ringP(4.6, 9.85), ...ringP(3.15, 9.85), ...ringP(3.15, 13.85)]);
  const buildClassicKit = (preset: string) => {
    const p: Params = { ...DEFAULTS, ...presetBase(preset), preset, finish: 'classic', soft: 2 };
    const bare = build(m, p, []);
    S.p = { ...S.p, ...p }; S.last = { keys: bare.keys, all: bare.all, plate: bare.plate } as typeof S.last; placedParts.length = 0;
    const placeOne = (id: number, name: string, pts: Float32Array, port: number, role: 'mcu' | 'jack', mount?: [number, number]) => {
      const geo = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(pts, 3));
      geo.computeBoundingBox();
      const msh = new THREE.Mesh(geo); msh.rotation.order = 'ZYX';
      const to = seat(p.preset, PRESETS[p.preset].keys, bare.all ?? bare.keys, p.pitch, role);
      spot(msh, { port, mount, to });
      msh.updateMatrix();
      const q: Part = { id, name, points: pts, port, mount, matrix: Array.from(msh.matrix.elements) };
      placedParts.push({ ...q, mesh: msh } as never);
      return q;
    };
    const kit = [placeOne(1, '5302 KB2040', kbPts, -3, 'mcu'), placeOne(2, '3692 TRS Jack', trsPts, -2, 'jack', [6.3, 4])];
    const r = build(m, p, kit);
    placedParts.length = 0; S.last = undefined;
    return r;
  };
  const rChar = buildClassicKit('bastardkb/charybdis/3x5/elitec');
  const rLily = buildClassicKit('lily58/rev1');
  const buriedRe = /sits \d+ mm inside the case: move it closer to a wall\./;
  assert.ok(rChar.warn.some(w => buriedRe.test(w)), `charybdis classic with kit must warn buried wall part, got: ${JSON.stringify(rChar.warn)}`);
  assert.ok(!rLily.warn.some(w => buriedRe.test(w)), `lily58 classic with kit must not warn buried wall part, got: ${JSON.stringify(rLily.warn)}`);

  // mic rule: MICROBUILDER_* is not a mic; "MEMS mic", "MIC", "Microphone" are mics
  const pcb = new THREE.BoxGeometry(30, 20, 1.6);
  const smd = new THREE.BoxGeometry(2, 1.25, 1.0).translate(0, 0, -1.3);
  const micGeo = mergeGeometries([pcb, smd])!;
  micGeo.computeBoundingBox();
  const nPcb = pcb.attributes.position.count, nSmd = smd.attributes.position.count;
  const micBitsFor = (solidName: string) => bitsOf(micGeo, [{ name: 'Board', start: 0, count: nPcb }, { name: solidName, start: nPcb, count: nSmd }], 0).bits.filter(b => b.kind === 'mic');
  assert.equal(micBitsFor('MICROBUILDER_0805-NO').length, 0, 'MICROBUILDER_* solid must not classify as a mic');
  assert.equal(micBitsFor('MEMS mic').length, 1, '"MEMS mic" solid must classify as a mic');
  assert.equal(micBitsFor('MIC').length, 1, '"MIC" solid must classify as a mic');
  assert.equal(micBitsFor('Microphone').length, 1, '"Microphone" solid must classify as a mic');

  // own connector drops button bits (RJ45 LED lenses, dual USB-A shell lip)
  const slab = new THREE.BoxGeometry(16, 16, 1.6);
  const face = new THREE.BoxGeometry(12, 12, 0.5).translate(0, 0, 1.05);
  const lip = new THREE.BoxGeometry(4, 2, 0.6).translate(4, 4, 1.6);
  const ownGeo = mergeGeometries([slab, face, lip])!;
  ownGeo.computeBoundingBox();
  assert.ok(bitsOf(ownGeo, [], -3).bits.some(b => b.kind === 'button'), 'synthetic own connector did not produce shape-fallback button bit');
  for (const name of ['Connector RJ: RJ45_Amphenol_RJHSE538X', 'USB-2_0-type-A-Dual-Stacked-jack-PCB']) {
    const w = wants(name, ownGeo.clone());
    assert.equal(w.own, true, `${name}: expected own: true`);
    assert.equal(bitsOf(ownGeo, [], w.port ?? -3, !!w.bare, !!w.own).bits.filter(b => b.kind === 'button').length, 0, `${name}: own connector kept a button bit`);
  }
  release(from);
  console.log('ok  next10: buried-part warning (charybdis warns, lily58 clean), whole-word mic rule, own connector drops button bits'); }
// box-ports: socket-sized wall openings, socket-wall priority, touchscreen windows, slide switches kept full-side, and hole.onchange remeasure
{ const from = mark();
  const mkNamed = (items: [string, THREE.BufferGeometry][]) => {
    const solids: Solid[] = [];
    let at = 0;
    for (const [name, g] of items) { const n = g.attributes.position.count; solids.push({ name, start: at, count: n }); at += n; }
    const geo = mergeGeometries(items.map(([, g]) => g))!;
    geo.userData.solids = solids; geo.computeBoundingBox();
    return { geo, solids };
  };
  const openW = (q: Part) => {
    const op = openings(m, [q], { grill: 2, wall: 2.4, soft: 0 });
    const bb = q.hull!.boundingBox(), onX = (q.port! > -4) === (bb.max[0] - bb.min[0] > bb.max[1] - bb.min[1]), s = q.port === -2 || q.port === -7 ? 1 : -1;
    const up: [number, number, number] = onX ? [0, -90 * s, 0] : [90 * s, 0, 0];
    const proj = op.opens.find(o => o.code === q.port)!.solid.rotate(up).project();
    const lumps = proj.decompose(), b = proj.bounds();
    return { n: lumps.length, w: onX ? b.max[1] - b.min[1] : b.max[0] - b.min[0], ws: lumps.map(l => { const lb = l.bounds(); return onX ? lb.max[1] - lb.min[1] : lb.max[0] - lb.min[0]; }) };
  };
  const I4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  // 1. USB-only board (flush USB-C on -3): narrows from 27.4 mm full board to ~13.34 mm socket hole, plug goes in
  { const { geo, solids } = mkNamed([['Board', new THREE.BoxGeometry(50, 23, 1.6)], ['USB_C_Receptacle', new THREE.BoxGeometry(7.5, 8.94, 3.2).translate(-21.25, 0, 2.4)]]);
    const w = wants('3857 Adafruit Feather M4 Express', geo);
    assert.equal(w.port, -3);
    const f = bitsOf(geo, solids, w.port!, !!w.bare, !!w.own);
    assert.equal(f.portBits.length, 1, 'USB-only board missing portBits');
    const q: Part = { id: 1, name: 'usb-only', points: geo.attributes.position.array as Float32Array, portBits: f.portBits, port: w.port!, matrix: [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,2 - geo.boundingBox!.min.z,1] };
    const ow = openW({ ...q, matrix: I4 });
    assert.ok(ow.n === 1 && ow.w > 12.5 && ow.w < 14.5, `USB-only hole width ${ow.w.toFixed(2)} not socket-sized`);
    const r = box(m, { ...DEFAULTS, mode: 'box', shape: 'box', lid: 'screws', screws: 4 }, [q]);
    const plug = m.Manifold.cube([60, 12.35, 6.5], true).translate([-55.05, 0, 2 - geo.boundingBox!.min.z + 2.4]);
    assert.ok(plug.intersect(r.solid.add(r.base)).volume() < 0.01, 'USB-C plug hit case on USB-only board'); }
  // 2. Two-socket board (barrel jack + USB-C on -3): two separate holes with solid wall between them
  { const { geo, solids } = mkNamed([['Board', new THREE.BoxGeometry(70, 54, 1.6)], ['DCJACK_2MM_PTH', new THREE.BoxGeometry(14, 9, 11).translate(-31, -18, 6.3)], ['USB_C_Receptacle', new THREE.BoxGeometry(8, 8.94, 3.2).translate(-31.8, 12, 2.4)]]);
    const w = wants('6003 Metro RP2350', geo);
    const f = bitsOf(geo, solids, w.port!, !!w.bare, !!w.own);
    const q: Part = { id: 1, name: 'two-sock', points: geo.attributes.position.array as Float32Array, portBits: f.portBits, port: w.port!, matrix: [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,2 - geo.boundingBox!.min.z,1] };
    const ow = openW({ ...q, matrix: I4 });
    assert.equal(ow.n, 2, `two-socket board made ${ow.n} holes, expected 2`);
    const r = box(m, { ...DEFAULTS, mode: 'box', shape: 'box', lid: 'screws', screws: 4 }, [q]);
    const wallBetween = r.solid.intersect(m.Manifold.cube([10, 6, 8], true).translate([-36.5, -3, 6]));
    assert.ok(wallBetween.volume() > 5, `expected solid wall between two sockets, got ${wallBetween.volume().toFixed(2)} mm3`); }
  // 3. Round board (micro-USB on -8, JST on -7): USB wall wins over nose(), micro-B 10.6 x 8.5 plug clears
  { const { geo, solids } = mkNamed([['Board', new THREE.CylinderGeometry(25.4, 25.4, 1.6, 32).rotateX(Math.PI / 2).scale(1.02, 1, 1)], ['JST', new THREE.BoxGeometry(8, 6, 5).translate(0, 22.9, 3.3)], ['4UCONN_20329_V2', new THREE.BoxGeometry(8.8, 5.6, 3.0).translate(0, -22.6, 2.3)]]);
    const w = wants('3000 Circuit Playground Classic', geo);
    assert.equal(w.port, -8, `round board picked wall ${w.port}, expected -8 (micro-USB)`);
    const f = bitsOf(geo, solids, w.port!, !!w.bare, !!w.own);
    const q: Part = { id: 1, name: 'round', points: geo.attributes.position.array as Float32Array, portBits: f.portBits, port: w.port!, matrix: [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,2 - geo.boundingBox!.min.z,1] };
    const ow = openW({ ...q, matrix: I4 });
    assert.ok(ow.n === 1 && ow.w < 15, `round board hole width ${ow.w.toFixed(2)} >= 15 mm`);
    const r = box(m, { ...DEFAULTS, mode: 'box', shape: 'box', lid: 'screws', screws: 4 }, [q]);
    const plug = m.Manifold.cube([10.6, 60, 8.5], true).translate([0, -55.45, 2 - geo.boundingBox!.min.z + 2.3]);
    assert.ok(plug.intersect(r.solid.add(r.base)).volume() < 0.01, 'micro-B 10.6x8.5 plug hit case on round board'); }
  // 4. Touchscreen board: opens up through a window (-1), USB stays a tickable wall bit
  { const { geo, solids } = mkNamed([['Board', new THREE.BoxGeometry(61, 92, 1.6)], ['LCD_Glass', new THREE.BoxGeometry(60, 90, 2).translate(0, 0, 1.8)], ['USB_C_Receptacle', new THREE.BoxGeometry(7.5, 8.94, 3.2).translate(-26.75, 0, -2.4)]]);
    const w = wants('Waveshare ESP32-S3-Touch-LCD-3.5B', geo);
    assert.equal(w.port, -1, `touchscreen got port ${w.port}, expected -1`);
    const f = bitsOf(geo, solids, w.port!, !!w.bare, !!w.own);
    assert.ok(f.bits.some(b => b.kind === 'socket' && b.what === 'USB-C' && b.wall === -8), 'touchscreen lost USB-C wall bit'); }
  // 5. Slide switch unchanged on -8 (bare keeps full side), while non-bare -8 part shrinks to its protruding nose
  { const { geo } = mkNamed([['Body', new THREE.BoxGeometry(11.7, 6, 4)], ['Lever', new THREE.BoxGeometry(2, 2, 2).translate(0, -4, 0)]]);
    const wSw = wants('805 slide switch', geo.clone());
    assert.equal(wSw.port, -8); assert.equal(wSw.bare, true);
    const swW = openW({ id: 1, name: '805 slide switch', points: geo.attributes.position.array as Float32Array, port: -8, bare: true, matrix: I4 }).w;
    const nbW = openW({ id: 2, name: 'panel-plug', points: geo.attributes.position.array as Float32Array, port: -8, bare: false, matrix: I4 }).w;
    assert.ok(Math.abs(swW - 14.7) < 0.1, `slide switch full-side width ${swW.toFixed(2)} != 14.7`);
    assert.ok(nbW < 9, `non-bare side port did not shrink to nose: ${nbW.toFixed(2)} mm`); }
  // 6. Link / port-change bug: hole.onchange calls remeasure() -> real remeasureBits() preserves off ticks across port change
  { const partsSrc = readFileSync(new URL('./src/parts.ts', import.meta.url), 'utf8');
    const onchangeLine = partsSrc.split('\n').find(l => /hole\.onchange\s*=/.test(l)) ?? '';
    assert.ok(/remeasure\(q,/.test(onchangeLine), `hole.onchange does not call remeasure(): ${onchangeLine}`);
    assert.ok(/function measure\([\s\S]*?remeasureBits\(/.test(partsSrc) && /function remeasure\([\s\S]*?measure\([\s\S]*?q\.bits/.test(partsSrc), 'remeasure() -> measure() in src/parts.ts does not run remeasureBits()');
    const { geo, solids } = mkNamed([['Board', new THREE.BoxGeometry(40, 20, 1.6)], ['USB_C_Receptacle', new THREE.BoxGeometry(7.5, 8.94, 3.2).translate(-16.25, 0, 2.4)], ['LED_1', new THREE.BoxGeometry(2, 2, 1).translate(5, 0, 1.3)]]);
    const q: { port: number; bits?: Bit[]; portBits?: Bit[]; glass?: Float32Array } = { port: -3 };
    remeasureBits(geo, solids, q);
    assert.equal(q.portBits?.length, 1);
    q.bits![0].on = false;                                                 // LED turned off at port=-3 (off=1)
    assert.equal(encodeOff(q.bits!), 1);
    q.port = 0;
    remeasureBits(geo, solids, q);                                         // real remeasure path: port -3 -> 0
    assert.equal(q.portBits, undefined);
    const savedOff = encodeOff(q.bits!);
    assert.equal(savedOff, 2, `expected off=2 (LED at idx 1), got ${savedOff}`);
    assert.deepEqual(q.bits!.map(b => `${b.kind}:${b.on}`), ['socket:true', 'light:false']);
    const reloaded = bitsOf(geo, solids, 0).bits;
    reloaded.forEach((b, i) => { if (isBitOff(savedOff, i)) b.on = false; });
    assert.deepEqual(reloaded.map(b => `${b.kind}:${b.on}`), ['socket:true', 'light:false']); }
  // 7. Built Metro-style box (two protruding sockets of different heights: barrel jack + USB-C): two separate holes on the BUILT wall, each matching its own width and height
  { const { geo, solids } = mkNamed([['Board', new THREE.BoxGeometry(70, 54, 1.6)], ['DCJACK_2MM_PTH', new THREE.BoxGeometry(14, 9, 14.5).translate(-31.2, -18, 7.25)], ['USB_C_Receptacle', new THREE.BoxGeometry(8, 8.94, 4.2).translate(-32.5, 12, 2.9)]]);
    const w = wants('6003 Metro RP2350', geo);
    const f = bitsOf(geo, solids, w.port!, !!w.bare, !!w.own);
    assert.ok(f.portBits.every(b => (b.past ?? 0) > 0.5), 'test 7 needs two protruding sockets');
    const q: Part = { id: 1, name: 'metro-built', points: geo.attributes.position.array as Float32Array, portBits: f.portBits, port: w.port!, matrix: [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,2 - geo.boundingBox!.min.z,1] };
    const ow = openW({ ...q, matrix: I4 });
    const params = { ...DEFAULTS, mode: 'box' as const, shape: 'box' as const, lid: 'screws' as const, screws: 4 };
    const r = box(m, params, [q]);
    const bbb = r.base.boundingBox(), xOut = bbb.min[0];
    const slab = m.Manifold.cube([params.wall + 0.6, bbb.max[1] - bbb.min[1] - 2 * params.wall - 2, r.height - 0.15], false).translate([xOut - 0.2, bbb.min[1] + params.wall + 1, 0.05]);
    const sP = r.solid.intersect(slab), bP = r.base.intersect(slab);
    const builtProj = (sP.isEmpty() ? m.CrossSection.union([]) : sP.rotate([0, 90, 0]).project()).add(bP.isEmpty() ? m.CrossSection.union([]) : bP.rotate([0, 90, 0]).project());
    const holes = slab.rotate([0, 90, 0]).project().subtract(builtProj).decompose().filter(l => l.area() > 0.2);
    const builtWs = holes.map(l => { const lb = l.bounds(); return lb.max[1] - lb.min[1]; }).sort((a, c) => a - c);
    const builtHs = holes.map(l => { const lb = l.bounds(); return lb.max[0] - lb.min[0]; }).sort((a, c) => a - c);
    const cutWs = [...ow.ws].sort((a, c) => a - c);
    assert.equal(builtWs.length, 2, `built Metro wall has ${builtWs.length} holes (${builtWs.map(v => v.toFixed(2))}), expected 2`);
    for (let i = 0; i < 2; i++) assert.ok(builtWs[i] <= cutWs[i] + 0.05, `built Metro hole ${i} width ${builtWs[i].toFixed(2)} > cut ${cutWs[i].toFixed(2)}`);
    // on lid='slide' with two protruding sockets at different heights (low barrel jack + raised USB-C), n.decompose() keeps each lump's own lo so the wall under the raised socket stays solid
    const { geo: gs, solids: ss } = mkNamed([['Board', new THREE.BoxGeometry(70, 54, 1.6)], ['DCJACK_2MM_PTH', new THREE.BoxGeometry(14, 9, 14.5).translate(-31.2, -18, 7.25)], ['USB_C_Receptacle', new THREE.BoxGeometry(8, 8.94, 4.2).translate(-34.2, 12, 9.5)]]);
    const fs = bitsOf(gs, ss, -3);
    const qs: Part = { id: 2, name: 'metro-slide', points: gs.attributes.position.array as Float32Array, portBits: fs.portBits, port: -3, matrix: [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,2 - gs.boundingBox!.min.z,1] };
    const rs = box(m, { ...DEFAULTS, mode: 'box', shape: 'box', lid: 'slide', screws: 4 }, [qs]);
    const underRaised = rs.solid.intersect(m.Manifold.cube([params.wall + 0.6, 6, 1.2], false).translate([rs.solid.boundingBox().min[0] - 0.1, 9, 2.6]));
    assert.ok(underRaised.volume() > 10, `slide tray lost wall under raised protruding socket (${underRaised.volume().toFixed(2)} mm3; noses decompose missing?)`); }
  // 8. Overhanging-glass touchscreen (Waveshare-style TYPE-C_16PIN inboard of glass): keeps a USB-C opening in the built box and real 12.35x6.5 plug reaches its face
  { const { geo, solids } = mkNamed([['BOARD', new THREE.BoxGeometry(54.5, 78, 1.6)], ['3_5INCH-320X480-TOUCH', new THREE.BoxGeometry(61, 92.4, 2).translate(0, 0, 1.8)], ['TYPE-C_16PIN-9X3X7_3', new THREE.BoxGeometry(8.94, 7.6, 4.06).translate(0, -36.2, -2.03)]]);
    const w = wants('Waveshare ESP32-S3-Touch-LCD-3.5B', geo);
    assert.equal(w.port, -1);
    const f = bitsOf(geo, solids, w.port!, !!w.bare, !!w.own);
    const usb = f.bits.find(b => b.kind === 'socket' && b.what === 'USB-C' && b.wall === -3);
    assert.ok(usb, 'overhanging-glass touchscreen lost TYPE-C_16PIN USB-C bit');
    assert.equal(usb!.past, 0, `inboard touchscreen USB-C should have past=0 so glass is not trimmed, got ${usb!.past}`);
    const q: Part = { id: 1, name: 'ws-touch', points: geo.attributes.position.array as Float32Array, glass: f.glass ?? glassOf(geo), bits: f.bits, port: w.port!, matrix: [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,2 - geo.boundingBox!.min.z,1] };
    const r = box(m, { ...DEFAULTS, mode: 'box' as const, shape: 'box' as const, lid: 'screws' as const, screws: 4 }, [q]);
    const plug = m.Manifold.cube([12.35, 60, 6.5], true).translate([0, -70.05, (usb!.lo + usb!.hi) / 2]).transform(r.parts[0].matrix as never);
    assert.ok(plug.intersect(r.solid).volume() < 0.01 && plug.intersect(r.base).volume() < 0.01, 'USB-C plug hit built touchscreen case'); }
  // 9. Ruling A: unnamed HDMI-A & Pico-R3 micro-USB shape detection, USB-A not mislabelled, plug room on non-own & keepNose micro-USB
  { assert.equal(socketByShape(7.58, 2.52), 'micro-USB', 'Pico-R3 micro-USB shape missed');
    assert.equal(socketByShape(14.4, 6.6), 'HDMI', '2218 HDMI-A shape missed');
    assert.equal(socketByShape(14.6, 7.66), undefined, '6200 USB-A mislabelled');
    assert.equal(socketByShape(13.1, 5.72), undefined, '5858 USB-A mislabelled');
    // multi-solid USB-A (shell 13.1x7.66 + flange 14.6x5.86, Fruit Jam style) must merge before socketByShape so it is never labelled HDMI
    const fj = mkNamed([['Board', new THREE.BoxGeometry(80, 50, 1.6)], ['USB_C_Receptacle', new THREE.BoxGeometry(8.94, 7.5, 3.2).translate(0, 21.25, 2.4)], ['', new THREE.BoxGeometry(13.1, 10, 7.66).translate(-15, -24.5, 2.3)], ['', new THREE.BoxGeometry(14.6, 9.6, 5.86).translate(-15, -24.3, 3.2)]]);
    assert.ok(!bitsOf(fj.geo, fj.solids, 0).bits.some(b => b.what === 'HDMI'), 'multi-solid USB-A mislabelled as HDMI');
    // unnamed HDMI-A + Pico-R3 micro-USB on -3
    const { geo, solids } = mkNamed([['', new THREE.BoxGeometry(50, 44, 1.6)], ['', new THREE.BoxGeometry(5, 14.4, 6.6).translate(-23.5, -10, 4.1)], ['', new THREE.BoxGeometry(5, 7.58, 2.52).translate(-23.2, 12, 2.06)]]);
    const f = bitsOf(geo, solids, -3);
    assert.ok(f.portBits.some(b => b.what === 'HDMI') && f.portBits.some(b => b.what === 'micro-USB'), 'unnamed HDMI / Pico-R3 not typed in portBits');
    const q: Part = { id: 1, name: 'unnamed-hdmi-pico', points: geo.attributes.position.array as Float32Array, portBits: f.portBits, port: -3, matrix: [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,2 - geo.boundingBox!.min.z,1] };
    const r = box(m, { ...DEFAULTS, mode: 'box' as const, shape: 'box' as const, lid: 'screws' as const, screws: 4, wall: 2.4 }, [q]);
    const z0 = r.parts[0].matrix[14];
    const hdmiPlug = m.Manifold.cube([40, 20, 10], true).translate([-46.05, -10, z0 + 4.1]);
    const musbPlug = m.Manifold.cube([40, 10.6, 8.5], true).translate([-45.75, 12, z0 + 2.06]);
    assert.ok(hdmiPlug.intersect(r.solid.add(r.base)).volume() < 0.01, 'unnamed HDMI 20x10 plug blocked');
    assert.ok(musbPlug.intersect(r.solid.add(r.base)).volume() < 0.01, 'unnamed Pico-R3 micro-USB 10.6x8.5 plug blocked');
    // keepNose micro-USB board pushed back by a deeper neighbor + non-own micro-USB wall bit
    const kn = mkNamed([['Board', new THREE.BoxGeometry(44, 18, 1.6)], ['4UCONN_20329_V2', new THREE.BoxGeometry(5.6, 8.8, 3.0).translate(-21.2, 0, 2.3)]]);
    const fk = bitsOf(kn.geo, kn.solids, -3);
    const qk: Part = { id: 1, name: 'keep-nose', points: kn.geo.attributes.position.array as Float32Array, portBits: fk.portBits, port: -3, matrix: [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,2 - kn.geo.boundingBox!.min.z,1] };
    const deepGeo = new THREE.BoxGeometry(54, 18, 6); deepGeo.computeBoundingBox();
    const qd: Part = { id: 2, name: 'deeper', points: deepGeo.attributes.position.array as Float32Array, matrix: [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,25,2 - deepGeo.boundingBox!.min.z,1] };
    const rk = box(m, { ...DEFAULTS, mode: 'box' as const, shape: 'box' as const, lid: 'screws' as const, screws: 4, wall: 2.4 }, [qk, qd]);
    const knPlug = m.Manifold.cube([40, 10.6, 8.5], true).translate([-44.05, 0, rk.parts[0].matrix[14] + 2.3]);
    assert.ok(knPlug.intersect(rk.solid.add(rk.base)).volume() < 0.01, 'keepNose micro-USB plug blocked behind deeper neighbor');
    const disp = mkNamed([['Board', new THREE.BoxGeometry(50, 40, 1.6)], ['LCD_Glass', new THREE.BoxGeometry(48, 38, 2).translate(0, 0, 1.8)], ['4UCONN_20329_V2', new THREE.BoxGeometry(5.6, 8.8, 3.0).translate(-22.2, 0, -2.3)]]);
    const fd = bitsOf(disp.geo, disp.solids, -1);
    const qDisp: Part = { id: 3, name: 'disp-musb', points: disp.geo.attributes.position.array as Float32Array, glass: fd.glass ?? glassOf(disp.geo), bits: fd.bits, port: -1, matrix: [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,2 - disp.geo.boundingBox!.min.z,1] };
    const rd = box(m, { ...DEFAULTS, mode: 'box' as const, shape: 'box' as const, lid: 'screws' as const, screws: 4, wall: 2.4 }, [qDisp]);
    const dPlug = m.Manifold.cube([40, 10.6, 8.5], true).translate([-45.05, 0, rd.parts[0].matrix[14] - 2.3]);
    assert.ok(dPlug.intersect(rd.solid.add(rd.base)).volume() < 0.01, 'non-own wall micro-USB plug blocked'); }
  // 10. Ruling B: non-socket bit (right-angle reset button) on port's own wall stays in portBits and opens in built case
  { const { geo, solids } = mkNamed([['Board', new THREE.BoxGeometry(70, 54, 1.6)], ['USB_C_Receptacle', new THREE.BoxGeometry(8, 8.94, 3.2).translate(-31, -8, 2.4)], ['SPST_TACTILE_RA', new THREE.BoxGeometry(6, 7.3, 4.5).translate(-33.1, 18, 3.05)]]);
    const f = bitsOf(geo, solids, -3);
    assert.ok(f.portBits.some(b => b.kind === 'button' && b.wall === -3), 'reset button on port wall dropped from portBits');
    const q: Part = { id: 1, name: 'metro-btn', points: geo.attributes.position.array as Float32Array, portBits: f.portBits, port: -3, matrix: [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,2 - geo.boundingBox!.min.z,1] };
    const r = box(m, { ...DEFAULTS, mode: 'box' as const, shape: 'box' as const, lid: 'screws' as const, screws: 4, wall: 2.4 }, [q]);
    const plunger = m.Manifold.cube([40, 5, 4], true).translate([-56.15, 18, r.parts[0].matrix[14] + 3.05]);
    assert.ok(plunger.intersect(r.solid.add(r.base)).volume() < 0.01, 'reset button on port wall blocked in built box'); }
  // 11. Ruling C: newly found overhanging JST-PH housing (7.9-11.9 x 4.8) is not opened
  { const { geo, solids } = mkNamed([['Board', new THREE.BoxGeometry(75, 55, 1.6)], ['LCD_Glass', new THREE.BoxGeometry(70, 50, 2).translate(0, 0, 1.8)], ['4UCONN_20329_V2', new THREE.BoxGeometry(8.8, 5.6, 3.0).translate(0, -24.7, -2.3)], ['', new THREE.BoxGeometry(7.6, 11.9, 4.8).translate(-34.2, -5, -3.2)]]);
    const f = bitsOf(geo, solids, -1);
    assert.ok(!f.bits.some(b => b.wall === -3), 'internal JST-PH header opened as wall socket'); }
  // 12. Ruling D: morphological close merges two openings in one wall that leave a < 0.8 mm fin
  { const { geo, solids } = mkNamed([['Board', new THREE.BoxGeometry(50, 50, 1.6)], ['HDMI_MOLEX_47151-0001', new THREE.BoxGeometry(12, 15, 8.4).translate(-20.5, -6, 3.4)], ['4UCONN_20329_V2', new THREE.BoxGeometry(5.6, 8.8, 3.0).translate(-22.7, 11.5, 2.3)]]);
    const f = bitsOf(geo, solids, -3);
    const q: Part = { id: 1, name: 'thin-fin', points: geo.attributes.position.array as Float32Array, portBits: f.portBits, port: -3, matrix: [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,2 - geo.boundingBox!.min.z,1] };
    const r = box(m, { ...DEFAULTS, mode: 'box' as const, shape: 'box' as const, lid: 'screws' as const, screws: 4, wall: 2.4 }, [q]);
    const both = r.solid.add(r.base), bb = both.boundingBox();
    const slab = m.Manifold.cube([0.5, bb.max[1] - bb.min[1] - 6, bb.max[2] - bb.min[2] - 2], false).translate([bb.min[0] - 0.1, bb.min[1] + 3, bb.min[2] + 1]);
    const holes = slab.rotate([0, 90, 0]).project().subtract(both.intersect(slab).rotate([0, 90, 0]).project()).decompose().filter(l => l.area() > 0.5);
    assert.equal(holes.length, 1, `thin <0.8 mm fin left ${holes.length} separate outer openings instead of 1`); }
  // 13. Ruling E: threaded jack on plain keyboard gets plug pocket only when wall stands past tip
  { const jackGeo = new THREE.BoxGeometry(10, 14, 10); jackGeo.computeBoundingBox();
    const p = settle({ ...DEFAULTS, ...presetBase('ferris/sweep'), soft: 0, finish: 'organic', tent: 0, tilt: 0 });
    const mkJack = (y: number): Part => ({ id: 1, name: '3692 TRS Jack', points: jackGeo.attributes.position.array as Float32Array, port: -2, mount: [6.3, 4], matrix: [1,0,0,0, 0,1,0,0, 0,0,1,0, 15,y,-6,1] });
    const wallBox = new THREE.BoxGeometry(14, 24, 6); wallBox.computeBoundingBox();
    const neighbor: Part = { id: 2, name: 'neighbor', points: wallBox.attributes.position.array as Float32Array, matrix: [1,0,0,0, 0,1,0,0, 0,0,1,0, 28,28,-6,1] };
    // neighbor pushes back wall past jack tip (tip at y=35, neighbor max y=40): 10 mm TRS plug must clear
    const rDeep = build(m, p, [mkJack(28), neighbor]);
    const pm = new THREE.Matrix4().fromArray(rDeep.plate), jw = pm.clone().multiply(new THREE.Matrix4().makeTranslation(15, 28, -6));
    const plug = m.Manifold.cylinder(40, 5, 5, 48).rotate([-90, 0, 0]).translate([0, 7.05, 0]).transform(jw.toArray() as never);
    assert.ok(plug.intersect(rDeep.solid.add(rDeep.base)).volume() < 0.01, 'plain keyboard threaded jack plug blocked when wall stands past tip');
    assert.equal(rDeep.solid.decompose().length, 1, 'plain keyboard body split after jack pocket');
    // jack protruding past wall (alone at y=34): stays plain thread bore (no counterbore at tip - 1.5)
    const rClear = build(m, p, [mkJack(34)]);
    const pmC = new THREE.Matrix4().fromArray(rClear.plate), jwC = pmC.clone().multiply(new THREE.Matrix4().makeTranslation(15, 34, -6));
    const ring = m.Manifold.cylinder(1.5, 5, 5, 48).rotate([-90, 0, 0]).translate([0, 4.5, 0]).transform(jwC.toArray() as never);
    assert.ok(ring.intersect(rClear.solid.add(rClear.base)).volume() > 5, 'plain keyboard threaded jack cut counterbore even though wall did not stand past tip'); }
  // 14. USB-C plug room on nose path: rounded stadium metal shell (8.94 x 3.20, R=1.6) protruding on -3, wall pushed past socket by neighbor -> square 12.35 x 6.5 plug centred on metal shell hits 0 of built body
  { const shell = mergeGeometries([
      new THREE.BoxGeometry(7.5, 5.74, 3.2).translate(-19.75, 0, 2.4),
      new THREE.CylinderGeometry(1.6, 1.6, 7.5, 24).rotateZ(Math.PI / 2).translate(-19.75, -2.87, 2.4),
      new THREE.CylinderGeometry(1.6, 1.6, 7.5, 24).rotateZ(Math.PI / 2).translate(-19.75, 2.87, 2.4),
    ])!;
    const { geo, solids } = mkNamed([['Board', new THREE.BoxGeometry(44, 18, 1.6)], ['USB_C_Receptacle', shell]]);
    const f = bitsOf(geo, solids, -3);
    const qUsb: Part = { id: 1, name: 'usbc-nose', points: geo.attributes.position.array as Float32Array, portBits: f.portBits, port: -3, matrix: [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,2 - geo.boundingBox!.min.z,1] };
    assert.equal(openings(m, [{ ...qUsb, hull: undefined }], { grill: 2, wall: 2.4, soft: 0 }).opens.find(o => o.code === -3)!.own, undefined, 'USB-C board did not take the nose path');
    const deepGeo = new THREE.BoxGeometry(54, 18, 6); deepGeo.computeBoundingBox();
    const qDeep: Part = { id: 2, name: 'deeper', points: deepGeo.attributes.position.array as Float32Array, matrix: [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,25,2 - deepGeo.boundingBox!.min.z,1] };
    const r = box(m, { ...DEFAULTS, mode: 'box' as const, shape: 'box' as const, lid: 'screws' as const, screws: 4, wall: 2.4 }, [qUsb, qDeep]);
    const plug = m.Manifold.cube([40, 12.35, 6.5], true).translate([-43.55, 0, r.parts[0].matrix[14] + 2.4]);
    const hit = plug.intersect(r.solid.add(r.base)).volume();
    assert.ok(hit < 1e-3, `USB-C 12.35x6.5 plug hit built body on nose path: ${hit.toFixed(2)} mm³`);
    // THT-pin HDMI socket on wallCuts: pins extend 2.8 mm below PCB while metal shell is z=[0.8, 6.4] -> 20x10 plug centred on metal shell (z=3.6) hits 0
    const hdmiTht = mergeGeometries([new THREE.BoxGeometry(12, 15, 5.6).translate(-19, 0, 3.6), new THREE.BoxGeometry(6, 14, 2.8).translate(-16, 0, -0.6)])!;
    const hm = mkNamed([['Board', new THREE.BoxGeometry(50, 44, 1.6)], ['HDMI_MOLEX_47151-0001', hdmiTht]]);
    const fh = bitsOf(hm.geo, hm.solids, -3);
    const qHm: Part = { id: 3, name: 'hdmi-tht', points: hm.geo.attributes.position.array as Float32Array, portBits: fh.portBits, port: -3, matrix: [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,2 - hm.geo.boundingBox!.min.z,1] };
    assert.equal(openings(m, [{ ...qHm, hull: undefined }], { grill: 2, wall: 2.4, soft: 0 }).opens.find(o => o.code === -3)!.own, true, 'THT HDMI did not take wallCuts path');
    const rHm = box(m, { ...DEFAULTS, mode: 'box' as const, shape: 'box' as const, lid: 'screws' as const, screws: 4, wall: 2.4 }, [qHm]);
    const hmHit = m.Manifold.cube([40, 20, 10], true).translate([-45.05, 0, rHm.parts[0].matrix[14] + 3.6]).intersect(rHm.solid.add(rHm.base)).volume();
    assert.ok(hmHit < 1e-3, `THT HDMI 20x10 plug centred on metal shell hit built body: ${hmHit.toFixed(2)} mm³`); }
  release(from);
  console.log('ok  box-ports: USB-only, two-socket, built Metro wall, round board, touchscreen + overhanging-glass USB, slide switch, remeasureBits, rulings A-E, USB-C nose'); }
falseBitsTests();
await wallplaceTests();
bottomsTests();
console.log('all checks passed');
