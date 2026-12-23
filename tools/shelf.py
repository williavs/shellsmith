"""The parts shelf indexes: every STEP in a source's CAD library that could go in a case, with its size.

Writes public/<source>.json as [[path, long, wide, thick], ...] in mm. A part is left out when it could never sit in a case:
see FITS. Sizes are OCC bounding boxes of the file as drawn (a little generous on curved faces).

  ../cad-lab/.venv/bin/python -I tools/shelf.py adafruit <cache dir>   # Adafruit_CAD_Parts (MIT), ~940 MB of STEP files
  ../cad-lab/.venv/bin/python -I tools/shelf.py kicad <cache dir>      # KiCad's 3D library (CC BY-SA 4.0, designs exempt), the FAMILIES below
  GITHUB_TOKEN=$(gh auth token) ../cad-lab/.venv/bin/python -I tools/shelf.py more <cache dir>   # every library in MORE, into one public/more.json

The cache dir keeps the downloads between runs. ponytail: sizes only. What a part IS (a display wants a window, a battery wants none)
is guessed from its name in src/kind.ts.
"""
import json, os, re, socket, subprocess, sys, time, zipfile, urllib.error, urllib.parse, urllib.request
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from pathlib import Path

socket.setdefaulttimeout(60)   # a stalled connection ends the build, where it used to hang it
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


