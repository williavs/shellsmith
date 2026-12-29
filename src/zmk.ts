// ZMK, the firmware for the wireless kits: a split shield for a pair of Feather or ItsyBitsy nRF52840s, written the way ZMK's own Corne shield is
// (app/boards/shields/corne, MIT). Pure, like geom.ts. NOT compiled anywhere yet: read the README it writes.
import type { Key } from './geom.ts';
import { matrix } from './wiring.ts';

// The controllers a shield can be written for: Zephyr's board name, and the pins free for the matrix as [silk label, devicetree reference], in
// the order they are handed out. SDA / SCL stay free for a display on both.
// Feather: by number on Zephyr's `feather_header` (boards/adafruit/feather_nrf52840/feather_connector.dtsi, read 2026-12-01); D2 is an NFC pin.
// ItsyBitsy: Zephyr's board has no header connector, so raw GPIO, from Adafruit's own Arduino variant (Adafruit_nRF52_Arduino
// variants/itsybitsy_nrf52840_express/variant.cpp, read 2026-12-02). Left out: D3 (LED), D4 (button), D6 / D8 (DotStar).
const conn = (node: string, labels: string, nums: number[]) => labels.split(' ').map((l, i) => [l, `&${node} ${nums[i]}`]);
const gpio = (pins: string) => pins.split(' ').map(p => { const [l, port, n] = p.split(/[:.]/); return [l, `&gpio${port} ${+n}`]; });
// nice!nano: Zephyr's sparkfun_pro_micro_connector.dtsi (&pro_micro), starting with ZMK Corne's 6 column pins; D2/D3 (I2C) sit last so <=16-wire halves keep OLED I2C free.
// XIAO BLE: Zephyr's seeed_xiao_connector.dtsi (&xiao_d 0..10); D4/D5 (I2C) sit last so <=9-wire halves keep I2C free while 10-11 wire halves (6x4, 6x5) still fit.
// Build targets (board ids), read 2026-12-29 on ZMK main 603bc3c and its Zephyr v4.1.0+zmk-fixes: boards in ZMK's own tree take the zmk variant
// (app/boards/nicekeyboards/nice_nano/nice_nano.zmk.yml id nice_nano//zmk, 2.0.0 by default; app/boards/seeed/xiao_ble/xiao_ble.zmk.yml id xiao_ble//zmk;
// docs/blog/2025-12-09-zephyr-4-1.md). Feather and ItsyBitsy are Zephyr's own (zephyr boards/adafruit/feather_nrf52840/board.yml: the uf2 variant builds the
// UF2 for Adafruit's bootloader; boards/adafruit/itsybitsy/board.yml: adafruit_itsybitsy, UF2 by default).
export const ZMK_BOARDS = {
  feather: { board: 'adafruit_feather_nrf52840/nrf52840/uf2', name: 'Adafruit Feather nRF52840', pins: conn('feather_header', 'A0 A1 A2 A3 A4 A5 D5 D6 D9 D10 D11 D12 D13 SCK MOSI MISO RX TX', [0, 1, 2, 3, 4, 5, 14, 15, 16, 17, 18, 19, 20, 6, 7, 8, 9, 10]) },
  itsybitsy: { board: 'adafruit_itsybitsy', name: 'Adafruit ItsyBitsy nRF52840', pins: gpio('A0:0.04 A1:0.30 A2:0.28 A3:0.31 A4:0.02 A5:0.03 D5:0.27 D7:1.08 D9:0.07 D10:0.05 D11:0.26 D12:0.11 D13:0.12 SCK:0.13 MOSI:0.15 MISO:0.20 RX:0.25 TX:0.24 D2:1.02') },
  nice_nano: { board: 'nice_nano//zmk', name: 'nice!nano v2', pins: conn('pro_micro', 'D21/A3 D20/A2 D19/A1 D18/A0 D15 D14 D16 D10 D9 D8 D7 D6 D5 D4 D0 D1 D2 D3', [21, 20, 19, 18, 15, 14, 16, 10, 9, 8, 7, 6, 5, 4, 0, 1, 2, 3]) },
  xiao_ble: { board: 'xiao_ble//zmk', name: 'Seeed Studio XIAO nRF52840', pins: conn('xiao_d', 'D0 D1 D2 D3 D6 D7 D8 D9 D10 D4 D5', [0, 1, 2, 3, 6, 7, 8, 9, 10, 4, 5]) },
};
/** Which ZMK controller is placed in the design, defaulting to the Feather nRF52840. */
export const zmkBoardOf = (names: string[]): keyof typeof ZMK_BOARDS =>
  names.some(n => /itsybitsy/i.test(n)) ? 'itsybitsy' : names.some(n => /nice[ !_-]?nano|nrfmicro/i.test(n)) ? 'nice_nano' : names.some(n => /\bxiao\b/i.test(n)) ? 'xiao_ble' : 'feather';
const CODES: Record<string, string> = { ',': 'COMMA', '.': 'DOT', '/': 'FSLH', ';': 'SEMI', "'": 'SQT', '-': 'MINUS', '=': 'EQUAL', '[': 'LBKT', ']': 'RBKT', '\\': 'BSLH', '`': 'GRAVE' };

