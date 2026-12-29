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

// The KB2040's pins as QMK names them (qmk_firmware platforms/chibios/converters/promicro_to_kb2040/_pin_defs.h, read 2026-12-01), down its left
// side then its right. GP0 is left free and GP1 carries the link between the halves.
const KB2040 = ['GP2', 'GP3', 'GP4', 'GP5', 'GP6', 'GP7', 'GP8', 'GP9', 'GP29', 'GP28', 'GP27', 'GP26', 'GP18', 'GP20', 'GP19', 'GP10'];

/** Both halves as a QMK info.json: the left half first (mirrored), the right half on the rows after it, as QMK splits do. left: the left
 *  half's keys when it has its own (a key removed from one half only); each half is wired on its own, in the matrix size of the larger. With a KB2040 in each
 *  half the pins are filled in (columns first, the same on both halves); with any other controller every pin
 *  is NO_PIN (QMK's own word for none, so the file is still valid) and yours to replace. Checked against QMK's keyboard.jsonschema, not compiled. */
export function qmkInfo(keys: Key[], pitch: number, kb2040 = false, one = false, left = keys) {
  const at = matrix(keys), atL = matrix(left), rows = Math.max(...at.map(a => a[0]), ...atL.map(a => a[0])) + 1, cols = Math.max(...at.map(a => a[1]), ...atL.map(a => a[1])) + 1;
  const xs = keys.map(k => k.x / pitch), ys = keys.map(k => -k.y / pitch), all = [...keys, ...left], x0 = Math.min(...all.map(k => k.x / pitch)), y0 = Math.min(...all.map(k => -k.y / pitch)), span = Math.max(...all.map(k => k.x / pitch)) - x0, r2 = (v: number) => Math.round(v * 100) / 100;
  const half = (isLeft: boolean) => (isLeft ? left : keys).map((k, i) => ({
    matrix: isLeft ? atL[i] : [at[i][0] + rows, at[i][1]], x: r2(isLeft ? span - (k.x / pitch - x0) : span + 2 + k.x / pitch - x0), y: r2(-k.y / pitch - y0),
    ...(k.w && k.w !== 1 ? { w: k.w } : {}), ...(k.h && k.h !== 1 ? { h: k.h } : {}),
  }));
  // a one-piece board: every key once, no link between halves, so the KB2040's two serial pins are matrix pins too
  if (one) return {
    keyboard_name: 'shellsmith', manufacturer: 'you', maintainer: 'you', diode_direction: 'COL2ROW',
    ...(kb2040 && rows + cols <= KB2040.length + 2 ? { development_board: 'kb2040' } : {}),
    matrix_pins: kb2040 && rows + cols <= KB2040.length + 2 ? { cols: [...KB2040, 'GP1', 'GP0'].slice(0, cols), rows: [...KB2040, 'GP1', 'GP0'].slice(cols, cols + rows) } : { cols: Array(cols).fill('NO_PIN'), rows: Array(rows).fill('NO_PIN') },
    layouts: { LAYOUT: { layout: keys.map((k, i) => ({ matrix: at[i], x: r2(xs[i] - x0), y: r2(ys[i] - y0), ...(k.w && k.w !== 1 ? { w: k.w } : {}), ...(k.h && k.h !== 1 ? { h: k.h } : {}) })) } },
  };
  return {
    keyboard_name: 'shellsmith', manufacturer: 'you', maintainer: 'you', diode_direction: 'COL2ROW',
    ...(kb2040 && rows + cols <= KB2040.length
      ? { development_board: 'kb2040', matrix_pins: { cols: KB2040.slice(0, cols), rows: KB2040.slice(cols, cols + rows) }, split: { enabled: true, serial: { driver: 'vendor', pin: 'GP1' } } }
      : { matrix_pins: { cols: Array(cols).fill('NO_PIN'), rows: Array(rows).fill('NO_PIN') }, split: { enabled: true, matrix_pins: { right: { cols: Array(cols).fill('NO_PIN'), rows: Array(rows).fill('NO_PIN') } } } }),
    layouts: { LAYOUT: { layout: [...half(true), ...half(false)] } },
  };
}
