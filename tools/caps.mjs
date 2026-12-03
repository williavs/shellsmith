// node tools/caps.mjs -> public/caps.json: Joe Scotto's keycap blanks (CC BY-NC-SA 4.0, github.com/joe-scotto/scottokeebs) as plain meshes,
// { profile: { width in u: mesh } }, each centred on the stem, skirt on z 0, top face up. Source STEPs: cad-lab/references/scottokeebs.
import { readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const src = `${process.env.HOME}/projects/cad-lab/references/scottokeebs/`, occt = await createRequire(import.meta.url)('occt-import-js')(), out = {};
const FILES = {
  flat: [[1, 'flat_1u'], [1.25, 'flat_1_25u'], [1.5, 'flat_1_5u']],
  scooped: [[1, 'scooped_1u_concave']],
  sculpted: [[1, 'sculpted/r3_1_00u'], [1.25, 'sculpted/r3_1_25u'], [1.5, 'sculpted/r3_1_50u']],
};
for (const [profile, files] of Object.entries(FILES)) for (const [w, f] of files) {
  const g = occt.ReadStepFile(readFileSync(`${src}${f}.step`), null).meshes[0], p = g.attributes.position.array;
  const span = a => { const v = p.filter((_, i) => i % 3 === a); return [Math.min(...v), Math.max(...v)]; }, [x, y, z] = [0, 1, 2].map(span);
  const wide = at => { const v = p.filter((_, i) => i % 3 === 0 && Math.abs(p[i + 2] - at) < 0.05); return Math.max(...v) - Math.min(...v); };
  // the skirt is the wider end. Flat is modelled as it prints, top face down: turn those over (half a turn about x) so the legend face is up
  const over = wide(z[1]) > wide(z[0]), c = [(x[0] + x[1]) / 2, (y[0] + y[1]) / 2];
  (out[profile] ??= {})[w] = { pos: p.map((v, i) => Math.round((i % 3 === 0 ? v - c[0] : i % 3 === 1 ? (over ? c[1] - v : v - c[1]) : over ? z[1] - v : v - z[0]) * 1000) / 1000), idx: [...g.index.array] };
}
writeFileSync(new URL('../public/caps.json', import.meta.url), JSON.stringify(out));
copyFileSync(`${src}LICENSE.md`, new URL('../public/caps-LICENSE.md', import.meta.url));
console.log(Object.entries(out).map(([k, set]) => `${k}: ${Object.entries(set).map(([w, m]) => `${w}u ${m.idx.length / 3} tris`).join(', ')}`).join('\n'));
