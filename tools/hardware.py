"""Where a board's real PCB has its controller and jack, relative to its keys. Reads KiCad .kicad_pcb files (paths in pcb/<name>.kicad_pcb, fetched by hand from each
board's own repo, listed in src/hardware.ts), matches the switch footprints to the preset's keys, and prints each part's nearest key + offset in key units.
The numbers in src/hardware.ts were copied from this output and then judged by hand (see the notes there). Needs shapely (cad-lab's venv has it).
Run from the folder holding pcb/: ~/projects/cad-lab/.venv/bin/python -I <this checkout>/tools/hardware.py"""
import re, sys, math, collections
from shapely.geometry import Point, Polygon
from shapely.ops import unary_union
def footprints(path):
    s = open(path, errors='replace').read()
    out = []
    for m in re.finditer(r'\((?:module|footprint) ', s):
        i = m.start(); d = 0; j = i; instr = False
        while True:
            c = s[j]
            if c == '"' and s[j-1] != '\\': instr = not instr
            elif not instr:
                if c == '(': d += 1
                elif c == ')':
                    d -= 1
                    if d == 0: break
            j += 1
        b = s[i:j+1]
        name = re.match(r'\((?:module|footprint) ("[^"]*"|\S+)', b).group(1).strip('"')
        at = re.search(r'\n?\s*\(at ([-\d.]+) ([-\d.]+)(?: ([-\d.]+))?\)', b)
        if not at: continue
        x, y, r = float(at.group(1)), float(at.group(2)), float(at.group(3) or 0)
        ref = re.search(r'\(fp_text reference ("[^"]*"|\S+)', b) or re.search(r'\(property "Reference" "([^"]*)"', b)
        ref = ref.group(1).strip('"') if ref else '?'
        layer = re.search(r'\(layer ("[^"]*"|\S+?)\)', b).group(1).strip('"')
        pads = [(float(p.group(1)), float(p.group(2))) for p in re.finditer(r'\(pad (?:"[^"]*"|\S+) \S+ \S+(?: locked)?\s*\(at ([-\d.]+) ([-\d.]+)', b)]
        out.append(dict(name=name, ref=ref, x=x, y=y, r=r, layer=layer, pads=pads))
    return out
import re, sys, math, json, statistics, pathlib
SRC = pathlib.Path(__file__).resolve().parent.parent / 'src'   # this checkout's, never another's: a worktree run writes its own pcbs.ts
PRE = json.loads(re.search(r'= (\{.*\});', open(SRC / 'presets.ts').read(), re.S).group(1))
BOARDS = dict(corne='crkbd/rev1', lily58='lily58/rev1', sofle='sofle/rev1', sweep='ferris/sweep', cantor='cantor', piantor='beekeeb/piantor', redox='redox/rev1/base', minidox='maple_computing/minidox/rev1',
              letssplit='lets_split/rev2', helix='helix/rev3', hillside='hillside/46/0_1', draculad='draculad', ergotravel='ergotravel/rev1', jorne='zmk/jorne', ergodox='ergodox_ez/base')   # ergodox: ergodox-io/ergodox 'ErgoDOX pcb/ErgoDOX.kicad_pcb' (left out of pcbs.ts: not the preset's board)
