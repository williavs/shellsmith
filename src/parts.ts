// Parts: any STEP file (yours, or one off the shelf) and lights, placed in the plate frame so they ride with the plate when it tents.
// The STEP reader (7 MB) loads on the first part.
import * as THREE from 'three';
import { label, type Bit } from './geom';
import { endDrag, flushSettle, forget, onBuilt, rebuild, startDrag } from './build';
import { $, S, UNDO_AUTO_KEY, first, isBitOff, parts, saved, waiting, type Placed, type Spot } from './state';
import { bitsOf, covers, glassOf, headersOf, holesOf, lowFaces, remeasureBits, run, wants, withoutSolids, type Solid } from './kind';
import { OUT, arrange, inKeys, spot, underKeys } from './spot';
import { faceUp } from './openings';
import { camera, canvas, draw, gizmo, glass, paint, plate } from './view';
import { measuring, pick } from './measure';
import { dropdown } from './ui';
import { unzip } from './unzip';

const stat = $('#stat'), warn = $('#warn'), list = $('#parts');
const partPaint = paint(0xffffff, { vertexColors: true });
// a part let go in the keys goes back where it was picked up from: there it would break the plate
const before = (m: THREE.Mesh) => [m.position.clone(), m.quaternion.clone()] as const;
// a button is pressed from above: it stays upright (turned about z only), and nothing stands over its plunger (kind.ts covers)
const upright = (q: Placed) => q.stem === undefined || (q.mesh.updateMatrix(), q.mesh.matrix.elements[10] > 0.999);
const why = (q: Placed) => inKeys(q.mesh, q.side) ? 'cannot go into the keys: it would break the plate. Put it beside or under them'
  : !upright(q) ? 'is pressed from above, so it stays upright: turn it about its own axis only'
  : parts.some(b => covers(q, b) || covers(b, q)) ? 'would cover a button\'s plunger, or be covered over its own: keep the space over a button clear'
  : '';
const refuse = (q: Placed, [p, r]: ReturnType<typeof before>) => {
  const no = why(q);
  if (!no) return false;
  q.mesh.position.copy(p); q.mesh.quaternion.copy(r); draw();
  stat.textContent = `${label(q.name)} ${no}.`;
  return true;
};
let lifted: ReturnType<typeof before> | undefined, wasAuto: boolean | undefined;
gizmo.addEventListener('dragging-changed', e => {
  const q = S.picked;
  if (e.value) { lifted = q && before(q.mesh); wasAuto = q?.auto; if (q) q.auto = false; startDrag(q?.id); return; }
  endDrag();
  // refused, or never moved: the part is where it was, still placed by us if it was, and the settle the grab stopped runs again
  if (q && lifted && (refuse(q, lifted) || q.mesh.position.equals(lifted[0]) && q.mesh.quaternion.equals(lifted[1]))) { q.auto = wasAuto; flushSettle(); } else rebuild();
});
// an enclosure hangs a display (any part opening upward) against its ceiling: the part on screen goes where the case put it
onBuilt.push(r => { for (const [id, z] of r.lifts ?? []) { const q = parts.find(q => q.id === id); if (q) q.mesh.position.z = z; } draw(); });
// a part that shows through the top (a light, a display, a grill) is never under a keycap: when the layout puts keys over one (a new board, a
// moved thumb cluster) it finds a new place. Once per build: one that finds nowhere better stays, and the case warns about it
onBuilt.push(() => {
  if (S.p.mode === 'box') return;
  // nor is any part in the keys (a link, or keys moved onto it): one there would break the plate. The one in hand is the person's to move
  const wrong = (q: Placed) => (faceUp(q.port) || q.stem !== undefined) && underKeys(q.mesh, q.side) || inKeys(q.mesh, q.side);
  const moved = parts.filter(q => q !== S.picked && wrong(q) && (spot(q.mesh, { top: q.top, port: q.port, stem: q.stem, side: q.side, mount: q.mount }), !wrong(q)));
  if (moved.length) rebuild();
});
let ids = 0;
// STEP files are read off the page (occt.ts, which loads the reader on the first part). Shelf parts are fetched and read once, by name:
// a reseat or a preset switch puts the same ones back. A file dropped in is read each time, never kept
type Read = { pos: Float32Array; idx: Uint32Array; color: Float32Array; solids?: Solid[] } | undefined;
let occt: Worker | undefined, asks = 0;
const answers = new Map<number, (r: Read) => void>(), shelved = new Map<string, Promise<Read>>();
const read = async (file: File, only?: string) => {
  const bytes = await file.arrayBuffer();
  occt ??= Object.assign(new Worker(new URL('./occt.ts', import.meta.url), { type: 'module' }), {
    onmessage: (e: MessageEvent) => { answers.get(e.data.id)?.(e.data.pos && e.data); answers.delete(e.data.id); },
    onerror: () => { answers.forEach(r => r(undefined)); answers.clear(); occt?.terminate(); occt = undefined; },   // it died (out of memory): what it held reads as failed
  });
  return new Promise<Read>(r => { answers.set(++asks, r); occt!.postMessage({ id: asks, bytes, only }, [bytes]); });
};

/** A read part as it is placed: centred, lying flat (thinnest way up). A copy each time: centring and turning change it */
export function toGeo(res: NonNullable<Read>, lie = true) {
  const geo = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(res.pos.slice(), 3))
    .setAttribute('color', new THREE.BufferAttribute(res.color, 3)).setIndex(new THREE.BufferAttribute(res.idx, 1));
  if (res.solids) geo.userData.solids = res.solids;
  geo.center().computeBoundingBox();
  const size = geo.boundingBox!.getSize(new THREE.Vector3());
  if (!lie) return geo;
  if (size.x < size.y && size.x < size.z) geo.rotateY(Math.PI / 2); else if (size.y < size.z) geo.rotateX(Math.PI / 2);
  return geo.computeBoundingBox(), geo;
}
async function addStep(name: string, reading: Promise<Read>, opt: Spot = {}) {
  stat.textContent = `Reading ${label(name.replace(/\.(step|stp)$/i, ''))}…`;
  const res = await reading;
  if (!res) { warn.textContent = `${name} did not read as a STEP file.`; return; }
  const geo = toGeo(res);
  await first;
  const short = name.replace(/\.(step|stp)$/i, '');
  place(short, new THREE.Mesh(geo, partPaint), { ...wants(short, geo), ...opt });   // what its kind wants, unless it came with an opening or a place of its own
}

