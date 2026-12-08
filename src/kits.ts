// Power setups: the parts a keyboard needs to run, picked off the shelf and put in place together, with what plugs into what.
// Every part is Adafruit's own CAD file. The openings are which end of THAT file the socket is on (looked at, not guessed).
import * as THREE from 'three';
import { onBuilt, rebuild, settled } from './build';
import { seat, seated } from './hardware';
import { fromShelf, pcbJack, PCB_JACK, select, stock } from './parts';
import { PRESETS } from './boards';
import { label, onPcb } from './geom';
import { $, S, parts, whole } from './state';
import { arrange } from './spot';
import { segment } from './ui';

type Kit = { parts: [shelf: string, port?: number, role?: 'mcu' | 'jack', behind?: number][]; note: string };   // no port: the part's kind decides (kind.ts)
export const DECK = 'Typing deck (Feather nRF52840, 2.9 in e-ink, 3 AA)';
const SPLIT = 'Both halves get the same set (the left is the mirror).';
const KB_KITS: Record<string, Kit> = {
  'Wired, USB-C (KB2040)': {
    parts: [['5302 KB2040', -3, 'mcu']],
    note: 'A USB-C cable from the KB2040 to the computer powers it. One half, or the main half of a split.',
  },
  'Wired split (KB2040 + TRS jack)': {
    parts: [['5302 KB2040', -3, 'mcu'], ['3692 TRS Jack', -2, 'jack']],
    note: `USB-C to the computer on one half; a 3.5 mm cable between the two jacks carries power, ground and one data wire to the other. ${SPLIT}`,
  },
  'Wireless (Feather nRF52840, 500 mAh)': {
    parts: [['4062-nRF52830-Feather', -3, 'mcu'], ['1578 500mAh battery', 0], ['805 slide switch', -8]],
    note: `The battery plugs into the Feather's JST socket and charges whenever its USB is plugged in. The slide switch goes between the EN pin and ground: closed is off. ${SPLIT}`,
  },
  'Wireless, bigger battery (Feather nRF52840, 1200 mAh)': {
    parts: [['4062-nRF52830-Feather', -3, 'mcu'], ['258 1200mAh lipo', 0], ['805 slide switch', -8]],
    note: `The battery plugs into the Feather's JST socket and charges whenever its USB is plugged in. The slide switch goes between the EN pin and ground: closed is off. ${SPLIT}`,
  },
  [DECK]: {
    // as the Neo has them: the screen over the middle of the keys, everything in one row behind them (the 4th number: how far across)
    parts: [['4062-nRF52830-Feather', -3, undefined, 0.93], ['4778 2.9 inch E-Ink Featherwing', undefined, undefined, 0.5], ['5346-MCP23017-Expander', undefined, undefined, 0.76], ['3842 3xAA Battery', 0, undefined, 0.12], ['805 slide switch', -8]],
    note: 'The screen is a FeatherWing: it plugs onto the Feather, or, laid apart as here, takes 3V, GND, SCK, MOSI, MISO and its ECS and DC pins by wire. 61 keys are 5 rows and 14 columns, more pins than the Feather has left beside the screen, so the columns go on the expander (two wires, SDA and SCL). The AA pack goes through the slide switch and a diode to the Feather\u2019s USB pin, never its battery socket: that one charges, and AA cells must not be charged. The cells change from inside: the bottom plate is the lid.',
  },
  // a controller with no charger of its own gets one: the Feather above charges its battery itself, an ItsyBitsy (or a Pico) does not
  'Wireless, separate charger (ItsyBitsy nRF52840 + USB-C charger, 500 mAh)': {
    parts: [['4481 ItsyBitsy nRF52840', undefined, 'mcu'], ['4410 Micro Lipo USBC'], ['1578 500mAh battery', 0], ['805 slide switch', -8]],
    note: `The ItsyBitsy cannot charge a battery, so a charger board rides along inside: battery into the charger's JST socket, the charger's BAT pad through the slide switch to the ItsyBitsy's BAT pin. Two USB sockets come out through the wall: the charger's to charge, the ItsyBitsy's to flash and to type over a cable. ${SPLIT}`,
  },
  'Battery power for your own controller (USB-C charger, 500 mAh)': {
    parts: [['4410 Micro Lipo USBC'], ['1578 500mAh battery', 0], ['805 slide switch', -8]],
    note: `For a controller with no charging of its own (a Pico, a Pro Micro): drop its STEP file on the model. The battery plugs into the charger; the charger's BAT pad goes through the slide switch to the controller's battery or VSYS pin. The charger's own USB-C comes out through the wall, for charging. A controller that charges its battery itself (a Feather, a nice!nano, a XIAO BLE) needs none of this. Other chargers: search the shelf for "charger". ${SPLIT}`,
  },
};

