#!/usr/bin/env python3
"""Read a Jest --json result: time per directory, the slowest files, and each file's fixed cost.

A file's run time is perfStats.end - perfStats.start inside its worker. Its cases' own time is the
sum of assertionResults[].duration. The rest is the fixed cost: environment, setup files, transform,
module load, hooks. Usage: analyse.py RESULT.json [TOP]
"""
import json, os, sys, collections

src = sys.argv[1]
if src.endswith('.jsonl'):
    results = [json.loads(l) for l in open(src)]
else:
    results = [dict(r, perfStats=dict(start=r['startTime'], end=r['endTime'])) for r in json.load(open(src))['testResults']]
top = int(sys.argv[2]) if len(sys.argv) > 2 else 100
root = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
rows = []
for r in results:
    p = r['perfStats']
    run = (p['end'] - p['start']) / 1000
    cases = sum((a.get('duration') or 0) for a in r['assertionResults']) / 1000
    setup = ((p.get('setupAfterEnvEnd') or 0) - (p.get('setupAfterEnvStart') or 0)) / 1000
    env = ((p.get('loadTestEnvironmentEnd') or 0) - (p.get('loadTestEnvironmentStart') or 0)) / 1000
    path = os.path.relpath(r['name'], root)
    n = len(r['assertionResults'])
    run_n = sum(1 for a in r['assertionResults'] if a['status'] in ('passed', 'failed'))
    rows.append(dict(path=path, run=run, cases=cases, fixed=max(run - cases, 0), setup=setup, env=env, n=n, ran=run_n))

def bucket(path):
    parts = path.split('/')
    if path.startswith('src/__tests__/'):
        return 'src/__tests__/' + (parts[2] if len(parts) > 3 else '(top)')
    if path.startswith('src/features/'):
        return 'src/features/' + parts[2]
    return '/'.join(parts[:2])

tot = dict(files=len(rows), run=sum(r['run'] for r in rows), cases=sum(r['cases'] for r in rows),
           setup=sum(r['setup'] for r in rows), env=sum(r['env'] for r in rows), n=sum(r['n'] for r in rows))
print(f"files {tot['files']} cases {tot['n']} file-time {tot['run']:.0f}s case-time {tot['cases']:.0f}s "
      f"fixed {tot['run']-tot['cases']:.0f}s ({100*(tot['run']-tot['cases'])/tot['run']:.0f}%) setup-files {tot['setup']:.0f}s env {tot['env']:.0f}s")
fixed = sorted(r['fixed'] for r in rows)
print(f"fixed per file: median {fixed[len(fixed)//2]:.2f}s p90 {fixed[int(len(fixed)*.9)]:.2f}s mean {sum(fixed)/len(fixed):.2f}s")
print()
by = collections.defaultdict(lambda: dict(files=0, n=0, run=0.0, cases=0.0))
for r in rows:
    b = by[bucket(r['path'])]
    b['files'] += 1; b['n'] += r['n']; b['run'] += r['run']; b['cases'] += r['cases']
print(f"{'directory':45} {'files':>5} {'cases':>6} {'time s':>7} {'%':>4} {'fixed s':>7}")
for k, b in sorted(by.items(), key=lambda kv: -kv[1]['run']):
    print(f"{k:45} {b['files']:5} {b['n']:6} {b['run']:7.0f} {100*b['run']/tot['run']:4.0f} {b['run']-b['cases']:7.0f}")
print()
print(f"slowest {top} files")
acc = 0
for i, r in enumerate(sorted(rows, key=lambda r: -r['run'])[:top], 1):
    acc += r['run']
    print(f"{i:3} {r['run']:6.1f}s fixed {r['fixed']:5.1f}s cases {r['n']:4} cum {100*acc/tot['run']:4.0f}%  {r['path']}")
