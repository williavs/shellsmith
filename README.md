# shellsmith

Printable cases for split keyboards, shaped to your hand or to a board you know, and enclosures for any parts. Everything runs in the browser: the geometry is built by [manifold](https://github.com/elalish/manifold) in a web worker, STEP parts are read by [occt-import-js](https://github.com/kovacsv/occt-import-js), and the design lives in the page's link.

Keyboard cases come in **Plain** (straight walls) or **Soft** (a smooth flowing outline, curved top, rolled edge and flared walls, tuned by **Flow**).

Live: https://williavs.github.io/shellsmith/

## Run it yourself

```sh
pnpm install
pnpm dev          # http://localhost:5173
node test.ts      # geometry checks (needs a Pico STEP: see the top of test.ts)
pnpm build
```

## Where the data comes from

- Board layouts: QMK's keyboard data ([qmk_firmware](https://github.com/qmk/qmk_firmware), GPL-2.0-or-later) and ZMK's physical layouts ([zmk](https://github.com/zmkfirmware/zmk), MIT), turned into `src/presets.ts` by `tools/presets.mjs`.
- Controller and jack seats: read off each board's own KiCad PCB by `tools/hardware.py` (`src/hardware.ts`, `src/pcbs.ts`).
- Parts shelf: [Adafruit_CAD_Parts](https://github.com/adafruit/Adafruit_CAD_Parts) (MIT) and the [KiCad 3D library](https://gitlab.com/kicad/libraries/kicad-packages3D) (CC BY-SA 4.0 with the design exception), fetched from their own hosts when a part is picked. Only an index of paths and sizes ships here. More libraries come the same way through `public/more.json` (`MORE` in `tools/shelf.py` names each one's licence); a few are non-commercial, and their credit on the shelf says so.
- Keycaps: [ScottoCaps](https://github.com/joe-scotto/scottokeebs) by Joe Scotto, CC BY-NC-SA 4.0. They are not in this repository or on the site. To use them locally, generate `public/caps.json` with `tools/caps.mjs`.

## Not yet proven on a printer

Every fit (switch holes, lip, snap bead, sliding lid, screw bosses, hinge pins) comes from datasheets and textbook numbers. Print the fit coupon first.

## Licence

GPL-3.0-or-later (see LICENSE). The QMK-derived presets are GPL-2.0-or-later, which this is compatible with.
