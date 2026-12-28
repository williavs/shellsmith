// Look at the page in headless Chrome on this machine: node tools/shot.mjs <url> <out.png> [js to run first] [width] [height]
// Waits until #stat says a build came back, runs the js (awaited), waits two frames, screenshots. Prints the js result and page errors.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [url, out, js = '', w = '1440', h = '900'] = process.argv.slice(2);
const profile = mkdtempSync(join(tmpdir(), 'shot-'));
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, `--window-size=${w},${h}`, '--use-angle=metal', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
// However this ends (done, error, Ctrl-C, a perl alarm), Chrome and its profile (about 40 MB) go with it
process.on('exit', () => { chrome.kill('SIGKILL'); rmSync(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); });
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGALRM']) process.on(s, () => process.exit(1));
const ws = await new Promise(r => chrome.stderr.on('data', d => { const m = /ws:\/\/\S+/.exec(String(d)); if (m) r(m[0]); }));
const page = (await (await fetch(ws.replace('ws://', 'http://').replace(/\/devtools.*/, '/json/list'))).json()).find(t => t.type === 'page');
const sock = new WebSocket(page.webSocketDebuggerUrl);
await new Promise(r => sock.onopen = r);
let id = 0;
const waiting = new Map();
sock.onmessage = e => {
  const m = JSON.parse(e.data);
  if (m.id) waiting.get(m.id)?.(m);
  if (m.method === 'Runtime.exceptionThrown') console.log('PAGE ERROR', m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') console.log('CONSOLE ERROR', m.params.args.map(a => a.value ?? a.description).join(' '));
};
const call = (method, params = {}) => new Promise(r => { waiting.set(++id, r); sock.send(JSON.stringify({ id, method, params })); });
const run = async expr => { const m = await call("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true }); return m.result ?? { exceptionDetails: { text: JSON.stringify(m.error) } }; };
await call('Runtime.enable');
await call('Emulation.setDeviceMetricsOverride', { width: +w, height: +h, deviceScaleFactor: 1, mobile: !!process.env.TOUCH });
if (process.env.TOUCH) await call('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });   // TOUCH=1: a phone, so (pointer: coarse) matches
if (process.env.BLOCK) { await call('Network.enable'); await call('Network.setBlockedURLs', { urls: process.env.BLOCK.split(',') }); }   // BLOCK=*.wasm: a fetch that fails, as offline
await call('Page.navigate', { url });
const built = `new Promise((r, x) => { const t = Date.now(), f = () => document.querySelector('#stat')?.textContent ? r(1) : Date.now() - t > 60000 ? x('no build in 60 s') : setTimeout(f, 200); f(); })`;
const wait = await run(built);
if (wait.exceptionDetails) console.log('WAIT', wait.exceptionDetails.exception?.value ?? wait.exceptionDetails.text);
if (js) { const r = await run(`(async () => { ${js} })()`); console.log('JS', JSON.stringify(r.result?.value ?? r.exceptionDetails?.exception?.description)); }
await run('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');
writeFileSync(out, Buffer.from((await call('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'));
console.log('wrote', out);
process.exit();
