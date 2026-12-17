"""The parts shelf indexes: every STEP in a source's CAD library that could go in a case, with its size.

Writes public/<source>.json as [[path, long, wide, thick], ...] in mm. A part is left out when it could never sit in a case:
see FITS. Sizes are OCC bounding boxes of the file as drawn (a little generous on curved faces).

  ../cad-lab/.venv/bin/python -I tools/shelf.py adafruit <cache dir>   # Adafruit_CAD_Parts (MIT), ~940 MB of STEP files
  ../cad-lab/.venv/bin/python -I tools/shelf.py kicad <cache dir>      # KiCad's 3D library (CC BY-SA 4.0, designs exempt), the FAMILIES below
  GITHUB_TOKEN=$(gh auth token) ../cad-lab/.venv/bin/python -I tools/shelf.py more <cache dir>   # every library in MORE, into one public/more.json

The cache dir keeps the downloads between runs. ponytail: sizes only. What a part IS (a display wants a window, a battery wants none)
is guessed from its name in src/kind.ts.
"""
import json, os, re, sys, time, urllib.error, urllib.parse, urllib.request
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from pathlib import Path

OUT = Path(__file__).parent.parent / 'public'
KICAD = 'https://gitlab.com/api/v4/projects/kicad%2Flibraries%2Fkicad-packages3D/repository/'
# the KiCad families a case is built round: power, sockets, controls, displays, modules. Not the bare chips, passives or pin headers
FAMILIES = ['Battery', 'Button_Switch_THT', 'Buzzer_Beeper', 'Connector_Audio', 'Connector_BarrelJack', 'Connector_Card', 'Connector_Coaxial', 'Connector_RJ',
            'Connector_USB', 'Connector_Video', 'Converter_ACDC', 'Converter_DCDC', 'Display', 'Display_7Segment', 'Fuse', 'Module',
            'Potentiometer_THT', 'RF_Module', 'Relay_THT', 'Sensor_Audio', 'TerminalBlock_Phoenix']


def FITS(long, wide, thick):
    """Could it ever sit in a printed case? A keyboard half is about 150 x 110 inside; a part may stand 30 through the top (a knob, a stick)."""
    return long <= 110 and wide <= 75 and thick <= 30


# not case parts at any size: another board's case, framing, things that turn
JUNK = re.compile(r'case$|macropad|extrusion|motor|servo|solenoid|pulley|slide rail|tripod|mag feet|breadboard', re.I)


def adafruit():
    tree = json.load(urllib.request.urlopen('https://api.github.com/repos/adafruit/Adafruit_CAD_Parts/git/trees/main?recursive=1'))['tree']
    paths = sorted(e['path'] for e in tree if e['path'].lower().endswith(('.step', '.stp')))
    return paths, lambda p: 'https://raw.githubusercontent.com/adafruit/Adafruit_CAD_Parts/main/' + urllib.parse.quote(p), lambda p: JUNK.search(p.split('/')[0])


def kicad():
    paths = []
    for fam in FAMILIES:
        for page in range(1, 20):
            rows = json.loads(get(f'{KICAD}tree?path={fam}.3dshapes&per_page=100&page={page}'))
            paths += [r['path'] for r in rows if r['path'].lower().endswith(('.step', '.stp'))]
            if len(rows) < 100: break
    # of the coaxial family only SMA: the antenna socket a radio case takes through its wall
    return sorted(paths), lambda p: f'{KICAD}files/{urllib.parse.quote(p, safe="")}/raw?ref=master', lambda p: p.startswith('Connector_Coaxial.') and '/SMA_' not in p


