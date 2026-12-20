"""Score the section faster-or-slower rule on real passes.

    score.py PASSES.jsonl [PASSES.jsonl ...]

Each file is what `section_pass_times.rs` writes. For every section, sport and
person it rebuilds the series the engine judges (complete passes in the latest
pass's direction, oldest first) and reports, per corpus and sport:

- the spread of times on a section;
- how many sections show an arrow under the present rule and under stricter
  ones, on the passes in their real order;
- how often each rule shows an arrow when the order carries no change, by
  shuffling each section's outings;
- how often each rule catches a change put into the recent outings of a
  shuffled series.
"""
import json
import random
import statistics
import sys
from collections import defaultdict

DEADBAND = 0.02
MIN_LENGTH_RATIO = 0.7
SHUFFLES = 200
T95 = [12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228,
       2.201, 2.179, 2.160, 2.145, 2.131, 2.120, 2.110, 2.101, 2.093, 2.086]


def med3(xs):
    return sorted(xs)[1]


def windows(times, deadband=DEADBAND, spreads=0.0, sigma=0.0):
    """Median of the last three against the three before."""
    if len(times) < 6:
        return None
    prev, recent = med3(times[-6:-3]), med3(times[-3:])
    if prev <= 0:
        return 0
    change = prev - recent
    if abs(change) <= max(deadband * prev, spreads * sigma):
        return 0
    return 1 if change > 0 else -1


def sigma_of(times):
    m = statistics.median(times)
    return 1.4826 * statistics.median(abs(t - m) for t in times)


def mean_shift(times, older_max, recent=3):
    """Last `recent` against up to `older_max` before, pooled t at 95 per cent."""
    if len(times) < 2 * recent:
        return None
    newer, older = times[-recent:], times[-recent - older_max:-recent]
    mo, mn = statistics.fmean(older), statistics.fmean(newer)
    dof = len(older) + len(newer) - 2
    var = (sum((v - mo) ** 2 for v in older) + sum((v - mn) ** 2 for v in newer)) / dof
    se = (var * (1 / len(older) + 1 / len(newer))) ** 0.5
    size = mo - mn
    if abs(size) <= T95[min(dof, len(T95)) - 1] * se or abs(size) <= DEADBAND * mo:
        return 0
    return 1 if size > 0 else -1


def passes_of(outings):
    return [t for o in outings for t in o]


def quickest(outings):
    return [min(o) for o in outings]


# Each rule reads a series as a list of outings, each a list of pass times.
RULES = {
    "present: passes, 2 %": lambda o: windows(passes_of(o)),
    "outings, 2 %": lambda o: windows(quickest(o)),
    "outings, 2 % and 1.0 spread": lambda o: windows(quickest(o), spreads=1.0, sigma=sigma_of(quickest(o))),
    "outings, 2 % and 1.5 spreads": lambda o: windows(quickest(o), spreads=1.5, sigma=sigma_of(quickest(o))),
    "outings, 2 % and 2.0 spreads": lambda o: windows(quickest(o), spreads=2.0, sigma=sigma_of(quickest(o))),
    "outings, mean of 3 v 3 clears its interval": lambda o: mean_shift(quickest(o), 3),
    "outings, mean of 3 v up to 9 clears its interval": lambda o: mean_shift(quickest(o), 9),
    "outings, mean of 3 v up to 27 clears its interval": lambda o: mean_shift(quickest(o), 27),
    "outings, mean of 5 v up to 15 clears its interval": lambda o: mean_shift(quickest(o), 15, recent=5),
}
# How many outings at the end of a series a rule calls recent, where not three.
RECENT = {"outings, mean of 5 v up to 15 clears its interval": 5}


def load(path):
    series = defaultdict(list)
    for line in open(path):
        r = json.loads(line)
        if r["direction"] == "Partial" or r["secs"] <= 0:
            continue
        if r["section_m"] > 0 and r["pass_m"] < r["section_m"] * MIN_LENGTH_RATIO:
            continue
        series[(r["person"], r["section"], r["sport"])].append(r)
    out = []
    for (person, _, sport), rows in series.items():
        rows.sort(key=lambda r: (r["when"] or "", r["start_index"]))
        latest = rows[-1]["direction"]
        outings, last = [], None
        for r in rows:
            if r["direction"] != latest:
                continue
            if r["activity"] != last:
                outings.append([])
                last = r["activity"]
            outings[-1].append(r["secs"])
        out.append((person, sport, outings))
    return out


