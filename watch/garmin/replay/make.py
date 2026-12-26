#!/usr/bin/env python3
"""Turns one recorded run into what `field.sh run` plays: a GPX file, a package of three sections
cut from the run itself, and the events and section times the field must log for them.

    make.py gen RUN.plt OUT_DIR     writes OUT_DIR/run.gpx, OUT_DIR/Package.mc, OUT_DIR/expected.json
    make.py check OUT_DIR LOG       compares the field's log with the expected events

The run is a GeoLife trajectory, resampled to a fix a second. Thirty seconds stood still are put
inside the second section and the timer is paused for them, so its time has to carry the pause as
the engine's section time does. The run stops a few seconds after the last section ends.
The sections' best and last times are the run's own pace scaled, so the gap on screen is not zero.
A section's time is the run's seconds between the fixes its gates sit on, which is what the
engine's gate crossing gives for a line cut from the fixes.
"""

import datetime
import json
import math
import os
import sys

METRES_PER_DEGREE = 111319.490793
POINTS = 64
PAUSE_S = 30
# Where each section starts and ends along the run, in metres from its first fix.
CUTS = [(120, 370), (470, 720), (820, 1070)]
# The seconds the run goes on past the last section's end gate, so the finish is seen.
TAIL_S = 10
TOLERANCE_S = 2.0


def read_plt(path):
    rows = []
    with open(path) as f:
        for line in f.read().splitlines()[6:]:
            p = line.strip().split(",")
            when = datetime.datetime.strptime(p[5] + " " + p[6], "%Y-%m-%d %H:%M:%S")
            when = when.replace(tzinfo=datetime.timezone.utc).timestamp()
            rows.append((when, float(p[0]), float(p[1])))
    return rows


def resample(rows):
    """One fix a second, by linear interpolation between the recorded ones."""
    out = []
    t = math.ceil(rows[0][0])
    i = 0
    while t <= rows[-1][0]:
        while rows[i + 1][0] < t:
            i += 1
        t0, la0, lo0 = rows[i]
        t1, la1, lo1 = rows[i + 1]
        u = (t - t0) / (t1 - t0)
        out.append([t, la0 + u * (la1 - la0), lo0 + u * (lo1 - lo0)])
        t += 1
    return out


def with_pause(fixes, at):
    """Thirty more fixes where the athlete stands at fix `at`, the rest of the run moved on."""
    stood = fixes[at]
    held = [[stood[0] + 1 + k, stood[1], stood[2]] for k in range(PAUSE_S)]
    later = [[f[0] + PAUSE_S, f[1], f[2]] for f in fixes[at + 1 :]]
    return fixes[: at + 1] + held + later


def cumulative(fixes):
    la0 = fixes[0][1]
    east = METRES_PER_DEGREE * math.cos(math.radians(la0))
    total = [0.0]
    for a, b in zip(fixes, fixes[1:]):
        total.append(total[-1] + math.hypot((b[2] - a[2]) * east, (b[1] - a[1]) * METRES_PER_DEGREE))
    return total


def first_at(total, metres):
    return next(i for i, d in enumerate(total) if d >= metres)


def section(ident, name, fixes, a, b, total, scale):
    """The line from fix a to fix b as the wire carries it, and the seconds the run took."""
    la0, lo0 = fixes[a][1], fixes[a][2]
    east = METRES_PER_DEGREE * math.cos(math.radians(la0))
    # The wire keeps the first point in millionths of a degree, so the line is cut from that.
    at = [round(la0 * 1e6), round(lo0 * 1e6)]
    la0, lo0 = at[0] / 1e6, at[1] / 1e6
    picked = [first_at(total, total[a] + (total[b] - total[a]) * k / (POINTS - 1)) for k in range(POINTS)]
    picked[0], picked[-1] = a, b
    flat, kept = [], []
    for i in picked:
        point = [round((fixes[i][2] - lo0) * east), round((fixes[i][1] - la0) * METRES_PER_DEGREE)]
        # A line has no two points in one place, as the engine's thinning leaves it. Where the run
        # stood still the first fix stays, and the end takes the time of the last.
        if kept and flat[-2:] == point:
            if i == b:
                kept[-1] = i
            continue
        flat += point
        kept.append(i)
    picked = kept
    span = fixes[b][0] - fixes[a][0]

    def heading(x0, y0, x1, y1):
        d = math.hypot(x1 - x0, y1 - y0) or 1.0
        return [round((x1 - x0) / d, 3), round((y1 - y0) / d, 3)]

    # The start gate faces along the first leg and the end gate along the last, as the engine's do.
    first = heading(flat[0], flat[1], flat[2], flat[3])
    last = heading(flat[-4], flat[-3], flat[-2], flat[-1])
    row = [0, round(span * scale, 1), round(span * 1.03, 1)]
    row += [round((fixes[i][0] - fixes[a][0]) * scale) for i in picked]
    return {
        "id": ident,
        "r": 1,
        "name": name,
        "at": at,
        "p": flat,
        "h": first + last,
        "d": [row],
    }, span