// an enclosure's power: what it plugs into or runs from, and what makes the voltage the parts want. The parts' own sockets face a wall
const OUT_NOTE = 'Its socket comes out through the wall.';
const BOX_KITS: Record<string, Kit> = {
  'USB-C, 5 V (USB-C breakout)': { parts: [['4090 USB C Breakout']], note: `5 V from any USB-C charger or computer: its VBUS and GND pads to your board's 5V and GND. ${OUT_NOTE}` },
  'USB-C Power Delivery, 5 to 20 V (HUSB238)': { parts: [['5991 HUSB238 USBC']], note: `Asks a USB-C PD charger for the voltage you set on the board (5, 9, 12, 15 or 20 V): for LED strips, motors, a 12 V fan. Its OUT pads to your load. ${OUT_NOTE}` },
  'DC barrel jack, 7 to 21 V in, 5 V out (MPM3610 buck)': { parts: [['610 DC Jack'], ['4739 MPM3610 5V Buck']], note: `A 2.1 mm barrel plug from a wall adapter (7 to 21 V) into the jack; the jack to the buck's VIN and GND; the buck's 5V and GND (up to 1.2 A) to your parts. ${OUT_NOTE}` },
  'LiPo, 3.7 V (USB-C charger, 500 mAh, slide switch)': { parts: [['4410 Micro Lipo USBC'], ['1578 500mAh battery', 0], ['805 slide switch', -8]], note: `The battery plugs into the charger; the charger's BAT pad through the slide switch to your board's battery pin (3.7 V, 4.2 full). The charger's USB-C comes out through the wall to charge.` },
  'LiPo, 5 V out (PowerBoost 1000C, 2200 mAh, slide switch)': { parts: [['2465 Adafruit PowerBoost 1000C Rev B'], ['1781 2200mAh Battery', 0], ['805 slide switch', -8]], note: `Charges the battery from its USB and boosts it to 5 V (up to 1 A) at the same time. The slide switch goes between its EN pin and GND: closed is off. Its USB comes out through the wall to charge.` },
  'Four AA, 6 V (holder, slide switch)': { parts: [['830 Battery Holder 4xAA', 0], ['805 slide switch', -8]], note: `Four AA cells, 6 V fresh (4.8 V with rechargeables): the holder's red lead through the slide switch to your board's VIN. If your holder has a switch of its own, take the slide switch out. The cells change from inside: a screwed bottom plate is the easy lid.` },
  'Solar and USB, LiPo (USB / solar charger, 2000 mAh)': { parts: [['4755 USB Solar Charger'], ['2000mAh Battery', 0]], note: `A 5 to 6 V solar panel's leads come in through a hole you add (Hole, 2 mm, on any part, or drill it); the charger tops the battery up from the sun or its USB. Its LOAD pads to your board (3.7 V).` },
  '18650 cell, 3.7 V (holder, USB-C charger, slide switch)': { parts: [['Battery: BatteryHolder_Keystone_1042_1x18650', 0], ['4410 Micro Lipo USBC'], ['805 slide switch', -8]], note: `One protected 18650 cell (KiCad's Keystone 1042 holder): the holder to the charger's BAT pads, the charger's BAT through the slide switch to your board. The charger's USB-C comes out through the wall to charge.` },
};
const kits = () => S.p.mode === 'box' ? BOX_KITS : KB_KITS;
const KIT_PARTS = new Set([...Object.values(KB_KITS), ...Object.values(BOX_KITS)].flatMap(k => k.parts.map(p => p[0])).concat(PCB_JACK));
const pick = $<HTMLSelectElement>('#power'), note = $('#powerNote');
/** The setups on offer: a keyboard's or an enclosure's. */
export function fillKits() { pick.replaceChildren(new Option('Add power…'), ...Object.keys(BOX_KITS).map(k => new Option(k))); note.textContent = ''; }
/** Put a setup in, in place of the last one. On a board, the controller and jack take the board's own seats; everything else finds room.
 *  Setups queue: one asked for while another is still fetching its parts runs after it (and replaces it), so they never interleave. */