// parts that fix through a panel with a nut: [thread diameter, thread length from tip to shoulder], measured off the catalog STEP
// (3692: 6.3 thread, 4 long, on an 8 mm body; Adafruit_CAD_Parts, sliced 2026-12-01)
const MOUNTS: Record<string, number[]> = { '3692 TRS Jack': [6.3, 4] };
const WALLS: Record<number, string> = { [-2]: 'end A', [-3]: 'end B', [-7]: 'side A', [-8]: 'side B' };
const BITS: Record<Bit['kind'], [string, string]> = { socket: ['Socket', 'Sockets'], button: ['Button', 'Buttons'], switch: ['Switch', 'Switches'], light: ['Light', 'Lights'], mic: ['Mic', 'Mics'], sensor: ['Sensor', 'Sensors'], sound: ['Sound', 'Sounds'], card: ['Card', 'Cards'], window: ['Window', 'Windows'], shaft: ['Shaft', 'Shafts'] };

const headerUI = new WeakMap<Placed, { hdr: number[]; sync: () => void }>();

// a jack or lone connector is its own socket, out through its wall: a socket or button its file gives is its own shell, lugs, lip or LED lenses
function measure(geo: THREE.BufferGeometry, solids: Solid[] | undefined, port: number, loose: boolean, stem: number | undefined, jack = false, bare = false, prev?: Bit[], keepBits = false) {
  const under = underside(geo), res = { port, loose, stem, bare, keepBits, bits: prev, portBits: undefined as Bit[] | undefined, glass: undefined as Float32Array | undefined };
  remeasureBits(geo, solids, res, jack);
  return { points: geo.attributes.position.array as Float32Array, glass: res.glass, holes: holesOf(geo), bits: res.bits, portBits: res.portBits, under, low: stem !== undefined && under !== undefined ? lowFaces(geo.attributes.position.array, geo.index?.array, under) : undefined };
}
/** Rebuild a placed part's geometry with or without its pin-header solids, keeping its position and frame intact. */
function remeasure(q: Placed, geo: THREE.BufferGeometry, solids: Solid[] | undefined) {
  Object.assign(q, measure(geo, solids, q.port, q.loose, q.stem, !!q.mount || !!q.own || q.src === PCB_JACK, q.bare, q.bits, q.keepBits));
}
export function setHeaders(q: Placed, on: boolean) {
  const entry = headerUI.get(q);
  if (!entry || !q.solids || q.headers === on) return;
  q.headers = on;
  const { geo, solids } = on ? { geo: q.full, solids: q.solids } : withoutSolids(q.full, q.solids, entry.hdr);
  const prev = q.mesh.geometry, low = () => (q.mesh.updateMatrixWorld(), new THREE.Box3().setFromObject(q.mesh).min.z), was = low();
  q.mesh.geometry = geo;
  if (prev !== q.full) prev.dispose();
  geo.computeBoundingBox();
  q.mesh.position.z += was - low();                                              // its lowest point stays put: with headers it stands on its pins, without them it sits down where they were
  remeasure(q, geo, solids);
  forget(q.id);                                                                  // its new points go to the worker, which then remakes its hull
  entry.sync();
  rebuild();
  draw();
}

