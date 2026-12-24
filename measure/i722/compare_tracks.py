#!/usr/bin/env python3
"""Compare the recorded tracks of activities pairwise: are they one route?

Reads EXPO_PUBLIC_API_KEY from the env file given as the first argument and
fetches each activity's latlng and distance streams from intervals.icu.

Usage: compare_tracks.py ENV_FILE ACTIVITY_ID ACTIVITY_ID [ACTIVITY_ID ...]

For each ordered pair A, B it prints the share of A's points, resampled every
25 m, that lie within 30 m and within 50 m of B's line, and the mean distance
from A to B. Two runs of one loop cover each other both ways.
"""

import base64
import json
import math
import sys
import urllib.request

STEP_M = 25.0


def key(env_file):
    for line in open(env_file):
        if line.startswith("EXPO_PUBLIC_API_KEY="):
            return line.split("=", 1)[1].strip().strip('"')
    raise SystemExit("no key in the env file")


def streams(activity, secret):
    request = urllib.request.Request(
        f"https://intervals.icu/api/v1/activity/{activity}/streams.json?types=latlng,distance"
    )
    request.add_header("User-Agent", "curl/8.0")
    token = base64.b64encode(f"API_KEY:{secret}".encode()).decode()
    request.add_header("Authorization", f"Basic {token}")
    with urllib.request.urlopen(request, timeout=60) as answer:
        rows = json.load(answer)
    by_type = {row["type"]: row for row in rows}
    latlng = by_type["latlng"]
    points = [
        (lat, lng)
        for lat, lng in zip(latlng["data"], latlng["data2"])
        if lat is not None and lng is not None
    ]
    distance = [d for d in by_type["distance"]["data"] if d is not None]
    return points, (distance[-1] if distance else float("nan"))


def metres(a, b):
    lat = math.radians((a[0] + b[0]) / 2)
    dy = (a[0] - b[0]) * 111_320.0
    dx = (a[1] - b[1]) * 111_320.0 * math.cos(lat)
    return math.hypot(dx, dy)


def resample(points):
    out = [points[0]]
    carried = 0.0
    for a, b in zip(points, points[1:]):
        leg = metres(a, b)
        if leg == 0:
            continue
        at = STEP_M - carried
        while at <= leg:
            t = at / leg
            out.append((a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t))
            at += STEP_M
        carried = (carried + leg) % STEP_M
    return out


def to_segment(p, a, b):
    lat = math.radians(p[0])
    scale_x = 111_320.0 * math.cos(lat)
    px, py = (p[1] - a[1]) * scale_x, (p[0] - a[0]) * 111_320.0
    bx, by = (b[1] - a[1]) * scale_x, (b[0] - a[0]) * 111_320.0
    length = bx * bx + by * by
    t = 0.0 if length == 0 else max(0.0, min(1.0, (px * bx + py * by) / length))
    return math.hypot(px - bx * t, py - by * t)


def cover(a, b):
    away = [min(to_segment(p, s, e) for s, e in zip(b, b[1:])) for p in a]
    return (
        100.0 * sum(d <= 30 for d in away) / len(away),
        100.0 * sum(d <= 50 for d in away) / len(away),
        sum(away) / len(away),
        max(away),
    )


def main():
    secret = key(sys.argv[1])
    tracks = {}
    for activity in sys.argv[2:]:
        points, length = streams(activity, secret)
        tracks[activity] = resample(points)
        print(
            f"{activity}: {length / 1000:.2f} km, {len(points)} points, "
            f"start {points[0][0]:.4f},{points[0][1]:.4f}, "
            f"end {metres(points[0], points[-1]):.0f} m from start"
        )
    for a in tracks:
        for b in tracks:
            if a == b:
                continue
            in30, in50, mean, worst = cover(tracks[a], tracks[b])
            print(
                f"{a} on {b}: {in30:.1f}% within 30 m, {in50:.1f}% within 50 m, "
                f"mean {mean:.0f} m, worst {worst:.0f} m, "
                f"starts {metres(tracks[a][0], tracks[b][0]):.0f} m apart"
            )


main()