SW = re.compile(r'mx|choc|pg1350|keyswitch|alps', re.I); NOT = re.compile(r'encoder|stab|hole|logo|SK6812|_LED|TACT|SKQG', re.I)   # TACT / SKQG: reset buttons
MCU = re.compile(r'pro_?micro|teensy|blackpill|pico|TYPE-C|USBMINI', re.I); JACK = re.compile(r'TRRS|MJ-4PP|4pin35mm|PJ320|PJ-39', re.I)
def edges(path):
    s = open(path, errors='replace').read(); pts = []
    for m in re.finditer(r'\(gr_(?:line|arc|rect|poly|curve)\b', s):
        i = m.start(); d = 0; j = i
        while True:
            if s[j] == '(': d += 1
            elif s[j] == ')':
                d -= 1
                if d == 0: break
            j += 1
        b = s[i:j+1]
        if 'Edge.Cuts' not in b: continue
        q = [(float(x), float(y)) for x, y in re.findall(r'\((?:start|end|mid|xy) ([-\d.]+) ([-\d.]+)\)', b)]
        for a, c in zip(q, q[1:]):
            n = max(1, int(math.hypot(c[0]-a[0], c[1]-a[1]))); pts += [(a[0] + (c[0]-a[0])*i/n, a[1] + (c[1]-a[1])*i/n) for i in range(n+1)]
    return pts
def blocks(s, head):
    """Every balanced (head ...) block in a KiCad file."""
    for m in re.finditer(r'\(' + head + r'\b', s):
        i = j = m.start(); d = 0
        while True:
            if s[j] == '(': d += 1
            elif s[j] == ')':
                d -= 1
                if d == 0: break
            j += 1
        yield s[i:j+1]
def outline(path):
    """The board's edge as closed rings, in the file's mm: every Edge.Cuts line, arc, circle, rect, polygon and curve, chained end to end.
    Arcs come two ways: KiCad 6+ writes start / mid / end, KiCad 4-5 writes the centre as start, the arc's start as end, and an angle."""
    s = open(path, errors='replace').read(); runs = []
    P = lambda b, k: [tuple(map(float, q)) for q in re.findall(r'\(' + k + r' ([-\d.]+) ([-\d.]+)\)', b)]
    def arc(c, a, sweep, n=None):
        r = math.hypot(a[0]-c[0], a[1]-c[1]); t0 = math.atan2(a[1]-c[1], a[0]-c[0]); n = n or max(2, int(abs(sweep) * r / 0.5) + 1)
        return [(c[0] + r*math.cos(t0 + sweep*i/n), c[1] + r*math.sin(t0 + sweep*i/n)) for i in range(n+1)]
    for kind in ('gr_line', 'gr_arc', 'gr_circle', 'gr_rect', 'gr_poly', 'gr_curve'):
        for b in blocks(s, kind):
            if 'Edge.Cuts' not in b: continue
            if kind == 'gr_line': runs.append(P(b, 'start') + P(b, 'end'))
            elif kind == 'gr_arc' and P(b, 'mid'):
                (a,), (m,), (e,) = P(b, 'start'), P(b, 'mid'), P(b, 'end')
                ax, ay, bx, by, cx, cy = *a, *m, *e; d = 2 * (ax*(by-cy) + bx*(cy-ay) + cx*(ay-by))
                c = (((ax*ax+ay*ay)*(by-cy) + (bx*bx+by*by)*(cy-ay) + (cx*cx+cy*cy)*(ay-by)) / d, ((ax*ax+ay*ay)*(cx-bx) + (bx*bx+by*by)*(ax-cx) + (cx*cx+cy*cy)*(bx-ax)) / d)
                ang = lambda q: math.atan2(q[1]-c[1], q[0]-c[0]); t1 = (ang(m) - ang(a)) % (2*math.pi); t2 = (ang(e) - ang(a)) % (2*math.pi)
                runs.append(arc(c, a, t2 if t1 < t2 else t2 - 2*math.pi))
            elif kind == 'gr_arc':
                (c,), (a,) = P(b, 'start'), P(b, 'end'); runs.append(arc(c, a, math.radians(float(re.search(r'\(angle ([-\d.]+)', b).group(1)))))
            elif kind == 'gr_circle':
                (c,), (a,) = P(b, 'center'), P(b, 'end'); runs.append(arc(c, a, 2*math.pi))
            elif kind == 'gr_rect':
                (a,), (e,) = P(b, 'start'), P(b, 'end'); runs.append([a, (e[0], a[1]), e, (a[0], e[1]), a])
            elif kind == 'gr_poly': q = P(b, 'xy'); runs.append(q + q[:1])
            else:
                q = P(b, 'xy'); runs.append([tuple(sum(w * p[k] for w, p in zip(((1-t)**3, 3*(1-t)**2*t, 3*(1-t)*t*t, t**3), q)) for k in (0, 1)) for t in (i/12 for i in range(13))])
    rings = []
    near = lambda p, q: math.hypot(p[0]-q[0], p[1]-q[1]) < 0.05
    while runs:                        # chain the pieces: each ring ends where it began
        ring = runs.pop()
        while not near(ring[0], ring[-1]):
            k = next((i for i, r in enumerate(runs) if near(r[0], ring[-1]) or near(r[-1], ring[-1])), None)
            if k is None: break
            r = runs.pop(k); ring += (r if near(r[0], ring[-1]) else r[::-1])[1:]
        if near(ring[0], ring[-1]) and len(ring) > 3: rings.append(ring[:-1])
    return rings
