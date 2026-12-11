"""Digest the per-test-file coverage written by coverageByFile.cjs.

  python3 coverageDigest.py cov.jsonl modules.txt covering.json

Writes, for the modules named, each statement's line span and the test files
that executed it, and prints, for every source module covered, how many test
files execute each statement: the share executed by none, and the median and
tail of the rest.
"""
import collections
import json
import statistics
import sys

cov, modules, out = sys.argv[1:4]
wanted = set(open(modules).read().split())
maps = {}
hits = collections.defaultdict(lambda: collections.defaultdict(list))
per_stmt = collections.defaultdict(collections.Counter)
tests_per_file = collections.defaultdict(set)
for line in open(cov):
    r = json.loads(line)
    f = r["file"]
    if "statementMap" in r:
        maps[f] = r["statementMap"]
    if "__tests__" in f or ".test." in f:
        continue
    tests_per_file[f].add(r["test"])
    for s in r["hit"]:
        per_stmt[f][s] += 1
    if f in wanted:
        hits[f][r["test"]] = r["hit"]

json.dump({f: {"statementMap": maps.get(f), "tests": hits[f]} for f in wanted}, open(out, "w"))

src = [f for f in maps if f.startswith(("src/", "modules/veloqrs/src/")) and "__tests__" not in f and ".test." not in f]
counts = []
for f in src:
    for sid in maps[f]:
        counts.append(per_stmt[f].get(int(sid), 0))
n = len(counts)
none = sum(1 for c in counts if c == 0)
some = sorted(c for c in counts if c)
q = lambda p: some[min(len(some) - 1, int(p * len(some)))]
print(f"source modules with coverage data: {len(src)}; statements {n}; executed by no test file {none} ({100*none/n:.1f}%)")
print(f"test files executing a statement (executed ones): median {statistics.median(some)}, p75 {q(.75)}, p90 {q(.9)}, p99 {q(.99)}, max {some[-1]}")
files_tested = sorted(len(tests_per_file[f]) for f in src)
print(f"test files loading a module: median {statistics.median(files_tested)}, p90 {files_tested[int(.9*len(files_tested))]}, untouched modules {sum(1 for x in files_tested if x==0)}")
