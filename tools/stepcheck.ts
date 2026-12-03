// Write STEP files of real pieces for tools/stepcheck.py to open in OCC: node tools/stepcheck.ts <out dir>
// A keyboard case (right, and left mirrored), its bottom, and an enclosure with a box part, each with its mesh volume in volumes.json.
import Module from 'manifold-3d';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { build, DEFAULTS, type Mesh, type Part } from '../src/geom.ts';
import { box } from '../src/box.ts';
import { track } from '../src/gc.ts';
import { step } from '../src/step.ts';

const out = process.argv[2], m = await Module(); m.setup(); track(m);
const volume = (g: Mesh) => { let v = 0; for (let t = 0; t < g.idx.length; t += 3) { const [a, b, c] = [0, 1, 2].map(k => [0, 1, 2].map(i => g.pos[g.idx[t + k] * 3 + i])); v += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6; } return v; };
const kb = build(m, { ...DEFAULTS }, []);
const block = new Float32Array([-1, 1].flatMap(a => [-1, 1].flatMap(b => [-1, 1].flatMap(d => [a * 25, b * 10, d * 3]))));
const encl = box(m, { ...DEFAULTS, mode: 'box' }, [{ id: 1, name: 'block', points: block, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 5, 1], port: -3 } as Part]);
const pieces: [string, Mesh, boolean][] = [['kb_case_right', kb.body, false], ['kb_case_left', kb.body, true], ['kb_bottom', kb.bottom, false], ['box_case', encl.body, false], ['box_bottom', encl.bottom, false]];
const volumes: Record<string, number> = {};
for (const [name, g, left] of pieces) {
  const t = performance.now(), data = step(g, left, name);
  writeFileSync(join(out, `${name}.step`), new Uint8Array(data));
  volumes[name] = volume(g);
  console.log(name, `${g.idx.length / 3} triangles -> ${(data.byteLength / 1e6).toFixed(2)} MB, ${new TextDecoder().decode(data).match(/ADVANCED_FACE/g)!.length} faces, ${(performance.now() - t).toFixed(0)} ms`);
}
writeFileSync(join(out, 'volumes.json'), JSON.stringify(volumes));