let queue = Promise.resolve();
// the card over the model while a build's or setup's parts come in, one at a time (a big STEP takes seconds to fetch and read): which, how many done
const card = $('#loading'), bar = card.querySelector('progress')!;
const loading = (what: string, i: number, n: number, shelf: string) => { card.hidden = false; card.querySelector('span')!.textContent = `${what.replace(/ \(.*\)$/, '')}: ${label(shelf)}, part ${i + 1} of ${n}`; bar.value = i / n; };
const loaded = () => { card.hidden = true; };
// a setup that fails says so and the queue goes on: chained onto a rejection, every later pick would silently do nothing
export const setup = (name: string) => (queue = queue.then(() => put(name)).then(() => select()).catch(   // a setup is put in whole: nothing left in hand
  e => { note.textContent = `Could not put in ${name}: ${e}`; console.error(e); }));
async function put(name: string) {
  const kit = kits()[name], id = S.p.mode === 'box' ? '' : S.p.preset;
  if (!kit) return;                                                                  // asked for in the other mode (a keyboard's reseat, queued, then switched to an enclosure): stale
  for (const q of [...parts]) if (q.src && KIT_PARTS.has(q.src)) q.drop();           // a setup replaces the last one: two controllers in one case is never what was meant
  rebuild(); await settled();                                                        // the seats are measured from the keys as they are now
  note.textContent = kit.note + (id ? { pcb: ' The controller and jack sit where this board\u2019s own PCB has them.', usual: ' This board has no open PCB file to measure, so the controller and jack sit in the commonest arrangement: beside the top of the inner column, both out the back.', under: ' This board\u2019s keys sit in wells, so the parts go under them.', one: ' A one-piece board has no inner edge to put it beside: the controller goes behind the top row (under it, where the case is tall enough), USB out the back.' }[seated(id)] : '');
  try { for (const [i, [shelf, port, role, behind]] of kit.parts.entries()) {      // one at a time: each finds its spot beside the last
    loading(`Putting in ${name}`, i, kit.parts.length, shelf);
    const to = id && role ? onBoard(seat(id, PRESETS[id].keys, S.last!.keys, S.p.pitch, role), role) : undefined;
    // on its own PCB the jack is the board's: the panel-mount one is 27.6 long, reaches under the inner keys and would hang below the board
    if (role === 'jack' && to && onPcb(S.p)) await pcbJack({ port, to }); else await fromShelf(shelf, { ...(port === undefined ? {} : { port }), behind, to });
  } } finally { loaded(); }
}
/** On its own PCB a controller stands 2.5 over the board on low sockets and a jack sits on it: the seat's 4th number (spot.ts). */
const onBoard = (to: number[] | undefined, role: string) => to && onPcb(S.p) ? [...to, role === 'mcu' ? 2.5 : 0] : to;
export const hasSetup = () => parts.some(q => q.src && KIT_PARTS.has(q.src));
/** Take the setup out, queued behind any still going in. */
const clear = () => (queue = queue.then(() => { for (const q of [...parts]) if (q.src && KIT_PARTS.has(q.src)) q.drop(); note.textContent = ''; rebuild(); }));

// a keyboard's power is two questions, not a list: wired or wireless, and for wireless the battery. Split or one piece the board already
// says (a split gets the jack between its halves); the typing deck's own setup comes with that board (main.ts reseat)
const conn = $<HTMLSelectElement>('#conn'), battery = $<HTMLSelectElement>('#battery'), FEATHER = '4062-nRF52830-Feather';
const WIRELESS: Record<string, string> = { 500: 'Wireless (Feather nRF52840, 500 mAh)', 1200: 'Wireless, bigger battery (Feather nRF52840, 1200 mAh)' };
const has = (shelf: string) => parts.some(q => q.src === shelf);
const WIRED = () => whole() ? 'Wired, USB-C (KB2040)' : 'Wired split (KB2040 + TRS jack)';
/** The setup in now, read off its parts (a link reopened has the parts, not the name). */
function inUse() {
  if (has('5302 KB2040')) return WIRED();
  if (has(FEATHER)) return WIRELESS[has('258 1200mAh lipo') ? 1200 : 500];                // the deck's own set, off the deck, is the plain wireless one
  if (has('4481 ItsyBitsy nRF52840')) return 'Wireless, separate charger (ItsyBitsy nRF52840 + USB-C charger, 500 mAh)';
  if (has('4410 Micro Lipo USBC')) return 'Battery power for your own controller (USB-C charger, 500 mAh)';
}
/** The board or its wiring changed: the setup in goes back in on the new seats (a split's wired one gains its jack, a one-piece's loses it);
 *  with none, the board's usual one. */
