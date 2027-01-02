// What a part is, so it can be given the right opening and place when it is added: guessed from its name, measured off its shape.
import * as THREE from 'three';
import type { Bit } from './geom.ts';
import { bounds } from './mount.ts';
import type { Spot } from './state';

export type Solid = { name: string; start: number; count: number };

// ponytail: what a part is, guessed from its name, first match wins. The opening is one click to change, and changing it moves the part.
// Tag the shelf index by hand if the guesses annoy.
const WANTS: [RegExp, Spot][] = [
  [/batter|mah\b|coin ?cell|cr2032/i, { bare: true }],                                                           // hidden away
  [/^(?!.*modulino).*buzzer|^(?!.*(?:bonnet|stemma)).*speaker/i, { port: -4, bare: true }],                      // bare buzzer / speaker behind a grill: no edge socket
  [/speaker|buzzer/i, { port: -4 }],                                                                             // audio board behind a grill (Speaker Bonnet, STEMMA Speaker, Modulino Buzzer)
  [/\bmic\b|microphone|sensor audio/i, { port: 2 }],
  [/wroom|wrover|esp-12|^rf module|sipeed|coral/i, { bare: true }],                                              // a bare radio / compute module: no socket of its own
  [/sw_dip|potentiometer.*horizontal/i, { bare: true }],                                                         // a DIP switch's levers and a side-adjust trimmer's screw are no knob or wall slide to stand out (KiCad names slide DIPs 'SW_DIP_*_Slide')
  [/^button switch tht: (?:sw_ck_js202011cqn_dpdt_straight|sw_slide_spdt_angled_ck_os102011ma1q)$|^(?:slide_sp3t_smd_9\.7x2\.6mm|slide_spst_smd_6\.7x2\.6mm|slide-sw-spdt(?:-right-angle)?)$/i, { port: -8, bare: true }],   // slide switches whose knob sits on side B (-y long side)
  [/^(?:slide_dpdt_smd_9\.0x3\.6mm|js202011jcqn)$/i, { port: -7, bare: true }],                                  // slide switches whose knob sits on side A (+y long side)
  [/slide|js20\d/i, { port: -3, bare: true }],                                                                   // a slide switch's lever comes out through a wall (before 'switch' makes it a knob)
  [/encoder|rotary|joystick|thumbstick|gamepad|potentiometer|neopot|neoslider|button|pb86|trellis|toggle|tactile|trackball|^rot_ec11|^sw_wurth_ws-entv_/i, { stem: 0 }],             // stands up through the top
  [/(tft|oled|e-?ink|display|segment|alphanum|lcd|8x8.*matrix).*(wing|bonnet|backpack)|whisplay|cheap yellow|pyportal|pybadge|pygamer|edgebadge|magtag|funhouse|hallowing|clue\b|touch.?(?:lcd|amoled)|tft gizmo/i, { port: -1 }],                           // a display on a wing is still a display
  [/wing|bff|cowbell|bonnet|backpack/i, {}],                                                                     // rides on another board: no socket of its own
  [/^connector (?:audio|barreljack|rj|usb|video):/i, { port: -3, own: true }],                                   // standalone KiCad connectors: one mouth, so its body and lugs are not extra sockets
  [/^\d+ mag connector\b/i, { port: -3, own: true }],                                                            // standalone Adafruit magnetic pogo connectors: one mouth, no extra socket bits
  [/^(?:usb_c_receptacle_gct_usb4505-03-0-a|usb_c_receptacle_gct_usb4510-03-1-a|usb-c-c168688|audio_jack_3\.5mm_trrs_smd_horizontal|power_jack_pth|power_jack_smd|usb-a_4|usb-c_16|usb-b-pth|rj45_slim_rjpsl-001ta1|usb4105|usb_micro_vertical|micro-usb-smd|hdmi_th|usb_b_th_horizontal_cui|usb_b_th_vertical|usb_c_usb4105-gf-a-060|usb_mini_b_horizontal|usb_c_hro_type-c-31-m-14|3-5mm-audio-jack|hdmi-connector|mini-usb-b-female-smd|usb-micro-b|usb-2_0-type-a-dual-stacked-jack-pcb|magjack_poe_rj45|rj45_ethernet_mid_mount_smd|microsd_card|microsd_friction_fit(?:-empty)?|microhdmi_connector|miniusb|usb-2_0-type-b-jack-pcb|jack_dc_2\.1mm_pcb|6118 usb-c hdmi extension cable|ucb_c_usb4145-03-0070-c)$/i, { port: -3, own: true }],   // standalone connectors from more.json & Adafruit: exact names so a visitor's breakout file never matches
  [/slide switch|jack|usb|charger|micro ?sd|hdmi|mag connector|kb2040|pico|teensy|trinke|qt ?py|itsybitsy|feather|huzzah|metro|gemma|playground|grand central|matrix portal|esp32|rp2040|rp2350|nrf52|powerboost|pisugar|rj45|rj11|dvi|barrel/i, { port: -3 }],   // plugs in through a wall
  [/^display 7segment:|^display: (?:hdsp|hdsm|hlcp|ea_ediptft)|^7-segment|^segment_4x7$|^oled-128x32$/i, { port: -1, bare: true }],  // bare 7-segment, bar-graph, EA eDIPTFT, and pin-header-only OLED displays
  [/tft|oled|e-?ink|epaper|display|matrix|segment|lcd|neopixel|neoring|jewel/i, { port: -1 }],                    // seen through a window
  [/^(?:choc|mx)_stem_/i, { bare: true }],                                                                        // keycap stems (KLP Lame)
  [/^relay (?:tht|smd):|^relay_\d|^agq200$/i, { bare: true }],                                                   // bare relays (KiCad Relay THT/SMD, SparkFun Relay_<dim>, AGQ200)
  [/^converter dcdc:|^cre1s$/i, { bare: true }],                                                                  // bare DC-DC converter bricks
  [/^fuse:|^fuse_\d/i, { bare: true }],                                                                           // bare fuses and fuseholders (KiCad Fuse:, SparkFun Fuse_<dim>)
  [/^(?:lily|neo|nina)-|^sam_ap\d/i, { bare: true }],                                                             // bare u-blox SMD RF / GNSS modules
  [/^sw_wurth_ws-rotu_4284/i, { port: -1, bare: true }],   // Würth WS-ROTU right-angle coded rotary, 2.54 pitch: lies dial down, so turned over (UPSIDE) and opened through the top
  [/^sw_wurth_ws-rotu_4294/i, { port: -8, bare: true }],   // Würth WS-ROTU right-angle coded rotary, 5.08 pitch: dial on side B
  [/^sw_wurth_(?!ws-(?:totv|pb|mitv|sl|tat[uv]|rotu|tasv_430152(?:07|08|09|13)))/i, { bare: true }],              // bare Würth switches whose 8c56745 sockets are body/leads only (actuators on +z or internal DIPs); actuator-opening families stay non-bare
  [/^ds04-254|^tact switch smd (?:4\.|6x6mm$)|^tact_switch_12mm$|^silde_switch_smd$|^sw_(?:06_smd|kailh_|mx6c-|ssss)|^navigation_smd_|^cmi-1275c|^microswitch-/i, { bare: true }],  // bare DIP / top-actuated / non-actuator-socket switches; switches whose only actuator opening was a wall socket stay non-bare
  [/^t1_34$/i, { port: -2, bare: true, snug: true }],                                                            // 5 mm THT LED (FreeCAD T1_34): spherical lens sits on end A (+x); nothing plugs into this from outside: no grip pocket, the hole is the nose plus CLEAR
  [/^led_pth_|^cbi_led_|^led-5mm$|^rgb-led-5mm$|light_pipe/i, { bare: true }],                                    // bare THT LEDs and light pipes
  [/^(?:atmega328_optiboot|attiny85$|dip-|smdip-|to-220|to-263|mosfet-|q5-dd_)/i, { bare: true }],                // bare ICs, transistors and semiconductor packages
  [/^(?:mlx90614|2831 photo transistor|component_ir$|dht22 \/ am2302|pmw3360$)/i, { bare: true }],               // bare IR, photo, humidity and optical sensors
  [/^rob-\d+|^screw_(?:4-40|m3)$|^heat-sink-|^mounting_sinhoo_/i, { bare: true }],                                // bare mechanical hardware (Actobotics brackets, screws, heatsinks, solder standoffs)
];
// bare connectors, whose solder lugs and pins fool the shape test: the end looked at in the file (also pins -3 for switches whose knob sits on end B, since wants() re-picks w.port === -3 via nose())
const ENDS: Record<string, number> = {
  '3692 TRS Jack': -2, '805 slide switch': -8,
  '1304 MicroLipo Charger V2': -3,                                                                                // its board end is the USB plug; the socket on -2 is the battery's
  'Button Switch THT: SW_Slide_SPDT_Straight_CK_OS102011MS2Q': -3,                                                 // knob on end B (-y, pins make y longest)
  'Slide_SPDT_PTH_11.6x4.0mm': -3,                                                                                 // knob on end B (-y, pins make y longest)
};
// whose shape test reads them upside down, looked at: the PyGamer's back carries more flat area than its screen; the PyBadge, CLUE, MagTag and
// the TFT Bonnet came in PCB side up, their buttons or headers standing taller than the glass; the PiTFT 2.2 and the 7-segment backpack showed
// their bare boards in the window, mounting holes and all (2026-12-17, shot from above)
const UPSIDE = new Set([
  'Adafruit PyGamer', '4200 PyBadge', '4400 Adafruit EdgeBadge', '4500 CLUE nRF52840', '4800 MagTag', '4506 TFT Bonnet', '2315 PiTFT 2.2', '878 7-segment display backpack',
  'SW_Wurth_WS-ROTU_42842732091X_10POS', 'SW_Wurth_WS-ROTU_42842732091X_16POS', 'SW_Wurth_WS-ROTU_42842752091X_10POS', 'SW_Wurth_WS-ROTU_42842752091X_16POS',
]);
/** Wall carrying a real socket on a non-bare, non-standalone part (USB first), else undefined so wants() falls back to nose(). */
function socketWall(geo: THREE.BufferGeometry, w: Spot) {
  if (w.bare || w.own) return undefined;
  const socks = bitsOf(geo, geo.userData.solids as Solid[] | undefined, 0, false, false).bits.filter(b => b.kind === 'socket' && b.wall);
  return socks.length ? (socks.find(b => b.what === 'USB-C' || b.what === 'micro-USB') ?? socks[0]).wall : undefined;
}
/** Bare switches (DIP, rotary, toggle, push, key switches) and gas / CO2 sensors must reach the outside: keep their openings as on 688ae13. */
const KEEP_OPEN_RE = /^sw_wurth_ws-(?:dit[uv]|rstv|totv|pbtl)|^sw_(?:cherry_mx|mx_pcb|kailh_choc)|^kailh_choc$|^pg1350$|^choc v[12]\b|^mx silent\b|\b(?:scd30|scd-?4[\dx]|sen5[\dx]|sps30|stc31|stcc4|pmsa003i?|pms7003|bmv080|bme68[08]|ens160|gp2y10\w*|sgp\d\d|ccs811|c[o0]2|gas.?sensor|nicla sense (?:me|env))\b/i;
/** What a part wants by its kind: its opening, or that it stands up through the top. A socket's end and a knob's stem are read off its
 *  shape; a knob is also turned stem up, whichever way its file was drawn. */