/** Every key of both halves, a row at a time, left to right across the board: the order ZMK's transform and keymap are both written in.
 *  The left half is the mirror, so its matrix columns count from its far side. left: its own keys when a key is removed from one half only;
 *  each half is wired on its own, in the matrix size of the larger. */
function order(keys: Key[], left: Key[], one = false) {
  const at = matrix(keys), atL = one ? at : matrix(left), rows = Math.max(...at.map(a => a[0]), ...atL.map(a => a[0])) + 1, cols = Math.max(...at.map(a => a[1]), ...atL.map(a => a[1])) + 1;
  const all = one ? keys.map((k, i) => ({ id: k.id, left: false, row: at[i][0], col: at[i][1], x: k.x }))
    : [...left.map((k, i) => ({ id: k.id, left: true, row: atL[i][0], col: cols - 1 - atL[i][1], x: -k.x - 1e4 })), ...keys.map((k, i) => ({ id: k.id, left: false, row: at[i][0], col: cols + at[i][1], x: k.x }))];
  return { rows, cols, lines: Array.from({ length: rows }, (_, r) => all.filter(k => k.row === r).sort((a, b) => a.x - b.x)) };
}

const count = (keys: Key[], left: Key[]) => keys.length === left.length ? `${keys.length} keys a half` : `${left.length} keys on the left half and ${keys.length} on the right`;
/** The matrix-transform block on its own. */
export function zmkTransform(keys: Key[], left = keys, one = false) {
  const { rows, cols, lines } = order(keys, left, one);
  const head = one ? `// shellsmith: ${keys.length} keys, ${rows} rows x ${cols} columns.`
    : `// shellsmith: ${count(keys, left)}, ${rows} rows x ${cols} columns a half. Right half: col-offset = <${cols}>.`;
  return `${head}
#include <dt-bindings/zmk/matrix_transform.h>

/ {
    default_transform: keymap_transform_0 {
        compatible = "zmk,matrix-transform";
        columns = <${one ? cols : 2 * cols}>;
        rows = <${rows}>;
        map = <
${lines.map(l => '            ' + l.map(k => `RC(${k.row},${k.col})`).join(' ')).join('\n')}
        >;
    };
};
`;
}

/** The whole shield as files. legends: each hand's legend lines ([right, left], one line per key as on the page); a key whose first legend is
 *  a letter, a digit or common punctuation types it, the rest are &none for you to fill in. */
