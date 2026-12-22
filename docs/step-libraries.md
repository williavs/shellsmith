# STEP libraries shellsmith could use

Researched 2026-12-09. Research only: nothing in `src/` changed.

How to read the evidence marks:

- **V** = checked by command that day (GitHub API for licence and file tree, `curl -I -H "Origin: ..."` for CORS, first bytes read to confirm `ISO-10303-21`).
- **R** = read on a page only.
- **Not confirmed** = no licence or terms statement covering the CAD files was found. Nothing here is guessed.

"CORS yes" means the file URL answers with `access-control-allow-origin: *`, so the browser can `fetch()` it. Every `raw.githubusercontent.com` URL does (V). GitHub repos are indexed the same way: one call to `GET /repos/OWNER/REPO/git/trees/HEAD?recursive=1`, filter on `.step` / `.stp` (60 calls an hour without a token, so build the index offline as `tools/shelf.py` does today).

## Top 5 to add next

| # | Source | Why | Licence | Fetch URL pattern |
|---|---|---|---|---|
| 1 | [kiswitch/kiswitch](https://github.com/kiswitch/kiswitch) | MX and Choc v1 switches, Kailh hot-swap sockets, Cherry stabilizers 2u to 8u: the core keyboard parts, 11 files | Dual [MIT](https://github.com/kiswitch/kiswitch/blob/main/LICENSE-MIT) and [CC BY-SA 4.0](https://github.com/kiswitch/kiswitch/blob/main/LICENSE-CC-BY-SA) (README: "dual licensed under MIT and CC-BY-SA 4.0"). Re-host allowed | `https://raw.githubusercontent.com/kiswitch/kiswitch/HEAD/library/3dmodels/3d-library.3dshapes/{name}.stp` e.g. `SW_Cherry_MX_PCB`, `SW_Kailh_Choc_V1`, `SW_Hotswap_Kailh_MX`, `Stabilizer_Cherry_MX_2.00u` |
| 2 | [ebastler/marbastlib](https://github.com/ebastler/marbastlib) | 94 files: EC11 encoders, MX / Choc / KS-33 sockets, GCT USB-C sockets, MSK12C02 power switch, XIAO RP2040, Liatris, Kailh ultra-low-profile switch with cap | [CERN-OHL-P-2.0](https://github.com/ebastler/marbastlib/blob/main/LICENSE) (permissive). Re-host allowed | `https://raw.githubusercontent.com/ebastler/marbastlib/HEAD/3dmodels/{name}.step` e.g. `ROT_EC11E`, `SW_MSK12C02`, `seeeduino_xiao_rp2040` |
| 3 | SparkFun: [SparkFun-KiCad-Libraries](https://github.com/sparkfun/SparkFun-KiCad-Libraries) (340) and [3D_Models](https://github.com/sparkfun/3D_Models) (597) | TRRS jack, JST and Qwiic connectors, slide switches, sensors, metal pushbuttons, batteries, some boards | KiCad libs: CC BY 4.0 (README: "released under the Creative Commons Attribution 4.0 International license"). 3D_Models: CC BY-SA 4.0 ([LICENSE.md](https://github.com/sparkfun/3D_Models/blob/master/LICENSE.md): "SparkFun hardware (including 3D models) is released under Creative Commons Share-alike 4.0"). Re-host allowed | `https://raw.githubusercontent.com/sparkfun/SparkFun-KiCad-Libraries/main/3dmodels/{Group}.3dshapes/{name}.step` and `https://raw.githubusercontent.com/sparkfun/3D_Models/master/products/{product_id}/step/{file}.STEP` (file name varies per product: take it from the tree) |
| 4 | [foostan/kbd](https://github.com/foostan/kbd) (41) with [crides/kleeb](https://github.com/crides/kleeb) (21) | Pro Micro, PJ320A TRRS jack, EC12 encoder, OLED modules, HRO USB-C socket, MX keycap, Choc switch and MBK cap, RP2040-Zero, PMW3360 | Both MIT. See the provenance flag below before using the keycaps | `https://raw.githubusercontent.com/foostan/kbd/HEAD/kicad-packages3D/kbd.3dshapes/{name}.step` and `https://raw.githubusercontent.com/crides/kleeb/HEAD/models/{name}.step` |
| 5 | Raspberry Pi Pico family, official files | Pico, Pico W, Pico 2, Pico 2 H from the maker. Would replace the GrabCAD Pico W on the local shelf | Raspberry Pi's own grant ([about_pico.adoc](https://github.com/raspberrypi/documentation/blob/develop/documentation/asciidoc/microcontrollers/pico-series/about_pico.adoc)): "Design files for Raspberry Pi Pico and Pico H are openly available with no limitations. Raspberry Pi grants permission to use, copy, modify, and distribute the following designs for any purpose". Same wording for Pico W, Pico 2, Pico 2 W | No CORS and zip only, so this one must be re-hosted (the grant allows it): download `https://pip.raspberrypi.com/documents/RP-008311-DS` (Pico) and `https://pip.raspberrypi.com/documents/RP-009061-CA` (Pico 2), unzip, host the STEP |

Sources 1 to 4 need no new code path: they are plain raw GitHub URLs like the `DEVICES` list already uses. Source 5 would be the first re-hosted first-party file.

Next after those: Arduino's official board zips, Espressif modules, Würth (runtime fetch only), BeagleBoard, Framework. All in the table below.

## Ranked table

Best first. Rank weighs: licence clear, bare STEP, CORS, and how much of it a case builder would use.

### Tier 1: clear licence, bare STEP, CORS yes

| Source | Licence and re-host | Files | Coverage | Notes |
|---|---|---|---|---|
| [KiCad packages3D](https://gitlab.com/kicad/libraries/kicad-packages3D) (already used) | [CC BY-SA 4.0 with the KiCad exception](https://www.kicad.org/libraries/license/). Re-host allowed | about 6,200 | Connectors, buttons, LEDs, batteries, buzzers, `Module.3dshapes/RaspberryPi_Pico*` | CORS only through the API file endpoint, not `-/raw/` (V). API header shows a limit of 500 |
| [Adafruit_CAD_Parts](https://github.com/adafruit/Adafruit_CAD_Parts) (already used) | MIT. Re-host allowed | 490 | KB2040, QT Py, ItsyBitsy, Feathers, displays, LiPo cells, speakers, buttons | |
| kiswitch | see top 5 | 11 | Switches, sockets, stabilizers | |
| marbastlib | see top 5 | 94 | Keyboard parts | |
| SparkFun, two repos | see top 5 | 937 | Connectors, switches, sensors, product models | 3D_Models is keyed by product number, so names need a lookup |
| [FreeCAD-library](https://github.com/FreeCAD/FreeCAD-library) (used for single files) | [CC BY 3.0](https://github.com/FreeCAD/FreeCAD-library/blob/master/LICENSE-Assets), each part credited to its own author from git history. Re-host allowed | 2,911 (2,435 mechanical, 129 electronics, 87 electrical) | Boards, motors, servos, fans, sensors | Quality varies per author |
| [Espressif kicad-libraries](https://github.com/espressif/kicad-libraries) | [CC BY-SA 4.0 with the KiCad-style exception](https://github.com/espressif/kicad-libraries/blob/main/LICENSE.md). Re-host allowed | 40 | ESP32 modules only (WROOM, MINI, C3, C6, S3). No devkit boards | `.../main/3dmodels/espressif.3dshapes/{name}.STEP` |
| [foostan/kbd](https://github.com/foostan/kbd), [crides/kleeb](https://github.com/crides/kleeb), [ai03 MX_V2](https://github.com/ai03-2725/MX_V2), [keebio parts](https://github.com/keebio/Keebio-Parts.pretty), [anhthang/dsa-keycap](https://github.com/anhthang/dsa-keycap) | All MIT | 41, 21, 9, 7, 9 | Keyboard parts, DSA caps 1u to 6.25u | Provenance flag below |
| [Tinkerforge kicad-libraries](https://github.com/Tinkerforge/kicad-libraries) | [CERN OHL v1.1](https://github.com/Tinkerforge/kicad-libraries/blob/master/LICENSE.txt), not CC0 as often said. Re-host allowed with the licence notice kept | 552 | Connectors, tact and DIP switches, WS2812B, pin headers, 7-segment | `.../master/3d/{Group}/{name}.step` |
| BeagleBoard: [pocketbeagle](https://github.com/beagleboard/pocketbeagle), [beagleplay](https://github.com/beagleboard/beagleplay), pocketbeagle-2 | CC BY 4.0 (pocketbeagle-2: CC BY-SA 4.0) | 1 per board | PocketBeagle, Play (57 MB), AI-64 | None for BeagleBone Black |
| Framework: [Framework-Laptop-13](https://github.com/FrameworkComputer/Framework-Laptop-13), InputModules | README: "licensed under CC BY 4.0" | 13 and 6 | Battery, mainboard parts, input modules | Laptop 16 / 12 / Desktop repos: not confirmed |
| [Olimex](https://github.com/OLIMEX) board repos | README (ESP32-POE): "Hardware is released under Apache 2.0 License" | 294 and 153 in the two checked | Mostly component models, some boards | Checked per repo only |
| [braindefender/KLP-Lame-Keycaps](https://github.com/braindefender/KLP-Lame-Keycaps) | CC BY-SA 4.0, sale allowed with credit | 62 | KLP Lame caps, Choc and MX stems | Share-alike |
| [u-blox 3D-Step-Models-Library](https://github.com/u-blox/3D-Step-Models-Library) | README: "u-blox grants you the right to use, copy, modify and distribute the Deliverable ... for any purpose without fee" | 102 | GNSS, cellular, short-range radio modules | |
| [Lambosaurus/KicadLib](https://github.com/Lambosaurus/KicadLib) (used for two boards) | MIT | 449 (172 connectors, 24 switches, 6 assemblies) | Git LFS: use `media.githubusercontent.com/media/...` | |
| [lambdakb/kicad-lkbd](https://github.com/lambdakb/kicad-lkbd) | MIT | 19 | KB2040, Pico H, XIAO RP2040, MX stabilizer 2u, EC11, OLEDs | Git LFS, CORS yes on media host (V) |
| Small permissive sets | [Gekkio](https://github.com/Gekkio/gekkio-kicad-libs) CC BY 4.0 (72), [MuratovAS](https://github.com/MuratovAS/KiCadLibrary) Apache-2.0 (311: EC11, HRO USB-C, 18650 holder, JST), [nowae](https://github.com/nowae/kicad-packages3d) CC0 (25), [joric/nrfmicro](https://github.com/joric/nrfmicro) Unlicense (4), [rroels pro micro rp2040](https://github.com/rroels/kicad_pro_micro_rp2040) MIT (3) | | | Repo licence only: who drew each file is not recorded |

### Tier 2: usable with a catch

| Source | Catch | Licence | Files and coverage | How to fetch |
|---|---|---|---|---|
| Raspberry Pi official ([pip.raspberrypi.com](https://pip.raspberrypi.com)) | No CORS, zip only. Pico family may be re-hosted (see top 5). Pi 5 STEP licence: **not confirmed**. No official STEP found for Pi 4, Zero 2 W, CM4, CM5 (PDF and DXF only) | Pico family: explicit grant. Others: not confirmed | Pico, Pico W, Pico 2, Pico 2 H, Pi 5 | Re-host the Pico files. No API: scrape `pip.raspberrypi.com/categories/{id}` |
| Arduino ([arduino/docs-content](https://github.com/arduino/docs-content)) | Zip only, so the app would have to unzip in the browser. Licence names the documentation, not the CAD in so many words | [CC BY-SA 4.0](https://github.com/arduino/docs-content/blob/main/LICENSE.md) | 58 `*-step.zip`: UNO R4, GIGA, Nano ESP32, Nicla, Portenta, Modulino. Older boards have none | `https://raw.githubusercontent.com/arduino/docs-content/main/content/hardware/{family}/boards/{board}/downloads/{SKU}-step.zip` (CORS yes, V). `docs.arduino.cc` itself has no CORS |
| [Würth Elektronik KiCad-Library](https://github.com/WurthElektronik/KiCad-Library) | Runtime fetch only. The [licence PDF](https://github.com/WurthElektronik/KiCad-Library/blob/master/License_Terms_WE_KiCad_library.pdf) allows "download and save ... create designs ... modify ... share the modified Models. No more extensive rights", and is non-sublicensable. Sharing unmodified files is not granted | Würth's own terms | 7,490: 4,114 connectors, 319 switches, 97 LEDs. 9.3 GB | `https://raw.githubusercontent.com/WurthElektronik/KiCad-Library/master/3dmodels/{Group}_Wurth.3dshapes/{name}.step` |
| [earthtojake/step.parts](https://github.com/earthtojake/step.parts) (used for Pi 5 and CM5) | Mostly not what it looks like. Of 16,847 parts, 12,462 record no source, 4,113 are copies of KiCad files we already fetch, and about 2,400 are marked "analytic simplified" or "envelope" (generated stand-ins, which breaks the real-models rule). About 270 parts name a non-KiCad source | MIT for its own material; [third-party notices](https://github.com/earthtojake/step.parts/blob/main/THIRD_PARTY_NOTICES.md) keep upstream licences | Useful for its index, and for the few first-party files it mirrors | `catalog/parts.json` on raw GitHub (10 MB, has `stepSource` where known). Files are LFS: `https://media.githubusercontent.com/media/earthtojake/step.parts/main/catalog/step/{id}.step`. Search API `api.step.parts/v1/parts?q=` has CORS (V) |
| [issus/altium-library](https://github.com/issus/altium-library) (Celestial) | Custom licence, not a standard one: commercial use allowed, "You may not charge anyone for the ... 3D models", attribution required. Many files are manufacturer models (CUI, Bourns, Phoenix) whose own terms are not addressed | README licence section | 17,962, but 16,013 are axial resistors. The rest: 313 connectors, 34 switches, 21 audio, 17 pots, 12 barrel jacks, 10 LCDs | `.../master/STEP/{Group}/{name}.step` |
| [M5Stack M5_Hardware](https://github.com/m5stack/M5_Hardware) | Repo MIT does not name the CAD. Only form-factor templates and a few bases, no Core / Atom / Cardputer | MIT (generic) | 15 | `.../master/{path}.step` |
| LilyGO ([T-Display-S3](https://github.com/Xinyuan-LilyGO/T-Display-S3) and others) | Licence per repo. T-Display-S3 is MIT (generic). T-Deck has none | Mixed | 5 of 10 repos sampled had STEP | `.../main/dimensions/{name}.stp`, folder names vary |
| [Seeed OPL_Kicad_Library](https://github.com/Seeed-Studio/OPL_Kicad_Library) | Only 4 STEP files (Wio-E5, Wio-SX1262, Grove Vision AI). The XIAO boards are zips on the wiki, with no CORS and no licence | CC BY-SA 4.0 for the repo | 4 | Raw GitHub |
| [Zenodo](https://zenodo.org) | Works well in a browser (CORS on search and on files, 30 requests a minute), but holds almost nothing for us: 147 records with STEP files, no keycaps | Per record, in the metadata | Small | `https://zenodo.org/api/records?q=filetype:step` with `Accept: application/json` |
| Same Sky (was CUI): jacks, buzzers, speakers | Zip, and a POST to get the link. [Terms](https://www.sameskydevices.com/cad-model-terms): data "remain the exclusive property of Same Sky ... provided solely for engineering reference and design assistance". No re-host | Proprietary | Per part | POST `sameskydevices.com/ThreeDModel/DownloadFile` with `format=STEPAP214&model={PN}`, CORS yes (V) |
| Newhaven Display | Zip. No CAD terms found: **not confirmed** | Not confirmed | Per display | `https://newhavendisplay.com/content/3D/{PN}.zip`, CORS yes (V) |
| Heltec | Licence **not confirmed** | Not confirmed | One board checked | `resource.heltec.cn/download/...`, bare STEP, CORS yes (V) |

### Tier 3: ruled out, or link out only

| Source | Why |
|---|---|
| EasyEDA / LCSC | The biggest catalogue there is, and the STEP host answers with CORS (V), but [the terms](https://easyeda.com/page/legal) say "personal, informational, and noncommercial purposes only ... you may not copy, distribute, transmit" and bar scripted bulk access. Fails our rule as written |
| SnapMagic (SnapEDA) | Files are CC BY-SA 4.0, yet [the terms](https://www.snapeda.com/about/terms/) bar "uploading Design Files to another website or application" and automated access. Login to download |
| SamacSys / Component Search Engine, and Mouser which serves it | [Terms](https://www.supplyframe.com/company/terms/): "you may not distribute ... or otherwise make the Service Content available to others". Login |
| Ultra Librarian | [Terms](https://www.ultralibrarian.com/legal): no automated access, content is Cadence's property. Login |
| GrabCAD | [Terms](https://grabcad.com/terms): "non-commercial, internal use", and no uploading a model to "another website or application". Login. Our use is in line with this only because `public/local` is gitignored (V) and never deployed |
| TraceParts, 3Dfindit / PARTcommunity, McMaster-Carr | Redistribution barred. CADENAS names a penalty per download. McMaster bars use of its CAD for 3D printing |
| Octopart / Nexar | [API terms](https://nexar.com/api/legal) bar self-hosting content |
| TE, Amphenol, Molex, Hirose | Terms limit use to non-commercial or evaluation. TE and Amphenol also block scripted requests |
| Gateron, Alps Alpine, JST, GCT, NKK | Files exist (Gateron: about 10 switch families, sockets, stabilizers as `.rar`; Alps: zip per part) but no CORS and terms **not confirmed**. Link out only |
| Kailh, Cherry | No official CAD download found. Terms not confirmed |
| Samtec | [Model disclaimer](https://www.samtec.com/products/2sn) is a warranty notice only ("Samtec provides the model(s) "AS IS" ... use of these files and their content IS AT YOUR OWN RISK") and grants no right to redistribute. Link out only |
| Bourns, C&K, E-Switch, Switchcraft, PUI Audio, Omron, Phoenix Contact | Sites blocked the checks (403 / 429). Terms **not confirmed**. Not proven absent |
| Pololu, Waveshare, DFRobot, Radxa downloads, Seeed wiki | First-party STEP exists, but no CORS and licence **not confirmed** (Seeed's wiki licence page says no licence is granted). Radxa and DFRobot are zip only |
| Pimoroni, nice!nano | No official STEP found |
| Printables, Thingiverse, Thangs, Cults, MakerWorld | Per-model licences, STEP only when the uploader attached one, and no browser access (no CORS, or 401 / 403) |
| Wikimedia Commons | Does not accept STEP (STL only) |
| Onshape public documents | Terms grant broad rights on free-plan public documents but bar automated access, and the API needs a key. Hand export only |
| PartCAD public index | The index holds pointers, not geometry, and neither it nor the sub-repos checked carry a licence |
| cq_warehouse, bd_warehouse, cq-electronics, NopSCADlib | Code that generates shapes, not STEP files of real parts |
| [janelia-kicad-library](https://github.com/janelia-kicad/janelia-kicad-library) | LICENSE says non-commercial research or education only, though the README says BSD-3 |
| Non-commercial keyboard repos | [scottokeebs](https://github.com/joe-scotto/scottokeebs) (512 files, CC BY-NC-SA), [koktoh/keyswitch_model](https://github.com/koktoh/keyswitch_model) (137, CC BY-NC-SA), [infused-kim/kb_ergogen_fp](https://github.com/infused-kim/kb_ergogen_fp) (licence file NC, README says otherwise), MLDS, KEA and MBK keycap repos (CC BY-NC) |
| AGPL / GPL keyboard repos | [Cosmos-Keyboards](https://github.com/rianadon/Cosmos-Keyboards) (AGPL-3.0, 36: Cirque, Azoteq, nice!view, trackballs) and [system76/launch](https://github.com/system76/launch) (GPL-3.0, 48). Fetch at runtime is possible; whether Cosmos files are the parts or their holders was not settled |

## Flags

1. **A credit already in the app is unverified.** `src/parts.ts` credits the Raspberry Pi 5 file as "Raspberry Pi Ltd (MIT), via earthtojake/step.parts". step.parts records no source for `raspberry_pi_5.step` or `raspberry_pi_compute_module_5.step`, and no licence statement from Raspberry Pi was found for the Pi 5 STEP. The repo's MIT does not cover third-party files by its own notice.
2. **MIT on a repo does not tell you who drew a file.** `foostan/kbd` has "MX Series-Cherry Key.step" and `crides/kleeb` has `MBK-1u.step`; the MBK profile is published elsewhere as CC BY-NC 4.0. Origin of those two not confirmed. The switch, socket, jack and controller files in the same repos carry no such doubt on their face, but are equally unrecorded.
3. **Licence not confirmed**, do not use until read: ai03 `Type-C.pretty` and `random-keyboard-parts.pretty`, `keyboardio-kicad-libraries` (folders named after GrabCAD), WeAct Studio repos, Radxa, Pololu, Waveshare, DFRobot, Heltec, Newhaven, Gateron, Alps, JST, the Pi 5 STEP, Framework Laptop 16 / 12 / Desktop, `Andreyod1/Axiom` (MIT on paper, file names mirror the NC scottokeebs set).
4. **Gaps with no usable source found:** nice!nano, nice!view, Choc v2, Gateron KS-33 switch body (socket only), Alps switches, Durock stabilizers, keycaps in Cherry / OEM / SA / MT3 profile, Elite-C, Sea-Picro, BlackPill, official Pi 4 / Zero 2 W / CM4 / CM5.
5. **Not checked:** hineybush, ZSA, Wooting, Nordic, 3D ContentCentral and Autodesk gallery terms (pages failed), which KiCad plugin-manager packages ship STEP (156 packages listed, zips not opened). A GitHub code-search rate limit cut the org-wide searches for Seeed and Arduino.

## How this was done

GitHub API for licences and file trees; `curl` for headers and first bytes; pith (on omarchy) to read terms pages as text. Three research agents covered vendor sites, aggregators and manufacturers, and keyboard and community sources; their V marks are their own command runs, spot-checked here on the top 5 URLs.

## On the shelf since (branch steplibs)

`tools/shelf.py more` indexes the 20 libraries in its `MORE` table into `public/more.json`: 1,606 parts, each fetched from its own repo at runtime, none kept here. Left for later: SparkFun products filed as `model.step` (162, named by product number only), FreeCAD-library in bulk (each part needs its author from git history), Arduino's zips (needs unzip in the browser), and the official Pico files (need re-hosting). Left out on purpose: the MX keycap in foostan/kbd and the MBK caps in kleeb (origin not confirmed), MuratovAS/KiCadLibrary (Apache-2.0 on the repo, but its files are plainly manufacturers' own).

### Second batch (2026-12-21)

`public/more.json` now holds 1,772 parts under 47 credits. Added:

- **FreeCAD-library** ([CC BY 3.0](https://github.com/FreeCAD/FreeCAD-library#license)): 134 parts from its `Electronics Parts`, `Electrical Parts` and `Computing` folders. Its README credits each part to its author and says "see commit details to find the authors", so the index gives each author a credit of their own: whoever first committed the file, followed through renames (`freecad()` in `tools/shelf.py`). 23 authors have a part that fits.
- **Arduino's board models** ([arduino/docs-content](https://github.com/arduino/docs-content), CC BY-SA 4.0): 39 boards. The licence file names "the Arduino Documentation", and these zips are that repo's downloads. Each is a zip, so the page takes the STEP out itself (`src/unzip.ts`, the browser's own inflate, no library). Taken: zips under a `downloads/` folder holding exactly one STEP of 40 MB or less. Left: 2 Opta zips with two STEPs each, 2 with none, 1 that is a tar.gz named `.zip`, and what does not fit a case.
- **nice!nano and nice!view** from [MickiusMousius/Rolio46Keyboard](https://github.com/MickiusMousius/Rolio46Keyboard) (MIT). Both STEP headers are Shapr3D exports from one device on one day, which fits the repo's author having drawn them. That is not proof of authorship.

Looked at and left out:

- **SparkFun's 196 `model.step` products**: looked up by number (archived product pages), they are Actobotics robot hardware (gears, hubs, channel) under ServoCity part numbers. Not case parts, and not SparkFun's drawings.
- **4ms/4ms-kicad-lib** (Unlicense, 165 STEP): many files carry switch makers' part numbers (C&K, E-Switch) or are KiCad's own, so the Unlicense stamp does not settle who drew them.
- **Sajitha-Aldeniya/KiCad-Simple-Libraries** (274 STEP): no licence in the repo. **WeAct BlackPill**: the maker's repo states no licence, so the MIT copy elsewhere does not help.
- Copies found to be byte-identical or near-identical to non-commercial or GPL originals under an MIT stamp: Thunderbird2086/tb2086-kicad, raulmoracode/Kiboar.

### Third batch (2026-12-21)

- PocketBeagle and PocketBeagle 2 (BeagleBoard.org, CC BY 4.0 and CC BY-SA 4.0), Framework's hinges, webcam module and one-key input module (CC BY 4.0), Seeed's Wio-SX1262 (CC BY-SA 4.0). The BeaglePlay and Framework's larger parts do not fit a case.
- **LilyGO** (MIT, one repo per board under [Xinyuan-LilyGO](https://github.com/Xinyuan-LilyGO)): 23 board models. `tools/shelf.py` lists the 21 repos that are MIT and hold a STEP; 17 of them have a board that fits a case (the other four hold only shells, or boards too large): T-Display-S3 and its AMOLED kin, T-QT, T-Embed's kin, T-Watch-2021, T7-S3, T8-C3, T-Keyboard, T-2Can and others. The file names say little ("H567.stp"), so each part leads with its repo's name. Left: LilyGO's GPL-3.0 repos (T-Panel, T7-C6, T-Display-P4 and others), repos with no licence (T-Deck), and the shells it drew for its boards.
- **M5Stack** ([M5_Hardware](https://github.com/m5stack/M5_Hardware), MIT): 14 parts: the Atomic, Module and Unit form-factor templates, Stamp-S3 and a few bases. No Core, Atom or Cardputer model is published there.
- **Not done, by decision:** the official Pico files. They would have to be hosted here, and the rule that nothing is hosted here stands.

### Fourth batch (2026-12-21): the board makers' own repos

Every repo of five makers' GitHub organisations was walked for STEP files (GitHub's code search misses files this large): pimoroni (234 repos), waveshareteam (227), DFRobot (476), Seeed-Studio and Seeed-Projects (547), sparkfun (1,440). Each repo's licence was read on GitHub, and each file's STEP header for who exported it. 53 parts added:

- **Waveshare** (12, one repo per board under [waveshareteam](https://github.com/waveshareteam), each Apache-2.0): ESP32-C5-Zero, the ESP32-C5, C6 and S3 touch LCD and AMOLED boards up to 4.3", core2021-xf, the PoE and M.2 HATs. Each of the 12 is a Creo export whose header names that board. Left out: the C3-LCD-1.47 and C6-Touch-LCD-2.8 repos, whose file is another board's by its header (the C6-LCD-1.47 and the C5-Touch-LCD-2.8); S3-LR1121-XF and the two DA7212 audio boards, whose headers are a bare Open CASCADE export naming no maker; S3-LR1121-ePaper-2.13, whose header ("2_13-EPAPER_ASM") does not name the board; C5-Touch-LCD-2.73, whose only branch is an `update/...` one; the display repos with no licence; everything 4.3B and up, which does not fit a case. Two are zips, opened in the browser like Arduino's.
- **SparkFun** (41, from 30 board repos): the board as SparkFun's own KiCad exported it. Each repo's LICENSE.md puts its hardware under CC BY-SA 4.0 (the APDS-9960's says 3.0). GNSS and RTK boards, the GNSS Flex modules, Qwiic breakouts, BlueSMiRF v2, XRP Controller, Artemis and RedBoard Artemis Nano. A board export carries inside it the component models of other makers (u-blox, Quectel, Septentrio, Espressif), as every board model on the shelf does: taken as the board maker's release. Left out: the component models kept as files of their own beside the boards (Quectel's modules, Bosch's BMV080 reference design, a McMaster screw, Hammond's enclosure), SparkFun's enclosures, and eight repos with no licence file (MicroView, Portability Shield, Red Vision Camera Board among them).
- **Seeed:** nothing added. Openly licensed but left out: the Wio Terminal (Apache-2.0; its header and bodies say "ReScreen" and it measures 74 x 59 x 26 against the device's 72 x 57 x 12, so it is not shown to be the Wio Terminal); the reCamera's core board, the reComputer A603 carrier and the reTerminal Sticky (27 MB, 25 s to open), each too thin to carry a credit. The other Jetson carriers do not fit a case or are past 40 MB; XIAO Debug Mate, Display-Gadgets and WHEELTEC-H30 have no licence; the reBot arms are robot parts.
- **Pimoroni:** no STEP file in any of its repos. **DFRobot:** five, in repos with no licence (one LGPL robot platform that does not fit).

### The non-commercial ones (2026-12-21)

Willy's own decision of 2026-12-21: CC BY-NC models may be loaded from their own repo in the user's browser, never kept here. Two repos, each with "non-commercial use only" in its credit, which is what the shelf and the parts list show:

- [joe-scotto/scottokeebs](https://github.com/joe-scotto/scottokeebs) (CC BY-NC-SA 4.0, README): its `Extras/ScottoKicad` parts library, 28 parts, his own drawings only: controllers (nice!nano v2, RP2040 Pro Micro, RP2040 Zero, Pico YD2040), switch and keycap blocks, two tactile buttons, a USB-C socket, a standoff, ScottoCirque. The folder mixes sources: 35 of its 70 STEP files are Shapr3D exports (31 name `jscotto` in the header; the four Pro Micro and Pico files are exports of Shapr3D's phone app that name no one, so they are left out: the rule is that the file's own header says who drew it), and the other 35 are files copied from other libraries, which his licence cannot cover (kiswitch's switches and stabilizers, KiCad's LEDs and battery holder, Keebio's SK6812MINI, marbastlib's MSK12C02, Adafruit's KB2040, makers' SolidWorks exports, and several naming someone else or no one). The folder's own README sends you to each source library for its licence. So the build (`DRAWN` in `tools/shelf.py`) takes a file only when its own header names jscotto.
- [koktoh/keyswitch_model](https://github.com/koktoh/keyswitch_model) (CC BY-NC-SA 4.0, README): 27 parts: Choc v1 and v2 switches, a silent MX, hot-swap sockets, stabilizers. Its files are named by colour alone, so each is named from its folders ("choc v1 black").
- Not taken: infused-kim/kb_ergogen_fp (its licence file and README disagree), and the MLDS, KEA and MBK keycap repos (keycaps are not shelf parts).
- What this means for someone using the app: a case designed round one of these parts is theirs to print, but the model itself may not be used commercially. The app says so only through the credit.