HOLE = re.compile(r'hole|M2_|M3_', re.I); NOT_HOLE = re.compile(r'diode|tooling|breakoff|via|SW_|LEGO', re.I)
def holes(path):
    """Mounting holes: where a hole footprint's biggest drilled pad is, and its drill. The pad, not the footprint's origin: a footprint may
    carry its hole off its origin (the Corne's outer column ones, 10 mm off)."""
    s = open(path, errors='replace').read(); out = []
    for b in [*blocks(s, 'module'), *blocks(s, 'footprint')]:
        name = re.match(r'\((?:module|footprint) ("[^"]*"|\S+)', b).group(1).strip('"')
        if not HOLE.search(name) or NOT_HOLE.search(name): continue
        at = re.search(r'\(at ([-\d.]+) ([-\d.]+)(?: ([-\d.]+))?\)', b)
        pads = [(float(x), float(y), float(d)) for x, y, d in re.findall(r'\(pad [^()]*\(at ([-\d.]+) ([-\d.]+)[^)]*\)[^()]*\(size [^)]*\)[^()]*\(drill ([\d.]+)', b)]
        if at and pads:
            x, y, d = max(pads, key=lambda p: p[2]); f = dict(x=float(at.group(1)), y=float(at.group(2)), r=float(at.group(3) or 0))
            out.append((*world(f, (x, y)), d))
    return out
def world(f, p):                       # a pad's place on the board
    t = math.radians(f['r']); return (f['x'] + p[0]*math.cos(t) + p[1]*math.sin(t), f['y'] - p[0]*math.sin(t) + p[1]*math.cos(t))
def spacing(P):
    """The switches' own spacing [across, down], mm: the median gap to the next column (stagger allowed) and to the next key down a
    column. Not the pitch the QMK map fitted best at: Cantor's map fits 19 x 18, its PCB is 18 x 17."""
    nxt = lambda near: [min(gaps) for p in P if (gaps := [g for q in P if (g := near(p, q))])]
    return [round(statistics.median(nxt(lambda p, q: q[0] - p[0] if abs(q[1] - p[1]) < 14 and q[0] > p[0] + 4 else 0)), 2),
            round(statistics.median(nxt(lambda p, q: abs(q[1] - p[1]) if abs(q[0] - p[0]) < 4 and abs(q[1] - p[1]) > 4 else 0)), 2)]
def fit(sw, keys, px, py, mirror):
    P = [((-x if mirror else x)/px, -y/py) for x, y in sw]; K = [(k[0] + k[2]/2, k[1] + k[3]/2) for k in keys]
    dx = min(k[0] for k in K) - min(p[0] for p in P); dy = max(k[1] for k in K) - max(p[1] for p in P)
    for _ in range(6):
        near = [min(K, key=lambda k: math.hypot(k[0]-p[0]-dx, k[1]-p[1]-dy)) for p in P]
        dx = statistics.median(k[0]-p[0] for k, p in zip(near, P)); dy = statistics.median(k[1]-p[1] for k, p in zip(near, P))
    err = statistics.mean(min(math.hypot(k[0]-p[0]-dx, k[1]-p[1]-dy) for p in P) for k in K)
    return err, dx, dy