function place(name: string, mesh: THREE.Mesh, { port = 0, loose = false, side = 0, top, src, at, to, stem, behind, headers = false, off = 0, bare = false, snug = false, own = false, keepBits = false, auto, seated }: Spot = {}) {
  const full = mesh.geometry, solids = full.userData.solids as Solid[] | undefined;
  full.computeBoundingBox();
  const hdr = !loose && stem === undefined && solids?.length ? headersOf(full, solids) : [];
  // boards come in bare by default: strip optional headers before spotting so the bare board seats on the floor
  const active = hdr.length ? withoutSolids(full, solids!, hdr) : { geo: full, solids };
  const geo = active.geo;
  mesh.geometry = geo;
  geo.computeBoundingBox();
  mesh.rotation.order = 'ZYX';                                       // rotation.z is its turn seen from above, flipped over or not (spot.ts arrange, kits.ts stacks)
  if (at) { mesh.position.fromArray(at); mesh.quaternion.fromArray(at, 3).normalize(); } else spot(mesh, { top, port, to, stem, behind, side, mount: src ? MOUNTS[src] : undefined });
  plate.add(mesh);
  const li = document.createElement('li'), x = Object.assign(document.createElement('button'), { textContent: '×', title: 'Remove' }), hole = document.createElement('select'), where = document.createElement('select');
  const q: Placed = { id: ++ids, name, mesh, full, solids, headers: false, ...measure(geo, active.solids, port, loose, stem, !!src && (src in MOUNTS || src === PCB_JACK) || own, bare, undefined, keepBits), li, port, loose, side, src, mount: src ? MOUNTS[src] : undefined, stem, top, bare, snug, own, keepBits, auto: auto ?? (!at && !(to && to[3] !== undefined)), seated: seated ?? (!!to && to[3] === undefined),
    drop: () => { select(); plate.remove(mesh); if (mesh.geometry !== full) mesh.geometry.dispose(); full.dispose(); forget(q.id); parts.splice(parts.indexOf(q), 1); li.remove(); rebuild(); } };
  parts.push(q);
  // a light's own opening (its slot or hole), a grill over it, or none: under clear switches it shines up through them from under the keys
  const choices = loose ? [['Light: open', port], ['Grill: slots', -4], ['Grill: holes', -5], ['Grill: honeycomb', -6], ['No opening (shines up through clear switches)', 0]] as const : [['No opening', 0], ['Hole, 2 mm', 2], ['Window over the screen', -1], ['Window + clear pane', -9], ['Window, bevelled', -10], ['Grill: slots', -4], ['Grill: holes', -5], ['Grill: honeycomb', -6], ['Wall, end A', -2], ['Wall, end B', -3], ['Wall, side A', -7], ['Wall, side B', -8]] as const;
  for (const [text, v] of choices) hole.add(new Option(stem !== undefined && v === 0 ? 'Up through the top' : text, String(v)));   // a knob or button's own way out is its stem
  hole.value = String(port);
  hole.title = 'An opening out through the case. Hole / window / grill: straight out of the top face of the part, for a mic, display, speaker or fan (flip the part and it opens through the bottom plate). Open end / side: out through the wall past that end or side of the part, with room for a plug: its USB, a jack, a switch lever';
  for (const [text, v] of [['Both halves', 0], ['Right only', 1], ['Left only', 2]] as const) where.add(new Option(text, String(v)));
  where.value = String(side);
  where.className = 'side';
  where.title = 'Which half gets it: both, or only one (a left-only part is placed here, on the right hand, and shows up mirrored)';
  where.onclick = e => e.stopPropagation();
  where.onchange = () => { q.side = +where.value; rebuild(); draw(); };
  hole.onclick = e => e.stopPropagation();
  const extra = Object.assign(document.createElement('div'), { className: 'bits', onclick: (e: Event) => e.stopPropagation() });
  Object.assign(extra.style, { gridColumn: '1 / 4', display: 'flex', flexWrap: 'wrap', gap: '4px 10px', alignItems: 'center', fontSize: '0.85em' });
  const showBits = () => {
    // a keyboard is cut for a part's own opening only, so the others are offered in an enclosure alone (the mode changes only with no part in, main.ts)
    const live = S.p.mode === 'box' ? (q.bits ?? []).filter(b => !(b.wall && b.wall === q.port)) : [];
    extra.replaceChildren();
    extra.hidden = !live.length;
    if (!live.length) return;
    extra.append('Also opens:');
    const groups = new Map<string, Bit[]>();
    for (const b of live) { const k = `${b.kind}:${b.what ?? ''}:${b.wall ?? ''}`; groups.set(k, [...groups.get(k) ?? [], b]); }
    for (const group of groups.values()) {
      const b = group[0], [one, many] = BITS[b.kind], edge = b.wall ? `, ${WALLS[b.wall]}` : '';
      const text = group.length > 1 ? `${b.what ?? many}${edge} (${group.length})` : `${b.what ?? one}${edge}`;
      const cb = Object.assign(document.createElement('input'), { type: 'checkbox', checked: group.some(g => g.on !== false) });
      cb.onchange = () => { for (const g of group) g.on = cb.checked; rebuild(); };
      const lab = document.createElement('label');
      Object.assign(lab.style, { display: 'inline-flex', gap: '4px', alignItems: 'center' });
      lab.append(cb, text); extra.append(lab);
    }
  };
  // a new kind of opening is a new place: out through a wall it turns to face one, up through the top it comes out from under the keys
  // (a light with no opening hides under the keys, under its clear switch)
  hole.onchange = () => { const was = q.port; q.port = +hole.value; remeasure(q, q.mesh.geometry, q.mesh.geometry.userData.solids as Solid[] | undefined); showBits(); if (OUT.includes(q.port) || OUT.includes(was) || !was !== !q.port) { spot(mesh, { top: q.port ? top : undefined, port: q.port, stem, side: q.side, mount: q.mount }); q.auto = true; q.seated = false; } rebuild(); draw(); };
  // the name gets a line to itself (minus the shelf's product number), the controls the line under it
  const sizeOf = (g: THREE.BufferGeometry) => g.boundingBox!.getSize(new THREE.Vector3()).toArray().map(v => v.toFixed(0)).join(' × ');
  const nameEl = Object.assign(document.createElement('span'), { textContent: label(name), title: `${name}, ${sizeOf(geo)} mm` });
  // turn and flip right on its row: a part is turned where it is listed, not by first picking it and finding the buttons below
  const tool = (text: string, label: string, key: string) => Object.assign(document.createElement('button'), { textContent: text, title: label, ariaLabel: `${label}: ${name}`, onclick: (e: Event) => { e.stopPropagation(); select(q); nudge(key); } });
  const tools = document.createElement('div');
  tools.className = 'tools';
  tools.append(tool('↻', 'Turn a quarter (R)', 'r'), tool('⇅', 'Flip over (F)', 'f'), x);
  li.append(nameEl, tools, hole, where, extra);
  if (hdr.length) {
    const hdrCb = Object.assign(document.createElement('input'), { type: 'checkbox', checked: q.headers });
    hdrCb.onchange = () => setHeaders(q, hdrCb.checked);
    const lab = Object.assign(document.createElement('label'), { onclick: (e: Event) => e.stopPropagation(), title: 'Include the pin headers in the model and the case' });
    Object.assign(lab.style, { gridColumn: '1 / 4', display: 'inline-flex', gap: '4px', alignItems: 'center', fontSize: '0.85em', justifySelf: 'start' });
    lab.append(hdrCb, 'Headers');
    li.append(lab);
    headerUI.set(q, { hdr, sync: () => { hdrCb.checked = q.headers; showBits(); nameEl.title = `${name}, ${sizeOf(q.mesh.geometry)} mm`; } });
  }
  dropdown(hole); dropdown(where);
  if (headers) setHeaders(q, true);                                  // a link's choices: headers back on, then the openings it turned off
  q.bits?.forEach((b, i) => { if (isBitOff(off, b.idx ?? i)) b.on = false; });
  showBits();
  li.onclick = () => select(q);
  x.onclick = e => { e.stopPropagation(); q.drop(); };
  list.append(li);
  if (!at) select(q);
  rebuild();
}

