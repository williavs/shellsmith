// Where a board's real PCB has its controller and its jack, so a hand-wired build of it puts them in the same place.
// Each seat is [key, across, up, faces]: the preset key it is nearest, how far from that key's centre in key widths (minus = toward the
// other half), and for a jack whether it faces the back (0) or the other half (1). A controller's USB always faces the back.
// Measured off each board's own KiCad file by tools/hardware.py: the switch footprints are matched to the preset's keys (the fit is the
// number after the repo, in key widths: under 0.1 is a clean match), then the controller and jack footprints are read off.
import { PRESETS } from './boards.ts';

type Seat = [key: number, across: number, up: number, faces?: number];
type Board = { mcu: Seat; jack: Seat };
const MEASURED: Record<string, Board> = {
  'lily58/rev1': { mcu: [0, -1.05, -0.3], jack: [0, -1.76, 0.22] },                       // kata0510/Lily58 Pro, 0.03
  'sofle/rev1': { mcu: [0, -1.05, -0.31], jack: [12, -1.36, 0.08, 1] },                   // josefadamcik/SofleKeyboard v1, 0.07
  'zmk/jorne': { mcu: [7, -1.06, 0.38], jack: [13, -1.21, -0.17, 1] },                    // joric/jorne, 0.02
  'crkbd/rev1': { mcu: [6, -1.04, 0.34], jack: [12, -1.18, -0.16, 1] },                   // foostan/crkbd v3-final corne-cherry, 0.025
  'ferris/sweep': { mcu: [10, -1.02, 0.31], jack: [10, -1.02, -0.8, 1] },                 // davidphilipbarr/Sweep v2.2, 0.05
  'redox/rev1/base': { mcu: [2, 0, -0.35], jack: [6, 0.03, 0.96] },                       // mattdibi/redox-keyboard rev1, 0.07: the controller is UNDER the number row
  'helix/rev3': { mcu: [0, -1.01, -0.46], jack: [12, -1.12, 0.25, 1] },                   // MakotoKurauchi/helix beta, 0.00
  'ergotravel/rev1': { mcu: [3, 0, -0.38], jack: [0, -0.09, 0.73, 1] },                   // jpconstantineau/ErgoTravel, 0.07: under the keys
  'lets_split/rev2': { mcu: [4, 0, -0.15], jack: [0, 0.48, 0.37] },                       // climbalima/let-s-Split-v2, 0.00: under the keys. The board is the same either way up, so which end is which is my call: the jack toward the other half
  'maple_computing/minidox/rev1': { mcu: [3, 0, -0.19], jack: [1, -0.5, 0.29] },          // That-Canadian/MiniDox_PCB, 0.18: under the keys
  'hillside/46/0_1': { mcu: [6, -1.08, 0.4], jack: [13, -1.66, -1.08, 1] },               // mmccoyd/hillside 46, 0.13
  'draculad': { mcu: [10, -1.5, 0.42], jack: [15, -1.37, -0.68, 1] },                     // mangoiv/draculad, 0.15
  'cantor': { mcu: [6, -1.1, 0.4], jack: [12, -1.55, -0.82, 1] },                         // diepala/cantor, 0.24. Its Blackpill is 20 mm longer than a KB2040: this keeps the USB end where the Blackpill's is
  'beekeeb/piantor': { mcu: [6, -1.25, 0.42], jack: [12, -1.55, -0.82, 1] },              // beekeeb/piantor, 0.24. Same, for its Pico
};
/** Boards whose keys sit in wells: nothing lies beside the keys there, so their parts go under them like any other part. */
const SCULPTED = ['kinesis/kint41', 'zmk/glove80', 'bastardkb/charybdis/3x5/elitec'];

/** Where this board's controller or jack goes: [x, y, quarter turns from facing the back] in the plate's frame. keys: the preset's
 *  [x, y, w, h, thumb]; at: the same keys as built. A board with no measurement gets the Lily58's arrangement, the commonest one: the
 *  controller beside the top of the inner column, the jack beside that, both out the back, clear of whatever keys the board has there. */
export function seat(preset: string, keys: number[][], at: { x: number; y: number }[], pitch: number, role: 'mcu' | 'jack'): [number, number, number] | undefined {
  if (seated(preset) === 'under' || seated(preset) === 'one') return;
  const s = MEASURED[preset]?.[role];
  if (s) return [at[s[0]].x + s[1] * pitch, at[s[0]].y + s[2] * pitch, s[3] ?? 0];
  const top = Math.max(...keys.filter(k => !k[4]).map(k => k[1])), ref = keys.findIndex(k => !k[4] && k[1] === top);
  const inner = (y: number, half: number) => Math.min(...keys.filter(k => Math.abs(k[1] - y) < half + k[3] / 2 + 0.1).map(k => k[0] - k[2] / 2));   // the inner edge of the keys level with it
  const my = top - 0.3, mx = inner(my, 0.87) - 0.55, [x, y] = role === 'mcu' ? [mx, my] : [Math.min(mx - 0.95, inner(top + 0.22, 0.3) - 0.4), top + 0.22];
  return [at[ref].x + (x - keys[ref][0]) * pitch, at[ref].y + (y - keys[ref][1]) * pitch, 0];
}
/** How the seats were come by: read off the board's PCB, the usual arrangement, or none: the parts go under the keys (keys in wells, or a one-piece board, which has no inner side to put them beside). */
export const seated = (preset: string) => PRESETS[preset]?.one ? 'one' : preset in MEASURED ? 'pcb' : SCULPTED.includes(preset) ? 'under' : 'usual';