out = {}
for name, pid in BOARDS.items():
    path = f'pcb/{name}.kicad_pcb'; F = footprints(path); E = edges(path); keys = PRE[pid]['keys']
    sw = [(f['x'], f['y']) for f in F if SW.search(f['name']) and not NOT.search(f['name'])]
    best = None; alt = {}
    for half in (0, 1):                # a file with both halves: try each side of the widest gap
        xs = sorted(set(round(x) for x, _ in sw)); gap = max(range(1, len(xs)), key=lambda i: xs[i]-xs[i-1]); cut = (xs[gap] + xs[gap-1]) / 2
        part = sw if len(sw) < 1.5*len(keys) else [p for p in sw if (p[0] > cut) == bool(half)]
        for px, py in ((19.05, 19.05), (19, 19), (18, 17), (18, 18), (19, 18)):
            for mirror in (False, True):
                e = fit(part, keys, px, py, mirror)
                alt[mirror] = min(alt.get(mirror, 9), e[0])
                if not best or e[0] < best[0][0]: best = (e, px, py, mirror, part)
    (err, dx, dy), px, py, mirror, part = best
    U = lambda x, y: ((-x if mirror else x)/px + dx, -y/py + dy)
    lo, hi = min(p[0] for p in part) - 30, max(p[0] for p in part) + 30
    cen = (statistics.mean(p[0] for p in part), statistics.mean(p[1] for p in part)); row = dict(err=round(err, 3), other_mirror=round(alt[not mirror], 3), mirror=mirror, window=[round(lo), round(hi)], pitch=[px, py], keys=f'{len(part)}/{len(keys)}', parts=[], half=part)
    for f in F:
        kind = 'mcu' if MCU.search(f['name']) else 'jack' if JACK.search(f['name']) else None
        if not kind or not f['pads']: continue
        if not lo < f['x'] < hi: print('     (other half)', f['name']); continue
        W = [world(f, p) for p in f['pads']]; x0, x1, y0, y1 = min(w[0] for w in W), max(w[0] for w in W), min(w[1] for w in W), max(w[1] for w in W); c = ((x0+x1)/2, (y0+y1)/2)
        def reach(d):                  # how far to the board's edge that way, in a corridor 3 mm either side
            ds = [(e[0]-c[0])*d[0] + (e[1]-c[1])*d[1] for e in E if abs((e[0]-c[0])*d[1] - (e[1]-c[1])*d[0]) < 3]; ds = [v for v in ds if v > 0]
            return min(ds) if ds else 1e9
        w, h = x1-x0, y1-y0; d = min(((1,0),(-1,0)) if w > 1.25*h else ((0,1),(0,-1)) if h > 1.25*w else ((1,0),(-1,0),(0,1),(0,-1)), key=reach); long = (x1-x0) if d[0] else (y1-y0)
        cu = U(*c); du = (-d[0] if mirror else d[0], -d[1])
        ki = min((i for i, k in enumerate(keys) if not k[4]), key=lambda i: math.hypot(keys[i][0]+keys[i][2]/2-cu[0], keys[i][1]+keys[i][3]/2-cu[1])); k = keys[ki]
        row['parts'].append(dict(kind=kind, fp=f['name'].split(':')[-1], layer=f['layer'], key=ki, off=[round(cu[0]-k[0]-k[2]/2, 2), round(cu[1]-k[1]-k[3]/2, 2)], out=du, at=[round(c[0]), round(c[1])], reach={'R' if q[0] > 0 else 'L' if q[0] < 0 else 'D' if q[1] > 0 else 'U': round(min(reach(q), 999)) for q in ((1,0),(-1,0),(0,1),(0,-1))}, pads=[round(x1-x0, 1), round(y1-y0, 1)]))
    out[pid] = row; print(name, {k: v for k, v in row.items() if k not in ('parts', 'half')}, 'edges', len(E))
    for p in row['parts']: print('    ', p)
