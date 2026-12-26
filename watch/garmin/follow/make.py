#!/usr/bin/env python3
"""Writes the made-up runs the watch's section follower is tested on, one JSON file each.

Each file holds an origin in degrees, the sections in the follower's own form with the first
point given as metres east and north of the origin ("at") in place of degrees, the fixes as a
flat list of [second, metres east, metres north] from the origin, and the events the follower
must log, each [kind, section id, reverse, seconds]. A start's seconds are the start gate's
crossing, a finish's the section time, both taken from the run's own path without the noise
the fixes carry, and -1 where the value is not checked.

Run it from anywhere: python3 make.py
"""

import json
import math
import os

HERE = os.path.dirname(os.path.abspath(__file__))
ORIGIN = [46.5, 6.5]


def straight(name, ident, at, end, points, directions):
    """A straight section from `at` to `end` in metres, `points` points along it, and its
    directions as (reverse, best, last), each best pass run at an even pace."""
    ax, ay = at
    bx, by = end
    length = math.hypot(bx - ax, by - ay)
    hx, hy = (bx - ax) / length, (by - ay) / length
    flat = []
    for i in range(points):
        u = i / (points - 1)
        flat += [round(u * (bx - ax)), round(u * (by - ay))]
    runs = []
    for reverse, best, last in directions:
        runs.append([1 if reverse else 0, best, last] + [round(best * i / (points - 1)) for i in range(points)])
    return {
        "id": ident,
        "name": name,
        "at": [ax, ay],
        "p": flat,
        "h": [round(hx, 4), round(hy, 4), round(hx, 4), round(hy, 4)],
        "d": runs,
    }


def path(legs):
    """A run as a list of (east, north, seconds) corners, from legs of (east, north, speed),
    where a speed of 0 is a stop of `east` seconds."""
    x, y, t = legs[0][0], legs[0][1], 0.0
    corners = [(x, y, t)]
    for leg in legs[1:]:
        if leg[2] == 0:
            t += leg[0]
        else:
            t += math.hypot(leg[0] - x, leg[1] - y) / leg[2]
            x, y = leg[0], leg[1]
        corners.append((x, y, t))
    return corners


def place(corners, t):
    """Where the run is at `t`, and the direction it is moving in or None when it stands."""
    for (x0, y0, t0), (x1, y1, t1) in zip(corners, corners[1:]):
        if t <= t1:
            u = 0.0 if t1 == t0 else (t - t0) / (t1 - t0)
            length = math.hypot(x1 - x0, y1 - y0)
            heading = None if length == 0 else ((x1 - x0) / length, (y1 - y0) / length)
            return x0 + u * (x1 - x0), y0 + u * (y1 - y0), heading
    x, y, _ = corners[-1]
    return x, y, None


def fixes(corners):
    """One fix a second, each pushed a metre to one side and then the other, so no two fixes lie
    on one straight line and a standing athlete drifts as a receiver does."""
    flat = []
    end = corners[-1][2]
    second = 0
    while second <= end:
        x, y, heading = place(corners, second)
        side = 1 if second % 2 == 0 else -1
        if heading is None:
            x += side
        else:
            x, y = x - heading[1] * side, y + heading[0] * side
        flat += [second, round(x), round(y)]
        second += 1
    return flat


def crossing(corners, test):
    """The first time the noiseless run meets `test`, to a hundredth of a second."""
    end = corners[-1][2]
    step = 0.01
    t = 0.0
    while t <= end:
        x, y, _ = place(corners, t)
        if test(x, y):
            return round(t, 1)
        t += step
    raise ValueError("the run never meets the test")


def write(name, sections, corners, events):
    data = {"origin": ORIGIN, "sections": sections, "fixes": fixes(corners), "events": events}
    with open(os.path.join(HERE, name + ".json"), "w") as out:
        json.dump(data, out, separators=(",", ":"))
        out.write("\n")


def east_crossings(corners, start, end):
    """The start and the time of a run heading east over gates at `start` and `end` metres east."""
    a = crossing(corners, lambda x, y: x > start and abs(y) <= 50)
    b = crossing(corners, lambda x, y: x > end and abs(y) <= 50)
    return a, round(b - a, 1)


lake = straight("Lake path", "s-lake", (0, 0), (1000, 0), 21, [(False, 300, 320)])

# Straight through at 4 m/s.
run = path([(-100, 0, 0), (1100, 0, 4)])
start, time = east_crossings(run, 0, 1000)
write("through", [lake], run, [["start", "s-lake", 0, start], ["finish", "s-lake", 0, time]])

# The same with 40 seconds stood at a light half way: the section time runs on.
run = path([(-100, 0, 0), (500, 0, 4), (40, 0, 0), (1100, 0, 4)])
start, time = east_crossings(run, 0, 1000)
write("stop", [lake], run, [["start", "s-lake", 0, start], ["finish", "s-lake", 0, time]])

# A detour round roadworks, 140 m off the line, back on it 50 m further along after a stand at
# the far side: a re-join may skip a tenth of the line, so this one is taken back.
run = path(
    [(-100, 0, 0), (400, 0, 4), (400, 140, 4), (450, 140, 4), (20, 0, 0), (450, 0, 4), (1100, 0, 4)]
)
start, time = east_crossings(run, 0, 1000)
write(
    "detour",
    [lake],
    run,
    [
        ["start", "s-lake", 0, start],
        ["off", "s-lake", 0, -1],
        ["back", "s-lake", 0, -1],
        ["finish", "s-lake", 0, time],
    ],
)

# Leaves the line at 300 m and meets it again at 700 m: that skips more than a tenth of the line,
# so the re-join is refused, the section is dropped and the end gate finishes nothing.
run = path(
    [(-100, 0, 0), (300, 0, 4), (300, 140, 4), (700, 140, 4), (700, 0, 4), (1100, 0, 4), (80, 0, 0)]
)
start, _ = east_crossings(run, 0, 1000)
write(
    "shortcut",
    [lake],
    run,
    [["start", "s-lake", 0, start], ["off", "s-lake", 0, -1], ["drop", "s-lake", 0, -1]],
)

# The whole length 60 m to one side of the line.
run = path([(-100, 60, 0), (1100, 60, 4)])
write("aside", [lake], run, [])

# Run west, against the line's own direction, on a section timed both ways.
hill = straight("Hill road", "s-hill", (0, 0), (1000, 0), 21, [(False, 300, 320), (True, 200, 210)])
run = path([(1100, 0, 0), (-100, 0, 4)])
a = crossing(run, lambda x, y: x < 1000)
b = crossing(run, lambda x, y: x < 0)
write("reverse", [hill], run, [["start", "s-hill", 1, a], ["finish", "s-hill", 1, round(b - a, 1)]])

# A 500 m section inside a 3 km one, run east at 5 m/s.
long_one = straight("Canal", "s-canal", (0, 0), (3000, 0), 61, [(False, 900, 950)])
short_one = straight("Bridge", "s-bridge", (1000, 0), (1500, 0), 11, [(False, 120, 130)])
run = path([(-100, 0, 0), (3100, 0, 5)])
long_start, long_time = east_crossings(run, 0, 3000)
short_start, short_time = east_crossings(run, 1000, 1500)
write(
    "nested",
    [long_one, short_one],
    run,
    [
        ["start", "s-canal", 0, long_start],
        ["start", "s-bridge", 0, short_start],
        ["finish", "s-bridge", 0, short_time],
        ["finish", "s-canal", 0, long_time],
    ],
)
