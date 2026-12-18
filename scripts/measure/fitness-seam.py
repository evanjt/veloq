#!/usr/bin/env python3
"""Measure the join between served fitness days and a fold continued past them.

Reads the wellness days and activity loads of one athlete from the API, then
for a set of seam days D pretends the last served day is D and continues the
series over the following days with the engine's fold:

    figure += (load - figure) * (1 - exp(-1 / days))

seeded from the served fitness and fatigue of D, and again seeded from
nothing. Each continued day is compared with the day the server gave.

    API_KEY=... ATHLETE_ID=... scripts/measure/fitness-seam.py [--years 2]

The key and the athlete id are read from the environment and never printed.
"""

import argparse
import base64
import datetime as dt
import json
import math
import os
import statistics
import sys
import urllib.request

BASE = "https://intervals.icu/api/v1"
FITNESS_DAYS = 42
FATIGUE_DAYS = 7
HORIZONS = (1, 7, 30, 90)


def fetch(path, key):
    token = base64.b64encode(f"API_KEY:{key}".encode()).decode()
    request = urllib.request.Request(
        f"{BASE}{path}", headers={"Authorization": f"Basic {token}", "User-Agent": "curl/8"}
    )
    with urllib.request.urlopen(request, timeout=120) as response:
        return json.load(response)


def weight(days):
    return 1.0 - math.exp(-1.0 / days)


def continue_from(seed, loads, first, count):
    """The fold over `count` days from `first`, started at `seed`."""
    fitness, fatigue = seed
    out = []
    for offset in range(count):
        day = first + dt.timedelta(days=offset)
        all_load, fitness_load = loads.get(day, (0.0, 0.0))
        fitness += (fitness_load - fitness) * weight(FITNESS_DAYS)
        fatigue += (all_load - fatigue) * weight(FATIGUE_DAYS)
        out.append((day, fitness, fatigue))
    return out


def summary(values):
    if not values:
        return "n=0"
    ordered = sorted(values)
    p95 = ordered[min(len(ordered) - 1, int(0.95 * len(ordered)))]
    return (
        f"n={len(values)} median={statistics.median(values):.3f} "
        f"p95={p95:.3f} max={max(values):.3f}"
    )


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--years", type=float, default=2.0)
    parser.add_argument("--step", type=int, default=14, help="days between seams")
    args = parser.parse_args()
    key = os.environ.get("API_KEY") or os.environ.get("EXPO_PUBLIC_API_KEY")
    athlete = os.environ.get("ATHLETE_ID") or os.environ.get("EXPO_PUBLIC_ATHLETE_ID")
    if not key or not athlete:
        sys.exit("API_KEY and ATHLETE_ID are needed")

    newest = dt.date.today() - dt.timedelta(days=1)
    oldest = newest - dt.timedelta(days=int(365 * args.years))
    span = f"oldest={oldest}&newest={newest}"
    wellness = fetch(f"/athlete/{athlete}/wellness?{span}", key)
    activities = fetch(f"/athlete/{athlete}/activities?{span}", key)

    served = {}
    for day in wellness:
        if day.get("ctl") is not None and day.get("atl") is not None:
            served[dt.date.fromisoformat(day["id"])] = (
                day["ctl"],
                day["atl"],
                day.get("ctlLoad"),
                day.get("atlLoad"),
            )

    # Daily loads two ways: every activity, and with weight training left out
    # of fitness, as the engine's fold reads them.
    every, split = {}, {}
    for activity in activities:
        load = activity.get("icu_training_load")
        local = activity.get("start_date_local")
        if load is None or not local:
            continue
        day = dt.date.fromisoformat(local[:10])
        a, f = every.get(day, (0.0, 0.0))
        every[day] = (a + load, f + load)
        a, f = split.get(day, (0.0, 0.0))
        strength = activity.get("type") == "WeightTraining"
        split[day] = (a + load, f + (0.0 if strength else load))
    # The loads the server itself folded, where the day names them.
    own = {
        day: (row[3] or 0.0, row[2] or 0.0)
        for day, row in served.items()
        if row[2] is not None or row[3] is not None
    }

    days = sorted(served)
    print(f"served days: {len(days)}, {days[0]} to {days[-1]}")
    print(f"activities with a load: {sum(1 for a in activities if a.get('icu_training_load') is not None)}")
    print(f"days naming their own folded load: {len(own)}")
    strength_days = sum(1 for d in split if split[d] != every[d])
    print(f"days with a weight-training load: {strength_days}")
    fitness_now = [served[d][0] for d in days]
    print(
        f"served fitness: median {statistics.median(fitness_now):.1f}, "
        f"max {max(fitness_now):.1f}"
    )

    seams = [d for i, d in enumerate(days) if i % args.step == 0]
    cases = [
        ("seeded, activity loads, strength out of fitness", split, True),
        ("seeded, activity loads, strength in fitness", every, True),
        ("seeded, the day's own folded loads", own, True),
        ("from nothing, activity loads", split, False),
    ]
    for label, loads, seeded in cases:
        if not loads:
            print(f"\n{label}: no loads")
            continue
        print(f"\n{label}")
        for horizon in HORIZONS:
            fitness_gap, fatigue_gap, fitness_rel = [], [], []
            for seam in seams:
                target = seam + dt.timedelta(days=horizon)
                if target not in served:
                    continue
                seed = served[seam][:2] if seeded else (0.0, 0.0)
                _, fitness, fatigue = continue_from(
                    seed, loads, seam + dt.timedelta(days=1), horizon
                )[-1]
                fitness_gap.append(abs(fitness - served[target][0]))
                fatigue_gap.append(abs(fatigue - served[target][1]))
                if served[target][0] > 1:
                    fitness_rel.append(
                        100 * abs(fitness - served[target][0]) / served[target][0]
                    )
            print(f"  +{horizon:>2} d fitness |gap| {summary(fitness_gap)}")
            print(f"  +{horizon:>2} d fitness |gap| % {summary(fitness_rel)}")
            print(f"  +{horizon:>2} d fatigue |gap| {summary(fatigue_gap)}")


if __name__ == "__main__":
    main()