export function wants(name: string, geo: THREE.BufferGeometry): Spot {
  const w = WANTS.find(([re]) => re.test(name))?.[1] ?? {};
  if (w.port === -1) (/neopixel|neoring|jewel|dotstar/i.test(name) ? lightsUp : screenUp)(geo);
  if (UPSIDE.has(name)) geo.rotateX(Math.PI);
  const res = w.port === -3 ? { ...w, port: ENDS[name] ?? socketWall(geo, w) ?? nose(geo) } : w.stem === 0 ? { ...w, stem: stand(geo) } : w;
  return KEEP_OPEN_RE.test(name) ? { ...res, keepBits: true } : res;
}
/** Turn an LED board LEDs side up: its flattest side is the bare back, so the side with more to it (the LEDs, the most vertices) goes up */
function lightsUp(geo: THREE.BufferGeometry) {
  const p = geo.attributes.position, pa = p.array, item = p.itemSize, mid = (geo.boundingBox!.min.z + geo.boundingBox!.max.z) / 2;
  let up = 0;
  for (let i = 0, n = p.count * item; i < n; i += item) up += pa[i + 2] > mid ? 1 : -1;
  if (up < 0) { geo.rotateX(Math.PI); geo.computeBoundingBox(); }
}
/** Turn a display glass side up. Its glass is one big flat face at its outermost surface; the other side's outermost is pin tips and
 *  connector tops, small flat bits. So: the flat area facing out within 1.2 mm of each side's extreme, and the bigger side goes up. */
