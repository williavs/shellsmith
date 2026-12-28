// Where the time goes, in headless Chrome: node tools/perf.mjs [url] [out.json]
// Runs five scenarios (first load on the Corne, a slider dragged, a power setup added, a shelf part added, a preset switched) and for each
// prints the main thread's long tasks, frames drawn, every worker build's ms, and the top functions by inclusive time on both threads.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [url = 'http://localhost:5197/', out] = process.argv.slice(2);
const profile = mkdtempSync(join(tmpdir(), 'perf-'));
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--window-size=1440,900', '--use-angle=metal', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
// However this ends, Chrome and its profile go with it
process.on('exit', () => { chrome.kill('SIGKILL'); rmSync(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); });
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGALRM']) process.on(s, () => process.exit(1));
const ws = await new Promise(r => chrome.stderr.on('data', d => { const m = /ws:\/\/\S+/.exec(String(d)); if (m) r(m[0]); }));
const page = (await (await fetch(ws.replace('ws://', 'http://').replace(/\/devtools.*/, '/json/list'))).json()).find(t => t.type === 'page');
const sock = new WebSocket(page.webSocketDebuggerUrl);
await new Promise(r => sock.onopen = r);
let id = 0, workers = [];
const waiting = new Map();
sock.onmessage = e => {
  const m = JSON.parse(e.data);
  if (m.id) waiting.get(m.id)?.(m);
  if (m.method === 'Target.attachedToTarget' && m.params.targetInfo.type === 'worker') { const s = m.params.sessionId; workers.push(s); call('Profiler.enable', {}, s).then(() => call('Profiler.setSamplingInterval', { interval: 200 }, s)).then(() => call('Runtime.runIfWaitingForDebugger', {}, s)); }
  if (m.method === 'Target.detachedFromTarget') workers = workers.filter(s => s !== m.params.sessionId);
  if (m.method === 'Runtime.exceptionThrown' && !m.sessionId) console.log('PAGE ERROR', m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
};
const call = (method, params = {}, sessionId) => new Promise(r => { waiting.set(++id, r); sock.send(JSON.stringify({ id, method, params, ...sessionId && { sessionId } })); });
const run = async expr => { const m = await call('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true }); if (m.result?.exceptionDetails) throw new Error(m.result.exceptionDetails.exception?.description ?? m.result.exceptionDetails.text); return m.result?.result?.value; };

// before the page's own code: long tasks, frames, and every build message to and from the worker
await call('Page.enable');
await call('Page.addScriptToEvaluateOnNewDocument', { source: `
  window.__p = { lt: [], builds: [], frames: 0, inflight: 0, handler: [] };
  // the page's own instance of a module: vite serves one changed since it started as /src/x.ts?t=..., and a plain import('/src/x.ts') is a second
  // copy with its own state and hooks (a second kits.ts reseated every setup again: 7 builds a preset switch where the page makes 4)
  window.__mod = f => import(performance.getEntriesByType('resource').map(r => r.name).find(n => new URL(n).pathname.endsWith('/src/' + f)) ?? '/src/' + f);
  new PerformanceObserver(l => l.getEntries().forEach(e => __p.lt.push([e.startTime, e.duration]))).observe({ type: 'longtask', buffered: true });
  (function f() { __p.frames++; requestAnimationFrame(f); })();
  const W = Worker;
  window.Worker = class extends W {
    postMessage(m, ...a) { if (m && m.p && m.parts) { __p.inflight++; __p.sent = performance.now(); } return super.postMessage(m, ...a); }
    set onmessage(f) { super.onmessage = e => { const build = e.data && e.data.ms !== undefined, t = performance.now(), sent = __p.sent; if (build || e.data?.error) __p.inflight--; if (e.data?.error) __p.errors = (__p.errors ?? 0) + 1; __p.msgs = (__p.msgs ?? 0) + 1; f(e); if (build) { const h = performance.now() - t; __p.builds.push({ ms: e.data.ms, wall: t - sent, main: h, tris: [e.data.body, e.data.bottom].reduce((s, m) => s + (m ? m.idx.length / 3 : 0), 0) }); __p.handler.push(h); } }; }
  };
` });
await call('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
await call('Runtime.enable');
await call('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
await call('Profiler.enable');
await call('Profiler.setSamplingInterval', { interval: 200 });

// quiet: no build in flight, nothing fetching, and no long task for 800 ms
const quiet = `await new Promise(r => { let since = performance.now(); const f = () => { const busy = __p.inflight > 0 || /Reading|Fetching/.test(document.querySelector('#stat')?.textContent ?? '') || __p.lt.some(([s, d]) => s + d > performance.now() - 800); if (busy) since = performance.now(); if (performance.now() - since > 800) r(); else if (performance.now() - (__p.t0 ?? 0) > 60000) { __p.stuck = { inflight: __p.inflight, msgs: __p.msgs, errors: __p.errors, stat: document.querySelector('#stat').textContent, warn: document.querySelector('#warn').textContent, power: document.querySelector('#powerNote').textContent }; r(); } else setTimeout(f, 50); }; f(); });`;

/** Inclusive ms per function (counted once per sample, however deep it recurs), from a CPU profile. */
function tops(profile, n = 14) {
  if (!profile) return [];
  const byId = new Map(profile.nodes.map(x => [x.id, x])), parent = new Map();
  for (const x of profile.nodes) for (const c of x.children ?? []) parent.set(c, x.id);
  const incl = new Map(), self = new Map();
  profile.samples.forEach((s, i) => {
    const dt = (profile.timeDeltas[i + 1] ?? 0) / 1000, seen = new Set();
    const f0 = byId.get(s).callFrame, k0 = `${f0.functionName || '(anon)'} ${f0.url.split('/').slice(-1)[0].replace(/\?.*/, '')}:${f0.lineNumber + 1}`;
    self.set(k0, (self.get(k0) ?? 0) + dt);
    for (let at = s; at !== undefined; at = parent.get(at)) {
      const f = byId.get(at).callFrame, k = `${f.functionName || '(anon)'} ${f.url.split('/').slice(-1)[0].replace(/\?.*/, '')}:${f.lineNumber + 1}`;
      if (['(root)', '(program)', '(idle)', '(garbage collector)'].includes(f.functionName) && at !== s) continue;
      if (!seen.has(k)) { seen.add(k); incl.set(k, (incl.get(k) ?? 0) + dt); }
    }
  });
  const fmt = m => [...m].filter(([k]) => !/^\((root|idle|program)\)/.test(k)).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${v.toFixed(0).padStart(6)} ms  ${k}`);
  return { inclusive: fmt(incl), self: fmt(self), ours: fmt(new Map([...incl].filter(([k]) => /\.ts:/.test(k))), 25) };
}

const results = {};
async function scenario(name, act) {
  await run(`__p.lt = []; __p.builds = []; __p.handler = []; __p.msgs = 0; __p.errors = 0; __p.frames = 0; __p.t0 = performance.now();`).catch(() => {});
  await call('Profiler.start');
  for (const s of workers) await call('Profiler.start', {}, s);
  const t = Date.now();
  await act();
  await run(quiet);
  const wall = Date.now() - t;
  const main = (await call('Profiler.stop')).result?.profile;
  const wprof = [];
  for (const s of workers) wprof.push((await call('Profiler.stop', {}, s)).result?.profile);
  const p = await run(`const s = __p.stuck; __p.stuck = undefined; return { lt: __p.lt, builds: __p.builds, frames: __p.frames, span: performance.now() - __p.t0, stuck: s }`);
  const lt = p.lt.map(([, d]) => d);
  const r = {
    wall, longTasks: { count: lt.length, totalMs: Math.round(lt.reduce((a, b) => a + b, 0)), maxMs: Math.round(Math.max(0, ...lt)) },
    fps: +(p.frames / (p.span / 1000)).toFixed(1),
    builds: p.builds.map(b => `worker ${b.ms.toFixed(0)} / wall ${b.wall.toFixed(0)} / onmessage ${b.main.toFixed(0)} ms, ${b.tris} tris`),
    main: tops(main), worker: tops(wprof.find(Boolean)),
  };
  results[name] = r;
  console.log(`\n=== ${name}: ${wall} ms wall, long tasks ${r.longTasks.count} (total ${r.longTasks.totalMs}, max ${r.longTasks.maxMs} ms), ${r.fps} fps, ${p.builds.length} builds`);
  if (p.stuck) console.log('  STUCK after 60 s:', JSON.stringify(p.stuck));
  for (const b of r.builds.slice(0, 6)) console.log('  build', b);
  if (r.builds.length > 6) console.log(`  ... ${r.builds.length - 6} more`);
  console.log('  main, inclusive:'); r.main.inclusive?.forEach(l => console.log('   ', l));
  console.log('  main, self:'); r.main.self?.slice(0, 8).forEach(l => console.log('   ', l));
  console.log('  worker, our code inclusive:'); r.worker.ours?.forEach(l => console.log('   ', l));
}

await scenario('first load (Corne)', async () => {
  await call('Page.navigate', { url });
  await new Promise(r => setTimeout(r, 500));
  await run(`await new Promise(r => { const f = () => document.querySelector('#stat')?.textContent?.includes('built') ? r() : setTimeout(f, 50); f(); });`);
});
await scenario('idle 1 s (frame-rate baseline)', () => run(`await new Promise(r => setTimeout(r, 1000)); document.querySelector('#view') && (await __mod('view.ts')).draw();`));
await scenario('drag a slider (2 s)', () => run(`
  const r = [...document.querySelectorAll('label.slide input[type=range]')].find(i => !i.disabled && i.closest('details')?.open) ?? [...document.querySelectorAll('label.slide input[type=range]')].find(i => !i.disabled);
  __p.slider = r.closest('label').firstChild.textContent;
  const lo = +r.min, hi = +r.max, t0 = performance.now();
  await new Promise(done => { const f = () => { const k = (performance.now() - t0) / 2000; if (k >= 1) return done(); r.value = String(lo + (hi - lo) * (0.5 + 0.4 * Math.sin(k * Math.PI * 2))); r.dispatchEvent(new Event('input')); requestAnimationFrame(f); }; f(); });
`));
console.log('  (slider:', await run('return __p.slider'), ')');
await scenario('add a power setup', () => run(`await (await __mod('kits.ts')).setup('Wired split (KB2040 + TRS jack)');`));
await scenario('add a shelf part (OLED FeatherWing)', () => run(`await (await __mod('parts.ts')).fromShelf('4650 OLED FeatherWing');`));
await scenario('switch preset (Glove80)', () => run(`const s = document.querySelector('#preset'); s.value = 'zmk/glove80'; s.dispatchEvent(new Event('change'));`));
await scenario('switch preset (back to Corne)', () => run(`const s = document.querySelector('#preset'); s.value = 'crkbd/rev1'; s.dispatchEvent(new Event('change'));`));

if (out) writeFileSync(out, JSON.stringify(results, null, 2));
process.exit();