# Every other open library, each fetched from its own repo at runtime: [credit (who, licence), repo, branch, the paths taken, the paths left].
# A repo is here only when its licence is stated and lets the models be used commercially: see docs/step-libraries.md for where each was read
RAW, LFS = 'https://raw.githubusercontent.com/', 'https://media.githubusercontent.com/media/'
MORE = [
    ['kiswitch keyswitch library (MIT / CC BY-SA 4.0)', 'kiswitch/kiswitch', 'main', '', ''],
    ['marbastlib, by ebastler (CERN-OHL-P 2.0)', 'ebastler/marbastlib', 'main', '', ''],
    ['ai03-2725/MX_V2 (MIT)', 'ai03-2725/MX_V2', 'main', '^3D/', ''],
    ['foostan/kbd (MIT)', 'foostan/kbd', 'main', '', 'Cherry Key'],                   # that keycap reads as Cherry's own file: who drew it is not said
    ['crides/kleeb (MIT)', 'crides/kleeb', 'master', '', 'mbk'],                      # MBK caps are published CC BY-NC elsewhere
    ['keebio/Keebio-Parts.pretty (MIT)', 'keebio/Keebio-Parts.pretty', 'master', '', ''],
    ['lambdakb/kicad-lkbd (MIT)', 'lambdakb/kicad-lkbd', 'main', '', 'Choc_HotSwap', LFS],   # its one .STEP in capitals is outside the repo's LFS rule, so not on the LFS host
    ['anhthang/dsa-keycap (MIT)', 'anhthang/dsa-keycap', 'master', '', ''],
    ['KLP Lame keycaps, by braindefender (CC BY-SA 4.0)', 'braindefender/KLP-Lame-Keycaps', 'master', '', ''],
    ['joric/nrfmicro (Unlicense)', 'joric/nrfmicro', 'main', '', ''],
    ['rroels/kicad_pro_micro_rp2040 (MIT)', 'rroels/kicad_pro_micro_rp2040', 'main', '', ''],
    ['SparkFun KiCad Libraries (CC BY 4.0)', 'sparkfun/SparkFun-KiCad-Libraries', 'main', '', ''],
    ['SparkFun 3D Models (CC BY-SA 4.0)', 'sparkfun/3D_Models', 'master', '', '/model\\.step$'],   # ponytail: a product filed as model.step has only its number for a name; add when the numbers are looked up
    ['Espressif KiCad libraries (CC BY-SA 4.0, designs exempt)', 'espressif/kicad-libraries', 'main', '', ''],
    ['Tinkerforge KiCad libraries (CERN OHL 1.1)', 'Tinkerforge/kicad-libraries', 'master', '', ''],
    ['u-blox 3D STEP models (u-blox: free to use, copy, modify and distribute)', 'u-blox/3D-Step-Models-Library', 'master', '', ''],
    ['Lambosaurus/KicadLib (MIT)', 'Lambosaurus/KicadLib', 'main', '^Step/(assembly|batt|conn|led|mech|mic|module|motor|relay|sensor|switch|transducer)/', '', LFS],
    ['Gekkio KiCad libraries (CC BY 4.0)', 'Gekkio/gekkio-kicad-libs', 'main', 'Battery|Button|Connector', ''],
    ['nowae/kicad-packages3d (CC0)', 'nowae/kicad-packages3d', 'main', 'Board|Button|LED', ''],
    ['ATOOMNETKICAD, by Marc Ketel (CC BY-SA 4.0, designs exempt)', 'atoomnetmarc/ATOOMNETKICAD', 'main', '^3d models/', ''],   # his own FreeCAD models: the README says third-party ones were left out
    ['atoomnetmarc/3d-models, by Marc Ketel (Apache-2.0)', 'atoomnetmarc/3d-models', 'main', '^Rocker switch', ''],   # the rest of the repo is household brackets
    ['cloudrift-ai/aipc (MIT)', 'cloudrift-ai/aipc', 'main', '^parts/purchased/espressif-esp32-s3-devkitc-1/', ''],   # drawn by them from Espressif's v1.1 drawing; the repo's other parts are not electronics
    # Würth's own terms let its models be downloaded and used in designs, not passed on unchanged: so fetched from Würth like the rest, never kept
    ['Würth Elektronik KiCad library (Würth licence terms)', 'WurthElektronik/KiCad-Library', 'master', '^3dmodels/(Switch|LED|ICLED|Display)', ''],
]
# not case parts in any library: the bare chips, passives and pin headers
CHIPS = re.compile(r'(^|/)(C_|R_|L_|D_|c_elec|Capacitor|Resistor|Inductor|Coil|Diode|Crystal|Clock|Housing|Package|Pin_?Header|PinHeader|Transformer|Ferrite|Tantalum|SO[TP]?-?\d|SOIC|QFN|DFN|TSSOP|[0-9x]+_(SMD|PTH)_Pin|[12]x\d\d_)', re.I)


