// What a part is, so it can be given the right opening and place when it is added: guessed from its name, measured off its shape.
import * as THREE from 'three';
import type { Spot } from './state';

// ponytail: what a part is, guessed from its name, first match wins. The opening is one click to change, and changing it moves the part.
// Tag the shelf index by hand if the guesses annoy.
const WANTS: [RegExp, Spot][] = [
  [/batter|mah\b|coin ?cell|cr2032/i, {}],                                                                       // hidden away
  [/speaker|buzzer/i, { port: -4 }],                                                                             // behind a grill
  [/\bmic\b|microphone|sensor audio/i, { port: 2 }],
  [/wroom|wrover|esp-12|^rf module|sipeed|coral/i, {}],                                                          // a bare radio / compute module: no socket of its own
  [/slide|js20\d/i, { port: -3 }],                                                                              // a slide switch's lever comes out through a wall (before 'switch' makes it a knob)
  [/encoder|rotary|joystick|thumbstick|gamepad|potentiometer|neopot|neoslider|button|pb86|trellis|toggle|tactile|trackball/i, { stem: 0 }],             // stands up through the top
  [/(tft|oled|e-?ink|display|segment|alphanum|lcd|8x8.*matrix).*(wing|bonnet|backpack)|whisplay|cheap yellow|pyportal|pybadge|pygamer|edgebadge|magtag|funhouse|hallowing|clue\b/i, { port: -1 }],                           // a display on a wing is still a display
  [/wing|bff|cowbell|bonnet|backpack/i, {}],                                                                     // rides on another board: no socket of its own
  [/slide switch|jack|usb|charger|micro ?sd|hdmi|mag connector|kb2040|pico|teensy|trinke|qt ?py|itsybitsy|feather|huzzah|metro|gemma|playground|grand central|matrix portal|esp32|rp2040|rp2350|nrf52|powerboost|pisugar|rj45|rj11|dvi|barrel/i, { port: -3 }],   // plugs in through a wall
  [/tft|oled|e-?ink|epaper|display|matrix|segment|lcd|neopixel|neoring|jewel/i, { port: -1 }],                    // seen through a window
];
// bare connectors, whose solder lugs and pins fool the shape test: the end looked at in the file
const ENDS: Record<string, number> = { '3692 TRS Jack': -2, '805 slide switch': -8 };
// whose shape test reads them upside down, looked at: the PyGamer's back carries more flat area than its screen; the PyBadge, CLUE, MagTag and
// the TFT Bonnet came in PCB side up, their buttons or headers standing taller than the glass; the PiTFT 2.2 and the 7-segment backpack showed
// their bare boards in the window, mounting holes and all (2026-12-17, shot from above)
const UPSIDE = new Set(['Adafruit PyGamer', '4200 PyBadge', '4500 CLUE nRF52840', '4800 MagTag', '4506 TFT Bonnet', '2315 PiTFT 2.2', '878 7-segment display backpack']);
/** What a part wants by its kind: its opening, or that it stands up through the top. A socket's end and a knob's stem are read off its
 *  shape; a knob is also turned stem up, whichever way its file was drawn. */
export function wants(name: string, geo: THREE.BufferGeometry): Spot {
  const w = WANTS.find(([re]) => re.test(name))?.[1] ?? {};
  if (w.port === -1) (/neopixel|neoring|jewel|dotstar/i.test(name) ? lightsUp : screenUp)(geo);
  if (UPSIDE.has(name)) geo.rotateX(Math.PI);
  return w.port === -3 ? { port: ENDS[name] ?? nose(geo) } : w.stem === 0 ? { stem: stand(geo) } : w;
}
/** Turn an LED board LEDs side up: its flattest side is the bare back, so the side with more to it (the LEDs, the most vertices) goes up */
function lightsUp(geo: THREE.BufferGeometry) {
  const p = geo.attributes.position, mid = (geo.boundingBox!.min.z + geo.boundingBox!.max.z) / 2;
  let up = 0;
  for (let i = 0; i < p.count; i++) up += p.getZ(i) > mid ? 1 : -1;
  if (up < 0) { geo.rotateX(Math.PI); geo.computeBoundingBox(); }
}
/** Turn a display glass side up. Its glass is one big flat face at its outermost surface; the other side's outermost is pin tips and
 *  connector tops, small flat bits. So: the flat area facing out within 1.2 mm of each side's extreme, and the bigger side goes up. */
