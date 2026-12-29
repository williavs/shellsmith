// The switch matrix: which row and column wire each key sits on, and the same thing as a QMK info.json. Pure, like geom.ts.
import type { Key } from './geom.ts';

/** A [row, col] for every key of one half. Finger keys: columns are the chains of keys linked upward, left to right, rows counted from the
 *  top key down. Thumb keys take the next row, left to right. */
export function matrix(keys: Key[]): [number, number][] {
  const out: [number, number][] = keys.map(() => [0, 0]), fingers = keys.map((_, i) => i).filter(i => !keys[i].thumb);
  const cols = fingers.filter(i => !fingers.some(j => keys[j].up === i))                           // each column's bottom key...
    .map(i => { const chain = [i]; while (keys[chain[0]].up !== undefined) chain.unshift(keys[chain[0]].up!); return chain; })   // ...followed up to its top
    .sort((a, b) => keys[a.at(-1)!].x - keys[b.at(-1)!].x);
  // ponytail: a column broken in two (a gap in a board's grid) becomes two columns; merge by x if a board needs fewer wires
  cols.forEach((chain, c) => chain.forEach((i, r) => { out[i] = [r, c]; }));
  const rows = Math.max(0, ...cols.map(c => c.length)), wide = Math.max(1, cols.length);
  keys.map((_, i) => i).filter(i => keys[i].thumb).sort((a, b) => keys[a].x - keys[b].x).forEach((i, n) => { out[i] = [rows + Math.floor(n / wide), n % wide]; });
  return out;
}

// RP2040 Pro Micro pin maps as QMK names them (qmk_firmware platforms/chibios/converters/promicro_to_{kb2040,sparkfun_pm2040}/_pin_defs.h), down
// the left side then the right. GP0 (D3) is left free and GP1 (D2) carries the link between the halves.
export const QMK_BOARDS = {
  kb2040: ['GP2', 'GP3', 'GP4', 'GP5', 'GP6', 'GP7', 'GP8', 'GP9', 'GP29', 'GP28', 'GP27', 'GP26', 'GP18', 'GP20', 'GP19', 'GP10'],
  promicro_rp2040: ['GP2', 'GP3', 'GP4', 'GP5', 'GP6', 'GP7', 'GP8', 'GP9', 'GP29', 'GP28', 'GP27', 'GP26', 'GP22', 'GP20', 'GP23', 'GP21'],
};
export type QmkBoard = keyof typeof QMK_BOARDS;
export const qmkBoardOf = (names: string[]): QmkBoard | false =>
  names.some(n => /kb2040/i.test(n)) ? 'kb2040' : names.some(n => /pro[ _-]?micro.*rp2040|rp2040.*pro[ _-]?micro|pm2040/i.test(n)) ? 'promicro_rp2040' : false;

/** Both halves as a QMK info.json: the left half first (mirrored), the right half on the rows after it, as QMK splits do. left: the left
 *  half's keys when it has its own (a key removed from one half only); each half is wired on its own, in the matrix size of the larger. With a KB2040 or Pro Micro RP2040
 *  placed the pins are filled in (columns first, the same on both halves); with any other controller every pin
 *  is NO_PIN (QMK's own word for none, so the file is still valid) and yours to replace. Checked against QMK's keyboard.jsonschema, not compiled. */
export function qmkInfo(keys: Key[], pitch: number, mcu: boolean | QmkBoard = false, one = false, left = keys) {
  const board = mcu === true ? 'kb2040' : mcu || undefined, pins = board ? QMK_BOARDS[board] : undefined;
  const L = one ? keys : left, at = matrix(keys), atL = one ? at : matrix(L), rows = Math.max(...at.map(a => a[0]), ...atL.map(a => a[0])) + 1, cols = Math.max(...at.map(a => a[1]), ...atL.map(a => a[1])) + 1;
  const xs = keys.map(k => k.x / pitch), ys = keys.map(k => -k.y / pitch), all = one ? keys : [...keys, ...L], x0 = Math.min(...all.map(k => k.x / pitch)), y0 = Math.min(...all.map(k => -k.y / pitch)), span = Math.max(...all.map(k => k.x / pitch)) - x0, r2 = (v: number) => Math.round(v * 100) / 100;
  const half = (isLeft: boolean) => (isLeft ? L : keys).map((k, i) => ({
    matrix: isLeft ? atL[i] : [at[i][0] + rows, at[i][1]], x: r2(isLeft ? span - (k.x / pitch - x0) : span + 2 + k.x / pitch - x0), y: r2(-k.y / pitch - y0),
    ...(k.w && k.w !== 1 ? { w: k.w } : {}), ...(k.h && k.h !== 1 ? { h: k.h } : {}),
  }));
  // a one-piece board: every key once, no link between halves, so the two serial pins (GP1, GP0) are matrix pins too
  if (one) return {
    keyboard_name: 'shellsmith', manufacturer: 'you', maintainer: 'you', diode_direction: 'COL2ROW',
    ...(board && pins && rows + cols <= pins.length + 2 ? { development_board: board } : {}),
    matrix_pins: pins && rows + cols <= pins.length + 2 ? { cols: [...pins, 'GP1', 'GP0'].slice(0, cols), rows: [...pins, 'GP1', 'GP0'].slice(cols, cols + rows) } : { cols: Array(cols).fill('NO_PIN'), rows: Array(rows).fill('NO_PIN') },
    layouts: { LAYOUT: { layout: keys.map((k, i) => ({ matrix: at[i], x: r2(xs[i] - x0), y: r2(ys[i] - y0), ...(k.w && k.w !== 1 ? { w: k.w } : {}), ...(k.h && k.h !== 1 ? { h: k.h } : {}) })) } },
  };
  return {
    keyboard_name: 'shellsmith', manufacturer: 'you', maintainer: 'you', diode_direction: 'COL2ROW',
    ...(board && pins && rows + cols <= pins.length
      ? { development_board: board, matrix_pins: { cols: pins.slice(0, cols), rows: pins.slice(cols, cols + rows) }, split: { enabled: true, serial: { driver: 'vendor', pin: 'GP1' } } }
      : { matrix_pins: { cols: Array(cols).fill('NO_PIN'), rows: Array(rows).fill('NO_PIN') }, split: { enabled: true, matrix_pins: { right: { cols: Array(cols).fill('NO_PIN'), rows: Array(rows).fill('NO_PIN') } } } }),
    layouts: { LAYOUT: { layout: [...half(true), ...half(false)] } },
  };
}