def more(cache):
    """public/more.json: [[credit, where its files are, [[path, long, wide, thick], ...]], ...]. A name already on the shelf is not taken twice:
    the first library to have it keeps it, so an old link still means the part it meant."""
    head = {'Authorization': 'Bearer ' + os.environ['GITHUB_TOKEN']} if os.environ.get('GITHUB_TOKEN') else {}
    name = lambda p: re.sub(r'\.(step|stp)$', '', p.split('/')[-1], flags=re.I)
    seen = {name(r[0]) for r in json.loads((OUT / 'adafruit.json').read_text())}
    out = []
    for credit, repo, ref, take, leave, *host in MORE:
        tree = json.load(urllib.request.urlopen(urllib.request.Request(f'https://api.github.com/repos/{repo}/git/trees/{ref}?recursive=1', headers=head)))
        assert not tree['truncated'], repo
        paths = sorted(e['path'] for e in tree['tree'] if e['path'].lower().endswith(('.step', '.stp')) and '#' not in e['path']
                       and re.search(take, e['path']) and not (leave and re.search(leave, e['path'], re.I)) and not CHIPS.search(e['path']))
        base = f'{(host or [RAW])[0]}{repo}/{ref}/'
        files = [cache / repo / p for p in paths]
        with ThreadPoolExecutor(8) as pool: list(pool.map(fetch, [(base + urllib.parse.quote(p), f) for p, f in zip(paths, files)]))
        with ProcessPoolExecutor(4) as pool: sizes = list(pool.map(measure, files))
        rows = []
        for p, s in zip(paths, sizes):
            if s[0] > 0 and FITS(*s) and not JUNK.search(p) and name(p) not in seen: seen.add(name(p)); rows.append([p, *s])
        print(f'{len(rows)} of {len(paths)} kept: {credit}')
        out.append([credit, base, rows])
    (OUT / 'more.json').write_text(json.dumps(out, separators=(',', ':'), ensure_ascii=False))


def get(url):
    """GitLab's API rate-limits (429): wait as long as it asks (or longer each time) and try again."""
    for tries in range(10):
        try:
            return urllib.request.urlopen(url).read()
        except urllib.error.HTTPError as e:
            if e.code != 429: raise
            time.sleep(float(e.headers.get('Retry-After') or 2 ** tries))
    raise RuntimeError(f'still rate-limited: {url}')


def fetch(job):
    url, to = job
    if to.exists(): return
    to.parent.mkdir(parents=True, exist_ok=True)
    to.with_suffix('.part').write_bytes(get(url)); to.with_suffix('.part').rename(to)


def measure(file):
    from OCP.Bnd import Bnd_Box
    from OCP.BRepBndLib import BRepBndLib
    from OCP.STEPControl import STEPControl_Reader
    r = STEPControl_Reader()
    r.ReadFile(str(file))
    r.TransferRoots()
    box = Bnd_Box()
    BRepBndLib.Add_s(r.OneShape(), box, False)
    if box.IsVoid(): return [0, 0, 0]
    x0, y0, z0, x1, y1, z1 = box.Get()
    return sorted((round(x1 - x0, 1), round(y1 - y0, 1), round(z1 - z0, 1)), reverse=True)


if __name__ == '__main__':
    source, cache = sys.argv[1], Path(sys.argv[2]) / sys.argv[1]
    if source == 'more': more(cache); sys.exit()
    paths, url, junk = {'adafruit': adafruit, 'kicad': kicad}[source]()
    files = [cache / p for p in paths]
    with ThreadPoolExecutor(2) as pool: list(pool.map(fetch, [(url(p), f) for p, f in zip(paths, files)]))
    with ProcessPoolExecutor(4) as pool: sizes = list(pool.map(measure, files))
    rows = [[p, *s] for p, s in zip(paths, sizes)]
    (cache / 'sizes.json').write_text(json.dumps(rows))                      # everything measured, for looking at what was left out
    keep = [r for r in rows if r[1] > 0 and FITS(*r[1:]) and not junk(r[0])]
    (OUT / f'{source}.json').write_text(json.dumps(keep, separators=(',', ':')))
    print(f'{len(keep)} of {len(rows)} kept')
    for r in rows:
        if r not in keep: print('  out', r[1:], r[0].split('/')[-1])