json.dump(out, open('hw.json', 'w'))
# the PCB itself, for a case built round it (src/pcbs.ts): its outline, holes and switch footprints, in mm in the preset's frame (y up, the
# preset's key [x, y] times the PCB's own key spacing; fit() matches on centre + half a key, so half a key comes off)
def board(path, F, r=4):
    """The board the switches F are on, as a shapely Polygon. A file may be a panel: both halves, rails, joined by bridges (mouse bites)
    under 2r wide. Shrunk by r the bridges part; the pieces this half's switches lie on, grown back round, ends each bridge in a shallow arc
    between its corners (a snapped board's nub, under 1 mm: the board errs big, never small). The round growth misses the board's own
    outside corners: what it leaves out that no other piece reaches goes back on."""
    region = Polygon()
    for q in outline(path): region = region.symmetric_difference(Polygon(q).buffer(0))         # even-odd: a ring inside a ring is a hole
    parts = list(getattr(core := region.buffer(-r), 'geoms', [core]))
    if not parts: return None
    # the board: every piece a switch body (14 mm square, so a 7 mm disc) of this half lies on. A rail, or the other half, has none;
    # a snap-off column, or a strip between LED windows, does
    keep = unary_union([Point(f['x'], f['y']).buffer(7) for f in F])
    B = unary_union([g for g in parts if g.intersects(keep)]); others = [g for g in parts if not g.intersects(keep)]
    edge = B.buffer(r).intersection(region); left = region.difference(edge)
    edge = unary_union([edge] + [c for c in getattr(left, 'geoms', [left]) if all(o.distance(c) > r + 0.01 for o in others)])
    edge = max(getattr(edge, 'geoms', [edge]), key=lambda g: g.area)
    edge = edge.simplify(0.05)                       # arcs come as 0.5 mm chords and runs of collinear points: 1419 points made Draculad a 14 s build
    return edge if all(edge.contains(Point(f['x'], f['y'])) for f in F) else None
