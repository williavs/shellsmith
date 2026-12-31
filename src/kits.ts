// Power setups: the parts a keyboard needs to run, picked off the shelf and put in place together, with what plugs into what.
// Every part is Adafruit's own CAD file. The openings are which end of THAT file the socket is on (looked at, not guessed).
import * as THREE from 'three';
import { isDeferring, onBuilt, rebuild, settled } from './build';
import { seat, seated } from './hardware';
import { fromShelf, pcbJack, PCB_JACK, select, setHeaders, stock } from './parts';
import { PRESETS } from './boards';
import { label, onPcb } from './geom';
import { $, S, ownKeys, parts, waiting, whole } from './state';
import { arrange } from './spot';
import { segment } from './ui';
import { BATTERY, BUILDS } from './builds';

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
  'Wireless, Pro Micro footprint (nice!nano v2, 500 mAh)': {
    parts: [['Nice Nano', -2, 'mcu'], ['1578 500mAh battery', 0], ['805 slide switch', -8]],
    note: `The nice!nano charges its battery over USB-C with no separate charger board: wire the battery's negative lead to B- and its positive lead through the slide switch to B+. The zip carries a ZMK shield pinned for nice_nano. ${SPLIT}`,
  },
  'Wireless, thumb-sized (Seeed XIAO BLE, 500 mAh)': {
    parts: [['Seeed XIAO (SAMD21, RP2040, nRF52840, ESP32-C3 / S3 outline)', -3, 'mcu'], ['1578 500mAh battery', 0], ['805 slide switch', -8]],
    note: `The XIAO nRF52840 charges its battery over USB-C from the BAT+ / BAT- pads on its back (wire BAT+ through the slide switch). It has 11 pins (D0 to D10), enough for splits up to 11 wires a half (6x4 or 6x5); the zip carries a ZMK shield pinned for the XIAO nRF52840 only (the SAMD21, RP2040 and ESP32 XIAOs share the outline, not the pins). ${SPLIT}`,
  },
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
let pending = 0, active = '';                                                        // setups asked for and not yet in: the keys' own reseat and held-height refit wait for them
export const setup = (name: string) => {
  const token = {};
  pending++; active = name; waiting.add(token);
  return (queue = queue.then(() => put(name)).then(() => select()).catch(            // a setup is put in whole: nothing left in hand
    e => { note.textContent = `Could not put in ${name}: ${e}`; console.error(e); })
    .finally(() => { pending--; waiting.delete(token); if (!waiting.size) rebuild(isDeferring()); }));
};
async function put(name: string) {
  const kit = kits()[name], id = S.p.mode === 'box' ? '' : S.p.preset;
  if (!kit || pending > 1) return;                                                   // stale (other mode) or superseded by a newer queued setup: skip
  for (const q of [...parts]) if (q.src && KIT_PARTS.has(q.src)) q.drop();           // a setup replaces the last one: two controllers in one case is never what was meant
  rebuild(); await settled();                                                        // the seats are measured from the keys as they are now
  if (pending > 1) return;
  note.textContent = kit.note + (id ? { pcb: ' The controller and jack sit where this board\u2019s own PCB has them.', usual: ' This board has no open PCB file to measure, so the controller and jack sit in the commonest arrangement: beside the top of the inner column, both out the back.', under: ' This board\u2019s keys sit in wells, so the parts go under them.', one: ' A one-piece board has no inner edge to put it beside: the controller goes behind the top row (under it, where the case is tall enough), USB out the back.' }[seated(id)] : '');
  try { for (const [i, [shelf, port, role, behind]] of kit.parts.entries()) {      // one at a time: each finds its spot beside the last
    if (pending > 1) return;
    loading(`Putting in ${name}`, i, kit.parts.length, shelf);
    const to = id && role ? onBoard(seat(id, PRESETS[id].keys, S.last!.all ?? S.last!.keys, S.p.pitch, role), role) : undefined;
    // on its own PCB the jack is the board's: the panel-mount one is 27.6 long, reaches under the inner keys and would hang below the board
    if (role === 'jack' && to && onPcb(S.p)) await pcbJack({ port, to }); else await fromShelf(shelf, { ...(port === undefined ? {} : { port }), behind, to });
  } } finally { loaded(); seatedAt = keysAt(); }
}
/** On its own PCB a controller stands 2.5 over the board on low sockets and a jack sits on it: the seat's 4th number (spot.ts). */
const onBoard = (to: number[] | undefined, role: string) => to && onPcb(S.p) ? [...to, role === 'mcu' ? 2.5 : 0] : to;
export const hasSetup = () => pending > 0 || parts.some(q => q.src && KIT_PARTS.has(q.src));
/** Take the setup out, queued behind any still going in. */
const clear = () => (active = '', queue = queue.then(() => { for (const q of [...parts]) if (q.src && KIT_PARTS.has(q.src)) q.drop(); note.textContent = ''; rebuild(); }));