export function zmkShield(keys: Key[], legends: [string[], string[]] = [[], []], on: keyof typeof ZMK_BOARDS = 'feather', left = keys, one = false): { name: string; text: string }[] {
  const { board, name, pins: PINS } = ZMK_BOARDS[on], { rows, cols, lines } = order(keys, left, one), fits = rows + cols <= PINS.length, pin = (n: number, flags: string) => `<${PINS[n][1]} ${flags}>`;
  const list = (pins: string[]) => fits ? `\n        = ${pins.join('\n        , ')}\n        ;` : ' = < >; /* more wires than the controller has free pins: fill these in */';
  const colPins = fits ? Array.from({ length: cols }, (_, c) => pin(c, 'GPIO_ACTIVE_HIGH')) : [], rowPins = fits ? Array.from({ length: rows }, (_, r) => pin(cols + r, '(GPIO_ACTIVE_HIGH | GPIO_PULL_DOWN)')) : [];
  const bind = (k: { id: number; left: boolean }) => {
    const t = (legends[k.left ? 1 : 0][k.id] ?? '').trim().split(/\s+/)[0] ?? '';
    return /^[a-z]$/i.test(t) ? `&kp ${t.toUpperCase()}` : /^\d$/.test(t) ? `&kp N${t}` : CODES[t] ? `&kp ${CODES[t]}` : '&none';
  };
  const dir = 'boards/shields/shellsmith/';
  const only = on === 'xiao_ble' ? '\nPinned for the Seeed XIAO nRF52840 (XIAO BLE) only. The SAMD21, RP2040 and ESP32-C3 / S3 XIAOs share its outline but not its pins or its ZMK board.' : '';
  const keymap = `#include <behaviors.dtsi>
#include <dt-bindings/zmk/keys.h>
#include <dt-bindings/zmk/bt.h>

/ {
    keymap {
        compatible = "zmk,keymap";

        default_layer {
            bindings = <
${lines.map(l => '                ' + l.map(bind).join(' ')).join('\n')}
            >;
        };
    };
};
`;
  if (one) return [
    { name: 'README.txt', text: `shellsmith ZMK shield: ${keys.length} keys on one ${name}.

NOT COMPILED. These files follow ZMK's own Reviung41 single-piece shield and the pin map of the ${name}, but no build has been run on them.${only}
Copy the boards folder and build.yaml into your zmk-config repository and let its GitHub build tell you what it thinks.

Wiring, by the labels printed on the board:
${fits ? `  columns, left to right: ${PINS.slice(0, cols).map(p => p[0]).join(', ')}\n  rows, from the top:     ${PINS.slice(cols, cols + rows).map(p => p[0]).join(', ')}` : '  more wires than the controller has free pins: the overlay leaves them for you'}
Diodes run column to row. Keys with no letter on them are &none in the keymap.
` },
    { name: `${dir}Kconfig.shield`, text: `config SHIELD_SHELLSMITH\n    def_bool $(shields_list_contains,shellsmith)\n` },
    { name: `${dir}Kconfig.defconfig`, text: `if SHIELD_SHELLSMITH\n\nconfig ZMK_KEYBOARD_NAME\n    default "shellsmith"\n\nendif\n` },
    { name: `${dir}shellsmith.overlay`, text: `#include <dt-bindings/zmk/matrix_transform.h>

/ {
    chosen {
        zmk,kscan = &kscan0;
        zmk,matrix-transform = &default_transform;
    };

    default_transform: keymap_transform_0 {
        compatible = "zmk,matrix-transform";
        columns = <${cols}>;
        rows = <${rows}>;
        map = <
${lines.map(l => '            ' + l.map(k => `RC(${k.row},${k.col})`).join(' ')).join('\n')}
        >;
    };

    kscan0: kscan {
        compatible = "zmk,kscan-gpio-matrix";
        wakeup-source;

        diode-direction = "col2row";
        col-gpios${list(colPins)}
        row-gpios${list(rowPins)}
    };
};
` },
    { name: `${dir}shellsmith.keymap`, text: keymap },
    { name: `${dir}shellsmith.zmk.yml`, text: `file_format: "1"\nid: shellsmith\nname: shellsmith\ntype: shield\nfeatures:\n  - keys\n` },
    { name: 'build.yaml', text: `include:\n  - board: ${board}\n    shield: shellsmith\n` },
  ];
  return [
    { name: 'README.txt', text: `shellsmith ZMK shield: ${count(keys, left)} on a pair of ${name}s.

NOT COMPILED. These files follow ZMK's own Corne shield and the pin map of the ${name}, but no build has been run on them.${only}
Copy the boards folder and build.yaml into your zmk-config repository and let its GitHub build tell you what it thinks.

Wiring, the same on both halves, by the labels printed on the board:
${fits ? `  columns, from the index finger out: ${PINS.slice(0, cols).map(p => p[0]).join(', ')}\n  rows, from the top:                   ${PINS.slice(cols, cols + rows).map(p => p[0]).join(', ')}` : '  more wires than the controller has free pins: the overlays leave them for you'}
Diodes run column to row. Keys with no letter on them are &none in the keymap.
` },
    { name: `${dir}Kconfig.shield`, text: `config SHIELD_SHELLSMITH_LEFT\n    def_bool $(shields_list_contains,shellsmith_left)\n\nconfig SHIELD_SHELLSMITH_RIGHT\n    def_bool $(shields_list_contains,shellsmith_right)\n` },
    { name: `${dir}Kconfig.defconfig`, text: `if SHIELD_SHELLSMITH_LEFT\n\nconfig ZMK_KEYBOARD_NAME\n    default "shellsmith"\n\nconfig ZMK_SPLIT_ROLE_CENTRAL\n    default y\n\nendif\n\nif SHIELD_SHELLSMITH_LEFT || SHIELD_SHELLSMITH_RIGHT\n\nconfig ZMK_SPLIT\n    default y\n\nendif\n` },
    { name: `${dir}shellsmith.dtsi`, text: `#include <dt-bindings/zmk/matrix_transform.h>

/ {
    chosen {
        zmk,kscan = &kscan0;
        zmk,matrix-transform = &default_transform;
    };

    default_transform: keymap_transform_0 {
        compatible = "zmk,matrix-transform";
        columns = <${2 * cols}>;
        rows = <${rows}>;
        map = <
${lines.map(l => '            ' + l.map(k => `RC(${k.row},${k.col})`).join(' ')).join('\n')}
        >;
    };

    kscan0: kscan {
        compatible = "zmk,kscan-gpio-matrix";
        wakeup-source;

        diode-direction = "col2row";
        row-gpios${list(rowPins)}
    };
};
` },
    { name: `${dir}shellsmith_left.overlay`, text: `#include "shellsmith.dtsi"\n\n&kscan0 {\n    col-gpios${list([...colPins].reverse())}\n};\n` },
    { name: `${dir}shellsmith_right.overlay`, text: `#include "shellsmith.dtsi"\n\n&default_transform {\n    col-offset = <${cols}>;\n};\n\n&kscan0 {\n    col-gpios${list(colPins)}\n};\n` },
    { name: `${dir}shellsmith.keymap`, text: keymap },
    { name: `${dir}shellsmith.zmk.yml`, text: `file_format: "1"\nid: shellsmith\nname: shellsmith\ntype: shield\nfeatures:\n  - keys\nsiblings:\n  - shellsmith_left\n  - shellsmith_right\n` },
    { name: 'build.yaml', text: `include:\n  - board: ${board}\n    shield: shellsmith_left\n  - board: ${board}\n    shield: shellsmith_right\n` },
  ];
}
