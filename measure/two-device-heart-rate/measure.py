#!/usr/bin/env python3
"""Whether one recording's heart rate can be laid on another's by clock alone.

Reads what pairs.py fetched and prints figures only: no id, name, date or
position. A pair is kept when its spans overlap by ten minutes or more and
neither span is longer than a day, and a file uploaded twice is left out.

For every kept pair: the difference of the two starts, whether the record
counts agree, and the share of samples that carry a heart rate.

Where both recordings carry heart rate: the error of one against the other on
the wall clock, and at the lag that makes it least.

Where one carries heart rate and both carry speed: the lag at which their
speeds correlate best, which is the error of the clocks, and what a heart rate
laid that far out would cost.

coverage.py samples the library for the share of samples that carry a heart
rate, and this prints its spread when the sample is there.

    python3 measure.py <data>
"""
import json, os, sys, statistics
from datetime import datetime, timezone

data = sys.argv[1]
acts = {a["id"]: a for a in json.load(open(f"{data}/activities.json"))}
pairs = json.load(open(f"{data}/pairs.json"))
LAGS = range(-180, 181)


def epoch(text):
    return datetime.strptime(text[:19], "%Y-%m-%dT%H:%M:%S").replace(tzinfo=timezone.utc).timestamp()


def series(ident):
    try:
        body = json.load(open(f"{data}/streams/{ident}.json"))
    except (OSError, ValueError):
        return {}
    return {s["type"]: s["data"] for s in body}


def on_clock(ident, name):
    """Second of the wall clock to value, held from each sample to the next for at most 10 s."""
    s = series(ident)
    start = int(epoch(acts[ident]["start_date"]))
    out = {}
    times, values = s.get("time") or [], s.get(name) or []
    for i, (t, v) in enumerate(zip(times, values)):
        if v is None or (name == "heartrate" and v <= 0):
            continue
        until = times[i + 1] if i + 1 < len(times) else t + 1
        for second in range(t, min(until, t + 10)):
            out[start + second] = v
    return out


def error_at(a, b, lag):
    """Mean absolute difference of a(t) and b(t + lag) over the seconds both hold."""
    shared = [abs(v - b[t + lag]) for t, v in a.items() if t + lag in b]
    return (sum(shared) / len(shared), len(shared)) if len(shared) >= 300 else (None, 0)


def best_lag(a, b):
    scored = [(error_at(a, b, lag)[0], lag) for lag in LAGS]
    scored = [s for s in scored if s[0] is not None]
    return min(scored) if scored else (None, None)


def likeness(a, b, lag):
    """Correlation of a(t) and b(t + lag) over the seconds both hold."""
    shared = [(v, b[t + lag]) for t, v in a.items() if t + lag in b]
    if len(shared) < 200:
        return None
    ma = sum(x for x, _ in shared) / len(shared)
    mb = sum(y for _, y in shared) / len(shared)
    saa = sum((x - ma) ** 2 for x, _ in shared)
    sbb = sum((y - mb) ** 2 for _, y in shared)
    if saa == 0 or sbb == 0:
        return None
    return sum((x - ma) * (y - mb) for x, y in shared) / (saa * sbb) ** 0.5


def coverage(ident):
    s = series(ident)
    n = len(s.get("time") or [])
    held = sum(1 for v in s.get("heartrate") or [] if v)
    return held / n if n else 0.0, n


def span(ident):
    a = acts[ident]
    return epoch(a["start_date"]), epoch(a["start_date"]) + a["elapsed_time"]


kept = []
for a, b in pairs:
    (a0, a1), (b0, b1) = span(a), span(b)
    if max(a1 - a0, b1 - b0) > 86400 or min(a1, b1) - max(a0, b0) < 600:
        continue
    if a0 == b0 and len(series(a).get("time") or []) == len(series(b).get("time") or []):
        continue
    kept.append((a, b))

print(f"pairs {len(pairs)}, kept {len(kept)}")
starts = sorted(abs(span(a)[0] - span(b)[0]) for a, b in kept)
print("start difference s: min %d median %d max %d; within 60 s: %d of %d" % (
    starts[0], statistics.median(starts), starts[-1], sum(1 for s in starts if s <= 60), len(starts)))
same_count = sum(1 for a, b in kept if coverage(a)[1] == coverage(b)[1])
print(f"record counts agree: {same_count} of {len(kept)}")

both, one, none = [], [], []
for a, b in kept:
    ca, cb = coverage(a)[0], coverage(b)[0]
    (both if ca > 0 and cb > 0 else one if ca > 0 or cb > 0 else none).append((a, b))
print(f"heart rate on both {len(both)}, on one {len(one)}, on neither {len(none)}")

print("\nboth carry heart rate: coverage a, coverage b, error bpm on the clock, least error bpm, at lag s, seconds compared, mean a - mean b")
for a, b in both:
    ha, hb = on_clock(a, "heartrate"), on_clock(b, "heartrate")
    at_zero, n = error_at(ha, hb, 0)
    least, lag = best_lag(ha, hb)
    if at_zero is None:
        print("  too little shared")
        continue
    shared = [t for t in ha if t in hb]
    bias = statistics.mean(ha[t] for t in shared) - statistics.mean(hb[t] for t in shared)
    print("  %.2f %.2f  %.2f  %.2f  %+d  %d  %+.2f" % (coverage(a)[0], coverage(b)[0], at_zero, least, lag, n, bias))

print("\none carries heart rate: coverage, share of the other's span it covers, speed lag s, speed correlation at that lag, on the clock, heart rate cost bpm of that lag")
for a, b in one:
    hr, bare = (a, b) if coverage(a)[0] > 0 else (b, a)
    (h0, h1), (o0, o1) = span(hr), span(bare)
    covered = (min(h1, o1) - max(h0, o0)) / (o1 - o0)
    va, vb = on_clock(hr, "velocity_smooth"), on_clock(bare, "velocity_smooth")
    scored = [(c, lag) for c, lag in ((likeness(va, vb, lag), lag) for lag in range(-1200, 1201, 3)) if c is not None]
    if not scored:
        print("  %.2f %.2f  no shared speed" % (coverage(hr)[0], covered))
        continue
    peak, lag = max(scored)
    h = on_clock(hr, "heartrate")
    cost = error_at(h, h, lag)[0]
    print("  %.2f %.2f  %+d  %.2f  %.2f  %s" % (
        coverage(hr)[0], covered, lag, peak, likeness(va, vb, 0) or 0, "%.2f" % cost if cost is not None else "-"))

print("\nwhat a clock error costs, bpm, over every heart rate in the kept pairs")
readings = [on_clock(i, "heartrate") for i in {i for p in kept for i in p} if coverage(i)[0] > 0]
for lag in (1, 2, 5, 10, 30, 60):
    errors = [e for e in (error_at(h, h, lag)[0] for h in readings) if e is not None]
    print("  %3d s: median %.2f, worst %.2f over %d readings" % (lag, statistics.median(errors), max(errors), len(errors)))

sample = f"{data}/coverage.json"
if os.path.exists(sample):
    shares = sorted(json.load(open(sample)))
    held = [s for s in shares if s > 0]
    print(f"\nheart rate coverage over {len(shares)} sampled activities: none {len(shares) - len(held)}")
    for low, high in ((0, 0.05), (0.05, 0.5), (0.5, 0.9), (0.9, 0.99), (0.99, 1.01)):
        print("  %.2f to %.2f: %d" % (low, min(high, 1), sum(1 for s in held if low < s <= high or (low == 0.99 and s > 0.99))))