# Every other open library, each fetched from its own repo at runtime: [credit (who, licence), repo, branch, the paths taken, the paths left,
# then if needed its host and whether its parts are named by folder as well as file (or a name to lead with, where a repo is one product; or a
# function giving a path its name). A take that names zip takes zips too: each must hold one STEP.
# A repo is here only when its licence is stated: see docs/step-libraries.md for where each was read. The few that are non-commercial say so in their credit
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
    ['SparkFun 3D Models (CC BY-SA 4.0)', 'sparkfun/3D_Models', 'master', '', '/model\\.step$'],   # the 196 filed as model.step are Actobotics robot hardware (gears, hubs, channel), under ServoCity part numbers: not case parts, and not SparkFun's drawings
    ['Espressif KiCad libraries (CC BY-SA 4.0, designs exempt)', 'espressif/kicad-libraries', 'main', '', ''],
    ['Tinkerforge KiCad libraries (CERN OHL 1.1)', 'Tinkerforge/kicad-libraries', 'master', '', ''],
    ['u-blox 3D STEP models (u-blox: free to use, copy, modify and distribute)', 'u-blox/3D-Step-Models-Library', 'master', '', ''],
    ['Lambosaurus/KicadLib (MIT)', 'Lambosaurus/KicadLib', 'main', '^Step/(assembly|batt|conn|led|mech|mic|module|motor|relay|sensor|switch|transducer)/', '', LFS],
    ['Gekkio KiCad libraries (CC BY 4.0)', 'Gekkio/gekkio-kicad-libs', 'main', 'Battery|Button|Connector', ''],
    ['nowae/kicad-packages3d (CC0)', 'nowae/kicad-packages3d', 'main', 'Board|Button|LED', ''],
    ['ATOOMNETKICAD, by Marc Ketel (CC BY-SA 4.0, designs exempt)', 'atoomnetmarc/ATOOMNETKICAD', 'main', '^3d models/', ''],   # his own FreeCAD models: the README says third-party ones were left out
    ['atoomnetmarc/3d-models, by Marc Ketel (Apache-2.0)', 'atoomnetmarc/3d-models', 'main', '^Rocker switch', ''],   # the rest of the repo is household brackets
    ['cloudrift-ai/aipc (MIT)', 'cloudrift-ai/aipc', 'main', '^parts/purchased/espressif-esp32-s3-devkitc-1/', ''],   # drawn by them from Espressif's v1.1 drawing; the repo's other parts are not electronics
    ['BeagleBoard.org PocketBeagle (CC BY 4.0)', 'beagleboard/pocketbeagle', 'master', '', ''],
    ['BeagleBoard.org PocketBeagle 2 (CC BY-SA 4.0)', 'beagleboard/pocketbeagle-2', 'main', '', ''],
    ['Framework Laptop 13, by Framework Computer Inc (CC BY 4.0)', 'FrameworkComputer/Framework-Laptop-13', 'main', '', 'Printable Case|Laptop 13'],   # its parts, not the whole laptop or the case for its board
    ['Framework Input Modules, by Framework Computer Inc (CC BY 4.0)', 'FrameworkComputer/InputModules', 'main', '', ''],
    ['Seeed Studio OPL KiCad library (CC BY-SA 4.0)', 'Seeed-Studio/OPL_Kicad_Library', 'master', '', ''],
    ['Rolio46, by MickiusMousius (MIT)', 'MickiusMousius/Rolio46Keyboard', 'main', '^pcb/left/3D Models/Nice (Nano|View)\\.step$', ''],   # drawn for it (one Shapr3D export, the same day); the folder's other files are makers' downloads
    # Non-commercial licences (Willy's own decision, 2026-12-21: yes, fetched from their own repo in the user's browser, never kept here). The credit says so, and it is what the parts list prints
    ['ScottoKeebs, by Joe Scotto (CC BY-NC-SA 4.0: non-commercial use only)', 'joe-scotto/scottokeebs', 'main', '^Extras/ScottoKicad/', ''],   # its parts library, his own drawings only (DRAWN below); the keycaps are tools/caps.mjs's, the rest is whole keyboards
    ['keyswitch_model, by koktoh (CC BY-NC-SA 4.0: non-commercial use only)', 'koktoh/keyswitch_model', 'master', '', '/parts/', RAW, True],   # whole switches and stabilizers, not their springs and stems
    # Würth's own terms let its models be downloaded and used in designs, not passed on unchanged: so fetched from Würth like the rest, never kept
    ['Würth Elektronik KiCad library (Würth licence terms)', 'WurthElektronik/KiCad-Library', 'master', '^3dmodels/(Switch|LED|ICLED|Display)', ''],
]
# LilyGO keeps each board in a repo of its own, its model named anything ("H567.stp"): so each part leads with its repo's name. The MIT repos only,
# and the boards, not the shells LilyGO drew for them
MORE[-1:-1] = [[f'LilyGO {repo} (MIT)', f'Xinyuan-LilyGO/{repo}', ref, '', 'shell|enclos|hous|TTcar', RAW, repo] for ref, repos in {
    'master': ['TTGO-T-Display'],
    'main': ['Wrist-E-Paper', 'LilyGo-Modem-Series', 'LilyGo-T-OI-PLUS', 'LILYGO-T-display-RP2040', 'T-Watch-2021', 'T-Display-keyboard', 'T-Internet-COM', 'T-keyboard', 'T-QT',
             'T-Display-S3', 'T-SimHat', 'T-Embed', 'T8-C3', 'LilyGo-T-RGB', 'T7-S3', 'T-Touch_Bar', 'T-RSC3', 'T-Display-S3-AMOLED', 'T-Display-S3-AMOLED-1.43-1.75', 'T-2Can'],
}.items() for repo in repos] + [['M5Stack hardware (MIT)', 'm5stack/M5_Hardware', 'master', '', '', RAW, True]]
# Waveshare and SparkFun keep a board's model in the board's own repo too, so each part is named for its repo (a function of its path, where
# a repo has several). Waveshare: the Apache-2.0 repos whose model fits and says in its STEP header that it is that board (the C3-LCD-1.47 and
# C6-Touch-LCD-2.8 repos hold the C6 and C5 boards' files, and four more name no board or no maker); not C5-Touch-LCD-2.73, whose only branch
# is an 'update/...' one that will not stay
MORE[-1:-1] = [[f'Waveshare {repo} (Apache-2.0)', f'waveshareteam/{repo}', ref, r'\.(stp|step|zip)$', '2Dand3D', RAW, lambda p, repo=repo: 'Waveshare ' + repo.replace('esp32-c5-lcd', 'ESP32-C5-LCD')]
               for ref, repos in {
    'master': ['ESP32-S3-Touch-LCD-4.3', 'PCIE-TO-M.2-E-KEY-HAT-Plus-D', 'PoE-HAT-J'],
    'main': ['ESP32-C5-Touch-LCD-2.8', 'ESP32-C5-Touch-LCD-3.5', 'ESP32-C5-Zero', 'ESP32-C6-Touch-AMOLED-1.64',
             'ESP32-S3-Touch-AMOLED-1.43', 'ESP32-S3-Touch-LCD-3.5', 'ESP32-S3-Touch-LCD-3.5B', 'core2021-xf', 'esp32-c5-lcd-1.47'],
}.items() for repo in repos]
# SparkFun: each repo's LICENSE.md puts its hardware under CC BY-SA (4.0; 3.0 where said). The board as SparkFun's own KiCad exported it, which is
# what these paths hold: not the makers' component models beside it (Quectel's, Bosch's, a McMaster screw), not its enclosures
def sparkfun(repo, ref='main', by='4.0'):
    product = re.sub(r'^SparkFun_', '', repo).replace('_', ' ')
    def name(p):
        module = re.search(r'flex_boards/SparkPNT_(.*?)/', p)                              # the GNSS Flex modules: one repo, a folder each
        said = re.sub(r'^(cad_model-?|GNSS_Flex-|STEP_model$|SparkFun_.*|.*3d_model$|3D_.*|Artemis.*)', '', re.sub(r'\.(step|zip)$', '', p.split('/')[-1]), flags=re.I).replace('_', ' ')   # what the file adds to the repo's name, if anything
        return 'SparkFun ' + (module.group(1).replace('_', ' ') if module else f'{product} {said}'.strip())
    return [f'SparkFun {product} (CC BY-SA {by})', f'sparkfun/{repo}', ref, r'^(docs/assets|static)/3d_model/[^/]*\.step$|^flex_boards/[^/]*/docs/assets/3d_model/cad_model\.step$'
            r'|^Hardware/(Kicad/MECH/)?SparkFun_[^/]*\.step$|^Documents/(Artemis[^/]*\.step|3D_[^/]*_STP\.zip)$', 'Carrier_Board|Module_LG580P/', RAW, name]   # those two: the Flex Breakout again, and Quectel's module alone
