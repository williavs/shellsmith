"""The parts shelf indexes: every STEP in a source's CAD library that could go in a case, with its size.

Writes public/<source>.json as [[path, long, wide, thick], ...] in mm. A part is left out when it could never sit in a case:
see FITS. Sizes are OCC bounding boxes of the file as drawn (a little generous on curved faces).

  ../cad-lab/.venv/bin/python -I tools/shelf.py adafruit <cache dir>   # Adafruit_CAD_Parts (MIT), ~940 MB of STEP files
  ../cad-lab/.venv/bin/python -I tools/shelf.py kicad <cache dir>      # KiCad's 3D library (CC BY-SA 4.0, designs exempt), the FAMILIES below

The cache dir keeps the downloads between runs. ponytail: sizes only. What a part IS (a display wants a window, a battery wants none)
is guessed from its name in src/kind.ts.
"""
import json, re, sys, time, urllib.error, urllib.parse, urllib.request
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
