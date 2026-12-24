#!/usr/bin/env python3
"""
Count the pairs of activities in an intervals.icu account that overlap in time,
and say for each whether the two tracks follow one another.

A pair is two activities of one sport, or one sport family, whose clock
intervals share at least --share of the shorter one. Each pair is reported
with the gap between the starts, so the pairs a start tolerance already joins
are told from the ones it misses. For a pair where both sides hold positions,
the two are sampled at the instants they share and the median separation in
metres is printed: a small figure is one outing recorded twice, a large one is
two people or two places.

Reads EXPO_PUBLIC_API_KEY and EXPO_PUBLIC_ATHLETE_ID from the .env file named
by --env. Prints counts and one line a pair; activity names are not printed.

    python3 scripts/measure/overlapping-activities.py --env ../.env --years 15
"""

import argparse
import datetime
import math
import statistics
import sys
import time
from collections import Counter
from pathlib import Path

import requests

BASE = "https://intervals.icu/api/v1"

FAMILIES = {
    "Ride": "ride", "VirtualRide": "ride", "GravelRide": "ride",
    "MountainBikeRide": "ride", "EBikeRide": "ride", "EMountainBikeRide": "ride",
    "Run": "run", "TrailRun": "run", "VirtualRun": "run",
    "Walk": "foot", "Hike": "foot",
    "Swim": "swim", "OpenWaterSwim": "swim",
    "WeightTraining": "strength", "Workout": "strength",
}


def env_value(env, key):
    for line in Path(env).read_text().splitlines():
        if line.startswith(key + "="):
            return line.split("=", 1)[1].strip().strip('"')
    sys.exit(f"missing {key} in {env}")


def get(session, url, **params):
    for attempt in range(6):
        response = session.get(url, params=params, timeout=60)
        if response.status_code == 429 or response.status_code >= 500:
            time.sleep(5 * (attempt + 1))
            continue
        return response
    return response


def instant(text):
    return datetime.datetime.fromisoformat(text.replace("Z", "+00:00")).replace(
        tzinfo=datetime.timezone.utc
    ).timestamp()


def metres(a, b):
    lat = math.radians((a[0] + b[0]) / 2)
    dy = (a[0] - b[0]) * 111_320
    dx = (a[1] - b[1]) * 111_320 * math.cos(lat)
    return math.hypot(dx, dy)


def track(session, activity):
    """Positions of an activity keyed by the UTC second, or None."""
    response = get(
        session, f"{BASE}/activity/{activity['id']}/streams", types="time,latlng"
    )
    if response.status_code != 200:
        return None
    streams = {s["type"]: s for s in response.json()}
    if "time" not in streams or "latlng" not in streams:
        return None
    lat = streams["latlng"]["data"]
    lng = streams["latlng"].get("data2")
    if not lat or not lng:
        return None
    start = activity["_start"]
    return {
        int(start + t): (la, lo)
        for t, la, lo in zip(streams["time"]["data"], lat, lng)
        if la is not None and lo is not None
    }


def separation(session, a, b):
    ta, tb = track(session, a), track(session, b)
    if not ta or not tb:
        return None
    shared = sorted(set(ta) & set(tb))
    if len(shared) < 30:
        # Recorders that sample on different seconds share few: take the
        # nearest sample of the other within five seconds.
        seconds = sorted(tb)
        gaps = []
        for second in sorted(ta)[::10]:
            near = min(seconds, key=lambda s: abs(s - second))
            if abs(near - second) <= 5:
                gaps.append(metres(ta[second], tb[near]))
        return statistics.median(gaps) if len(gaps) >= 10 else None
    return statistics.median(metres(ta[s], tb[s]) for s in shared[::5])


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--env", required=True)
    parser.add_argument("--years", type=int, default=15)
    parser.add_argument("--share", type=float, default=0.5)
    args = parser.parse_args()

    session = requests.Session()
    session.auth = ("API_KEY", env_value(args.env, "EXPO_PUBLIC_API_KEY"))
    athlete = env_value(args.env, "EXPO_PUBLIC_ATHLETE_ID")

    today = datetime.date.today()
    oldest = today.replace(year=today.year - args.years).isoformat()
    rows = get(
        session,
        f"{BASE}/athlete/{athlete}/activities",
        oldest=oldest,
        newest=(today + datetime.timedelta(days=1)).isoformat(),
    ).json()

    activities = []
    for row in rows:
        if not row.get("start_date") or not row.get("type"):
            continue
        elapsed = row.get("elapsed_time") or row.get("moving_time") or 0
        if elapsed <= 0:
            continue
        row["_start"] = instant(row["start_date"])
        row["_end"] = row["_start"] + elapsed
        row["_family"] = FAMILIES.get(row["type"], row["type"])
        activities.append(row)
    activities.sort(key=lambda r: r["_start"])

    print(f"{len(rows)} rows listed, {len(activities)} with a start and a length")
    print("by source:", dict(Counter(r.get("source") for r in activities)))
    print("by sport:", dict(Counter(r["type"] for r in activities).most_common()))

    pairs = []
    for i, a in enumerate(activities):
        for b in activities[i + 1:]:
            if b["_start"] >= a["_end"]:
                break
            if a["_family"] != b["_family"]:
                continue
            shared = min(a["_end"], b["_end"]) - b["_start"]
            shorter = min(a["_end"] - a["_start"], b["_end"] - b["_start"])
            if shared / shorter >= args.share:
                pairs.append((a, b, shared / shorter))

    within = [p for p in pairs if p[1]["_start"] - p[0]["_start"] <= 60]
    beyond = [p for p in pairs if p[1]["_start"] - p[0]["_start"] > 60]
    print(
        f"{len(pairs)} overlapping pairs of one sport family at share >= {args.share}: "
        f"{len(within)} start within 60 s, {len(beyond)} start over 60 s apart"
    )

    for a, b, share in pairs:
        gap = b["_start"] - a["_start"]
        apart = separation(session, a, b)
        distance = lambda r: f"{(r.get('distance') or 0) / 1000:.1f} km"
        print(
            f"  {a['start_date'][:10]} {a['type']}/{b['type']} "
            f"start gap {gap:.0f} s, share {share:.2f}, "
            f"{(a['_end'] - a['_start']) / 60:.0f}/{(b['_end'] - b['_start']) / 60:.0f} min, "
            f"{distance(a)}/{distance(b)}, "
            f"sources {a.get('source')}/{b.get('source')}, "
            f"devices {a.get('device_name')}/{b.get('device_name')}, "
            f"median separation "
            + ("no shared positions" if apart is None else f"{apart:.0f} m")
        )


if __name__ == "__main__":
    main()