function screenUp(geo: THREE.BufferGeometry) {
  const p = geo.attributes.position, idx = geo.index, b = geo.boundingBox!, a = new THREE.Vector3(), c = new THREE.Vector3(), d = new THREE.Vector3(), n = new THREE.Vector3();
  if (!idx) return;
  let up = 0, down = 0;
  for (let t = 0; t < idx.count; t += 3) {
    a.fromBufferAttribute(p, idx.getX(t)); c.fromBufferAttribute(p, idx.getX(t + 1)); d.fromBufferAttribute(p, idx.getX(t + 2));
    n.crossVectors(c.clone().sub(a), d.clone().sub(a));
    const area = n.length() / 2, z = (a.z + c.z + d.z) / 3;
    if (area && n.z / (2 * area) > 0.98 && z > b.max.z - 1.2) up += area;
    else if (area && n.z / (2 * area) < -0.98 && z < b.min.z + 1.2) down += area;
  }
  if (down > up) { geo.rotateX(Math.PI); geo.computeBoundingBox(); }
}
/** Its top faces seen from above, as 2D triangles (x, y three times each): the faces looking up within 1.2 mm of its top. A display's glass is
 *  one island of them, a button's cap another, so a window can open over each and not over the board between (openings.ts) */
export function glassOf(geo: THREE.BufferGeometry) {
  const p = geo.attributes.position, idx = geo.index!, top = geo.boundingBox!.max.z - 1.2, out: number[] = [];
  const a = new THREE.Vector3(), c = new THREE.Vector3(), d = new THREE.Vector3();
  for (let t = 0; t < idx.count; t += 3) {
    a.fromBufferAttribute(p, idx.getX(t)); c.fromBufferAttribute(p, idx.getX(t + 1)); d.fromBufferAttribute(p, idx.getX(t + 2));
    const z = (c.x - a.x) * (d.y - a.y) - (c.y - a.y) * (d.x - a.x);               // twice its area seen from above, + when it looks up
    if (z > 1e-6 && a.z > top && c.z > top && d.z > top) out.push(a.x, a.y, c.x, c.y, d.x, d.y);
  }
  return new Float32Array(out);
}
/** How far in from one end of its box a part stays narrow. `narrow` is asked, at each depth, of how much of the box's other two sides
 *  everything from that end down to there spans (as shares, lower axis first). */
export function run(geo: THREE.BufferGeometry, axis: number, sign: number, narrow: (shares: number[]) => boolean) {
  const p = geo.attributes.position, b = geo.boundingBox!, size = b.getSize(new THREE.Vector3()), edge = (sign > 0 ? b.max : b.min).getComponent(axis);
  const sides = [0, 1, 2].filter(a => a !== axis), lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
  for (const i of Array.from({ length: p.count }, (_, i) => i).sort((i, j) => sign * (p.getComponent(j, axis) - p.getComponent(i, axis)))) {
    sides.forEach((a, n) => { lo[n] = Math.min(lo[n], p.getComponent(i, a)); hi[n] = Math.max(hi[n], p.getComponent(i, a)); });
    if (!narrow(sides.map((a, n) => (hi[n] - lo[n]) / size.getComponent(a)))) return Math.abs(edge - p.getComponent(i, axis));
  }
  return 0;
}
/** Turn a knob or stick stem up, and say where its stem starts (in its own frame). The stem is the end that stays narrow longest:
 *  under a third of the footprint (pins and lugs are spread out, so they do not count). Under 3 mm of it is no stem: it stays as it lies. */
function stand(geo: THREE.BufferGeometry) {
  const [long, axis, sign] = [0, 1, 2].flatMap(axis => [1, -1].map(sign => [run(geo, axis, sign, ([u, w]) => u * w < 1 / 3), axis, sign])).sort((a, b) => b[0] - a[0])[0];
  // a short stem (a tactile switch's plunger: 1 to 3 mm) is still what gets pressed: the narrow run up from the end that lies on top, at
  // least the top half mm. Buried under the plate, a button cannot be pushed
  if (long < 3) { const up = run(geo, 2, 1, ([u, w]) => u * w < 1 / 3); return geo.boundingBox!.max.z - Math.max(up, 0.5); }
  if (axis === 0) geo.rotateY(-sign * Math.PI / 2); else if (axis === 1) geo.rotateX(sign * Math.PI / 2); else if (sign < 0) geo.rotateX(Math.PI);
  return geo.boundingBox!.max.z - long;
}
/** Which end of a part its socket is on: a plug, thread or lever stands out past the board's edge, so it is the end that stays under
 *  0.8 of the width longest, seen from above. -3 when no end does for half a mm. */