// a keyboard's power is two questions, not a list: wired or wireless, and for wireless the battery. Split or one piece the board already
// says (a split gets the jack between its halves); the typing deck's own setup comes with that board (main.ts reseat)
const conn = $<HTMLSelectElement>('#conn'), battery = $<HTMLSelectElement>('#battery'), FEATHER = '4062-nRF52830-Feather';
const WIRELESS: Record<string, string> = { 500: 'Wireless (Feather nRF52840, 500 mAh)', 1200: 'Wireless, bigger battery (Feather nRF52840, 1200 mAh)' };
const has = (shelf: string) => parts.some(q => q.src === shelf);
const WIRED = () => whole() ? 'Wired, USB-C (KB2040)' : 'Wired split (KB2040 + TRS jack)';
/** The setup in now, read off its parts (a link reopened has the parts, not the name). */
function inUse() {
  if (pending > 0 && active) return active.startsWith('Wired') ? WIRED() : active === DECK ? WIRELESS[500] : active;
  if (has('5302 KB2040')) return WIRED();
  if (has(FEATHER)) return WIRELESS[has('258 1200mAh lipo') ? 1200 : 500];                // the deck's own set, off the deck, is the plain wireless one
  if (has('Nice Nano')) return 'Wireless, Pro Micro footprint (nice!nano v2, 500 mAh)';
  if (has('Seeed XIAO (SAMD21, RP2040, nRF52840, ESP32-C3 / S3 outline)')) return 'Wireless, thumb-sized (Seeed XIAO BLE, 500 mAh)';
  if (has('4481 ItsyBitsy nRF52840')) return 'Wireless, separate charger (ItsyBitsy nRF52840 + USB-C charger, 500 mAh)';
  if (has('4410 Micro Lipo USBC')) return 'Battery power for your own controller (USB-C charger, 500 mAh)';
}
/** The board or its wiring changed: the setup in goes back in on the new seats (a split's wired one gains its jack, a one-piece's loses it);
 *  with none, the board's usual one. */