// round LEDs: KiCad's own models (LED_THT, CC BY-SA 4.0), fetched like its tactile switches, each [its file, the hole it shines through].
// The file stands it on its legs, 3 mm off the PCB: its flange's underside at z 3.0, the 3.0 / 4.9 lens over a 3.8 / 5.8 flange. The legs are
// pressed up to the flange, a flat skin under it, as the jack's pegs are (pcbJack): a hull down its legs would read as a part 5.5 mm deeper.
// The hole is the lens's and a little (3.2, 5.2): the flange stops against the case from inside. The lens's axis is the part's centre, the hole's
const LIGHTS: Record<string, [string, number]> = { 'LED 3 mm': ['LED_D3.0mm', 3.2], 'LED 5 mm': ['LED_D5.0mm', 5.2] };
const glow = paint(0xffd9a0, { emissive: 0xffb040, emissiveIntensity: 0.6 });
export const LIGHT_NAMES = Object.keys(LIGHTS);
/** A stand-in box this app once drew in place of a board: an old link's box comes back as the real part (the Pis' are on your own shelf only, from GrabCAD) */
const RENAMED: Record<string, string> = {
  'Raspberry Pi 4 Model B (stand-in box)': 'Raspberry Pi 4 Model B', 'Raspberry Pi Compute Module 5 (stand-in box)': 'Raspberry Pi Compute Module 5',
  'DHT22 / AM2302 temperature and humidity sensor (stand-in box)': 'DHT22 / AM2302 temperature and humidity sensor', 'BlackBerry Q10 keyboard (stand-in box)': 'BlackBerry Q10 keyboard',
  ...Object.fromEntries(['Raspberry Pi Zero 2 W', 'Raspberry Pi 3 Model B+', 'Raspberry Pi 3 Model A+', 'Raspberry Pi Compute Module 4'].map(n => [`${n} (stand-in box)`, n])),
};
/** Its real underside at its middle, in its own frame: a ray up from below. Its hull's is lower wherever legs or pins hang under it (a tactile
 *  switch's hull runs between its four leg tips), and a post up to that would end on a pin, not under the body (mount.ts) */