function nose(geo: THREE.BufferGeometry) {
  const size = geo.boundingBox!.getSize(new THREE.Vector3()), long = size.x >= size.y ? 0 : 1;
  const [far, port] = [[long, 1, -2], [long, -1, -3], [1 - long, 1, -7], [1 - long, -1, -8]].map(([axis, sign, port]) => [run(geo, axis, sign, ([across]) => across < 0.8), port]).sort((a, b) => b[0] - a[0])[0];
  return far < 0.5 ? -3 : port;
}
/** A board's mounting holes, read off its shape: [x, y, diameter, low z, high z] each, in its own frame. The board is one of the flat faces with
 *  the most area facing straight up or down (a display's glass outdoes its board's), the biggest that has two holes or more; a hole is a round
 *  loop inside that face's outline, its drill (the wall's narrowest) 1.95 to 3.6 mm across (an M2 passes it, up to M3: a header pin's 1 mm hole is not one),
 *  its low and high z where the wall ends, the board's two faces. A part drawn without its holes has none */
export function holesOf(geo: THREE.BufferGeometry) {
  const p = geo.attributes.position.array, idx = geo.index, area = new Map<number, number>(), keys: number[] = [];
  if (!idx) return new Float32Array();
  const plane = (t: number) => { const [a, b, c] = [0, 1, 2].map(k => 3 * idx.getX(t + k)); const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const nz = ux * vy - uy * vx, l = Math.hypot(nz, uy * vz - uz * vy, uz * vx - ux * vz);
    return l && Math.abs(nz) / l > 0.999 ? { key: Math.sign(nz) * (Math.round(p[a + 2] * 100) + 1e6), area: l / 2 } : undefined; };
  for (let t = 0; t < idx.count; t += 3) { const f = plane(t); keys.push(f?.key ?? 0); if (f) area.set(f.key, (area.get(f.key) ?? 0) + f.area); }
  const key = (i: number) => `${Math.round(p[3 * i] * 1e3)},${Math.round(p[3 * i + 1] * 1e3)}`;
  for (const [best] of [...area].sort((a, b) => b[1] - a[1]).slice(0, 6)) {
    // its outline's edges (on one triangle only), by position: each face of the file is its own mesh, so a shared edge is not a shared index
    const edges = new Map<string, number>(), next = new Map<string, string[]>(), out: number[] = [];
    for (let t = 0; t < idx.count; t += 3) if (keys[t / 3] === best) for (const [u, v] of [[0, 1], [1, 2], [2, 0]]) { const e = [key(idx.getX(t + u)), key(idx.getX(t + v))].sort().join('|'); edges.set(e, (edges.get(e) ?? 0) + 1); }
    for (const [e, n] of edges) if (n === 1) { const [u, v] = e.split('|'); (next.get(u) ?? next.set(u, []).get(u)!).push(v); (next.get(v) ?? next.set(v, []).get(v)!).push(u); }
    const seen = new Set<string>(), z = (Math.abs(best) - 1e6) / 100, side = Math.sign(best);
    for (const start of next.keys()) {
      if (seen.has(start)) continue;
      const todo = [start], xs: number[] = [], ys: number[] = [];
      while (todo.length) { const u = todo.pop()!; if (seen.has(u)) continue; seen.add(u); const [x, y] = u.split(',').map(v => +v / 1e3); xs.push(x); ys.push(y); todo.push(...next.get(u)!); }
      const d = Math.max(...xs) - Math.min(...xs), h = Math.max(...ys) - Math.min(...ys), cx = (Math.max(...xs) + Math.min(...xs)) / 2, cy = (Math.max(...ys) + Math.min(...ys)) / 2;
      if (d > 6 || Math.abs(d - h) > 0.15 || xs.length < 8) continue;
      // the hole's wall runs from this face through the board: the furthest its points reach the other way, within 3 mm (a board is 0.8 to 2.4;
      // a wall under 0.5 is a dimple, not a hole through a board: an LED panel's back has 2048, 0.1 deep).
      // Its drill is where that wall is narrowest: a pad drawn round it leaves the face's loop the pad's size (a CYD's: 5 mm round a 3 mm drill)
      let far = z, r = d / 2;
      for (let i = 0; i < p.length; i += 3) {
        const at = Math.hypot(p[i] - cx, p[i + 1] - cy), into = side * (z - p[i + 2]);
        if (at < d / 2 + 0.01 && into > 0.05 && into < 3) { r = Math.min(r, at); if (into > side * (z - far)) far = p[i + 2]; }
      }
      if (Math.abs(far - z) >= 0.5 && 2 * r >= 1.95 && 2 * r <= 3.6) out.push(cx, cy, 2 * r, Math.min(z, far), Math.max(z, far));
    }
    if (out.length >= 10) return new Float32Array(out);
  }
  return new Float32Array();
}
