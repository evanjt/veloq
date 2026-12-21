"""Compare per-file Jest timings between runs written by perfReporter.js.

Usage: compare.py BASE.jsonl OTHER.jsonl [name fragment ...]
Only suites with no failed test in either run are compared. Fragments name files to print in full.
"""
import json
import statistics
import sys


def load(path):
    out = {}
    for line in open(path):
        r = json.loads(line)
        tests = r["assertionResults"]
        ran = [t for t in tests if t["status"] == "passed"]
        out[r["name"].split("/src/", 1)[-1]] = {
            "ms": r["perfStats"]["runtime"],
            "failed": any(t["status"] == "failed" for t in tests) or not tests,
            "first": (ran[0]["duration"] or 0) if ran else None,
            "tests": sum(t["duration"] or 0 for t in ran),
        }
    return out


base, other = load(sys.argv[1]), load(sys.argv[2])
both = [n for n in base if n in other and not base[n]["failed"] and not other[n]["failed"]]
failed = [n for n in other if other[n]["failed"]]
for label, pick in (("all", lambda n: True), ("base over 300 ms", lambda n: base[n]["ms"] > 300), ("base 300 ms or under", lambda n: base[n]["ms"] <= 300)):
    names = [n for n in both if pick(n)]
    if not names:
        continue
    b = [base[n]["ms"] for n in names]
    o = [other[n]["ms"] for n in names]
    print(f"{label}: {len(names)} suites, sum {sum(b)/1000:.1f} s to {sum(o)/1000:.1f} s ({(sum(o)-sum(b))/sum(b)*100:+.1f} %), median {statistics.median(b):.0f} ms to {statistics.median(o):.0f} ms")
print(f"failed in other: {len(failed)}, their base sum {sum(base[n]['ms'] for n in failed if n in base)/1000:.1f} s of {sum(v['ms'] for v in base.values())/1000:.1f} s")
for frag in sys.argv[3:]:
    for n in base:
        if frag in n and n in other:
            print(f"{n}: file {base[n]['ms']} to {other[n]['ms']} ms, first test {base[n]['first']} to {other[n]['first']} ms, failed {other[n]['failed']}")