MORE[-1:-1] = [sparkfun('APDS-9960_RGB_and_Gesture_Sensor', 'master', '3.0'), sparkfun('SparkFun_Artemis', 'master'), sparkfun('RedBoard_Artemis_Nano', 'master')] + [sparkfun(repo) for repo in [
    'SparkFun_Audio_Player_Breakout_MY1690X-16S', 'SparkFun_BlueSMiRF-v2', 'SparkFun_GNSS_DAN-F10N', 'SparkFun_GNSS_Flex_Breakout', 'SparkFun_GNSS_Flex_System', 'SparkFun_GNSS_Flex_pHAT',
    'SparkFun_GNSS_LG580P', 'SparkFun_GNSS_ZED-X20P', 'SparkFun_GNSS_mosaic-G5_P3', 'SparkFun_GNSS_mosaic-T', 'SparkFun_IM19_IMU_Breakout', 'SparkFun_Ideal_Diode_Breakout',
    'SparkFun_LG290P_Quadband_GNSS_RTK_Breakout', 'SparkFun_Particulate_Matter_Sensor_Breakout_BMV080', 'SparkFun_Pico_Add_On_Flipper', 'SparkFun_Qwiic_5V_Boost_AP3012K',
    'SparkFun_Qwiic_Directional_Pad', 'SparkFun_Qwiic_Navigation_Switch', 'SparkFun_RFID_USB-C_Reader', 'SparkFun_RTK_Facet_mosaic', 'SparkFun_RTK_Postcard', 'SparkFun_Soft_Power_Switch_Mk2',
    'SparkFun_Soft_Power_Switch_USB-C', 'SparkFun_Spectral_Sensor_Breakout_AS7343_Qwiic', 'SparkFun_UM980_Triband_GNSS_RTK_Breakout', 'SparkFun_XRP_Controller', 'SparkFun_u-blox_NEO-F10N']] + [
]
# A repo that mixes its own drawings with files copied from other libraries, which its licence cannot cover: a file is taken only when its own
# STEP header says who drew it. ScottoKeebs' ScottoKicad folder (its README sends you to each source library for its licence): Joe Scotto's
# are the Shapr3D exports naming jscotto (four more, from its phone app, name no one and are left out); the rest are kiswitch's, KiCad's, Keebio's, marbastlib's, Adafruit's and makers' own files
DRAWN = {'joe-scotto/scottokeebs': r'jscotto'}
# not case parts in any library: the bare chips, passives and pin headers
CHIPS = re.compile(r'(^|/)(C_|R_|L_|D_|c_elec|Capacitor|Resistor|Inductor|Coil|Diode|Crystal|Clock|Housing|Package|Pin_?Header|PinHeader|Transformer|Ferrite|Tantalum|SO[TP]?-?\d|SOIC|QFN|DFN|TSSOP|[0-9x]+_(SMD|PTH)_Pin|[12]x\d\d_)', re.I)


