# Open the STEP files tools/stepcheck.ts wrote in OCC and check each: valid, as many solids as the mesh has lumps, volume against the mesh's.
# Run with cad-lab's venv: ~/projects/cad-lab/.venv/bin/python -I tools/stepcheck.py <dir>
import json, sys, pathlib
from build123d import import_step

d = pathlib.Path(sys.argv[1])
want = json.loads((d / 'volumes.json').read_text())
bad = 0
for name, w in want.items():
    v = w['volume']
    shape = import_step(str(d / f'{name}.step'))
    solids = shape.solids()
    got = sum(s.volume for s in solids)
    ok = shape.is_valid and len(solids) == w['solids'] and abs(got - abs(v)) < 1e-3 * abs(v)
    bad += not ok
    print(f"{'ok ' if ok else 'BAD'} {name}: valid={shape.is_valid} solids={len(solids)}/{w['solids']} volume={got:.2f} mesh={abs(v):.2f} ({100 * (got - abs(v)) / abs(v):+.4f} %)")
sys.exit(bad)