def literal(value):
    if isinstance(value, dict):
        return "{ " + ", ".join(literal(k) + " => " + literal(v) for k, v in value.items()) + " }"
    if isinstance(value, list):
        return "[" + ", ".join(literal(v) for v in value) + "]"
    if isinstance(value, str):
        return json.dumps(value)
    if isinstance(value, float):
        return repr(value)
    return str(value)


def gen(plt, out):
    fixes = resample(read_plt(plt))
    total = cumulative(fixes)
    a2, b2 = first_at(total, CUTS[1][0]), first_at(total, CUTS[1][1])
    stood = (a2 + b2) // 2
    fixes = with_pause(fixes, stood)
    total = cumulative(fixes)
    fixes = fixes[: first_at(total, CUTS[-1][1]) + TAIL_S + 1]
    total = total[: len(fixes)]
    names = ["Canal bend", "Hill road", "River path"]
    sections, events = [], []
    for k, (start, end) in enumerate(CUTS):
        a = first_at(total, start)
        # The pause sits in the middle of the second section, so its end is found after it.
        b = first_at(total, end)
        s, span = section("s-%d" % (k + 1), names[k], fixes, a, b, total, 0.95)
        sections.append(s)
        events.append({"id": s["id"], "start_at": fixes[a][0], "time": span})
    held = []
    for s in sections:
        held += [s["id"], s["r"]]
    batches = [{"k": "sec", "v": 1, "n": 1, "i": i, "w": held, "s": [s]} for i, s in enumerate(sections)]
    os.makedirs(out, exist_ok=True)
    with open(os.path.join(out, "Package.mc"), "w") as f:
        f.write("import Toybox.Lang;\n\n// Generated by replay/make.py.\n")
        f.write("function replayBatches() as Array {\n    return [\n")
        f.write(",\n".join("        " + literal(b) for b in batches))
        f.write("\n    ];\n}\n")
    with open(os.path.join(out, "run.gpx"), "w") as f:
        f.write('<?xml version="1.0" encoding="UTF-8"?>\n')
        f.write('<gpx version="1.1" creator="field.sh" xmlns="http://www.topografix.com/GPX/1/1">\n')
        f.write("<trk><name>Replay</name><type>running</type><trkseg>\n")
        for t, la, lo in fixes:
            when = datetime.datetime.fromtimestamp(t, datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
            f.write('<trkpt lat="%.7f" lon="%.7f"><ele>50</ele><time>%s</time></trkpt>\n' % (la, lo, when))
        f.write("</trkseg></trk>\n</gpx>\n")
    first = fixes[0][0]
    for e in events:
        e["start_at"] = round(e["start_at"] - first, 1)
    with open(os.path.join(out, "expected.json"), "w") as f:
        json.dump({"seconds": len(fixes), "pause_at": stood + 1, "pause": PAUSE_S, "sections": events}, f, indent=1)
    print("run %d s, %d m, sections %s" % (len(fixes), total[-1], [(e["id"], e["time"]) for e in events]))


def check(out, log):
    expected = json.load(open(os.path.join(out, "expected.json")))
    seen = []
    paused = 0
    for line in open(log):
        p = line.split()
        if line.startswith("replay clock=") and "paused=true" in line:
            paused += 1
        if len(p) == 6 and p[0] == "follow":
            seen.append((p[1], p[2], float(p[4])))
    failures = []
    starts = {}
    finishes = {}
    for kind, ident, value in seen:
        if kind == "start":
            starts.setdefault(ident, value)
        elif kind == "finish":
            finishes.setdefault(ident, value)
    sections = expected["sections"]
    for e in sections:
        ident = e["id"]
        if ident not in starts:
            failures.append("%s never started" % ident)
        if ident not in finishes:
            failures.append("%s never finished" % ident)
        elif abs(finishes[ident] - e["time"]) > TOLERANCE_S:
            failures.append("%s took %.1f s, the engine's is %.1f s" % (ident, finishes[ident], e["time"]))
    for a, b in zip(sections, sections[1:]):
        if a["id"] in starts and b["id"] in starts:
            gap = starts[b["id"]] - starts[a["id"]]
            want = b["start_at"] - a["start_at"]
            if abs(gap - want) > TOLERANCE_S:
                failures.append("%s started %.1f s after %s, the run's is %.1f s" % (b["id"], gap, a["id"], want))
    # A tick is logged every five seconds, and the timer is stopped for most of thirty.
    if paused * 5 < expected["pause"] / 2:
        failures.append("the timer was seen paused for %d s, not the %d s of the pause" % (paused * 5, expected["pause"]))
    extra = {ident for kind, ident, _ in seen if kind in ("start", "finish")} - {e["id"] for e in sections}
    if extra:
        failures.append("unknown sections logged: %s" % sorted(extra))
    for e in sections:
        t = finishes.get(e["id"])
        print("%s start %s finish %s engine %.1f" % (e["id"], starts.get(e["id"]), t, e["time"]))
    for f in failures:
        print("Error: " + f)
    return 1 if failures else 0


if __name__ == "__main__":
    if len(sys.argv) == 4 and sys.argv[1] == "gen":
        gen(sys.argv[2], sys.argv[3])
    elif len(sys.argv) == 4 and sys.argv[1] == "check":
        sys.exit(check(sys.argv[2], sys.argv[3]))
    else:
        print(__doc__)
        sys.exit(2)
