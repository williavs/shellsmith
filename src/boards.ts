// Every layout on the page: the boards read from QMK / ZMK (presets.ts, generated), plus our own.
import { PRESETS as READ } from './presets.ts';

// typedeck (cad-lab projects/velvet_fold, velvet_layout.py), right half: 5 columns at its stagger (COL_Y), a 4th key under the middle and ring,
// 3 thumbs on an arc round the thumb's base joint + 1 tucked under it, turned tops-inward. Its 5 deg half yaw is left out (kbgen turns thumbs only)
const TYPEDECK = [
  [0, 0.853], [0, -0.147], [0, -1.147], [1, 1], [1, 0], [1, -1], [2, 1], [2, 0], [2, -1], [2, -2],
  [3, 0.764], [3, -0.236], [3, -1.236], [3, -2.236], [4, 0.276], [4, -0.724], [4, -1.724],
].map(([x, y]) => [x, y, 1, 1, 0, 0]).concat([[-1.104, -3.065, 39.64], [-0.158, -2.474, 24.36], [0.911, -2.152, 9.09], [-0.099, -3.621, 32]].map(([x, y, t]) => [x, y, 1, 1, 1, t]));

// a typing deck in the manner of the AlphaSmart Neo 2 (one slab: full-size keys, a wide screen over them, AA cells): the 60% ANSI's keys,
// run by its own setup (kits.ts DECK). The Neo's own 146 x 38 mm LCD has no catalog part; the widest wide screen on the shelf is 82 mm
export const PRESETS: Record<string, { name: string; keys: number[][]; one?: boolean; slab?: boolean }> = { ...READ, 'willyv3/typedeck': { name: 'typedeck', keys: TYPEDECK }, 'shellsmith/deck': { name: 'Typing deck (60%, screen, AA cells)', keys: READ.dz60.keys, one: true, slab: true } };
