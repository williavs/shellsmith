// The parts shelf: search ~1000 parts by name and kind, see the one picked turn in 3D (read from its real STEP file), add it to the case.
// What was looked at is kept read (parts.ts reading), so adding it is instant.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { $ } from './state';
import { LIGHT_NAMES, TACT_NAMES, fromShelf, ledGeo, reading, stock, toGeo, type Item } from './parts';
import { themed } from './view';
import { label } from './geom';

// ponytail: a part's kind guessed from its name, first match wins (a TFT FeatherWing is a display, not a controller). Tag the index if it annoys
const KINDS: [string, RegExp][] = [
  ['Displays', /tft|oled|e-?ink|epaper|display|segment|lcd|8x8|matrix/i],
  ['Lights', /^(led|cob) |neopixel|dotstar|\bled\b|neoring|jewel/i],
  ['Sound', /speaker|buzzer|beeper|\bmic(rophone)?s?\b|audio|amp\b/i],   // a mic, not a micro USB / micro SD / micro switch
  ['Switches & knobs', /button|switch|encoder|rotary|potentiometer|joystick|thumbstick|toggle|tactile|slider|trackball|keypad|trellis/i],
  ['Power', /batter|mah\b|lipo|charger|converter|fuse|boost|buck|barreljack|power/i],
  ['Connectors', /connector|jack|usb|terminal|header|hdmi|micro ?sd|rj45|relay/i],
  ['Controllers', /raspberry pi|kb2040|pico|feather|itsybitsy|qt ?py|trinke|esp32|esp8266|rp2040|rp2350|nrf52|metro|teensy|huzzah|xiao|pro micro|arduino|rf.module|wroom|module/i],
  ['Motors', /motor|servo|stepper|uln2003|\bfan\b/i],
  ['Sensors', /sensor|hc-sr04|ultrasonic|\bdht|am2302|bme\d|bmp\d|accel|gyro|\bimu\b|humidity|thermo/i],
];
const TACT_FROM = 'KiCad 3D library (CC BY-SA 4.0): stands up through the top';
const kind = (name: string) => KINDS.find(([, re]) => re.test(name))?.[0] ?? 'Other';
const CHIPS = ['All', ...KINDS.map(([k]) => k), 'Other'];

const dlg = $<HTMLDialogElement>('#shelfDlg'), q = $<HTMLInputElement>('#shelfQ'), list = $('#shelfList'), chips = $('#shelfKinds'), more = $('#shelfMore');
const title = $('#shelfName'), meta = $('#shelfMeta'), state = $('#shelfState'), addBtn = $<HTMLButtonElement>('#shelfAdd'), view = $<HTMLCanvasElement>('#shelfView');
let items: (Item & { kind: string; low: string })[] = [], shown: typeof items = [], active = 0, chip = 'All';

// the preview: its own small scene, drawn only while the shelf is open
const renderer = new THREE.WebGLRenderer({ canvas: view, antialias: true, alpha: true });
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(30, 1, 0.1, 5000), controls = new OrbitControls(camera, view);
const sun = new THREE.DirectionalLight(0xffffff, 1.6);
sun.position.set(-1, -2, 3);                                                  // one light, top-left, as the page's own shadows
scene.add(new THREE.HemisphereLight(0xffffff, 0x8a93a3, 2.2), sun);
const still = matchMedia('(prefers-reduced-motion: reduce)');
Object.assign(controls, { enableDamping: true, enablePan: false, autoRotateSpeed: 1.6 });
let mesh: THREE.Mesh | undefined, frame = 0;
const size = () => { const { clientWidth: w, clientHeight: h } = view; if (w && view.width !== Math.round(w * devicePixelRatio)) { renderer.setPixelRatio(devicePixelRatio); renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); } };
function loop() {
  frame = requestAnimationFrame(loop);
  size();
  controls.autoRotate = !still.matches; controls.update(); renderer.render(scene, camera);
}
function show(geo?: THREE.BufferGeometry, glow = false) {
  if (mesh) { scene.remove(mesh); mesh.geometry.dispose(); }
  mesh = undefined;
  if (!geo) return;
  geo.computeBoundingSphere(); size();
  const r = geo.boundingSphere!.radius;
  mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial(glow ? { color: 0xffd9a0, emissive: 0xffb040, emissiveIntensity: 0.5 } : { vertexColors: !!geo.attributes.color, color: geo.attributes.color ? 0xffffff : 0x6f7a87, roughness: 0.55, metalness: 0.1 }));
  mesh.position.copy(geo.boundingSphere!.center).negate();
  scene.add(mesh);
  // far enough that the whole part fits whichever way it turns: its bounding sphere in the narrower of the two fields of view, a little room round it
  const half = THREE.MathUtils.degToRad(camera.fov / 2), fit = Math.min(half, Math.atan(Math.tan(half) * camera.aspect));
  camera.position.set(1.6, -2.4, 1.9).setLength(1.12 * r / Math.sin(fit)); camera.up.set(0, 0, 1); controls.target.set(0, 0, 0); camera.near = r / 50; camera.far = r * 50; camera.updateProjectionMatrix();
}