function screenUp(geo: THREE.BufferGeometry) {
  const p = geo.attributes.position.array, idx = geo.index, b = geo.boundingBox!;
  if (!idx) return;
  const ia = idx.array, hiZ = b.max.z - 1.2, loZ = b.min.z + 1.2;
  let up = 0, down = 0;
  for (let t = 0, n = idx.count; t < n; t += 3) {
    const a = 3 * ia[t], c = 3 * ia[t + 1], d = 3 * ia[t + 2];
    const z = (p[a + 2] + p[c + 2] + p[d + 2]) / 3;
    if (z <= hiZ && z >= loZ) continue;
    const ux = p[c] - p[a], uy = p[c + 1] - p[a + 1], uz = p[c + 2] - p[a + 2];
    const vx = p[d] - p[a], vy = p[d + 1] - p[a + 1], vz = p[d + 2] - p[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, len = Math.hypot(nx, ny, nz);
    if (len && nz / len > 0.98 && z > hiZ) up += len / 2;
    else if (len && nz / len < -0.98 && z < loZ) down += len / 2;
  }
  if (down > up) { geo.rotateX(Math.PI); geo.computeBoundingBox(); }
}
/** Its top faces seen from above, as 2D triangles (x, y three times each): the faces looking up within 1.2 mm of its top. A display's glass is
 *  one island of them, a button's cap another, so a window can open over each and not over the board between (openings.ts).
 *  When `solids` carries a named display solid or the shape fallback finds a screen under taller buttons, that glass wins. */
export function glassOf(geo: THREE.BufferGeometry, solids?: Solid[]) {
  if (solids) { const g = bitsOf(geo, solids).glass; if (g?.length) return g; }
  const p = geo.attributes.position.array, idx = geo.index!, ia = idx.array, top = geo.boundingBox!.max.z - 1.2, out: number[] = [];
  for (let t = 0, n = idx.count; t < n; t += 3) {
    const a = 3 * ia[t], c = 3 * ia[t + 1], d = 3 * ia[t + 2];
    if (p[a + 2] <= top || p[c + 2] <= top || p[d + 2] <= top) continue;
    const ax = p[a], ay = p[a + 1], cx = p[c], cy = p[c + 1], dx = p[d], dy = p[d + 1];
    if ((cx - ax) * (dy - ay) - (cy - ay) * (dx - ax) > 1e-6) out.push(ax, ay, cx, cy, dx, dy);
  }
  return new Float32Array(out);
}

// Named solids on Adafruit / KiCad STEPs carry their footprint name: first match wins. Displays are checked before lights so 'OLED' is not taken for an LED.
const BOARD_RE = /board|pcb/i;
const DISPLAY_RE = /jd-t|tft|lcd|oled|epd|display|ili9|st77/i;
const BIT_RULES: [Bit['kind'], RegExp][] = [
  ['socket', /usb|uconn|micro ?sd|sd.?card|tf.?card|jack|pj-?3|trrs|hdmi|barrel|rj45/i],
  ['button', /btn|button|(?:^|[^a-z])tact|kmr|evq|6mm_smt|skrp|pts\d|sw_?push/i],
  ['switch', /^(?!.*sw_dip).*(?:spdt|slide|ss-?12|js20|mss)/i],
  ['light', /led|neopixel|ws2812|sk6812|apa102/i],
  ['mic', /\b(?:mics?|microphone)\b|ics-?4|sph0|spk0|inmp|mems|mp34dt/i],
  ['sensor', /\bals\b|als-|ldr|pt26|photo|vcnl|apds/i],
  ['sound', /buzzer|speaker/i],
];

// what a named socket is, for its label in the part's panel; first match wins (a barrel jack before an audio jack)
export const SOCKET_NAMES: [string, RegExp][] = [['USB-C', /usb.?c(?![a-z])|type.?c/i], ['micro-USB', /uconn|micro.?usb|usb.?micro|micro.?b(?![a-z])/i], ['microSD', /micro ?sd|sd.?card|tf.?card/i],
  ['HDMI', /hdmi/i], ['barrel jack', /barrel|dc.?jack/i], ['Ethernet', /rj45|ethernet/i], ['audio jack', /jack|pj-?3|trrs/i]];
const EXTRA_SOCKET_RE = /type.?c|ethernet/i;
const isGenericSolid = (name: string) => isUnnamed(name) || /^SOLID(?:-\d+)?$/i.test(name.trim());
const usb4105 = (across: number, depth: number, tall: number) => Math.abs(across - 9.58) <= 0.12 && Math.abs(depth - 7.53) <= 0.15 && Math.abs(tall - 4.16) <= 0.15;

/** An unnamed socket's type from its face, only where nothing else on the shelf comes near: across the edge and tall, measured over all named
 *  sockets on the shelf (names stripped, checked against their names): USB-C shells 8.94 x 3.16-3.35, micro-USB 7.50-8.12 x 2.50-3.07 (incl. Pico-R3
 *  7.58 x 2.52), HDMI-A 14.4-15.0 x 5.55-6.60. USB-A (12.0-13.1 x 4.2-6.6 or 14.6-15.9 x 7.7), JST PH (7.9-11.9 x 4.8), STEMMA (6.0 x 2.95) and mini HDMI (11.2 x 3.2) stay outside */
export const socketByShape = (across: number, tall: number) =>
  Math.abs(across - 8.94) <= 0.15 && tall >= 3 && tall <= 3.35 ? 'USB-C'
  : across >= 7.5 && across <= 8.15 && tall >= 2.5 && tall <= 3.08 ? 'micro-USB'
  : across >= 14.3 && across <= 15.1 && tall >= 5.5 && tall <= 6.7 ? 'HDMI' : undefined;

const HEADER_RE = /header|pin_?hd|pinhd|\bpin\d|_pin\d|\b[12]x\d+\b|female|male|conn_?\d|housing/i;
const OLD_TACT_RE = /tact/i;
const isBitName = (name: string) => DISPLAY_RE.test(name) || BIT_RULES.some(([, re]) => re.test(name));
const wasBitName = (name: string) => isBitName(name) || OLD_TACT_RE.test(name);
const isUnnamed = (name: string) => !name.trim() || name.trim() === '?';   // occt-import-js names unnamed STEP solids '' or '?' (mithro's SuperMini)

type Box = { min: [number, number, number]; max: [number, number, number]; dx: number; dy: number; dz: number; area: number };
// a MEMS mic's can, on the board's face or (where the board is a solid of its own) under it: the CLUE's MP34DT01-M is on its back, its lid
// 3.64 x 2.65 x 0.69 on a 0.37 base, and that lid is where its port is
const micShaped = (sb: Box, faceZ: number, backZ: number | undefined, tight = true) => {
  const a = Math.max(sb.dx, sb.dy), b = Math.min(sb.dx, sb.dy);
  return a >= 3.5 && a <= (tight ? 3.8 : 4.1) && b >= 2.5 && b <= (tight ? 3.02 : 3.1) && sb.dz >= 0.5 && sb.dz <= (tight ? 0.95 : 1.15) &&
    (sb.min[2] >= faceZ - 0.05 && sb.min[2] <= faceZ + 0.5 || backZ !== undefined && sb.max[2] <= backZ + 0.05 && sb.max[2] >= backZ - 0.5);
};
function solidBoxes(geo: THREE.BufferGeometry, solids: Solid[]): (Box | undefined)[] {
  const pa = geo.attributes.position.array;
  return solids.map(s => {
    if (!s.count) return undefined;
    const min: [number, number, number] = [Infinity, Infinity, Infinity], max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
    for (let v = s.start * 3, end = (s.start + s.count) * 3; v < end; v += 3) {
      const x = pa[v], y = pa[v + 1], z = pa[v + 2];
      if (x < min[0]) min[0] = x; if (x > max[0]) max[0] = x;
      if (y < min[1]) min[1] = y; if (y > max[1]) max[1] = y;
      if (z < min[2]) min[2] = z; if (z > max[2]) max[2] = z;
    }
    const dx = max[0] - min[0], dy = max[1] - min[1], dz = max[2] - min[2];
    return { min, max, dx, dy, dz, area: dx * dy };
  });
}
// the board itself is never a bit or a header: named board|pcb first, else the biggest-area thin solid (a PCB is 0.8 to 2.4 mm; 3.5 leaves margin)
function boardSolids(solids: Solid[], sboxes: (Box | undefined)[], partArea: number) {
  const boardSet = new Set<number>();
  let boardIdx = -1;
  solids.forEach((s, i) => { if (sboxes[i] && BOARD_RE.test(s.name)) { boardSet.add(i); if (boardIdx < 0 || sboxes[i]!.area > sboxes[boardIdx]!.area) boardIdx = i; } });
  if (boardIdx < 0) {
    solids.forEach((_, i) => { const sb = sboxes[i]; if (sb && sb.dz <= 3.5 && sb.area >= 0.35 * partArea && (boardIdx < 0 || sb.area > sboxes[boardIdx]!.area)) boardIdx = i; });
    if (boardIdx >= 0) boardSet.add(boardIdx);
  }
  return { boardSet, boardIdx };
}
/** Indices of optional pin-header solids on a board: by name, by pin shape (two smallest extents < 1 mm, longest > 4 mm: standard 0.64 mm pins),
 *  or an unnamed / header-named plastic strip (< 3.2 mm thin) whose footprint 3+ pins pass through. Empty for a single-solid part. */
export function headersOf(geo: THREE.BufferGeometry, solids: Solid[] = []): number[] {
  if (solids.length <= 1) return [];
  geo.computeBoundingBox();
  const b = geo.boundingBox!, sboxes = solidBoxes(geo, solids);
  const { boardSet } = boardSolids(solids, sboxes, (b.max.x - b.min.x) * (b.max.y - b.min.y));
  const found = new Set<number>(), pins: number[] = [];
  for (let i = 0; i < solids.length; i++) {
    const s = solids[i], sb = sboxes[i];
    if (!sb || boardSet.has(i) || wasBitName(s.name)) continue;
    const [e0, e1, e2] = [sb.dx, sb.dy, sb.dz].sort((u, v) => u - v);
    if (e0 < 1 && e1 < 1 && e2 > 4) { found.add(i); pins.push(i); }
    else if (HEADER_RE.test(s.name)) found.add(i);
  }
  if (pins.length >= 3) {
    for (let i = 0; i < solids.length; i++) {
      const s = solids[i], sb = sboxes[i];
      if (!sb || found.has(i) || boardSet.has(i) || wasBitName(s.name)) continue;
      if (!isUnnamed(s.name) && !HEADER_RE.test(s.name)) continue;
      if (Math.min(sb.dx, sb.dy, sb.dz) >= 3.2) continue;
      let hits = 0;
      for (const pi of pins) {
        const pb = sboxes[pi]!;
        const a = pb.dz >= pb.dx && pb.dz >= pb.dy ? 2 : pb.dx >= pb.dy ? 0 : 1;
        const u = a === 0 ? 1 : 0, v = a === 2 ? 1 : 2;
        if (sb.min[u] <= pb.min[u] + 0.05 && pb.max[u] <= sb.max[u] + 0.05
          && sb.min[v] <= pb.min[v] + 0.05 && pb.max[v] <= sb.max[v] + 0.05
          && sb.min[a] <= pb.max[a] + 0.05 && pb.min[a] <= sb.max[a] + 0.05) hits++;
      }
      if (hits >= 3) found.add(i);
    }
  }
  if (!found.size || found.size >= solids.length) return [];   // never strip every solid of a standalone connector
  return [...found].sort((a, b) => a - b);
}
/** Copy `geo` without the solids at `drop`, keeping the same coordinate frame (no re-centring) and remapping the kept solids' vertex ranges. */
export function withoutSolids(geo: THREE.BufferGeometry, solids: Solid[], drop: Iterable<number>): { geo: THREE.BufferGeometry; solids: Solid[] } {
  const omit = new Set(drop), kept: Solid[] = [], remap = new Int32Array(geo.attributes.position.count).fill(-1);
  let total = 0;
  for (let i = 0; i < solids.length; i++) {
    if (omit.has(i)) continue;
    const s = solids[i];
    kept.push({ name: s.name, start: total, count: s.count });
    for (let v = 0; v < s.count; v++) remap[s.start + v] = total + v;
    total += s.count;
  }
  const out = new THREE.BufferGeometry();
  for (const [key, attr] of Object.entries(geo.attributes)) {
    const item = attr.itemSize, src = attr.array as Float32Array;
    const arr = new (src.constructor as new (n: number) => Float32Array)(total * item);
    let at = 0;
    for (let i = 0; i < solids.length; i++) {
      if (omit.has(i)) continue;
      const s = solids[i];
      arr.set(src.subarray(s.start * item, (s.start + s.count) * item), at * item);
      at += s.count;
    }
    out.setAttribute(key, new THREE.BufferAttribute(arr, item, attr.normalized));
  }
  if (geo.index) {
    const src = geo.index.array, tri: number[] = [];
    for (let t = 0; t < src.length; t += 3) {
      const a = remap[src[t]], b = remap[src[t + 1]], c = remap[src[t + 2]];
      if (a >= 0 && b >= 0 && c >= 0) tri.push(a, b, c);
    }
    out.setIndex(new THREE.BufferAttribute(new Uint32Array(tri), 1));
  }
  out.userData.solids = kept;
  out.computeBoundingBox();
  return { geo: out, solids: kept };
}

const wallCode = (longX: boolean, axis: 0 | 1, sign: 1 | -1): -2 | -3 | -7 | -8 => (axis === 0) === longX ? (sign > 0 ? -2 : -3) : (sign > 0 ? -7 : -8);
const rectPlan = (x0: number, x1: number, y0: number, y1: number) => [x0, y0, x1, y0, x1, y1, x0, y1];
const boxesTouch = (a: [number, number, number, number], b: [number, number, number, number], pad = 0) => a[0] <= b[1] + pad && b[0] <= a[1] + pad && a[2] <= b[3] + pad && b[2] <= a[3] + pad;
function hull2D(pts: [number, number][]): number[] {
  const cross = (o: [number, number], a: [number, number], b: [number, number]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const chain = (arr: [number, number][]) => {
    const s = [...arr].sort((a, b) => a[0] - b[0] || a[1] - b[1]), h: [number, number][] = [];
    for (const half of [s, [...s].reverse()]) {
      const from = h.length;
      for (const q of half) { while (h.length - from >= 2 && cross(h[h.length - 2], h[h.length - 1], q) <= 1e-9) h.pop(); h.push(q); }
      h.pop();
    }
    return h;
  };
  let cand = pts;
  if (pts.length > 256) {
    let e0 = pts[0], e1 = pts[0], e2 = pts[0], e3 = pts[0], e4 = pts[0], e5 = pts[0], e6 = pts[0], e7 = pts[0];
    for (let i = 1; i < pts.length; i++) {
      const q = pts[i], s = q[0] + q[1], d = q[0] - q[1];
      if (q[0] < e0[0] || q[0] === e0[0] && q[1] < e0[1]) e0 = q;
      if (q[0] > e4[0] || q[0] === e4[0] && q[1] > e4[1]) e4 = q;
      if (q[1] < e2[1]) e2 = q; if (q[1] > e6[1]) e6 = q;
      if (s < e1[0] + e1[1]) e1 = q; if (s > e5[0] + e5[1]) e5 = q;
      if (d > e3[0] - e3[1]) e3 = q; if (d < e7[0] - e7[1]) e7 = q;
    }
    const oct = chain([e0, e1, e2, e3, e4, e5, e6, e7]);
    if (oct.length >= 3) cand = pts.filter(q => { for (let k = 0; k < oct.length; k++) if (cross(oct[k], oct[(k + 1) % oct.length], q) <= 1e-6) return true; return false; });
  }
  const h = chain(cand);
  return h.length >= 3 ? h.flat() : [];
}
/** A part's extra openings beyond its main `port`, and its display glass when one is identified: by solid name first, else by shape
 *  (islands higher than the screen for buttons, overhanging blocks at the four board edges for sockets). Called after wants() has turned `geo`. */
export function bitsOf(geo: THREE.BufferGeometry, solids: Solid[] = [], port = 0, bare = false, own = false, keepBits = false): { bits: Bit[]; portBits: Bit[]; glass?: Float32Array } {
  geo.computeBoundingBox();
  const p = geo.attributes.position as THREE.BufferAttribute, pa = p.array, idx = geo.index, ia = idx?.array, b = geo.boundingBox!;
  const partDx = b.max.x - b.min.x, partDy = b.max.y - b.min.y, longX = partDx > partDy;
  const triCount = idx ? idx.count : p.count;
  const sboxes = solidBoxes(geo, solids);
  const { boardSet, boardIdx } = boardSolids(solids, sboxes, partDx * partDy);
  const B = boardIdx >= 0 ? sboxes[boardIdx]! : undefined;
  const bx0 = B ? B.min[0] : b.min.x + run(geo, 0, -1, ([across]) => across < 0.8);
  const bx1 = B ? B.max[0] : b.max.x - run(geo, 0, 1, ([across]) => across < 0.8);
  const by0 = B ? B.min[1] : b.min.y + run(geo, 1, -1, ([across]) => across < 0.8);
  const by1 = B ? B.max[1] : b.max.y - run(geo, 1, 1, ([across]) => across < 0.8);
  // outer envelope of the PCB and any overhanging display/glass panel (larger than PCB, non-bit): past is measured past this so overhanging glass is never trimmed
  let hx0 = bx0, hx1 = bx1, hy0 = by0, hy1 = by1;
  if (B && solids.length > 1) for (let i = 0; i < solids.length; i++) {
    const sb = sboxes[i];
    if (sb && !boardSet.has(i) && (sb.area >= B.area && !isBitName(solids[i].name) || DISPLAY_RE.test(solids[i].name) && sb.area >= 0.35 * partDx * partDy)) {
      hx0 = Math.min(hx0, sb.min[0]); hx1 = Math.max(hx1, sb.max[0]); hy0 = Math.min(hy0, sb.min[1]); hy1 = Math.max(hy1, sb.max[1]);
    }
  }
  const pastOf = (sb: Box, ax: 0 | 1, sg: 1 | -1) => Math.max(0, sg > 0 ? sb.max[ax] - (ax === 0 ? hx1 : hy1) : (ax === 0 ? hx0 : hy0) - sb.min[ax]);
  // without a separate board solid, find the board's top face from the widest horizontal slab (down face + up face 0.6 to 3.2 mm apart) below the top
  let boardTop = B?.max[2];
  if (boardTop === undefined && triCount >= 3) {
    type Plane = { area: number; x0: number; x1: number; y0: number; y1: number };
    const upP = new Map<number, Plane>(), dnP = new Map<number, Plane>();
    const addP = (m: Map<number, Plane>, z: number, area: number, ax: number, ay: number, cx: number, cy: number, dx: number, dy: number) => {
      const k = Math.round(z * 10) / 10, cur = m.get(k) ?? { area: 0, x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity };
      cur.area += area; cur.x0 = Math.min(cur.x0, ax, cx, dx); cur.x1 = Math.max(cur.x1, ax, cx, dx); cur.y0 = Math.min(cur.y0, ay, cy, dy); cur.y1 = Math.max(cur.y1, ay, cy, dy);
      m.set(k, cur);
    };
    for (let t = 0; t < triCount; t += 3) {
      const a = 3 * (ia ? ia[t] : t), c = 3 * (ia ? ia[t + 1] : t + 1), d = 3 * (ia ? ia[t + 2] : t + 2);
      const ax = pa[a], ay = pa[a + 1], az = pa[a + 2], cx = pa[c], cy = pa[c + 1], cz = pa[c + 2], dx = pa[d], dy = pa[d + 1], dz = pa[d + 2];
      const ux = cx - ax, uy = cy - ay, uz = cz - az, vx = dx - ax, vy = dy - ay, vz = dz - az;
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, len = Math.hypot(nx, ny, nz);
      if (len > 1e-6 && Math.abs(nz) / len > 0.98) addP(nz > 0 ? upP : dnP, (az + cz + dz) / 3, len / 2, ax, ay, cx, cy, dx, dy);
    }
    const partArea = partDx * partDy;
    let best = 0;
    for (const [zt, u] of upP) {
      if (zt >= b.max.z - 0.3 || (u.x1 - u.x0) * (u.y1 - u.y0) < 0.3 * partArea) continue;
      for (const [zb, d] of dnP) {
        const thick = zt - zb;
        if (thick >= 0.6 && thick <= 3.2 && u.area + d.area > best) { best = u.area + d.area; boardTop = zt; }
      }
    }
  }
  const faceZ = boardTop ?? (b.min.z + b.max.z) / 2;
  const boardAt = B && B.max[2] - B.min[2] <= 2 ? solids[boardIdx] : undefined;   // the board, where it is a solid of its own and no thicker than a board is (a thicker one is a bare part's body): its faces are never a socket
  type RawBit = Bit & { drop?: true };
  const bits: RawBit[] = [];
  let glass: Float32Array | undefined;
  let matched = false;

  // ---- named solids pass (+ shape-only mic detection)
  if (solids.length) {
    type Hit = { kind: Bit['kind']; wall?: -2 | -3 | -7 | -8; box: [number, number, number, number]; lo: number; hi: number; pts: [number, number][]; past: number; down?: true; what?: string; drop?: true };
    const dispSolids: { s: Solid; top: number }[] = [];
    const hits: Hit[] = [], extraHits: Hit[] = [];
    const pushHit = (list: Hit[], h: Hit, anyWhat = false) => {
      const same = list.find(e => e.kind === h.kind && e.wall === h.wall && (anyWhat || e.what === h.what) && boxesTouch(e.box, h.box));
      if (same && !h.down) {
        same.box = [Math.min(same.box[0], h.box[0]), Math.max(same.box[1], h.box[1]), Math.min(same.box[2], h.box[2]), Math.max(same.box[3], h.box[3])];
        same.lo = Math.min(same.lo, h.lo); same.hi = Math.max(same.hi, h.hi); for (let k = 0; k < h.pts.length; k++) same.pts.push(h.pts[k]);
        same.past = Math.max(same.past, h.past);
        if (!same.what && h.what) same.what = h.what;
        if (!h.drop) delete same.drop;
      } else list.push(h);
    };
    for (let i = 0; i < solids.length; i++) {
      if (boardSet.has(i)) continue;
      const s = solids[i], sb = sboxes[i];
      if (!sb) continue;
      const named = !isUnnamed(s.name);
      if (named && DISPLAY_RE.test(s.name)) {
        if (sb.max[2] > faceZ + 0.05) { dispSolids.push({ s, top: sb.max[2] }); matched = true; }
        continue;
      }
      const rule = named ? BIT_RULES.find(([, re]) => re.test(s.name)) : undefined;
      const extraNamed = !rule && named && EXTRA_SOCKET_RE.test(s.name);
      if (solids.length === 1 && (rule?.[0] === 'socket' || extraNamed)) { matched = true; continue; }   // a single solid is the whole part, not a socket mounted on a board
      const oldTact = !rule && !extraNamed && named && OLD_TACT_RE.test(s.name);
      const looseMic = !rule && !extraNamed && !oldTact && micShaped(sb, faceZ, B?.min[2], false);
      const tightMic = looseMic && micShaped(sb, faceZ, B?.min[2], true);
      const kind: Bit['kind'] | undefined = rule ? rule[0] : extraNamed ? 'socket' : oldTact ? 'button' : looseMic ? 'mic' : undefined;
      const drop: true | undefined = !keepBits && (oldTact || (looseMic && !tightMic)) ? true : undefined;
      if (!kind) continue;
      const near = [
        { d: bx1 - sb.max[0], axis: 0 as const, sign: 1 as const },
        { d: sb.min[0] - bx0, axis: 0 as const, sign: -1 as const },
        { d: by1 - sb.max[1], axis: 1 as const, sign: 1 as const },
        { d: sb.min[1] - by0, axis: 1 as const, sign: -1 as const },
      ].sort((x, y) => x.d - y.d)[0];
      let wall: -2 | -3 | -7 | -8 | undefined;
      if (kind === 'socket') {
        if (near.d > 1.5) continue;                                        // inboard socket: cable stays inside
        wall = wallCode(longX, near.axis, near.sign);
      } else if (kind === 'button') {
        if (near.d < -0.1) wall = wallCode(longX, near.axis, near.sign);   // side button overhanging the board edge
        else if (sb.max[2] <= faceZ + 0.05) continue;                      // underside
      } else if (kind === 'switch') {
        if (near.d <= 1.5) wall = wallCode(longX, near.axis, near.sign);
        else if (sb.max[2] <= faceZ + 0.05) continue;
      }
      // a buzzer or mic on the back (the PyBadge's, the PyPortals', the MagTag's: opposite the screen) is heard through the floor; a light or
      // sensor there is not seen. A reverse-mount light sensor looks up through a hole in its board, its top just under the board's face
      const down = kind !== 'button' && kind !== 'switch' && kind !== 'socket' && sb.max[2] <= faceZ + (kind === 'sensor' ? -0.3 : 0.05) || undefined;
      if (down && kind !== 'sound' && kind !== 'mic') continue;
      if (rule || extraNamed || oldTact) matched = true;
      const pts: [number, number][] = [];
      for (let v = s.start * 3, end = (s.start + s.count) * 3; v < end; v += 3) pts.push([pa[v], pa[v + 1]]);
      const box: [number, number, number, number] = [sb.min[0], sb.max[0], sb.min[1], sb.max[1]];
      // merge multi-body solids of the same component (e.g. switch body + plunger, USB shell + tongue) when their footprints overlap
      const what = kind === 'socket' ? SOCKET_NAMES.find(([, re]) => re.test(s.name))?.[0] : undefined;
      pushHit(extraNamed ? extraHits : hits, { kind, wall, box, lo: sb.min[2], hi: sb.max[2], pts, past: wall ? pastOf(sb, near.axis, near.sign) : 0, down, what, ...(drop && { drop }) });
    }
    // Unnamed / generic SOLID-* edge sockets on a multi-solid board (e.g. 5723 USB-A host, 4755 barrel jack, Waveshare USB4105).
    // Appended after `hits` so existing bit indices (saved link `off` masks) never shift.
    let found4105 = false;
    if (B && solids.length > 1 && !bare && !own) {
      for (let i = 0; i < solids.length; i++) {
        if (boardSet.has(i)) continue;
        const s = solids[i], sb = sboxes[i];
        if (!sb || !isGenericSolid(s.name) || sb.area >= 0.35 * B.area) continue;
        const near = [
          { d: bx1 - sb.max[0], axis: 0 as const, sign: 1 as const },
          { d: sb.min[0] - bx0, axis: 0 as const, sign: -1 as const },
          { d: by1 - sb.max[1], axis: 1 as const, sign: 1 as const },
          { d: sb.min[1] - by0, axis: 1 as const, sign: -1 as const },
        ].sort((x, y) => x.d - y.d)[0];
        const across = near.axis === 0 ? sb.dy : sb.dx, depth = near.axis === 0 ? sb.dx : sb.dy, tall = sb.dz;
        const is4105 = near.d <= 0.5 && usb4105(across, depth, tall);
        const isJstPh = across >= 7.8 && across <= 12.0 && Math.abs(tall - 4.8) <= 0.15;
        const isProtruding = matched && !isJstPh && near.d <= -0.3 && across >= 5 && across <= 18 && tall >= 2.5 && tall <= 14;
        if (!is4105 && !isProtruding) continue;
        const wall = wallCode(longX, near.axis, near.sign);
        const box: [number, number, number, number] = [sb.min[0], sb.max[0], sb.min[1], sb.max[1]];
        if (hits.some(h => h.wall === wall && boxesTouch(h.box, box))) continue;
        const pts: [number, number][] = [];
        for (let v = s.start * 3, end = (s.start + s.count) * 3; v < end; v += 3) pts.push([pa[v], pa[v + 1]]);
        pushHit(extraHits, { kind: 'socket', wall, box, lo: sb.min[2], hi: sb.max[2], pts, past: pastOf(sb, near.axis, near.sign), what: is4105 ? 'USB-C' : undefined }, true);
        if (is4105) found4105 = true;
      }
    }
    if (found4105) matched = true;
    for (const h of extraHits) if (!h.what && h.wall) h.what = socketByShape((h.wall > -4) === longX ? h.box[3] - h.box[2] : h.box[1] - h.box[0], h.hi - h.lo);
    if (dispSolids.length && triCount >= 3) {
      for (let i = 1; i < dispSolids.length; i++) if (dispSolids[i].s.start < dispSolids[i - 1].s.start) throw new Error('dispSolids must be sorted by start');
      const out: number[] = [], dLo = dispSolids[0].s.start, dHi = dispSolids[dispSolids.length - 1].s.start + dispSolids[dispSolids.length - 1].s.count;
      for (let t = 0; t < triCount; t += 3) {
        const i0 = ia ? ia[t] : t;
        if (i0 < dLo || i0 >= dHi) continue;
        const d = dispSolids.length === 1 ? dispSolids[0] : dispSolids.find(({ s }) => i0 >= s.start && i0 < s.start + s.count);
        if (!d) continue;
        const a = 3 * i0, c = 3 * (ia ? ia[t + 1] : t + 1), e = 3 * (ia ? ia[t + 2] : t + 2), zMin = d.top - 1.2;
        if (pa[a + 2] <= zMin || pa[c + 2] <= zMin || pa[e + 2] <= zMin) continue;
        const ax = pa[a], ay = pa[a + 1], cx = pa[c], cy = pa[c + 1], dx = pa[e], dy = pa[e + 1];
        if ((cx - ax) * (dy - ay) - (cy - ay) * (dx - ax) > 1e-6) out.push(ax, ay, cx, cy, dx, dy);
      }
      if (out.length) glass = new Float32Array(out);
    }
    for (const h of [...hits, ...extraHits]) {
      const plan = hull2D(h.pts);
      bits.push({ kind: h.kind, plan: plan.length ? plan : rectPlan(h.box[0], h.box[1], h.box[2], h.box[3]), lo: h.lo, hi: h.hi, ...(h.wall ? { wall: h.wall, past: h.past } : {}), ...(h.down ? { down: h.down } : {}), ...(h.what ? { what: h.what } : {}), on: true, ...(h.drop && { drop: true as const }) });
    }
  }

  // ---- shape fallback when all solids are unnamed or nothing matched
  if (!matched) {
    // (b) sockets at each of the four board edges: anything on the board's top face reaching within 0.5 mm of the edge or past it, 5 to 16 mm
    // across and 2.5 to 9 mm tall. Flush counts: the CYD's USB-C ends 0.00 mm from its board's edge (GrabCAD file, measured 2026-12-17); the board's
    // own faces are left out by height (above its top or under a 1.6 mm board's bottom: a CYD's sockets are on its back, its screen up), not by
    // sticking past, so they cannot swallow the socket into one edge-long run
    // Grouped by triangle span along the edge (not bare vertices: a box face has vertices only at its two corners).
    const edgeBoxes: [number, number, number, number][] = [];
    for (const [axis, sign, edge, opp] of [[0, 1, bx1, bx0], [0, -1, bx0, bx1], [1, 1, by1, by0], [1, -1, by0, by1]] as const) {
      type Span = { stick: number; cLo: number; cHi: number; zLo: number; zHi: number };
      const spans: Span[] = [];
      for (let t = 0; t < triCount; t += 3) {
        const i0 = ia ? ia[t] : t;
        if (boardAt && i0 >= boardAt.start && i0 < boardAt.start + boardAt.count) continue;   // a 1.8 mm board's bottom edge (the Nice Nano's) is past the 1.75 below, and would join its socket into one edge-long run
        let stick = -Infinity, cLo = Infinity, cHi = -Infinity, zLo = Infinity, zHi = -Infinity;
        for (let k = 0; k < 3; k++) {
          const v = 3 * (ia ? ia[t + k] : t + k), x = pa[v], y = pa[v + 1], z = pa[v + 2];
          const at = axis === 0 ? x : y, cv = axis === 0 ? y : x;
          stick = Math.max(stick, sign * (at - edge));
          cLo = Math.min(cLo, cv); cHi = Math.max(cHi, cv); zLo = Math.min(zLo, z); zHi = Math.max(zHi, z);
        }
        if (stick > -0.5 && (zHi > faceZ + 0.15 || zLo < faceZ - 1.75 || !!boardAt && stick > 0.05)) spans.push({ stick, cLo, cHi, zLo, zHi });
      }
      if (!spans.length) continue;
      spans.sort((u, w) => u.cLo - w.cLo);
      const clusters: Span[] = [spans[0]];
      for (let k = 1; k < spans.length; k++) {
        const prev = clusters.at(-1)!, cur = spans[k];
        if (cur.cLo <= prev.cHi + 0.5) {
          prev.stick = Math.max(prev.stick, cur.stick); prev.cHi = Math.max(prev.cHi, cur.cHi);
          prev.zLo = Math.min(prev.zLo, cur.zLo); prev.zHi = Math.max(prev.zHi, cur.zHi);
        } else clusters.push(cur);
      }
      for (const cl of clusters) {
        const across = cl.cHi - cl.cLo, tall = cl.zHi - cl.zLo;
        if (cl.stick > -0.5 && across >= 5 && across <= 16 && tall >= 2.5 && tall <= 9) {
          const inner = sign > 0 ? Math.max(opp, edge - 4) : Math.min(opp, edge + 4), outer = edge + sign * cl.stick;
          const x0 = axis === 0 ? Math.min(inner, outer) : cl.cLo, x1 = axis === 0 ? Math.max(inner, outer) : cl.cHi;
          const y0 = axis === 0 ? cl.cLo : Math.min(inner, outer), y1 = axis === 0 ? cl.cHi : Math.max(inner, outer);
          edgeBoxes.push([x0, x1, y0, y1]);
          if (bare) continue;
          const what = socketByShape(across, tall);
          bits.push({ kind: 'socket', plan: rectPlan(x0, x1, y0, y1), lo: cl.zLo, hi: cl.zHi, wall: wallCode(longX, axis, sign), past: Math.max(0, cl.stick), ...(what ? { what } : {}), on: true });
        }
      }
    }

    // (a) buttons above the glass: up-facing flat faces at every height above the board's top face, grouped into islands
    if (boardTop !== undefined && triCount >= 3) {
      type Tri = { z: number; hi: number; area: number; ax: number; ay: number; cx: number; cy: number; dx: number; dy: number; i0: number };
      const tris: Tri[] = [], zCut = boardTop + 0.15;
      for (let t = 0; t < triCount; t += 3) {
        const i0 = ia ? ia[t] : t, a = 3 * i0, c = 3 * (ia ? ia[t + 1] : t + 1), d = 3 * (ia ? ia[t + 2] : t + 2);
        const az = pa[a + 2], cz = pa[c + 2], dz = pa[d + 2];
        if (az <= zCut || cz <= zCut || dz <= zCut) continue;
        const ax = pa[a], ay = pa[a + 1], cx = pa[c], cy = pa[c + 1], dx = pa[d], dy = pa[d + 1];
        const ux = cx - ax, uy = cy - ay, uz = cz - az, vx = dx - ax, vy = dy - ay, vz = dz - az;
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, len = Math.hypot(nx, ny, nz);
        if (len > 1e-6 && nz / len > 0.98) tris.push({ z: (az + cz + dz) / 3, hi: Math.max(az, cz, dz), area: len / 2, ax, ay, cx, cy, dx, dy, i0 });
      }
      if (tris.length) {
        tris.sort((u, w) => u.z - w.z);
        const bands: Tri[][] = [[tris[0]]];
        for (let k = 1; k < tris.length; k++) {
          if (tris[k].z - tris[k - 1].z > 0.25) bands.push([tris[k]]); else bands.at(-1)!.push(tris[k]);
        }
        type Isle = { area: number; z: number; hi: number; lo: number; box: [number, number, number, number]; tris: number[]; pts: [number, number][] };
        const islands: Isle[] = [];
        for (const band of bands) {
          const par = band.map((_, i) => i), find = (i: number): number => par[i] === i ? i : (par[i] = find(par[i]));
          const unite = (a: number, b: number) => { const ra = find(a), rb = find(b); if (ra !== rb) par[rb] = ra; };
          const seen = new Map<string, number>();
          band.forEach((tr, k) => {
            for (const [x, y] of [[tr.ax, tr.ay], [tr.cx, tr.cy], [tr.dx, tr.dy]]) {
              const key = `${Math.round(x * 20)},${Math.round(y * 20)}`, prev = seen.get(key);
              if (prev !== undefined) unite(prev, k); else seen.set(key, k);
            }
          });
          const comps = new Map<number, Isle>();
          band.forEach((tr, k) => {
            const r = find(k), cur = comps.get(r) ?? { area: 0, z: 0, hi: -Infinity, lo: boardTop!, box: [Infinity, -Infinity, Infinity, -Infinity], tris: [], pts: [] };
            cur.area += tr.area; cur.z += tr.z * tr.area; cur.hi = Math.max(cur.hi, tr.hi);
            cur.box = [Math.min(cur.box[0], tr.ax, tr.cx, tr.dx), Math.max(cur.box[1], tr.ax, tr.cx, tr.dx), Math.min(cur.box[2], tr.ay, tr.cy, tr.dy), Math.max(cur.box[3], tr.ay, tr.cy, tr.dy)];
            cur.tris.push(tr.ax, tr.ay, tr.cx, tr.cy, tr.dx, tr.dy);
            cur.pts.push([tr.ax, tr.ay], [tr.cx, tr.cy], [tr.dx, tr.dy]);
            comps.set(r, cur);
          });
          // merge coplanar pieces of one component in the same height band whose 2D boxes overlap
          const merged: Isle[] = [];
          for (const c of comps.values()) {
            c.z /= c.area;
            const hit = merged.find(m => boxesTouch(m.box, c.box, 0.15));
            if (hit) {
              hit.z = (hit.z * hit.area + c.z * c.area) / (hit.area + c.area); hit.area += c.area; hit.hi = Math.max(hit.hi, c.hi);
              hit.box = [Math.min(hit.box[0], c.box[0]), Math.max(hit.box[1], c.box[1]), Math.min(hit.box[2], c.box[2]), Math.max(hit.box[3], c.box[3])];
              hit.tris.push(...c.tris); hit.pts.push(...c.pts);
            } else merged.push(c);
          }
          islands.push(...merged);
        }
        // biggest island is the glass; tie-break nearly equal areas (stacked layers of an LCD) by highest z
        islands.sort((u, w) => Math.abs(w.area - u.area) > 0.01 * Math.max(w.area, u.area) ? w.area - u.area : w.z - u.z);
        const main = islands[0], boardArea = Math.max(1, (bx1 - bx0) * (by1 - by0));
        if (main && main.area >= 0.2 * boardArea) {
          glass = new Float32Array(main.tris);
          const btns: Isle[] = [];
          for (const isle of islands.slice(1)) {
            if (isle.z <= main.z + 0.2 || isle.area < 1.5 || isle.area >= 60) continue;
            if (edgeBoxes.some(eb => boxesTouch(eb, isle.box))) continue;            // already a wall socket
            const hit = btns.find(bt => boxesTouch(bt.box, isle.box));               // body + plunger stacked on one button
            if (hit) {
              hit.hi = Math.max(hit.hi, isle.hi); hit.pts.push(...isle.pts);
              hit.box = [Math.min(hit.box[0], isle.box[0]), Math.max(hit.box[1], isle.box[1]), Math.min(hit.box[2], isle.box[2]), Math.max(hit.box[3], isle.box[3])];
            } else btns.push({ ...isle, pts: [...isle.pts] });
          }
          const isStepped = (bt: Isle) => {
            const [x0, x1, y0, y1] = bt.box;
            let tx0 = Infinity, tx1 = -Infinity, ty0 = Infinity, ty1 = -Infinity, lx0 = Infinity, lx1 = -Infinity, ly0 = Infinity, ly1 = -Infinity;
            for (const tr of tris) {
              const mx = (tr.ax + tr.cx + tr.dx) / 3, my = (tr.ay + tr.cy + tr.dy) / 3;
              if (mx < x0 - 0.1 || mx > x1 + 0.1 || my < y0 - 0.1 || my > y1 + 0.1) continue;
              if (tr.z >= bt.hi - 0.25) { tx0 = Math.min(tx0, tr.ax, tr.cx, tr.dx); tx1 = Math.max(tx1, tr.ax, tr.cx, tr.dx); ty0 = Math.min(ty0, tr.ay, tr.cy, tr.dy); ty1 = Math.max(ty1, tr.ay, tr.cy, tr.dy); }
              else { lx0 = Math.min(lx0, tr.ax, tr.cx, tr.dx); lx1 = Math.max(lx1, tr.ax, tr.cx, tr.dx); ly0 = Math.min(ly0, tr.ay, tr.cy, tr.dy); ly1 = Math.max(ly1, tr.ay, tr.cy, tr.dy); }
            }
            return lx1 > lx0 && tx1 > tx0 && (tx1 - tx0) * (ty1 - ty0) < 0.72 * (lx1 - lx0) * (ly1 - ly0);
          };
          const btnMeta = btns.map(bt => {
            const dx = bt.box[1] - bt.box[0], dy = bt.box[3] - bt.box[2], mx = Math.max(dx, dy), mn = Math.min(dx, dy);
            const basicDrop = mn < 1.35 || mx > 16 || mx / Math.max(0.01, mn) > 2.8 || dx >= 0.92 * partDx || dy >= 0.92 * partDy;
            return { bt, mx, mn, basicDrop };
          });
          const cands = btnMeta.filter(c => !c.basicDrop);
          // count candidates after size/shape rejections; keep a uniform bank of identical flat buttons (same height & footprint) even when >= 5
          const uniformBank = cands.length > 0
            && Math.max(...cands.map(c => c.bt.hi)) - Math.min(...cands.map(c => c.bt.hi)) <= 0.4
            && Math.max(...cands.map(c => c.mx)) / Math.min(...cands.map(c => c.mx)) <= 1.25
            && Math.max(...cands.map(c => c.mn)) / Math.min(...cands.map(c => c.mn)) <= 1.25;
          for (const { bt, basicDrop } of btnMeta) {
            const drop = !keepBits && (basicDrop || (cands.length >= 5 && !uniformBank && !isStepped(bt)));
            const plan = hull2D(bt.pts);
            bits.push({ kind: 'button', plan: plan.length ? plan : rectPlan(bt.box[0], bt.box[1], bt.box[2], bt.box[3]), lo: boardTop, hi: bt.hi, on: true, ...(drop && { drop: true as const }) });
          }
        }
      }
    }
  }

  const kept = bits.filter(bit => !(own && (bit.kind === 'socket' || bit.kind === 'button')));
  const pre = kept.filter(bit => !(bit.wall && bit.wall === port));
  const live = pre.reduce<Bit[]>((out, bit, i) => {
    if (bit.drop) return out;
    const { drop: _, ...clean } = bit;
    out.push(out.length === i ? clean : { ...clean, idx: i });
    return out;
  }, []);
  const portBits = [-2, -3, -7, -8].includes(port) ? kept.filter(bit => !bit.drop && bit.wall === port).map(({ drop: _, ...clean }) => clean) : [];
  return { bits: live, portBits, glass };
}
const bitKey = (b: Bit) => `${b.kind}:${b.wall ?? ''}:${b.plan.map(v => v.toFixed(0)).join()}`;
/** Re-run bitsOf after a port or header change, preserving any extra openings the user turned off. */
export const remeasureBits = (geo: THREE.BufferGeometry, solids: Solid[] | undefined, q: { port: number; loose?: boolean; stem?: number; bits?: Bit[]; portBits?: Bit[]; glass?: Float32Array; bare?: boolean; keepBits?: boolean }, jack = false) => {
  const off = new Set(q.bits?.filter(b => !b.on).map(bitKey)), found = !q.loose && q.stem === undefined ? bitsOf(geo, solids, q.port, !!q.bare, jack, !!q.keepBits) : undefined;
  q.bits = found?.bits.length ? found.bits : undefined; q.portBits = found?.portBits.length ? found.portBits : undefined; q.glass = found?.glass ?? (geo.index ? glassOf(geo) : undefined);
  for (const b of q.bits ?? []) if (off.has(bitKey(b))) b.on = false;        // the openings turned off stay off
};
/** How far in from one end of its box a part stays narrow. `narrow` is asked, at each depth, of how much of the box's other two sides
 *  everything from that end down to there spans (as shares, lower axis first). */
export function run(geo: THREE.BufferGeometry, axis: number, sign: number, narrow: (shares: number[]) => boolean) {
  const p = geo.attributes.position, count = p.count;
  if (!count) return 0;
  const b = geo.boundingBox!, a0 = axis === 0 ? 1 : 0, a1 = axis === 2 ? 1 : 2;
  const sz0 = b.max.getComponent(a0) - b.min.getComponent(a0), sz1 = b.max.getComponent(a1) - b.min.getComponent(a1);
  const edge = (sign > 0 ? b.max : b.min).getComponent(axis), opp = (sign > 0 ? b.min : b.max).getComponent(axis);
  const raw = p.array, item = p.itemSize, span = Math.abs(edge - opp);
  let lo0 = Infinity, hi0 = -Infinity, lo1 = Infinity, hi1 = -Infinity;
  if (!(span > 0) || !Number.isFinite(span)) {
    for (let i = 0; i < count; i++) {
      const base = i * item, v0 = raw[base + a0], v1 = raw[base + a1];
      if (v0 < lo0) lo0 = v0; if (v0 > hi0) hi0 = v0;
      if (v1 < lo1) lo1 = v1; if (v1 > hi1) hi1 = v1;
      if (!narrow([(hi0 - lo0) / sz0, (hi1 - lo1) / sz1])) return Math.abs(edge - raw[base + axis]);
    }
    return 0;
  }
  const SLABS = 64, minK = -sign * edge, inv = SLABS / span;
  const counts = new Uint32Array(SLABS), offsets = new Uint32Array(SLABS + 1), order = new Uint32Array(count);
  for (let i = 0; i < count; i++) {
    let s = ((-sign * raw[i * item + axis] - minK) * inv) | 0;
    if (s < 0) s = 0; else if (s >= SLABS) s = SLABS - 1;
    counts[s]++;
  }
  for (let s = 0; s < SLABS; s++) offsets[s + 1] = offsets[s] + counts[s];
  const cursor = offsets.slice(0, SLABS);
  for (let i = 0; i < count; i++) {
    let s = ((-sign * raw[i * item + axis] - minK) * inv) | 0;
    if (s < 0) s = 0; else if (s >= SLABS) s = SLABS - 1;
    order[cursor[s]++] = i;
  }
  for (let s = 0; s < SLABS; s++) {
    const start = offsets[s], end = offsets[s + 1];
    if (start === end) continue;
    const sub = order.subarray(start, end);
    sub.sort((i, j) => sign * (raw[j * item + axis] - raw[i * item + axis]));
    for (let k = 0; k < sub.length; k++) {
      const base = sub[k] * item, v0 = raw[base + a0], v1 = raw[base + a1];
      if (v0 < lo0) lo0 = v0; if (v0 > hi0) hi0 = v0;
      if (v1 < lo1) lo1 = v1; if (v1 > hi1) hi1 = v1;
      if (!narrow([(hi0 - lo0) / sz0, (hi1 - lo1) / sz1])) return Math.abs(edge - raw[base + axis]);
    }
  }
  return 0;
}
/** Turn a knob or stick stem up, and say where its stem starts (in its own frame). The stem is the end that stays narrow longest:
 *  under a third of the footprint (pins and lugs are spread out, so they do not count). A shorter plunger (under 3 mm, as on a short
 *  tactile switch laid flat by toGeo) still stands up when only its own end of the axis is narrow (legs stick out both ways) and that
 *  end is compact, not a ridge or housing edge (aspect at most 2:1: a knob's pointer line is 3.3:1, a roller encoder's side rib 2.7:1). */
function stand(geo: THREE.BufferGeometry) {
  const runs = [0, 1, 2].map(a => [1, -1].map(s => run(geo, a, s, ([u, w]) => u * w < 1 / 3)));
  let [long, axis, sign] = [0, 1, 2].flatMap(a => [[runs[a][0], a, 1], [runs[a][1], a, -1]]).sort((a, b) => b[0] - a[0])[0];
  if (long < 3) {
    const p = geo.attributes.position, b = geo.boundingBox!;
    const compact = (a: number, s: number, v: number) => {
      const edge = (s > 0 ? b.max : b.min).getComponent(a), sides = [0, 1, 2].filter(k => k !== a), lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
      for (let i = 0; i < p.count; i++) if (s * (edge - p.getComponent(i, a)) < v - 0.01) sides.forEach((k, n) => { lo[n] = Math.min(lo[n], p.getComponent(i, k)); hi[n] = Math.max(hi[n], p.getComponent(i, k)); });
      const [u, w] = [hi[0] - lo[0], hi[1] - lo[1]];
      return u > 0 && w > 0 && u <= 2 * w && w <= 2 * u;
    };
    const one = [0, 1, 2].flatMap(a => [[runs[a][0], runs[a][1], a, 1], [runs[a][1], runs[a][0], a, -1]]).filter(([v, o, a, s]) => v > 0.1 && o < 0.05 && compact(a, s, v)).sort((a, b) => b[0] - a[0])[0];
    if (!one) return b.max.z - Math.max(runs[2][0], 0.5);
    [long, , axis, sign] = one;
  }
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
  const p = geo.attributes.position.array, idx = geo.index;
  if (!idx) return new Float32Array();
  const ia = idx.array, nTri = Math.floor(idx.count / 3), nVert = Math.floor(p.length / 3);
  const keys = new Float64Array(nTri), area = new Map<number, number>();
  for (let f = 0; f < nTri; f++) {
    const a = 3 * ia[3 * f], b = 3 * ia[3 * f + 1], c = 3 * ia[3 * f + 2];
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const nz = ux * vy - uy * vx, l = Math.hypot(nz, uy * vz - uz * vy, uz * vx - ux * vz);
    if (l && Math.abs(nz) / l > 0.999) {
      const k = Math.sign(nz) * (Math.round(p[a + 2] * 100) + 1e6);
      keys[f] = k;
      area.set(k, (area.get(k) ?? 0) + l / 2);
    }
  }
  const MASK = 4095, SHIFT = 2097152, SPAN = 4194304, ESTRIDE = 67108864;
  let vHead: Int32Array | undefined, vNext: Int32Array | undefined, tHead: Int32Array | undefined, tNext: Int32Array | undefined;
  const ensureGrid = () => {
    if (vHead) return;
    vHead = new Int32Array(MASK + 1).fill(-1); vNext = new Int32Array(nVert);
    for (let v = 0; v < nVert; v++) {
      const bk = ((Math.floor(p[3 * v] * 0.25) * 73856093) ^ (Math.floor(p[3 * v + 1] * 0.25) * 19349663)) & MASK;
      vNext[v] = vHead[bk]; vHead[bk] = v;
    }
    tHead = new Int32Array(MASK + 1).fill(-1); tNext = new Int32Array(nTri);
    for (let f = 0; f < nTri; f++) {
      if (!keys[f]) continue;
      const a = 3 * ia[3 * f], b = 3 * ia[3 * f + 1], c = 3 * ia[3 * f + 2];
      const bk = ((Math.floor((p[a] + p[b] + p[c]) / 12) * 73856093) ^ (Math.floor((p[a + 1] + p[b + 1] + p[c + 1]) / 12) * 19349663)) & MASK;
      tNext[f] = tHead[bk]; tHead[bk] = f;
    }
  };
  for (const [best] of [...area].sort((a, b) => b[1] - a[1]).slice(0, 6)) {
    // its outline's edges (on one triangle only), by position: each face of the file is its own mesh, so a shared edge is not a shared index
    const vMap = new Map<number, number>(), vBig = new Map<string, number>(), vxs: number[] = [], vys: number[] = [];
    const vidOf = (i: number) => {
      const qx = Math.round(p[3 * i] * 1e3) || 0, qy = Math.round(p[3 * i + 1] * 1e3) || 0;
      if (qx > -SHIFT && qx < SHIFT && qy > -SHIFT && qy < SHIFT) {
        const pk = (qx + SHIFT) * SPAN + (qy + SHIFT);
        let id = vMap.get(pk);
        if (id === undefined) { id = vxs.length; vMap.set(pk, id); vxs.push(qx / 1e3); vys.push(qy / 1e3); }
        return id;
      }
      const sk = `${qx},${qy}`;
      let id = vBig.get(sk);
      if (id === undefined) { id = vxs.length; vBig.set(sk, id); vxs.push(qx / 1e3); vys.push(qy / 1e3); }
      return id;
    };
    const edges = new Map<number, number>(), next = new Map<number, number[]>(), out: number[] = [];
    for (let f = 0; f < nTri; f++) {
      if (keys[f] !== best) continue;
      const v0 = vidOf(ia[3 * f]), v1 = vidOf(ia[3 * f + 1]), v2 = vidOf(ia[3 * f + 2]);
      const e0 = v0 < v1 ? v0 * ESTRIDE + v1 : v1 * ESTRIDE + v0;
      const e1 = v1 < v2 ? v1 * ESTRIDE + v2 : v2 * ESTRIDE + v1;
      const e2 = v2 < v0 ? v2 * ESTRIDE + v0 : v0 * ESTRIDE + v2;
      edges.set(e0, (edges.get(e0) ?? 0) + 1); edges.set(e1, (edges.get(e1) ?? 0) + 1); edges.set(e2, (edges.get(e2) ?? 0) + 1);
    }
    for (const [e, n] of edges) if (n === 1) {
      const v = e % ESTRIDE, u = (e - v) / ESTRIDE;
      (next.get(u) ?? next.set(u, []).get(u)!).push(v); (next.get(v) ?? next.set(v, []).get(v)!).push(u);
    }
    const seen = new Uint8Array(vxs.length), z = (Math.abs(best) - 1e6) / 100, side = Math.sign(best), bkList = new Int32Array(9);
    for (const start of next.keys()) {
      if (seen[start]) continue;
      const todo = [start];
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, len = 0;
      while (todo.length) {
        const u = todo.pop()!;
        if (seen[u]) continue;
        seen[u] = 1; len++;
        const x = vxs[u], y = vys[u];
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (y < y0) y0 = y; if (y > y1) y1 = y;
        const nb = next.get(u)!;
        for (let k = 0; k < nb.length; k++) todo.push(nb[k]);
      }
      const d = x1 - x0, h = y1 - y0, cx = (x1 + x0) / 2, cy = (y1 + y0) / 2;
      if (d > 6 || Math.abs(d - h) > 0.15 || len < 8) continue;
      ensureGrid();
      const rad = d / 2 + 0.01, gx0 = Math.floor((cx - rad) * 0.25), gx1 = Math.floor((cx + rad) * 0.25), gy0 = Math.floor((cy - rad) * 0.25), gy1 = Math.floor((cy + rad) * 0.25);
      let nBk = 0;
      for (let gx = gx0; gx <= gx1; gx++) for (let gy = gy0; gy <= gy1; gy++) {
        const bk = ((gx * 73856093) ^ (gy * 19349663)) & MASK;
        let dup = false;
        for (let k = 0; k < nBk; k++) if (bkList[k] === bk) { dup = true; break; }
        if (!dup) bkList[nBk++] = bk;
      }
      let far = z, r = d / 2;
      for (let k = 0; k < nBk; k++) for (let v = vHead![bkList[k]]; v >= 0; v = vNext![v]) {
        const into = side * (z - p[3 * v + 2]);
        if (into <= 0.05 || into >= 3) continue;
        const at = Math.hypot(p[3 * v] - cx, p[3 * v + 1] - cy);
        if (at < rad) { if (at < r) r = at; if (into > side * (z - far)) far = p[3 * v + 2]; }
      }
      let shut = false;
      const shutR = r - 0.1;
      if (shutR > 0) for (let k = 0; k < nBk && !shut; k++) for (let f = tHead![bkList[k]]; f >= 0; f = tNext![f]) {
        const a = 3 * ia[3 * f], dz = side * (z - p[a + 2]);
        if (dz <= -0.05 || dz >= 3) continue;
        const b = 3 * ia[3 * f + 1], c = 3 * ia[3 * f + 2];
        if (Math.hypot((p[a] + p[b] + p[c]) / 3 - cx, (p[a + 1] + p[b + 1] + p[c + 1]) / 3 - cy) < shutR) { shut = true; break; }
      }
      if (!shut && Math.abs(far - z) >= 0.5 && 2 * r >= 1.95 && 2 * r <= 3.6) out.push(cx, cy, 2 * r, Math.min(z, far), Math.max(z, far));
    }
    if (out.length >= 10) return new Float32Array(out);
  }
  return new Float32Array();
}

/** Does part `o` stand over (or level with the tip of) button `b`'s plunger? Tested against `o`'s own turned box, not its world AABB. */
export function covers(o: { mesh: THREE.Mesh }, b: { mesh: THREE.Mesh; points: Float32Array; stem?: number }) {
  if (o === b || b.stem === undefined) return false;
  o.mesh.updateMatrix(); b.mesh.updateMatrix();
  const s = bounds(b.points, b.stem + 0.1);
  if (!Number.isFinite(s.min[0])) return false;
  const og = o.mesh.geometry.boundingBox ?? (o.mesh.geometry.computeBoundingBox(), o.mesh.geometry.boundingBox!);
  const ob = og.clone().applyMatrix4(o.mesh.matrix);
  const box8 = (a: number[], c: number[]) => [0, 1, 2, 3, 4, 5, 6, 7].map(i => new THREE.Vector3(i & 1 ? c[0] : a[0], i & 2 ? c[1] : a[1], i & 4 ? c[2] : a[2]));
  const stemW = box8(s.min, s.max).map(v => v.applyMatrix4(b.mesh.matrix));
  const tip = Math.max(...stemW.map(v => v.z));
  if (ob.max.z < tip - 0.01) return false;
  const lo = tip - 0.01, hi = ob.max.z + 1;
  const col = [0, 1, 2, 3].flatMap(i => [lo, hi].map(z => new THREE.Vector3(stemW[i].x, stemW[i].y, z)));
  const invO = o.mesh.matrix.clone().invert();
  const cb = new THREE.Box3().setFromPoints(col.map(v => v.applyMatrix4(invO)));
  if (cb.max.x <= og.min.x || cb.min.x >= og.max.x || cb.max.y <= og.min.y || cb.min.y >= og.max.y || cb.max.z <= og.min.z || cb.min.z >= og.max.z) return false;
  const invB = b.mesh.matrix.clone().invert();
  const oInB = new THREE.Box3().setFromPoints(box8([og.min.x, og.min.y, og.min.z], [og.max.x, og.max.y, og.max.z]).map(v => v.applyMatrix4(o.mesh.matrix).applyMatrix4(invB)));
  return oInB.max.x > s.min[0] && oInB.min.x < s.max[0] && oInB.max.y > s.min[1] && oInB.min.y < s.max[1];
}

/** The faces of a button that reach under its underside (its legs and pegs), as loose triangles in its own frame, each cut off at the
 *  underside: what a post up to the underside has to keep out of (geom.ts). A face that crosses the underside is cut where it crosses. */
export function lowFaces(v: ArrayLike<number>, ix: ArrayLike<number> | undefined, under: number) {
  const n = ix ? ix.length : v.length / 3, out: number[] = [];
  for (let t = 0; t < n; t += 3) {
    const c = [0, 1, 2].map(k => { const i = 3 * (ix ? ix[t + k] : t + k); return [v[i], v[i + 1], v[i + 2]]; });
    if (!c.some(a => a[2] < under - 0.01) || !c.every(a => a.every(Number.isFinite))) continue;
    // the part of it at or under the underside: each corner that is, and the point on each edge that crosses
    const kept = c.flatMap((a, k) => {
      const b = c[(k + 1) % 3], f = (under - a[2]) / (b[2] - a[2]);
      return [...(a[2] <= under ? [a] : []), ...((a[2] <= under) !== (b[2] <= under) ? [[a[0] + f * (b[0] - a[0]), a[1] + f * (b[1] - a[1]), under]] : [])];
    });
    for (let k = 1; k + 1 < kept.length; k++) out.push(...kept[0], ...kept[k], ...kept[k + 1]);
  }
  return new Float32Array(out);
}