export const reseat = () => setup(S.p.preset === 'shellsmith/deck' ? DECK : inUse() ?? WIRED());   // the deck's setup is part of that board
conn.onchange = () => { if (conn.value === 'none') clear(); else setup(conn.value === 'wired' ? WIRED() : WIRELESS[battery.value]); };
battery.onchange = () => setup(WIRELESS[battery.value]);
$('#kitItsy').onclick = () => setup('Wireless, separate charger (ItsyBitsy nRF52840 + USB-C charger, 500 mAh)');
$('#kitOwn').onclick = () => setup('Battery power for your own controller (USB-C charger, 500 mAh)');
const shows = [segment(conn), segment(battery)];
// what is in, read off the parts themselves, so a link reopened shows its own setup: after every build, as parts come and go
onBuilt.push(() => {
  conn.value = has('5302 KB2040') ? 'wired' : hasSetup() ? 'wireless' : 'none';
  battery.value = has('258 1200mAh lipo') ? '1200' : '500';
  $('#batteryBox').hidden = !(has(FEATHER) && !has('3842 3xAA Battery'));       // the Feather's own battery: the deck runs on AAs
  shows.forEach(f => f());
});
pick.onchange = () => { const name = pick.value; pick.selectedIndex = 0; setup(name); };   // an enclosure's: each a different source, so a list