// a look at the active part, a beat after the highlight settles (arrowing down the list does not fetch every part on the way)
let wait = 0, asked = '';
function look() {
  const it = shown[active];
  addBtn.disabled = !it;
  title.textContent = it ? label(it.name) : '';
  meta.textContent = it ? [it.size && `${it.size} mm`, it.kind, it.from].filter(Boolean).join('\n') : '';
  clearTimeout(wait);
  if (!it || it.name === asked) return;
  asked = it.name; show(); state.textContent = '';
  state.textContent = 'Fetching the STEP file…';
  wait = window.setTimeout(async () => {
    const res = await reading(it.name).catch(() => undefined);
    if (asked !== it.name) return;                                           // the highlight moved on while this one read
    state.textContent = res ? '' : 'This file did not read. It can still be added, and the case will say so.';
    if (res) show(it.from === 'Light' ? ledGeo(res) : toGeo(res, it.from !== TACT_FROM), it.from === 'Light');   // a tactile switch as it will stand
  }, 220);
}

/** A size written any way reads one way: '5 mm' and '5mm', '6 × 6' and '6x6' */
export const norm = (s: string) => s.toLowerCase().replace(/(\d)\s*mm\b/g, '$1mm').replace(/(\d)\s*[x×]\s*(?=\d)/g, '$1x');

function render() {
  const words = norm(q.value).split(/\s+/).filter(Boolean);
  shown = items.filter(it => (chip === 'All' || it.kind === chip) && words.every(w => it.low.includes(w)));
  // a whole word first (sma: an SMA connector), then a word's start (small), then inside a word
  const rank = (low: string) => { const t = low.split(/[^a-z0-9.]+/); return words.reduce((s, w) => s + (t.includes(w) ? 0 : t.some(x => x.startsWith(w)) ? 1 : 2), 0); };
  // a tie goes to our own and KiCad's parts (the KiCad 'LED 5 mm' before SparkFun's LED_PTH_5mm_Blue)
  const home = (it: Item) => it.from === 'Light' || it.from === 'Yours' || it.from.startsWith('KiCad 3D library') ? 0 : 1;
  if (words.length) { const r = new Map(shown.map(it => [it, rank(it.low)])); shown.sort((a, b) => r.get(a)! - r.get(b)! || home(a) - home(b)); }
  const cap = 150;                                                           // ponytail: the first 150 drawn; typing narrows it. Virtualise if the shelf grows past a few thousand
  list.replaceChildren(...shown.slice(0, cap).map((it, i) => {
    const li = document.createElement('li');
    li.id = `shelf-${i}`; li.setAttribute('role', 'option');
    li.append(Object.assign(document.createElement('span'), { textContent: label(it.name), title: it.name }), Object.assign(document.createElement('small'), { textContent: it.size ? `${it.size} mm` : it.kind }));
    li.onpointermove = () => { if (active !== i) mark(i); };
    li.onclick = () => mark(i);
    li.ondblclick = add;
    return li;
  }));
  more.textContent = shown.length > cap ? `${shown.length - cap} more: type to narrow them down.` : shown.length ? '' : `Nothing called “${q.value}”${chip === 'All' ? '' : ` in ${chip}`}. Try a family (feather, oled, usb, encoder), All, or drop your own STEP file on the model.`;
  mark(0);
}
function mark(i: number) {
  active = Math.max(0, Math.min(i, Math.min(shown.length, 150) - 1));
  for (const li of list.children) li.setAttribute('aria-selected', String(li.id === `shelf-${active}`));
  const li = list.children[active];
  if (li) { q.setAttribute('aria-activedescendant', li.id); li.scrollIntoView({ block: 'nearest' }); } else q.removeAttribute('aria-activedescendant');
  look();
}
async function add() {
  const it = shown[active];
  if (!it) return;
  dlg.close();
  fromShelf(it.name).catch(e => { $('#stat').textContent = `${label(it.name)} did not load (${e?.message ?? e}).`; });
}

chips.replaceChildren(...CHIPS.map(k => {
  const b = Object.assign(document.createElement('button'), { textContent: k, type: 'button' });
  b.setAttribute('aria-pressed', String(k === chip));
  b.onclick = () => { chip = k; for (const c of chips.children) c.setAttribute('aria-pressed', String(c === b)); render(); q.focus(); };
  return b;
}));
q.oninput = render;
q.onkeydown = e => {
  const d = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8 }[e.key];
  if (d) { e.preventDefault(); mark(active + d); } else if (e.key === 'Enter') { e.preventDefault(); add(); }
};
addBtn.onclick = add;
$('#shelfOwn').onclick = () => { dlg.close(); $('#file').click(); };
dlg.onclose = () => { cancelAnimationFrame(frame); clearTimeout(wait); };
for (const b of dlg.querySelectorAll<HTMLButtonElement>('.cancel')) b.onclick = () => dlg.close();

$('#shelfOpen').onclick = async () => {
  dlg.showModal(); q.select();
  renderer.setClearColor(themed('--base'), 0);
  cancelAnimationFrame(frame); loop();
  if (!items.length) {
    state.textContent = 'Opening the shelf…';
    items = [...TACT_NAMES.map(name => ({ name, size: '', from: TACT_FROM })), ...LIGHT_NAMES.map(name => ({ name, size: '', from: 'Light' })), ...await stock()].map(it => ({ ...it, kind: it.from === 'Light' ? 'Lights' : kind(it.name), low: norm(it.name) }));
    q.placeholder = `Search ${items.length} parts`;
  }
  asked = ''; render();
};
