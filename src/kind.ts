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
// whose shape test reads them upside down, looked at: the PyGamer's back carries more flat area than its screen
const UPSIDE = new Set(['Adafruit PyGamer']);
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