const upRay = new THREE.Ray(), triA = new THREE.Vector3(), triB = new THREE.Vector3(), triC = new THREE.Vector3(), triHit = new THREE.Vector3();
function underside(geo: THREE.BufferGeometry) {
  const b = geo.boundingBox!, cx = (b.min.x + b.max.x) / 2, cy = (b.min.y + b.max.y) / 2;
  const pa = geo.attributes.position.array, idx = geo.index, ia = idx?.array, n = idx ? idx.count : geo.attributes.position.count;
  upRay.origin.set(cx, cy, b.min.z - 1); upRay.direction.set(0, 0, 1);
  let best = Infinity;
  for (let t = 0; t < n; t += 3) {
    const a = 3 * (ia ? ia[t] : t), c = 3 * (ia ? ia[t + 1] : t + 1), d = 3 * (ia ? ia[t + 2] : t + 2);
    const ax = pa[a], bx = pa[c], dx = pa[d];
    if (ax < cx && bx < cx && dx < cx || ax > cx && bx > cx && dx > cx) continue;
    const ay = pa[a + 1], by = pa[c + 1], dy = pa[d + 1];
    if (ay < cy && by < cy && dy < cy || ay > cy && by > cy && dy > cy) continue;
    triA.set(ax, ay, pa[a + 2]); triB.set(bx, by, pa[c + 2]); triC.set(dx, dy, pa[d + 2]);
    if (upRay.intersectTriangle(triA, triB, triC, false, triHit) && triHit.z < best) best = triHit.z;
  }
  return Number.isFinite(best) ? best : undefined;
}
/** An LED as read, standing lens up: its legs pressed flat to its flange's underside, its lens's axis at x, y 0 */
export function ledGeo(res: NonNullable<Read>) {
  const geo = toGeo(res, false), v = geo.attributes.position as THREE.BufferAttribute;
  let floor = Infinity, tip = 0;
  for (let i = 0; i < v.count; i++) { if (Math.abs(v.getY(i)) > 1) floor = Math.min(floor, v.getZ(i)); if (v.getZ(i) > v.getZ(tip)) tip = i; }   // legs are 0.4 across: |y| > 1 is the flange
  for (let i = 0; i < v.count; i++) if (v.getZ(i) < floor) v.setZ(i, floor);
  geo.translate(-v.getX(tip), -v.getY(tip), 0).computeBoundingBox();
  return geo;
}
export const light = async (name: string, opt: Spot = {}) => {
  await stock();
  stat.textContent = `Fetching ${label(name)}…`;
  const res = await reading(name);
  if (!res) { warn.textContent = `${name} did not read as a STEP file.`; return; }
  await first;
  place(name, new THREE.Mesh(ledGeo(res), glow), { port: LIGHTS[name][1], loose: true, top: -1, src: name, ...opt });   // a link's opening (port, off) over the default
};
// tactile switches: KiCad's own models (Button_Switch_THT, CC BY-SA 4.0), fetched like the rest of its shelf. Each is drawn standing,
// its legs 3.5 under the PCB at z 0, so it is placed as drawn, not laid flat. Its stem (the top of its body, where the plunger starts) is
// measured off it: the narrow run down from its top (kind.ts run, as stand() reads a knob). Its underside is measured as any part's (place)
const TACTS: Record<string, string> = {
  ...Object.fromEntries(['4.3', '5', '7.3', '8', '9.5', '13'].map(h => [`Tactile switch 6 × 6 mm, ${h} mm tall`, `SW_PUSH_6mm_H${h}mm`])),
  'Tactile switch 12 × 12 mm, 8.5 mm tall': 'SW_PUSH-12mm_Wuerth-430476085716',
  'Tactile switch 6 × 3.5 mm, 4.3 mm tall': 'SW_PUSH_1P1T_6x3.5mm_H4.3_APEM_MJTP1243',
  'Tactile switch 6 × 3.5 mm, 5 mm tall': 'SW_PUSH_1P1T_6x3.5mm_H5.0_APEM_MJTP1250',
};
export const TACT_NAMES = Object.keys(TACTS);
// a link from before, naming a size no model is drawn at: the nearest real one of its footprint (the case still says if it is too short to push)
const near = (h: number) => [4.3, 5, 7.3, 8, 9.5, 13].reduce((a, b) => Math.abs(b - h) < Math.abs(a - h) ? b : a);
const WAS: Record<string, string> = {
  ...Object.fromEntries([6, 7, 9, 10, 11, 12].map(h => [`Tactile switch 6 × 6 mm, ${h} mm tall`, `Tactile switch 6 × 6 mm, ${near(h)} mm tall`])),
  'Tactile switch 12 × 12 mm, 7.3 mm tall': 'Tactile switch 12 × 12 mm, 8.5 mm tall',
  'Tactile switch 3 × 6 mm, 4.3 mm tall': 'Tactile switch 6 × 3.5 mm, 4.3 mm tall', 'Tactile switch 3 × 6 mm, 5 mm tall': 'Tactile switch 6 × 3.5 mm, 5 mm tall',
};
/** A tactile switch, standing up through the top: its plunger is its stem, from the top of its body */
export const button = async (name: string, opt: Spot = {}) => {
  await stock();
  stat.textContent = `Fetching ${label(name)}…`;
  const res = await reading(name);
  if (!res) { warn.textContent = `${name} did not read as a STEP file.`; return; }
  const geo = toGeo(res, false);
  await first;
  place(name, new THREE.Mesh(geo, partPaint), { stem: geo.boundingBox!.max.z - run(geo, 2, 1, ([u, w]) => u * w < 1 / 3), src: name, ...opt });
};
// the TRRS jack a board's own PCB carries: the Corne's MJ-4PP-9, ebastler's marbastlib model (CERN-OHL-P 2.0, on the shelf). ponytail: every
// board gets it; the PJ-320A others use is about the same size, not measured. Its 4 pins come off (they would go through the PCB) and it is
// centred on them, as hardware.py measures a seat: their pads' middle. The file has its mouth at -x; turned, the mouth opens through end A (+y).
// Its two locating pegs (in holes in the board, 0.8 wide) are pressed flat to its underside: a hull through the PCB reads as a part in it
export const PCB_JACK = 'TRRS jack on the PCB', JACK_FILE = 'CON_MJ-4PP-9';
export async function pcbJack(opt: Spot = {}) {
  await first; await stock();
  const res = await reading(JACK_FILE);
  if (!res) { warn.textContent = `${JACK_FILE} did not read as a STEP file.`; return; }
  const full = toGeo(res, false), solids = full.userData.solids as Solid[], p = full.attributes.position as THREE.BufferAttribute;
  const box = (s: Solid) => new THREE.Box3().setFromBufferAttribute(new THREE.BufferAttribute((p.array as Float32Array).slice(s.start * 3, (s.start + s.count) * 3), 3));
  const pins = solids.flatMap((s, i) => { const b = box(s), d = b.getSize(new THREE.Vector3()); return d.z > 3 && d.x < 1 && d.y < 1 ? [i] : []; });
  if (pins.length !== 4) throw new Error(`${JACK_FILE}: found ${pins.length} pins, not 4`);
  const at = pins.reduce((b, i) => b.union(box(solids[i])), new THREE.Box3()).getCenter(new THREE.Vector3());
  const geo = withoutSolids(full, solids, pins).geo.translate(-at.x, -at.y, 0), v = geo.attributes.position as THREE.BufferAttribute;
  let floor = Infinity;
  for (let i = 0; i < v.count; i++) if (Math.abs(v.getY(i)) > 1) floor = Math.min(floor, v.getZ(i));      // the body's underside, beside the pegs
  for (let i = 0; i < v.count; i++) if (v.getZ(i) < floor) v.setZ(i, floor);
  geo.rotateZ(-Math.PI / 2).computeBoundingBox();
  place(PCB_JACK, new THREE.Mesh(geo, partPaint), { port: -2, ...opt, src: PCB_JACK });
}
/** Hold a part (the case turns to glass, the handle shows), or let go with none. */
const held = ['#mode', '#quarter', '#flip'].map(id => $<HTMLButtonElement>(id));
export function select(q?: Placed) {
  if (gizmo.dragging) { gizmo.reset(); gizmo.pointerUp(null); }   // let go of mid-drag (Escape, Delete): the drag is off, the part goes back
  S.picked = q;
  list.querySelectorAll('.on').forEach(e => e.classList.remove('on'));
  q?.li.classList.add('on');
  q ? gizmo.attach(q.mesh) : gizmo.detach();
  for (const b of held) b.disabled = !q;                                        // they act on the held part: none held, nothing to do
  glass(); draw();
}
$('#arrange').onclick = () => { select(); arrange(); S.reframe = true; rebuild(); draw(); };
const mode = $('#mode'), file = $<HTMLInputElement>('#file'), main = $('main');
mode.onclick = () => { gizmo.setMode(gizmo.mode === 'translate' ? 'rotate' : 'translate'); mode.textContent = gizmo.mode === 'translate' ? 'Handle: move' : 'Handle: turn'; draw(); };
file.onchange = () => { [...file.files!].forEach(f => addStep(f.name, read(f))); file.value = ''; };
main.ondragover = e => { e.preventDefault(); main.classList.add('drop'); };
main.ondragleave = () => main.classList.remove('drop');
main.ondrop = e => { e.preventDefault(); main.classList.remove('drop'); [...e.dataTransfer!.files].filter(f => /\.(step|stp)$/i.test(f.name)).forEach(f => addStep(f.name, read(f))); };

// the held part by hand: arrows nudge it 1 mm the way they point ON SCREEN (shift: 5), page up / down lift it, R turns it a quarter, F flips it over
const QUARTER = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2);
/** Slide along the plate, by the plate axis nearest to that screen direction (x: right, y: up). */
function slide(m: THREE.Mesh, x: number, y: number, by: number) {
  const want = new THREE.Vector3(x, y, 0).transformDirection(camera.matrixWorld).transformDirection(plate.matrixWorld.clone().invert());
  const axis = Math.abs(want.x) > Math.abs(want.y) ? 'x' : 'y';
  m.position[axis] += Math.sign(want[axis]) * by;
}
const moves: Record<string, (m: THREE.Mesh, by: number) => void> = {
  ArrowLeft: (m, by) => slide(m, -1, 0, by), ArrowRight: (m, by) => slide(m, 1, 0, by), ArrowUp: (m, by) => slide(m, 0, 1, by), ArrowDown: (m, by) => slide(m, 0, -1, by),
  PageUp: (m, by) => { m.position.z += by; }, PageDown: (m, by) => { m.position.z -= by; },
  r: m => { m.quaternion.premultiply(QUARTER); }, f: m => { m.rotateX(Math.PI); },
};
const nudge = (key: string, by = 1) => {
  if (!S.picked || !moves[key]) return false;
  const was = before(S.picked.mesh);
  moves[key](S.picked.mesh, by);
  if (!refuse(S.picked, was)) { S.picked.auto = false; rebuild(); draw(); }
  return true;
};
$('#quarter').onclick = () => nudge('r');
$('#flip').onclick = () => nudge('f');
addEventListener('keydown', e => {
  if (e.key === 'Escape') return select();
  if (!S.picked || e.target instanceof Element && e.target.closest('input, textarea, select') || e.metaKey || e.ctrlKey) return;
  if (e.key === 'Delete' || e.key === 'Backspace') S.picked.drop(); else if (!nudge(e.key.length === 1 ? e.key.toLowerCase() : e.key, e.shiftKey ? 5 : 1)) return;
  e.preventDefault();
});

