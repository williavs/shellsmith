// Put GrabCAD parts on your own shelf (public/local: gitignored, never shipped; GrabCAD's terms allow no re-hosting).
//   node tools/grabcad.mjs <zip or .step> ["Name on the shelf"]   a file you downloaded
//   node tools/grabcad.mjs serve                                   take files straight from a browser signed in to GrabCAD (below)
// In that browser, on grabcad.com, the page's own fetches reach its API:
//   /community/api/v1/models?query=<words>&sort=most_downloaded&per_page=20   the models: slug, downloads, formats
//   /community/api/v1/models/<slug>/files                                      its files, each with a download_url
//   fetch(download_url) gives {url}; fetch that for the bytes, then POST them to http://127.0.0.1:5298/?name=<shelf name>&file=<its file name>
// Each STEP is read with the app's own reader (occt-import-js) before it is kept, and its size printed: one that does not read is refused.
import occt from 'occt-import-js';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

const local = new URL('../public/local/', import.meta.url).pathname, reader = await occt();
// GrabCAD names a download <slug>.snapshot.<n>.zip: the slug, words capitalised, is the name unless one is given
const named = (file) => basename(file).replace(/(\.snapshot\.\d+)?\.(zip|step|stp)$/i, '').replace(/-\d+$/, '').split(/[-_ ]/).filter(Boolean).map(w => w[0].toUpperCase() + w.slice(1)).join(' ');

/** Read every STEP in a zip (or a lone STEP), keep the ones that read; their names and sizes */
function keep(file, name = named(file)) {
  const dir = mkdtempSync(join(tmpdir(), 'grabcad-')), kept = [];                // its own empty dir: nothing in the zip is run, only read
  try {
    if (/\.(step|stp)$/i.test(file)) copyFileSync(file, join(dir, basename(file))); else execFileSync('unzip', ['-qq', '-o', file, '-d', dir]);
    const steps = readdirSync(dir, { recursive: true }).map(String).filter(f => /\.(step|stp)$/i.test(f) && !f.includes('__MACOSX'));
    if (!steps.length) throw new Error(`no STEP file in ${basename(file)}: ${readdirSync(dir, { recursive: true }).join(', ')}`);
    for (const f of steps) {
      const res = reader.ReadStepFile(new Uint8Array(readFileSync(join(dir, f))), null);
      if (!res.success || !res.meshes.some(m => m.attributes.position.array.length)) throw new Error(`${f} did not read (no surfaces came out of it)`);
      const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
      for (const m of res.meshes) { const p = m.attributes.position.array; for (let i = 0; i < p.length; i++) { lo[i % 3] = Math.min(lo[i % 3], p[i]); hi[i % 3] = Math.max(hi[i % 3], p[i]); } }
      const out = (steps.length > 1 ? `${name} - ${basename(f).replace(/\.(step|stp)$/i, '')}` : name).replace(/[/\\:]/g, '-') + '.step';
      copyFileSync(join(dir, f), join(local, out));
      kept.push(`${out}  ${hi.map((h, i) => (h - lo[i]).toFixed(1)).join(' × ')} mm`);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
  const all = readdirSync(local).filter(f => /\.(step|stp)$/i.test(f)).sort();
  writeFileSync(join(local, 'index.json'), JSON.stringify(all));
  return kept;
}

const [arg, given] = process.argv.slice(2);
if (!arg) throw new Error('usage: node tools/grabcad.mjs <zip or .step> ["Name on the shelf"]  |  node tools/grabcad.mjs serve');
if (arg !== 'serve') { for (const k of keep(arg, given)) console.log('kept  ' + k); process.exit(); }

// only grabcad.com's pages may post, only to this machine (127.0.0.1); Chrome asks a public page for leave to reach a private address
const cors = { 'access-control-allow-origin': 'https://grabcad.com', 'access-control-allow-private-network': 'true', 'access-control-allow-methods': 'POST', 'access-control-allow-headers': 'content-type' };
createServer(async (req, res) => {
  if (req.method === 'OPTIONS') return res.writeHead(204, cors).end();
  if (req.headers.origin !== 'https://grabcad.com') return res.writeHead(403, cors).end('Only grabcad.com may send files here');   // CORS hides the reply, not the POST: any open tab could plant files
  const q = new URL(req.url, 'http://x').searchParams, file = basename(q.get('file') ?? '');
  if (req.method !== 'POST' || !/\.(zip|step|stp)$/i.test(file)) return res.writeHead(400, cors).end('POST a .zip, .step or .stp, with ?file=');
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const dir = mkdtempSync(join(tmpdir(), 'grabcad-in-'));
  try {
    writeFileSync(join(dir, file), Buffer.concat(chunks));
    const kept = keep(join(dir, file), q.get('name') || undefined);
    kept.forEach(k => console.log('kept  ' + k));
    res.writeHead(200, cors).end(kept.join('\n'));
  } catch (e) { console.log('refused  ' + file + ': ' + e.message); res.writeHead(422, cors).end(e.message); }
  finally { rmSync(dir, { recursive: true, force: true }); }
}).listen(5298, '127.0.0.1', () => console.log('taking GrabCAD files on http://127.0.0.1:5298'));