pcbs = {}
for name, pid in BOARDS.items():
    path = f'pcb/{name}.kicad_pcb'; row = out[pid]; lo, hi = row['window']; px, py = row['pitch']; mirror = row['mirror']; keys = PRE[pid]['keys']
    F = [f for f in footprints(path) if SW.search(f['name']) and not NOT.search(f['name']) and (f['x'], f['y']) in row['half']]       # this half's switches (a file may hold both)
    _, dx, dy = fit([(f['x'], f['y']) for f in F], keys, px, py, mirror)
    U = lambda x, y: [(-x if mirror else x)/px + dx - 0.5, -y/py + dy - 0.5]          # key units, to match against the preset
    MM = lambda u: [round(u[0] * px, 3), round(u[1] * py, 3)]
    edge = board(path, F)
    if not edge: print(name, 'left out: no outline round its switches'); continue
    big = edge.area / (px * py)
    if big > 2.5 * len(keys): print(name, 'left out: its outline is', round(big), 'keys big for', len(keys), 'keys (a panel, or another board)'); continue
    # each preset key takes a footprint's place and turn, one footprint each, the closest pairs first (QMK's layouts square off and shift
    # thumb clusters; the PCB is the truth). A footprint may be drawn at any quarter turn (the switch turns in its socket, the cap does not
    # care): the cap's turn is the footprint's within 45 degrees, and which way its long side runs is the preset's (a 1 x 1.5 thumb stays tall)
    turn = lambda r: round(((-r if mirror else r) + 45) % 90 - 45, 2)
    at = [U(f['x'], f['y']) + [turn(f['r'])] for f in F]
    # a PCB may offer alternatives (two 1u places or one 2u, a 1u or a 1.5u): footprints under 15 mm apart, of which one is fitted. Taking one
    # takes every place it overlaps. Then a key no switch is left for may be a push-button encoder's place (Sofle, Draculad: its press is a key)
    enc = [f for f in footprints(path) if re.search(r'encoder|EC11', f['name'], re.I) and lo < f['x'] < hi]
    at += [U(f['x'], f['y']) + [0, 1] for f in enc]                    # [.., turn, 1]: a knob's place, no cap
    clash = [{j for j, b in enumerate(at) if math.hypot((a[0]-b[0])*px, (a[1]-b[1])*py) < 15} for a in at]
    put = [None] * len(keys); used = set()
    for d, i, j in sorted((math.hypot(a[0]-k[0], a[1]-k[1]) + (9 if j >= len(F) else 0), i, j) for i, k in enumerate(keys) for j, a in enumerate(at)):
        if put[i] is None and j not in used: put[i] = at[j]; used |= clash[j]
    if None in put: print(name, 'left out: the PCB has no switch for', put.count(None), 'of the preset\'s keys'); continue
    # then swap any two keys' footprints while it lowers the summed squared distance: closest-first alone strands a key when a whole
    # column sits half a row off the preset (Cantor's outer two)
    d2 = lambda a, k: (a[0]-k[0])**2 + (a[1]-k[1])**2
    better = True
    while better:
        better = False
        for i in range(len(keys)):
            for j in range(i + 1, len(keys)):
                if d2(put[j], keys[i]) + d2(put[i], keys[j]) < d2(put[i], keys[i]) + d2(put[j], keys[j]) - 1e-9: put[i], put[j] = put[j], put[i]; better = True
    close = min(math.hypot((a[0]-b[0])*px, (a[1]-b[1])*py) for i, a in enumerate(put) for b in put[i+1:])
    if close < 15: print(name, 'left out: two keys land on switch places', round(close, 1), 'mm apart (the PCB offers alternatives)'); continue
    off = max(math.hypot(a[0]-k[0], a[1]-k[1]) for a, k in zip(put, keys))
    if off > 1.6: print(name, 'left out: its PCB is not the preset\'s board (a key would move', round(off, 1), 'u)'); continue
    choc = sum(1 for f in F if re.search(r'choc|pg1350', f['name'], re.I) and not re.search(r'mx', f['name'], re.I)) > len(F) / 2
    # a hole in a switch's footprint (an encoder's, a stabiliser's) is not the case's
    mount = [MM(U(x, y)) + [d] for x, y, d in holes(path) if edge.contains(Point(x, y)) and all(math.hypot(x - f['x'], y - f['y']) > 9 for f in F)]
    pcbs[pid] = dict(sw='choc' if choc else 'mx', pitch=spacing([(f['x'], f['y']) for f in F]), keys=[MM(a) + a[2:] for a in put], outline=[MM(U(*q)) for q in edge.exterior.coords[:-1]], holes=mount)
    print(name, len(mount), 'holes;', 'choc' if choc else 'mx', px, 'x', py, '; keys moved up to', round(off, 2), 'u')
open(SRC / 'pcbs.ts', 'w').write(
    '// Generated by tools/hardware.py from each board\'s own KiCad file (the repos are listed in src/hardware.ts). Per preset: the switch the\n'
    '// PCB takes, its key spacing [across, down], where each of the preset\'s keys really is on it [x, y, turn deg, 1 if an encoder\'s knob], its outline (Edge.Cuts) and\n'
    '// its mounting holes [x, y, drill]. Millimetres, in the preset\'s frame: y up, a key\'s [x, y] its centre.\n'
    'export const PCBS: Record<string, { sw: \'mx\' | \'choc\'; pitch: number[]; keys: number[][]; outline: number[][]; holes: number[][] }> = ' + json.dumps(pcbs, separators=(',', ':')) + ';\n')
