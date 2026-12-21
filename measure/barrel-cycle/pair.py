"""Reduce pair.sh's four runs: per-file minimum of each state over suites passing in all four.

Usage: pair.py OUTDIR
"""
import json
import sys


def load(p):
    o = {}
    for line in open(p):
        r = json.loads(line)
        t = r["assertionResults"]
        o[r["name"]] = (r["perfStats"]["runtime"], any(x["status"] == "failed" for x in t) or not t)
    return o


a, b, c, d = [load(f"{sys.argv[1]}/{n}.jsonl") for n in ("p0a", "p4a", "p0b", "p4b")]
ok = [n for n in a if all(n in x and not x[n][1] for x in (a, b, c, d))]
total = lambda x: round(sum(x[n][0] for n in ok) / 1000, 1)
print(len(ok), "suites; today", total(a), total(c), "first use", total(b), total(d))
m0 = sum(min(a[n][0], c[n][0]) for n in ok) / 1000
m4 = sum(min(b[n][0], d[n][0]) for n in ok) / 1000
print(f"minimum of two: today {m0:.1f} s, first use {m4:.1f} s, {(m4 - m0) / m0 * 100:+.1f} %")