export const reseat = () => setup(S.p.preset === 'shellsmith/deck' ? DECK : inUse() ?? WIRED());   // the deck's setup is part of that board
// the keys moved (a slider, a board unlocked into your own layout): the setup moves with them, or it is left standing where the old keys were.
// One reseat at a time: it reads the keys as they are when it runs, so a slider's many builds need only the one queued
const keysAt = () => [S.last, ...(S.last && ownKeys(S.last) ? [S.last.left!] : [])].map(h => h?.keys.map(k => `${k.x.toFixed(1)},${k.y.toFixed(1)}`).join(' ') ?? '').join('//') + (S.p.soft > 0 ? `|s${S.p.soft}|${S.p.finish}` : '');
let seatedAt = '';
onBuilt.push(() => {
  if (S.p.mode === 'box' || pending || !hasSetup() || keysAt() === seatedAt) return;
  if (!seatedAt) { seatedAt = keysAt(); return; }   // a link reopened: its parts are where it put them
  reseat();
});
conn.onchange = () => { if (conn.value === 'none') clear(); else setup(conn.value === 'wired' ? WIRED() : WIRELESS[battery.value]); };
battery.onchange = () => setup(WIRELESS[battery.value]);
$('#kitNice').onclick = () => setup('Wireless, Pro Micro footprint (nice!nano v2, 500 mAh)');
$('#kitXiao').onclick = () => setup('Wireless, thumb-sized (Seeed XIAO BLE, 500 mAh)');
$('#kitItsy').onclick = () => setup('Wireless, separate charger (ItsyBitsy nRF52840 + USB-C charger, 500 mAh)');
$('#kitOwn').onclick = () => setup('Battery power for your own controller (USB-C charger, 500 mAh)');
const shows = [segment(conn), segment(battery)];
// what is in, read off the parts themselves, so a link reopened shows its own setup: after every build, as parts come and go
onBuilt.push(() => {
  if (pending) return;
  conn.value = has('5302 KB2040') ? 'wired' : hasSetup() ? 'wireless' : 'none';
  battery.value = has('258 1200mAh lipo') ? '1200' : '500';
  $('#batteryBox').hidden = !(has(FEATHER) && !has('3842 3xAA Battery'));       // the Feather's own battery: the deck runs on AAs
  shows.forEach(f => f());
});
pick.onchange = () => { const name = pick.value; pick.selectedIndex = 0; setup(name); };   // an enclosure's: each a different source, so a list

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
    if (under && BATTERY.test(under.name)) throw new Error(`${shelf} is stacked on a battery: a battery holds nothing`);
    if (flip) q.mesh.rotateX(Math.PI);
    const box = (m: THREE.Mesh) => (m.updateMatrix(), m.geometry.boundingBox!.clone().applyMatrix4(m.matrix));   // as it stands, flipped or not
    if (under) {
      // boards that plug together do it through their headers (a PiTFT on a Pi's 40-pin header: the 5 mm gaps in builds.ts are a header's);
      // one laid flat on another (a DevKit on a panel's back, gap 0; a Pi on a PiSugar's pogo pins, 0.5) is wired, so stays bare
      if (gap >= 2) { setHeaders(under, true); setHeaders(q, true); }
      const long = (m: typeof q.mesh) => { const b = m.geometry.boundingBox!; return b.max.x - b.min.x > b.max.y - b.min.y; };
      q.mesh.rotation.z = under.mesh.rotation.z + (long(q.mesh) === long(under.mesh) ? 0 : Math.PI / 2);   // long side over long side: each file has its own axes
      q.mesh.position.set(under.mesh.position.x, under.mesh.position.y, q.mesh.position.z + box(under.mesh).max.z + gap - box(q.mesh).min.z);
      if (flush) {
        // the socket's end of the part under it, or of this part when that one has none (a SuperMini on a battery: its USB at the battery's
        // edge, not 20 mm in): along its long side, + for end A (-2), - for end B (-3) (spot.ts facing)
        const end = [under, q].find(x => x.port === -2 || x.port === -3);
        if (!end) throw new Error(`${shelf} is flush with a part, but neither has a socket at an end`);
        const b = end.mesh.geometry.boundingBox!, s = end.port === -2 ? 1 : -1;
        const dir = new THREE.Vector3(...(b.max.x - b.min.x > b.max.y - b.min.y ? [s, 0, 0] : [0, s, 0]) as [number, number, number]).applyEuler(end.mesh.rotation).round();
        const reach = (m: THREE.Mesh) => { m.updateMatrix(); const box = m.geometry.boundingBox!.clone().applyMatrix4(m.matrix); return dir.dot(dir.x + dir.y > 0 ? box.max : box.min); };   // how far it reaches that way, in the plate's frame
        q.mesh.position.addScaledVector(dir, end === q ? Math.max(0, reach(under.mesh) - reach(q.mesh)) : reach(under.mesh) - reach(q.mesh));   // its own socket only ever out: one already past the edge stays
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
