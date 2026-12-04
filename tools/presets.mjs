// node tools/presets.mjs -> src/presets.ts. Key positions are QMK's own (keyboards.qmk.fm), right half only, in key units, y up.
// QMK gives no key rotation and does not say which keys are thumbs. It does give each key's matrix row: a key on the half's last row (when that row runs
// across the board) that is not simply the next key down its column is taken as a thumb key. Keys under 1u wide (the Kinesis function row) are not switches we can seat.
import { writeFileSync } from 'node:fs';
const BOARDS = {
  'crkbd/rev1': 'Corne', 'sofle/rev1': 'Sofle', 'lily58/rev1': 'Lily58', 'splitkb/kyria/rev3': 'Kyria', 'ferris/sweep': 'Ferris Sweep', 'cantor': 'Cantor',
  'beekeeb/piantor': 'Piantor', 'keebio/iris/rev4': 'Iris', 'redox/rev1/base': 'Redox', 'ergodox_ez/base': 'ErgoDox', 'zsa/moonlander': 'Moonlander', 'zsa/voyager': 'Voyager',
  'hillside/46/0_1': 'Hillside 46', 'gboards/gergo': 'Gergo', 'gboards/gergoplex': 'Gergoplex', 'draculad': 'Draculad', 'boardsource/microdox/v2': 'Microdox',
  'maple_computing/minidox/rev1': 'Minidox', 'ergotravel/rev1': 'ErgoTravel', 'helix/rev3': 'Helix', 'lets_split/rev2': "Let's Split", 'keyboardio/atreus': 'Atreus',
  'planck/rev6': 'Planck', 'preonic/rev3': 'Preonic', 'dz60': '60% ANSI',
  'bastardkb/charybdis/3x5/elitec': 'Charybdis 3x5 (flattened)', 
  'kinesis/kint41': 'Kinesis Advantage (flattened)',
  'zmk/glove80': 'Glove80 (flattened)', 'zmk/lotus58': 'Lotus58', 'zmk/jorne': 'Jorne',   // ZMK only: no QMK entry is read for these
};
// boards that are one piece, not two halves: every key is kept, none is a thumb key, and the page builds one case with one controller
const ONE = ['keyboardio/atreus', 'planck/rev6', 'preonic/rev3', 'dz60'];
// where the fullest layout is not the one wanted (a 60% PCB takes every variant): the layout by name
const LAYOUT = { dz60: 'LAYOUT_60_ansi' };
// where that rule falls short, the thumb keys by hand: indexes into the half as written out, read off the key positions (low, off the finger grid, inner side)
const THUMBS = {
  'gboards/gergoplex': [15, 16, 17], 'gboards/gergo': [13, 21, 22, 23, 24], 'kinesis/kint41': [28, 29, 30, 31, 32, 33],
  'zsa/voyager': [24, 25], 'ergotravel/rev1': [14, 21, 22], 'redox/rev1/base': [20, 21, 28, 29, 30],
};
// QMK has no key rotation. ZMK's physical layouts do (github.com/zmkfirmware/zmk, MIT), so the boards it covers take their keys from there:
// (not Sofle: in ZMK's file its turned 1.5u thumb key overlaps its neighbour's cap)
// w h x y in hundredths of a key, rot in hundredths of a degree (clockwise, y down) about rx ry. A rotated key is a thumb key.
const ZMK = {
  'crkbd/rev1': 'app/dts/layouts/foostan/corne/6column.dtsi', 'lily58/rev1': 'app/dts/layouts/kata0510/lily58.dtsi',
  'ferris/sweep': 'app/dts/layouts/cuddlykeyboards/ferris.dtsi', 'splitkb/kyria/rev3': 'app/boards/shields/kyria/kyria-layouts.dtsi', 'redox/rev1/base': 'app/boards/shields/redox/redox-layouts.dtsi',
  'zmk/glove80': 'app/boards/moergo/glove80/glove80-layouts.dtsi', 'zmk/lotus58': 'app/boards/shields/lotus58/lotus58-layouts.dtsi',
  'zmk/jorne': 'app/boards/shields/jorne/jorne-layouts.dtsi',
};
async function fromZmk(path) {
  const text = await (await fetch(`https://raw.githubusercontent.com/zmkfirmware/zmk/main/${path}`)).text();
  const first = text.split(/compatible = "zmk,physical-layout"/)[1].split(/\};/)[0];                 // the first layout in the file is the full one
  return [...first.matchAll(/&key_physical_attrs\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\(?-?\d+\)?)\s+(\d+)\s+(\d+)/g)].map(m => {
    const [w, h, x, y, rot, rx, ry] = m.slice(1).map(v => +v.replace(/[()]/g, '') / 100), a = rot * Math.PI / 180, dx = x + w / 2 - rx, dy = y + h / 2 - ry;
    return { w, h, x: rx + dx * Math.cos(a) - dy * Math.sin(a), y: ry + dx * Math.sin(a) + dy * Math.cos(a), r: -rot, row: rot ? 1 : 0 };
  });
}
const out = {};
for (const [id, name] of Object.entries(BOARDS)) {
  let all, tag = 'ZMK';
  if (ZMK[id]) all = await fromZmk(ZMK[id]);
  else {
    const res = await fetch(`https://keyboards.qmk.fm/v1/keyboards/${id}/info.json`);
    if (!res.ok) { console.log(`MISSING ${id}`); continue; }
    const info = (await res.json()).keyboards[id], layout = Object.entries(info.layouts).sort((a, b) => +(b[0] === LAYOUT[id]) - +(a[0] === LAYOUT[id]) || b[1].layout.length - a[1].layout.length)[0];   // the one named, else the fullest
    tag = layout[0];
    all = layout[1].layout.map(k => ({ w: k.w ?? 1, h: k.h ?? 1, x: k.x + (k.w ?? 1) / 2, y: k.y + (k.h ?? 1) / 2, row: k.matrix[0], r: 0 }));
  }
  const mid = (Math.min(...all.map(k => k.x - k.w / 2)) + Math.max(...all.map(k => k.x + k.w / 2))) / 2;
  const half = all.filter(k => (ONE.includes(id) || k.x > mid) && k.w >= 1), last = Math.max(...half.map(k => k.row)), x0 = Math.min(...half.map(k => k.x)), y1 = Math.max(...half.map(k => k.y));
  const r = v => Math.round(v * 1000) / 1000;
  const lastRow = half.filter(k => k.row === last), across = Math.max(...lastRow.map(k => k.y)) - Math.min(...lastRow.map(k => k.y)) < 2;   // a row that runs across the board; on an ErgoDox the matrix's last "row" is a column of keys
  const thumb = k => ZMK[id] ? !!k.r : across && k.row === last && !half.some(f => f.row !== k.row && Math.abs(f.x - k.x) < 0.3 && Math.abs(k.y - f.y - 1) < 0.2);
  out[id] = { name, keys: half.map((k, i) => [r(k.x - x0), r(y1 - k.y), k.w, k.h, +(ONE.includes(id) ? false : THUMBS[id] && !ZMK[id] ? THUMBS[id].includes(i) : thumb(k)), k.r]), ...(ONE.includes(id) ? { one: true } : {}) };
  console.log(`${name}: ${half.length} of ${all.length} keys (${tag}), ${half.filter(thumb).length} thumb keys by matrix row`);
}
writeFileSync(new URL('../src/presets.ts', import.meta.url),
  `// generated by tools/presets.mjs from QMK's layout data: [x, y, w, h, thumb, turn in degrees] in key units, y up; the right half, or the whole board where one: true\nexport const PRESETS: Record<string, { name: string; keys: number[][]; one?: boolean }> = ${JSON.stringify(out)};\n`);
