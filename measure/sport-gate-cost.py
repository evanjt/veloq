#!/usr/bin/env python3
"""What a per-sport notification gate would sit behind, on a real account.

Reads EXPO_PUBLIC_API_KEY and EXPO_PUBLIC_ATHLETE_ID from the environment.
Prints the sport types of the last year's activities with their counts, the
families they fall into, and the time and size of the detail request for the
newest activities, which is the request a push makes before it knows the sport.
Prints no id, name or key.
"""

import base64
import collections
import datetime
import json
import os
import statistics
import time
import urllib.request

BASE = "https://intervals.icu/api/v1"
KEY = os.environ["EXPO_PUBLIC_API_KEY"]
ATHLETE = os.environ["EXPO_PUBLIC_ATHLETE_ID"]
AUTH = "Basic " + base64.b64encode(f"API_KEY:{KEY}".encode()).decode()

FAMILIES = {
    "ride": {"Ride", "VirtualRide", "GravelRide", "MountainBikeRide", "EBikeRide",
             "EMountainBikeRide", "TrackRide", "Velomobile", "Handcycle"},
    "run": {"Run", "VirtualRun", "TrailRun", "Treadmill"},
    "water": {"Swim", "OpenWaterSwim"},
    "foot": {"Walk", "Hike", "Wheelchair"},
    "strength": {"WeightTraining", "Workout", "Crossfit", "HighIntensityIntervalTraining"},
}


def get(path):
    request = urllib.request.Request(BASE + path, headers={"Authorization": AUTH, "User-Agent": "sport-gate-cost/1"})
    started = time.monotonic()
    with urllib.request.urlopen(request, timeout=30) as response:
        body = response.read()
    return body, time.monotonic() - started


def family_of(sport):
    for family, members in FAMILIES.items():
        if sport in members:
            return family
    return "other"


def main():
    today = datetime.date.today()
    oldest = today - datetime.timedelta(days=365)
    body, _ = get(f"/athlete/{ATHLETE}/activities?oldest={oldest}&newest={today}")
    activities = json.loads(body)
    sports = collections.Counter(a.get("type") or "Other" for a in activities)
    print(f"activities in 365 days: {len(activities)}")
    print(f"distinct sport types: {len(sports)}")
    for sport, count in sports.most_common():
        print(f"  {sport}: {count} ({family_of(sport)})")
    families = collections.Counter()
    for sport, count in sports.items():
        families[family_of(sport)] += count
    print(f"distinct families: {len(families)}: {dict(families)}")

    seconds, sizes = [], []
    for activity in activities[:12]:
        body, took = get(f"/activity/{activity['id']}")
        seconds.append(took)
        sizes.append(len(body))
    print(f"detail request, {len(seconds)} newest activities:")
    print(f"  median {statistics.median(seconds) * 1000:.0f} ms, "
          f"max {max(seconds) * 1000:.0f} ms")
    print(f"  median {statistics.median(sizes)} bytes, max {max(sizes)} bytes")


if __name__ == "__main__":
    main()