def more(cache):
    """public/more.json: [[credit, where its files are, [[path, long, wide, thick], ...]], ...]. A name already on the shelf is not taken twice:
    the first library to have it keeps it, so an old link still means the part it meant."""
    head = {'Authorization': 'Bearer ' + os.environ['GITHUB_TOKEN']} if os.environ.get('GITHUB_TOKEN') else {}
    name = lambda p: re.sub(r'\.(step|stp)$', '', p.split('/')[-1], flags=re.I)
    seen = {name(r[0]) for r in json.loads((OUT / 'adafruit.json').read_text())}
    out = []

    def shelve(credit, repo, ref, paths, host=RAW, names={}):
        """names: a path's name on the shelf, where its file name says nothing. A row with one carries it after its size"""
        base = f'{host}{repo}/{ref}/'
        files = [cache / repo / p for p in paths]
        with ThreadPoolExecutor(8) as pool: list(pool.map(fetch, [(base + urllib.parse.quote(p), f) for p, f in zip(paths, files)]))
        steps = [unzipped(f) for f in files]
        with ProcessPoolExecutor(4) as pool: sizes = dict(zip(filter(None, steps), pool.map(measure, filter(None, steps))))
        rows = []
        for p, step in zip(paths, steps):
            s, called = sizes.get(step, (0, 0, 0)), names.get(p) or name(p)
            if s[0] > 0 and FITS(*s) and not JUNK.search(p) and called not in seen and (repo not in DRAWN or re.search(DRAWN[repo], step.read_bytes()[:4000].split(b'ENDSEC')[0].decode('latin1'))): seen.add(called); rows.append([p, *s, *filter(None, [names.get(p)])])
        print(f'{len(rows)} of {len(paths)} kept: {credit}')
        if rows: out.append([credit, base, rows])

    for credit, repo, ref, take, leave, host, by_folder in (row + [RAW, False][len(row) - 5:] for row in MORE):   # the two a row may leave off, each by its own place
        tree = json.load(urllib.request.urlopen(urllib.request.Request(f'https://api.github.com/repos/{repo}/git/trees/{ref}?recursive=1', headers=head)))
        assert not tree['truncated'], repo
        paths = sorted(e['path'] for e in tree['tree'] if e['path'].lower().endswith(('.step', '.stp') + ('.zip',) * ('zip' in take)) and '#' not in e['path']
               and re.search(take, e['path']) and not (leave and re.search(leave, e['path'], re.I)) and not CHIPS.search(e['path']))
        shelve(credit, repo, ref, paths, host, {p: by_folder(p) if callable(by_folder) else foldered(f'{by_folder}/{p}' if isinstance(by_folder, str) else p) for p in paths} if by_folder else {})
    for who, paths in sorted(freecad(cache).items()):
        shelve(f'FreeCAD-library, by {who} (CC BY 3.0)', 'FreeCAD/FreeCAD-library', 'master', paths)
    # Arduino's board models are in its documentation repo, whose licence is the documentation's: zipped, and named by part number, so each takes its board's name
    tree = json.load(urllib.request.urlopen(urllib.request.Request('https://api.github.com/repos/arduino/docs-content/git/trees/main?recursive=1', headers=head)))
    assert not tree['truncated']
    zips = sorted(e['path'] for e in tree['tree'] if re.search(r'/downloads/[^/]*step[^/]*\.zip$', e['path'], re.I))
    board = lambda p: 'Arduino ' + p.split('/')[-3].replace('-', ' ').title().replace('Wifi', 'WiFi').replace('Esp32', 'ESP32')
    twice = {b for b in map(board, zips) if list(map(board, zips)).count(b) > 1}           # a board with two models: each says which by its part number
    shelve('Arduino documentation (CC BY-SA 4.0)', 'arduino/docs-content', 'main', zips,
           names={p: board(p) + (f" ({name(p).removesuffix('.zip')})" if board(p) in twice else '') for p in zips})
    (OUT / 'more.json').write_text(json.dumps(out, separators=(',', ':'), ensure_ascii=False))


