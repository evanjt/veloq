# Usage: python3 measure/rust-tests/mutant_report.py PLAN.json RESULTS.json
"""Summarise a mutants.py run: per module, the mutants no test kills and the spread of kills."""
import json
import statistics
import sys
from collections import defaultdict

plan = {str(m["id"]): m for m in json.load(open(sys.argv[1]))}
res = json.load(open(sys.argv[2]))
by_mod = defaultdict(list)
broken = []
for k, m in plan.items():
    r = res.get(k)
    if r is None or r["ran"] is None:
        broken.append(k)
        continue
    by_mod[m["module"]].append((len(r["failed"]), r["ran"], m["fn"]))
allk = [n for v in by_mod.values() for n, _, _ in v]
print(f"mutants {len(allk)} (unrun {len(broken)}): none fail {sum(1 for n in allk if n == 0)}, "
      f"median {statistics.median(allk)}, p75 {statistics.quantiles(allk, n=4)[2]}, "
      f"p90 {statistics.quantiles(allk, n=10)[8]}, max {max(allk)}")
print(f"killed by exactly 1 test {sum(1 for n in allk if n == 1)}, by 2-5 {sum(1 for n in allk if 2 <= n <= 5)}, "
      f"by 6-20 {sum(1 for n in allk if 6 <= n <= 20)}, by >20 {sum(1 for n in allk if n > 20)}")
print("\n# module: tests run, mutants, none fail, median kills, max kills, baseline failures")
for mod, v in sorted(by_mod.items(), key=lambda kv: -kv[1][0][1]):
    ks = [n for n, _, _ in v]
    base = len(res.get(f"baseline:{mod}", {}).get("failed", []))
    print(f"{mod:28s} {v[0][1]:5d} {len(v):3d} {sum(1 for n in ks if n == 0):3d} {statistics.median(ks):6.1f} {max(ks):4d} {base:3d}")
print("\n# most-killed mutants")
rows = sorted(((n, mod, fn) for mod, v in by_mod.items() for n, _, fn in v), reverse=True)
for n, mod, fn in rows[:15]:
    print(f"{n:4d} {mod}::{fn}")
print("\n# unkilled")
for mod, v in sorted(by_mod.items()):
    print(mod, ", ".join(fn for n, _, fn in v if n == 0))
