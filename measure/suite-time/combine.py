#!/usr/bin/env python3
"""Median per file across several perf-reporter runs: run time, case time, fixed cost.

Usage: combine.py RUN.jsonl... ; prints totals, the fixed-cost spread and the 100 slowest files.
"""
import json, os, statistics, sys, collections
root = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
per = collections.defaultdict(list)
for src in sys.argv[1:]:
    for line in open(src):
        r = json.loads(line); p = r['perfStats']
        run = (p['end'] - p['start']) / 1000
        cases = sum(a['duration'] or 0 for a in r['assertionResults']) / 1000
        per[os.path.relpath(r['name'], root)].append((run, cases, len(r['assertionResults']),
            sum(1 for a in r['assertionResults'] if a['status'] == 'pending')))
rows = []
for path, v in per.items():
    run = statistics.median(x[0] for x in v); cases = statistics.median(x[1] for x in v)
    rows.append(dict(path=path, run=run, cases=cases, fixed=max(run - cases, 0), n=v[0][2], skipped=v[0][3]))
T = sum(r['run'] for r in rows); C = sum(r['cases'] for r in rows); F = sum(r['fixed'] for r in rows)
print(f"files {len(rows)} file-time {T:.0f}s cases {C:.0f}s fixed {F:.0f}s ({100*F/T:.0f}%)")
fx = sorted(r['fixed'] for r in rows)
for q in (0.5, 0.75, 0.9, 0.99):
    print(f"fixed p{int(q*100)} {fx[int(len(fx)*q)]:.2f}s")
for lim in (0.25, 0.5, 1, 2, 5):
    sel = [r for r in rows if r['fixed'] >= lim]
    print(f"files with fixed >= {lim}s: {len(sel)} holding {sum(r['fixed'] for r in sel):.0f}s fixed")
sk = [r for r in rows if r['skipped'] and r['skipped'] == r['n']]
print(f"files whose every case is skipped: {len(sk)}, file-time {sum(r['run'] for r in sk):.0f}s")
part = [r for r in rows if r['skipped'] and r['skipped'] < r['n']]
print(f"files mixing core and skipped vault cases: {len(part)}, skipped cases {sum(r['skipped'] for r in part)}")
tiny = [r for r in rows if r['n'] - r['skipped'] <= 2]
print(f"files running at most two cases: {len(tiny)}, file-time {sum(r['run'] for r in tiny):.0f}s")
print()
acc = 0
for i, r in enumerate(sorted(rows, key=lambda r: -r['run'])[:100], 1):
    acc += r['run']
    print(f"{i:3} {r['run']:6.1f}s fixed {r['fixed']:5.1f}s cases {r['n']:4} cum {100*acc/T:4.0f}%  {r['path']}")