def freecad(cache):
    """{who: their paths} for FreeCAD-library's electronics. Its README: every part is CC BY 3.0, credited to its author, "see commit details
    to find the authors of each part". So a part's author is whoever first committed the file, followed through its renames."""
    repo = cache / 'FreeCAD-library.git'
    git = lambda *a: subprocess.run(['git', '-C', repo, '-c', 'core.quotepath=off', *a], check=True, capture_output=True, text=True).stdout.splitlines()
    if not repo.exists(): subprocess.run(['git', 'clone', '-q', '--bare', '--filter=blob:none', 'https://github.com/FreeCAD/FreeCAD-library', repo], check=True)
    git('fetch', '-q', 'origin', 'master:master')
    by, who = {}, ''
    for line in git('log', 'master', '--reverse', '-M', '--diff-filter=AR', '--format=@%an', '--name-status'):
        if line.startswith('@'): who = line[1:]
        elif line.startswith('A\t'): by.setdefault(line[2:], who)
        elif line.startswith('R'): by[line.split('\t')[2]] = by.get(line.split('\t')[1], who)
    out = {}
    for p in git('ls-tree', '-r', '--name-only', 'master', 'Electronics Parts', 'Electrical Parts', 'Computing'):
        if p.lower().endswith(('.step', '.stp')) and '#' not in p and '/Headers/' not in p and not CHIPS.search(p): out.setdefault(by[p], []).append(p)
    return out


def foldered(path):
    """A name from the folders too, where the file alone says too little: choc/v1/KiCad/black.step is "choc v1 black" """
    words = [w for w in re.sub(r'\.(step|stp)$', '', path, flags=re.I).split('/') if w.lower() not in ('kicad', 'step', '3d_file', '3d_model', 'dimensions', 'structure', 'common', 'structures')]
    words = [w for i, w in enumerate(words) if not any(w in later for later in words[i + 1:])]   # stabilizer/plate_mount/stabilizer_2u: said once
    return ' '.join(words).replace('_', ' ')

def unzipped(file):
    """A zip's STEP, taken out beside it; any other file as it is. Nothing when the zip holds none, several (which one is the board?),
    or one past 40 MB (ponytail: the page's reader runs out of memory on those; raise it when it reads them)."""
    if file.suffix.lower() != '.zip': return file
    if not zipfile.is_zipfile(file): return                                               # one of Arduino's is a tar.gz by another name
    with zipfile.ZipFile(file) as z:
        steps = [i for i in z.infolist() if i.filename.lower().endswith(('.step', '.stp')) and '__MACOSX' not in i.filename and not Path(i.filename).name.startswith('._')]
        if len(steps) != 1 or steps[0].file_size > 40e6: return
        to = file.with_suffix('.step')
        if not to.exists(): to.write_bytes(z.read(steps[0]))
        return to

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