// Builds: a whole device people make, put in at once and arranged. Each part: [shelf name, opening (none: its kind decides), the part it
// stacks on (an index into this list), the gap from that part's top, flush: its edge at the end of the part under it that has the socket (a ring
// over a QT Py: the ring reaches back, the USB still meets the wall)]. ponytail: stack gaps are the usual headers less the part below's tallest
// socket (a Feather's USB stands 3.3 over its board, its female headers 8.5), not read off any one build
// flip: turned over before it is stacked (a BFF under its QT Py: its parts face away from the QT Py, its battery socket down)
type Build = { parts: [shelf: string, port?: number, on?: number, gap?: number, flush?: boolean, flip?: boolean][]; note: string };
const BUILDS: Record<string, Build> = {
  'ESP32 Marauder OG, on a battery': { parts: [['258 1200mAh lipo', 0], ['ESP32 Marauder OG', undefined, 0, 1], ['2090 2.8in TFT Cap Touch', -1, 1, 3], ['4410 Micro Lipo USBC'], ['805 slide switch', -8]],
    note: 'A 1200 mAh battery taped under the Marauder board; on it, a 2.8in ILI9341 touch screen on its header, the screen through the top. The battery plugs into the USB-C charger; the charger’s BAT pad, through the slide switch, to the Marauder’s power-in pad (check your revision’s silkscreen).' },
  'Pocket voice assistant (Whisplay HAT, Pi Zero 2 W, PiSugar 3)': { parts: [['258 1200mAh lipo', 0], ['PiSugar 3 battery board', -3, 0, 1], ['Raspberry Pi Zero 2 W', 0, 1, 0.5], ['PiSugar Whisplay HAT', -1, 2, 5]],
    note: 'Bottom to top: the 1200 mAh battery (taped to the floor), the PiSugar 3 (its pogo pins on the Pi’s pads), the Pi Zero 2 W, the Whisplay HAT on the 40-pin header, its screen and buttons through the top. The battery plugs into the PiSugar; charge through its USB-C. The Pi Zero 2 W is Hasanain Shuja’s GrabCAD model, on your own shelf (tools/grabcad.mjs): no openly licensed one exists, so this build is not offered without it.' },
  'LoRa GPS tracker (Feather M0 RFM95, GPS and OLED FeatherWings)': { parts: [['3898 400mAh Battery', 0], ['3178 Feather M0 RFM95', undefined, 0, 1], ['3133 Adafruit Ultimate GPS FeatherWing', 0, 1, 5], ['4650 OLED FeatherWing', -1, 2, 5]],
    note: 'A stack on stacking headers, a 400 mAh battery taped under it: the Feather, the GPS wing, the OLED wing with its screen and buttons through the top. The battery plugs into the Feather, which charges it over its USB. The radio needs an antenna: a 78 mm wire for 915 MHz (82 mm for 868), or a uFL to SMA pigtail out through a hole.' },
  'E-ink weather display (ESP32 Feather V2, 2.9in e-ink wing, BME280)': { parts: [['3898 400mAh Battery', 0], ['5400 ESP32 Feather V2', undefined, 0, 1], ['4778 2.9 inch E-Ink Featherwing', -1, 1, 5], ['Adafruit BME280', 2]],
    note: 'A 400 mAh battery taped under the Feather; the Feather plugs into the back of the e-ink wing; the screen shows through the top. The BME280 sits under a 2 mm hole so it reads the room, not the case. The battery plugs into the Feather, which charges it over its USB.' },
  'NeoPixel lamp (QT Py ESP32-S3, 24 NeoPixel ring)': { parts: [['5426 QT Py ESP32-S3', -2], ['24x NeoPixel Ring 1586', -9, 0, 2, true]],
    note: 'The ring shines up through a window with a clear pane (print it in clear or white, or set a frosted pane in). The QT Py’s USB-C powers both: the ring’s 5V to the QT Py’s 5V, GND to GND, DIN to a data pin.' },
  'LED matrix clock (Matrix Portal S3, 64x32 panel)': { parts: [['5778 Matrix Portal S3', 0], ['5036 RGB Matrix 64x32, 2.5 mm pitch', -1, 0], ['4090 USB C Breakout']],
    note: 'A Tidbyt-style tile: the 64x32 panel’s face through the top, the case stood on its edge. The Matrix Portal plugs straight onto the HUB75 header in the middle of the panel’s back, too far in for its own USB-C to reach a wall, so power comes in through the USB-C breakout in the wall: its VBUS and GND to the panel’s power lead and to the Portal’s screw terminals (feeding 5 V in there is unverified: check Adafruit’s Matrix Portal S3 guide first). Use a 5 V supply of 2 A or more. To program the Portal, open the case and plug into its own USB-C. The Portal is laid under the panel’s back, so the case is deeper than the real stack (on the panel it sits among the standoffs).' },
  'Keyboard handheld (Feather ESP32-S3, 2in TFT, BlackBerry Q10 keyboard)': { parts: [['258 1200mAh lipo', 0], ['5323 Feather ESP32-S3', undefined, 0, 1], ['4311 2in TFT IPS Display', -1], ['BlackBerry Q10 keyboard', -1], ['805 slide switch', -8]],
    note: 'A 1200 mAh battery taped under the Feather; the 2in screen and the BlackBerry Q10 keyboard (as sold on a breakout, I2C) through the top, the Feather’s USB-C out through the wall. The screen takes 3V, GND and SPI; the keyboard 3V, GND, SDA and SCL. The battery’s red lead through the slide switch to the Feather’s JST socket; the Feather charges it over its USB. The keyboard is arturo182’s model of it (CERN-OHL).' },
  'Plant monitor (QT Py ESP32-S3, Lipo Charger BFF, 500 mAh)': { parts: [['1578 500mAh battery', 0], ['5397 Lipo Charger BFF', undefined, 0, 1, false, true], ['5426 QT Py ESP32-S3', undefined, 1, 1.4]],   // 1.4: the header's 2.5 mm spacer between the boards, less the 1.1 the QT Py's diodes hang under its own (5426 STEP)
    note: 'A 500 mAh battery under the Lipo Charger BFF, the QT Py on the BFF (the BFF solders to the QT Py’s back); the battery plugs into the BFF, which charges it over the QT Py’s USB-C, out through the wall. The soil sensor (Adafruit 4026, STEMMA) stays out in the pot: no opening here lets its probe through the case, so its STEMMA QT cable comes in through a hole you add (Hole, 2 mm, on any part, or drill it) to the QT Py’s STEMMA QT socket.' },
  'Meshtastic pocket node (RAK19003 + RAK4631 WisBlock, 500 mAh)': { parts: [['1578 500mAh battery', 0], ['RAK19003 + RAK4631 WisBlock (Meshtastic)', -3, 0, 1], ['Connector Coaxial: SMA_Amphenol_132289_EdgeMount', -2], ['805 slide switch', -8]],
    note: 'A 500 mAh battery taped under the WisBlock; the board’s USB-C out through one end wall, an SMA socket through the other for the antenna, on a u.FL to SMA pigtail from the RAK4631’s LoRa u.FL. Never power the radio up without the antenna on. The battery’s red lead goes through the slide switch to the base board’s battery socket; the board charges it over its USB-C. The board model is from the meshtastic/enclosures repository (CC BY 4.0): its licence is the contributors’ own declaration that the files are theirs to give.' },
  'IoT button (QT Py ESP32-S3, NeoPixel button BFF)': { parts: [['5426 QT Py ESP32-S3'], ['5666 Iot Button NeoPixel BFF', undefined, 0, 1]],
    note: 'The button BFF solders to the QT Py’s back, its button and NeoPixel up through the top; the QT Py’s USB-C out through the wall powers it.' },
};
const builds = $<HTMLSelectElement>('#build');
builds.replaceChildren(new Option('Start from a build…'));
// only the builds every part of which is on the shelf: one needing a part from your own shelf (a GrabCAD model) is not offered without it
stock().then(items => { const have = new Set(items.map(i => i.name)); builds.append(...Object.keys(BUILDS).filter(k => BUILDS[k].parts.every(([p]) => have.has(p))).map(k => new Option(k))); });
/** Every part out, the build's in, stacked as it goes together, then arranged. Undo puts back what was there */
async function putBuild(name: string) {
  const b = BUILDS[name];
  if (!b) return;
  for (const q of [...parts]) q.drop();
  rebuild(); await settled();
  const made: (typeof parts)[number][] = [];
  try { for (const [i, [shelf, port, on, gap = 0, flush, flip]] of b.parts.entries()) {
    loading(`Putting in ${name}`, i, b.parts.length, shelf);
    const n = parts.length;
    await fromShelf(shelf, port === undefined ? {} : { port });
    if (parts.length === n) throw new Error(`${shelf} did not load`);                // fail loud: a build missing a part is not that build
    const q = parts.at(-1)!, under = on === undefined ? undefined : made[on];
    if (flip) q.mesh.rotateX(Math.PI);
    const box = (m: THREE.Mesh) => (m.updateMatrix(), m.geometry.boundingBox!.clone().applyMatrix4(m.matrix));   // as it stands, flipped or not
    if (under) {
      const long = (m: typeof q.mesh) => { const b = m.geometry.boundingBox!; return b.max.x - b.min.x > b.max.y - b.min.y; };
      q.mesh.rotation.z = under.mesh.rotation.z + (long(q.mesh) === long(under.mesh) ? 0 : Math.PI / 2);   // long side over long side: each file has its own axes
      q.mesh.position.set(under.mesh.position.x, under.mesh.position.y, q.mesh.position.z + box(under.mesh).max.z + gap - box(q.mesh).min.z);
      if (flush) {
        // the socket's end of the part under it: along its long side, + for end A (-2), - for end B (-3) (spot.ts facing)
        if (under.port !== -2 && under.port !== -3) throw new Error(`${shelf} is flush with a part with no socket at an end`);
        const b = under.mesh.geometry.boundingBox!, s = under.port === -2 ? 1 : -1;
        const dir = new THREE.Vector3(...(b.max.x - b.min.x > b.max.y - b.min.y ? [s, 0, 0] : [0, s, 0]) as [number, number, number]).applyEuler(under.mesh.rotation).round();
        const reach = (m: THREE.Mesh) => { m.updateMatrix(); const box = m.geometry.boundingBox!.clone().applyMatrix4(m.matrix); return dir.dot(dir.x + dir.y > 0 ? box.max : box.min); };   // how far it reaches that way, in the plate's frame
        q.mesh.position.addScaledVector(dir, reach(under.mesh) - reach(q.mesh));
      }
    }
    made.push(q);
  } } finally { loaded(); }
  arrange();
  const shape = $<HTMLSelectElement>('#shape');                                    // a device reads as a box, not a case hugging each board
  if (S.p.shape !== 'box') { shape.value = 'box'; shape.dispatchEvent(new Event('change')); }
  S.reframe = true; rebuild();
  note.textContent = b.note;
}
builds.onchange = () => { const name = builds.value; builds.selectedIndex = 0; queue = queue.then(() => putBuild(name)).then(() => select()).catch(e => { note.textContent = `Could not put in ${name}: ${e.message ?? e}`; console.error(e); }); };