def quartiles(xs):
    if len(xs) < 2:
        return "n/a"
    q = statistics.quantiles(xs, n=4) if len(xs) >= 4 else [min(xs), statistics.median(xs), max(xs)]
    return " / ".join(f"{100 * v:.1f}" for v in q)


def report(name, data):
    rng = random.Random(666)
    sports = sorted({s for _, s, _ in data}, key=lambda s: -sum(1 for _, x, _ in data if x == s))
    print(f"\n## {name}: {len(data)} section series, {len({p for p, _, _ in data})} people\n")
    print("| Sport | Series | 6+ passes | 6+ outings | Last six passes from under six outings | from one or two | Spread of outing times, % of median (quartiles) | Spread of passes inside one outing |")
    print("|---|--:|--:|--:|--:|--:|--:|--:|")
    for sport in sports + ["all"]:
        rows = [o for _, s, o in data if sport in (s, "all")]
        six_p = [o for o in rows if len(passes_of(o)) >= 6]
        six_o = [o for o in rows if len(o) >= 6]
        if not six_p:
            continue

        def outings_in_last_six(o):
            left, n = 6, 0
            for outing in reversed(o):
                n += 1
                left -= len(outing)
                if left <= 0:
                    break
            return n
        few = [outings_in_last_six(o) for o in six_p]
        cv = [sigma_of(quickest(o)) / statistics.median(quickest(o)) for o in six_o]
        inner = [statistics.pstdev(x) / statistics.fmean(x) for o in rows for x in o if len(x) >= 3]
        print(f"| {sport} | {len(rows)} | {len(six_p)} | {len(six_o)} | {sum(f < 6 for f in few)} | "
              f"{sum(f <= 2 for f in few)} | {quartiles(cv)} | {quartiles(inner)} ({len(inner)} outings) |")

    print("\n| Rule | Sport | Judged | Arrows, real order | Of the present rule's arrows kept | Arrows on shuffled order | 5 % change caught | 10 % | 20 % |")
    print("|---|---|--:|--:|--:|--:|--:|--:|--:|")
    for sport in ["all"] + sports:
        rows = [o for _, s, o in data if sport in (s, "all")]
        present = [RULES["present: passes, 2 %"](o) for o in rows]
        shown = sum(1 for v in present if v)
        if sum(v is not None for v in present) < 10:
            continue
        for label, rule in RULES.items():
            verdicts = [rule(o) for o in rows]
            judged = [o for o, v in zip(rows, verdicts) if v is not None]
            arrows = sum(1 for v in verdicts if v)
            kept = sum(1 for v, p in zip(verdicts, present) if p and v == p)
            null = hits = 0
            caught = {0.05: 0, 0.10: 0, 0.20: 0}
            n = RECENT.get(label, 3)
            for o in judged:
                for _ in range(SHUFFLES):
                    s = o[:]
                    rng.shuffle(s)
                    null += 1
                    hits += bool(rule(s))
                    for step in caught:
                        if label.startswith("present"):
                            flat = passes_of(s)
                            moved = [[t] for t in flat[:-3]] + [[t * (1 - step)] for t in flat[-3:]]
                        else:
                            moved = s[:-n] + [[t * (1 - step) for t in x] for x in s[-n:]]
                        caught[step] += rule(moved) == 1
            if not null:
                continue
            print(f"| {label} | {sport} | {len(judged)} | {arrows} ({100 * arrows / len(judged):.0f} %) | "
                  f"{kept} of {shown} | {100 * hits / null:.1f} % | "
                  + " | ".join(f"{100 * c / null:.0f} %" for c in caught.values()) + " |")


def main():
    for path in sys.argv[1:]:
        report(path.rsplit("/", 1)[-1].removesuffix(".jsonl"), load(path))


if __name__ == "__main__":
    main()
