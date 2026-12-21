"""Per-file minimum over several runs of each state, which contention on a shared host cannot lower.

Usage: reduce.py DIR  (reads t0*.jsonl, t2*.jsonl, t3*.jsonl, t4*.jsonl written by time.sh, the first run of t0 left out as cold)
"""
import glob
import json
import statistics
import sys

d = sys.argv[1]
HEAVY = ("backgroundLocation.test", "sensorManager.test", "connectDemoLibrary.test")


def state(prefix, skip=()):
    best, failed, first = {}, set(), {}
    paths = [p for p in sorted(glob.glob(f"{d}/{prefix}?.jsonl")) if p[-7] not in skip]
    for p in paths:
        for line in open(p):
            r = json.loads(line)
            n = r["name"].split("/src/", 1)[-1]
            tests = r["assertionResults"]
            if any(t["status"] == "failed" for t in tests):
                failed.add(n)
            ran = [t for t in tests if t["status"] == "passed"]
            best[n] = min(best.get(n, 1e12), r["perfStats"]["runtime"])
            if ran:
                first[n] = min(first.get(n, 1e12), ran[0]["duration"] or 0)
    return best, failed, first, len(paths)


t0, _, f0, n0 = state("t0", skip=("a",))
print(f"today: {n0} runs, {len(t0)} suites, sum of minimums {sum(t0.values())/1000:.1f} s, median {statistics.median(t0.values()):.0f} ms")
for label, prefix in (("shared barrels named through", "t2"), ("every barrel named through", "t3"), ("imports evaluated on first use", "t4")):
    t, failed, f, n = state(prefix, skip=("a",) if prefix == "t4" else ())
    ok = [x for x in t0 if x in t and x not in failed]
    b, o = [t0[x] for x in ok], [t[x] for x in ok]
    slow = [x for x in ok if t0[x] > 300]
    print(f"{label}: {n} runs, {len(failed)} suites fail, {len(ok)} compared")
    print(f"  sum {sum(b)/1000:.1f} s to {sum(o)/1000:.1f} s ({(sum(o)-sum(b))/sum(b)*100:+.1f} %), median {statistics.median(b):.0f} to {statistics.median(o):.0f} ms")
    sb, so = [t0[x] for x in slow], [t[x] for x in slow]
    print(f"  over 300 ms today: {len(slow)} suites, sum {sum(sb)/1000:.1f} s to {sum(so)/1000:.1f} s ({(sum(so)-sum(sb))/sum(sb)*100:+.1f} %), median {statistics.median(sb):.0f} to {statistics.median(so):.0f} ms")
    print(f"  failing suites hold {sum(t0[x] for x in failed if x in t0)/1000:.1f} s of today's sum")
    for x in t0:
        if any(h in x for h in HEAVY):
            print(f"  {x}: file {t0[x]} to {t.get(x)} ms, first test {f0.get(x)} to {f.get(x)} ms{' (fails)' if x in failed else ''}")