// the parts shelf, read straight from where each library lives when a part is picked: Adafruit's whole CAD repo (MIT, GitHub), KiCad's 3D
// library for sockets, power, controls, displays and modules (CC BY-SA 4.0, designs exempt; GitLab's API, which allows a page to fetch it),
// plus anything in public/local (yours, not shipped). Each index is written by tools/shelf.py
const title = (path: string) => path.split('/').pop()!.replace(/\.(step|stp)$/i, '');
/** [index, where a path is fetched from, its name on the shelf]. KiCad names many parts by part number alone, so its family leads ("Display: AG12864E"): that is also what kind.ts reads */
const SOURCES: [string, (path: string) => string, (path: string) => string][] = [
  ['local/index.json', p => 'local/' + encodeURI(p), title],
  ['adafruit.json', p => 'https://raw.githubusercontent.com/adafruit/Adafruit_CAD_Parts/main/' + encodeURI(p), title],
  ['kicad.json', p => `https://gitlab.com/api/v4/projects/kicad%2Flibraries%2Fkicad-packages3D/repository/files/${encodeURIComponent(p)}/raw?ref=master`, p => `${p.split('/')[0].replace('.3dshapes', '').replace(/_/g, ' ')}: ${title(p)}`],
];
export type Item = { name: string; size: string; from: string };
// whole devices people build into a case, fetched from their makers' own repos like the rest (never kept here). Sizes measured off the files
const R = 'https://raw.githubusercontent.com/', M = 'https://media.githubusercontent.com/media/';
const DEVICES: [string, string, string, string][] = [
  ['ESP32 Marauder OG', R + 'justcallmekoko/ESP32Marauder/master/mechanical/OG-Marauder/3D_ESP32%20Marauder%203.8%20OG%20PCB_2023-01-06.step', '48.2 × 108.1 × 5.2', 'justcallmekoko/ESP32Marauder (MIT)'],
  ['PiSugar Whisplay HAT', R + 'PiSugar/suit-cases/HEAD/shared/whisplay-joy.step', '65 × 31.4 × 7.9', 'PiSugar/suit-cases (GPL-3.0)'],
  ['PiSugar 3 battery board', R + 'PiSugar/PiSugar/HEAD/model3/step/pisugar3Board.STEP', '65 × 30.4 × 6', 'PiSugar/PiSugar (GPL-3.0)'],
  // too long for the shelf's index (tools/shelf.py FITS): a panel is the front of its own case
  ['5036 RGB Matrix 64x32, 2.5 mm pitch', R + 'adafruit/Adafruit_CAD_Parts/main/5036%20RGB%20Matrix%202.5mm/5036%20RGB%20Matrix.step', '160 × 80 × 17.5', 'Adafruit CAD Parts (MIT)'],
  ['RAK19003 + RAK4631 WisBlock (Meshtastic)', R + 'meshtastic/enclosures/HEAD/RAK-Wisblock/RAK19003/RAK19003%20with%204631%20Core.step', '35.8 × 30 × 9.4', 'meshtastic/enclosures contributors (CC BY 4.0)'],
  // maker basics. FreeCAD-library is CC BY 3.0 per file: each credits whoever first added the file (git log --follow), not who last moved it
  ['Arduino Nano Rev3', R + 'FreeCAD/FreeCAD-library/master/Computing/SingleBoardComputers/Arduino/Arduino%20Nano%20Rev3/Nano-Rev3_0.step', '46.3 × 18 × 18.5', 'FreeCAD-library, by Almisuifre (CC BY 3.0)'],
  ['Arduino Uno R3 (Freaduino Uno)', R + 'FreeCAD/FreeCAD-library/master/Computing/SingleBoardComputers/Arduino/Freeaduino/freaduino-uno.step', '70.6 × 54.6 × 15.3', 'FreeCAD-library, by obijuan (CC BY 3.0)'],   // 16 MB: slow to read
  ['ESP32 DOIT DevKit V1', R + 'FreeCAD/FreeCAD-library/master/Computing/SingleBoardComputers/ESP32/ESP32_DOIT_DevKit_v1/ESP32_DOIT_DevKit_V1.step', '52.5 × 28.3 × 13.2', 'FreeCAD-library, by Charles Fox (CC BY 3.0)'],
  ['ESP32-C3 SuperMini', R + 'mithro/esp32-to-433mhz/main/hardware/3d/esp32-c3-supermini.step', '18 × 24 × 9.3', 'mithro/esp32-to-433mhz (Apache-2.0)'],
  ['LM2596 buck converter', R + 'FreeCAD/FreeCAD-library/master/Electrical%20Parts/DCDC/LM2596S_Buck_Module_43x21/LM2596S_Buck_Module_43x21.step', '43.2 × 21 × 13.6', 'FreeCAD-library, by Charles Fox (CC BY 3.0)'],
  ['MP1584 buck converter', R + 'Cipher018/XDF-001/main/CAD/Assembly/MP1584EN-Assembly.step', '22.1 × 16.7 × 17', 'Cipher018/XDF-001 (MIT)'],
  ['SSD1306 0.96in OLED 128x64', R + 'mikeysklar/kicad-parts/main/3dmodels/blue-oled-ssd1306-128x64.step', '27 × 28 × 3.8', 'mikeysklar/kicad-parts (GPL-3.0)'],
  ['SH1106 1.3in OLED 128x64', R + 'mikeysklar/kicad-parts/main/3dmodels/tft-sh1106-1.3-i2c-tft-sh1106-1.3-i2c.step', '35.6 × 33.6 × 3.2', 'mikeysklar/kicad-parts (GPL-3.0)'],
  ['28BYJ-48 stepper motor', R + 'FreeCAD/FreeCAD-library/master/Electrical%20Parts/Motors/Stepper/28BYJ-48/28BYJ-48.step', '42 × 31 × 29', 'FreeCAD-library, by nicoguaro (CC BY 3.0)'],
  ['ULN2003 stepper driver board', R + 'escornabot/3dmodel/master/Brivoi/STEP/DriverBoard_ULN2003.step', '35.1 × 31.5 × 9.3', 'escornabot/3dmodel (MIT)'],
  ['SG90 micro servo', R + 'FreeCAD/FreeCAD-library/master/Electrical%20Parts/Servos/SG-90/Servo-sg90.step', '11.8 × 32.4 × 29.9', 'FreeCAD-library, by Gafeju (CC BY 3.0)'],
  ['40 mm fan', R + 'FreeCAD/FreeCAD-library/master/Electrical%20Parts/fans/fan-40x40mm.step', '40 × 40 × 10', 'FreeCAD-library, by obijuan (CC BY 3.0)'],
  ['HC-SR04 ultrasonic sensor', R + 'FreeCAD/FreeCAD-library/master/Sensors/Ultrasonic%20Sensors/HC-SR04.step', '45 × 26 × 16.5', 'FreeCAD-library, by Javier Castellanos (CC BY 3.0)'],
  ['Potentiometer (RV09-style)', R + 'FreeCAD/FreeCAD-library/master/Electronics%20Parts/Potentiometer/Potentiometer.step', '9.5 × 12.7 × 28', 'FreeCAD-library, by movilujo (CC BY 3.0)'],   // not confirmed an RV09
  // real models where a stand-in box stood. step.parts keeps its files in Git LFS: media.githubusercontent.com serves the file, raw only its pointer
  ['Raspberry Pi 5', M + 'earthtojake/step.parts/main/catalog/step/raspberry_pi_5.step', '90 × 19.8 × 57.7', 'via earthtojake/step.parts (source and licence not recorded)'],
  ['Raspberry Pi 4 Model B', R + 'FreeCAD/FreeCAD-library/master/Computing/SingleBoardComputers/Raspberry/Raspberry%20Pi%204B/Raspberry%20Pi%204B.step', '92.9 × 19.9 × 58.5', 'FreeCAD-library, by Charles Fox (CC BY 3.0)'],   // 52 MB: slow to read
  ['Raspberry Pi Compute Module 5', M + 'earthtojake/step.parts/main/catalog/step/raspberry_pi_compute_module_5.step', '55 × 40 × 4.6', 'via earthtojake/step.parts (source and licence not recorded)'],
  ['BlackBerry Q10 keyboard', R + 'arturo182/pmod_bbq10_keyboard/master/modules/packages3D/Keyboard.3dshapes/BBQ10.step', '64.5 × 6.7 × 34.7', 'arturo182/pmod_bbq10_keyboard (CERN-OHL v1.2)'],
  ['DHT22 / AM2302 temperature and humidity sensor', R + 'phonght32/Kicad-Lib/master/3D/Sensor/DHT22.stp', '15.1 × 30.4 × 9.7', 'phonght32/Kicad-Lib (MIT), drawn by Oleg (2016)'],
  ['KY-040 rotary encoder module', R + 'disenoUDP/dis8645-2026-2-procesos-2/main/00-proyecto-2/grupo-01/carcasa/piezas/encoder-ky-040.step', '18.6 × 19.1 × 26.2', 'disenoUDP/dis8645-2026-2-procesos-2 (MIT; its maker not named)'],
  ['TP4056 USB charger module', R + 'FeruzTopalov/eleph/master/Hardware/KiCad/packages3d/TP4056.step', '26 × 17 × 4.5', 'FeruzTopalov/eleph (GPL-3.0)'],
  ['Seeed XIAO (SAMD21, RP2040, nRF52840, ESP32-C3 / S3 outline)', R + 'GEIGEIGEIST/TOTEM/main/PCB/totem_0-3/TOTEM3D/xiao-ble-tht.step', '17.8 × 4.3 × 22.5', 'GEIGEIGEIST/TOTEM (CERN-OHL-P v2)'],
  ['Seeed XIAO ESP32S3 Plus', M + 'Lambosaurus/KicadLib/main/Step/assembly/XIAO_ESP32S3_Plus.step', '22.6 × 4.4 × 17.8', 'Lambosaurus/KicadLib (MIT)'],
  ['ESP32-C6-DevKitC-1', M + 'Lambosaurus/KicadLib/main/Step/assembly/ESP32-C6-DEVKITC-1-N8.step', '25.4 × 18.5 × 58.2', 'Lambosaurus/KicadLib (MIT)'],
  // the CYD drawn inside Havenview's case for it: only its board is kept
  ['Cheap Yellow Display (CYD) ESP32-2432S028R, classic 2.8in', R + 'witnessmenow/ESP32-Cheap-Yellow-Display/main/3dModels/Havenview_CYD_CAD/Cheap%20Yellow%20Display%20v16.step#Display', '86.6 × 50 × 9.8', 'witnessmenow/ESP32-Cheap-Yellow-Display (MIT), drawn by Havenview'],
  ['Rotary encoder (EC11-style)', R + 'FreeCAD/FreeCAD-library/master/Electronics%20Parts/Rotatory%20encoders/rotatory-encoder.step', '15 × 12.2 × 20.3', 'FreeCAD-library, by obijuan (CC BY 3.0)'],
];
const shelf = new Map<string, string>(), FROM = ['Yours', 'Adafruit CAD Parts (MIT)', 'KiCad 3D library (CC BY-SA 4.0)'];
let stocked: Promise<Item[]> | undefined;
/** Every part on the shelf, read from the indexes once */
export const stock = () => stocked ??= (async () => {
  const lists = await Promise.all(SOURCES.map(async ([file, url, named]) =>
    ((await fetch(import.meta.env.BASE_URL + file).then(r => r.ok && r.headers.get('content-type')?.includes('json') ? r.json() : [], () => [])) as (string | [string, ...number[]])[]).map(row => [row].flat() as [string, ...number[]]).map(([path, ...size]) => [named(path), url(path), size.join(' × ')] as const)));
  // every other open library, in one index: [its credit, where its files are, its parts] (MORE in tools/shelf.py, where each licence is named)
  for (const [from, base, rows] of await fetch(import.meta.env.BASE_URL + 'more.json').then(r => r.ok && r.headers.get('content-type')?.includes('json') ? r.json() : [], () => []) as [string, string, [string, number, number, number, string?][]][]) {
    FROM.push(from);
    lists.push(rows.map(([path, long, wide, thick, name]) => [name ?? title(path), base + encodeURI(path), [long, wide, thick].join(' × ')] as const));   // a name of its own where the file's says nothing (a zip called by its part number)
  }
  for (const [name, url] of [...lists.flat(), ...DEVICES, ...Object.entries(TACTS).map(([name, f]) => [name, SOURCES[2][1](`Button_Switch_THT.3dshapes/${f}.step`)]), ...Object.entries(LIGHTS).map(([name, [f]]) => [name, SOURCES[2][1](`LED_THT.3dshapes/${f}.step`)])]) shelf.set(name, url);
  return [...lists.flatMap((l, i) => l.map(([name, , size]) => ({ name, size, from: FROM[i] }))), ...DEVICES.map(([name, , size, from]) => ({ name, size, from }))];   // the index carries each part's size (tools/shelf.py)
})();
/** Where a placed part comes from, for the bill of materials: its shelf entry's source, and a page to get it (a device's repo) */
export async function source(src = ''): Promise<{ from: string; link?: string }> {
  const items = await stock(), it = items.find(i => i.name === src), dev = DEVICES.find(d => d[0] === src);
  if (src === PCB_JACK) return { from: `On the PCB (its model: ${items.find(i => i.name === JACK_FILE)?.from})` };
  if (dev) return { from: dev[3], link: 'https://github.com/' + dev[1].replace(/^https:\/\/[^/]+\/(media\/)?/, '').split('/').slice(0, 2).join('/') };
  return { from: it?.from ?? (Object.hasOwn(LIGHTS, src) || Object.hasOwn(TACTS, src) ? FROM[2] : 'Your own STEP file') };
}
/** A shelf part, fetched and read once: the 20 used most lately are kept, so a part looked at is there when it is added */
export function reading(name: string): Promise<Read> {
  const [url, only] = shelf.get(name)!.split('#');                          // file.step#Body: only that body of it
  const got = shelved.get(name) ?? fetch(url).then(async r => { const step = !r.ok ? undefined : /\.zip$/i.test(url) ? await unzip(await r.arrayBuffer()) : await r.blob(); return step && read(new File([step], `${name}.step`), only && decodeURIComponent(only)); });
  shelved.delete(name); shelved.set(name, got.then(r => r ?? (shelved.delete(name), r), e => { shelved.delete(name); throw e; }));   // a failure is not kept: it is tried again next time
  if (shelved.size > 20) shelved.delete(shelved.keys().next().value!);
  return shelved.get(name)!;
}
export async function fromShelf(name: string, opt: Spot = {}) {
  await stock();
  name = Object.hasOwn(RENAMED, name) ? RENAMED[name] : name;   // own keys only: a link naming 'constructor' is just not on the shelf
  if (Object.hasOwn(LIGHTS, name)) return light(name, opt);    // an LED or a tactile switch is placed as one, not lain flat as a board
  if (Object.hasOwn(TACTS, name)) return button(name, opt);
  const url = shelf.get(name);
  if (!url) { stat.textContent = `${label(name)} is not on the shelf any more, so it was left out.`; return; }   // an old link naming a part since taken off (or one of your own, on another machine): say so
  stat.textContent = `Fetching ${label(name)}…`;
  await addStep(`${name}.step`, reading(name), { ...opt, src: name });
}
const undoFlags: [boolean, boolean][] | undefined = (() => {
  try {
    const raw = sessionStorage.getItem(UNDO_AUTO_KEY);
    if (!raw) return;
    sessionStorage.removeItem(UNDO_AUTO_KEY);
    const parsed = JSON.parse(raw);
    if (parsed?.hash === decodeURIComponent(location.hash.slice(1)) && Array.isArray(parsed.flags) && parsed.flags.length === saved.length) return parsed.flags;
  } catch {}
})();
saved.forEach((row, i) => {
  const [was, port, ...at] = row, coords = at.slice(0, 7) as number[], side = at[7] as number | undefined, src = Object.hasOwn(WAS, was) ? WAS[was] : was;
  const [auto, seated] = undoFlags?.[i] ?? [];
  waiting.add(row);
  (src === PCB_JACK ? pcbJack({ port, at: coords, side, auto, seated }) : fromShelf(src, { port, at: coords, side, headers: !!at[8], off: at[9] ?? 0, auto, seated }))
    .catch(e => { stat.textContent = `${label(src)} did not load (${e?.message ?? e}).`; })   // offline, or the library refused: say so, not 'Fetching' for ever
    .finally(() => { waiting.delete(row); if (!waiting.size) rebuild(); });
});   // ponytail: a STEP you dropped in yourself is not in the link, there is nowhere to fetch it from

// click a part in the view to pick it up (a drag is an orbit, not a click)
const ray = new THREE.Raycaster();
let down = [0, 0];
canvas.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; });
canvas.addEventListener('pointerup', e => {
  if (Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4 || gizmo.axis) return;
  if (measuring.on) return pick(e);
  const box = canvas.getBoundingClientRect();
  ray.setFromCamera(new THREE.Vector2((e.clientX - box.left) / box.width * 2 - 1, 1 - (e.clientY - box.top) / box.height * 2), camera);
  const hit = ray.intersectObjects(parts.map(q => q.mesh))[0];
  select(parts.find(q => q.mesh === hit?.object));
});
