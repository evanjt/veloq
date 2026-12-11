# Usage: python3 measure/rust-tests/junit_times.py JUNIT.xml [TOP]
"""Sum a nextest junit report per binary and per module, and list the slowest tests."""
import sys
import xml.etree.ElementTree as ET
from collections import defaultdict

root = ET.parse(sys.argv[1]).getroot()
top = int(sys.argv[2]) if len(sys.argv) > 2 else 100
per_bin = defaultdict(lambda: [0, 0.0])
per_mod = defaultdict(lambda: [0, 0.0])
rows = []
for suite in root.iter("testsuite"):
    name = suite.get("name")
    for case in suite.iter("testcase"):
        t = float(case.get("time") or 0)
        per_bin[name][0] += 1
        per_bin[name][1] += t
        parts = case.get("name").split("::")
        mod = name + " " + "::".join(parts[:2] if len(parts) > 2 else parts[:1])
        per_mod[mod][0] += 1
        per_mod[mod][1] += t
        rows.append((t, name, case.get("name")))
total = sum(v[1] for v in per_bin.values())
print(f"tests {len(rows)} summed test seconds {total:.0f}")
print("\n# per binary: tests, seconds")
for k, v in sorted(per_bin.items(), key=lambda kv: -kv[1][1]):
    print(f"{v[1]:9.1f} {v[0]:6d} {k}")
print("\n# per module (top 40): tests, seconds")
for k, v in sorted(per_mod.items(), key=lambda kv: -kv[1][1])[:40]:
    print(f"{v[1]:9.1f} {v[0]:6d} {k}")
rows.sort(reverse=True)
print(f"\n# slowest {top}")
for t, b, n in rows[:top]:
    print(f"{t:8.2f} {b} {n}")
cum = 0
for i, (t, _, _) in enumerate(rows, 1):
    cum += t
    if i in (10, 50, 100, 500):
        print(f"top {i} = {cum:.0f} s ({100*cum/total:.0f}%)")
