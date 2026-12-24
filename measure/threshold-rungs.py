#!/usr/bin/env python3
"""How far estimated thresholds sit from the set ones, on a real account.

Reads an intervals.icu account (EXPO_PUBLIC_API_KEY and EXPO_PUBLIC_ATHLETE_ID
in the environment) and prints aggregates only:

- the engine's linear critical power fit over a trailing 90 days, per power
  ride, against the FTP set on the ride and the server's own rolling estimate;
- the highest heart rate seen so far, per ride, against the set max HR;
- the linear critical speed fit over a trailing 90 days against the set
  threshold pace, for runs and swims;
- how many activities could be scored by power, heart rate or pace.

The fit is the one the engine no longer runs, kept here to measure what an
estimate would have said against the figures a source set.

    set -a; . ../.env; set +a; python3 -I measure/threshold-rungs.py [cache-dir]
"""

import base64
import collections
import datetime
import json
import math
import os
import statistics
import sys
import urllib.request

API = "https://intervals.icu/api/v1"
POWER_S = [180, 210, 240, 270, 300, 330, 360, 390, 420, 450, 480, 510, 540, 570, 600, 660, 720,
           780, 840, 900, 960, 1020, 1080, 1140, 1200]
PACE_M = [100, 200, 300, 400, 500, 800, 1000, 1500, 1609, 2000, 3000, 3200, 4000, 5000, 8000,
          10000, 15000, 21098, 30000, 42195]
FIT_FROM, FIT_TO = 180.0, 1200.0
WINDOW_DAYS = 90
CYCLING = ("Ride", "VirtualRide", "GravelRide", "MountainBikeRide")
RUNNING = ("Run", "TrailRun", "VirtualRun")
SWIMMING = ("Swim", "OpenWaterSwim")
STEEPNESS = 1.92


def fetch(path, cache, name):
    file = os.path.join(cache, name) if cache else None
    if file and os.path.exists(file):
        with open(file) as f:
            return json.load(f)
    athlete = os.environ["EXPO_PUBLIC_ATHLETE_ID"]
    token = base64.b64encode(("API_KEY:" + os.environ["EXPO_PUBLIC_API_KEY"]).encode()).decode()
    req = urllib.request.Request(f"{API}/athlete/{athlete}{path}",
                                 headers={"Authorization": "Basic " + token,
                                          "User-Agent": "curl/8"})
    with urllib.request.urlopen(req, timeout=120) as r:
        body = json.load(r)
    if file:
        with open(file, "w") as f:
            json.dump(body, f)
    return body


def critical_fit(points):
    if len(points) < 3:
        return None
    n = len(points)
    mt = sum(t for t, _ in points) / n
    ma = sum(a for _, a in points) / n
    sxx = sum((t - mt) ** 2 for t, _ in points)
    if sxx <= 0:
        return None
    slope = sum((t - mt) * (a - ma) for t, a in points) / sxx
    intercept = ma - slope * mt
    if slope <= 0 or intercept < -1e-6:
        return None
    return slope


def day_of(stamp):
    return datetime.date.fromisoformat(stamp[:10]).toordinal()


def eftp(best):
    points = [(float(s), w * s) for s, w in zip(POWER_S, best) if w > 0]
    fit = critical_fit(points)
    if fit is not None:
        return fit, "fit"
    return (best[-1] * 0.95, "twenty") if best[-1] > 0 else (None, None)


def critical_speed(best):
    points = [(t, float(d)) for d, t in zip(PACE_M, best) if FIT_FROM <= t <= FIT_TO]
    return critical_fit(points)


def trailing(curves, width, day, lowest, inclusive, days=WINDOW_DAYS):
    """The best of each slot over the rides in the `days` up to `day`."""
    out = [0.0] * width
    for at, values in curves:
        inside = day - days < at <= day if inclusive else day - days <= at < day
        if not inside:
            continue
        for slot, value in enumerate(values[:width]):
            if value and value > 0 and (out[slot] == 0 or (value < out[slot]) == lowest):
                out[slot] = value
    return out


def spread(label, ratios):
    if not ratios:
        print(f"  {label}: none")
        return
    ratios = sorted(ratios)
    q = lambda p: ratios[min(len(ratios) - 1, int(p * len(ratios)))]
    print(f"  {label}: n={len(ratios)} median {statistics.median(ratios):.3f} "
          f"p10 {q(0.1):.3f} p90 {q(0.9):.3f} min {ratios[0]:.3f} max {ratios[-1]:.3f}")


def hr_weight(hr, rest, peak):
    f = min(1.0, max(0.0, (hr - rest) / (peak - rest)))
    return f * math.exp(STEEPNESS * f)


def main():
    cache = sys.argv[1] if len(sys.argv) > 1 else None
    if cache:
        os.makedirs(cache, exist_ok=True)
    acts = fetch("/activities?oldest=2000-01-01&newest=2100-01-01", cache, "activities.json")
    acts = [a for a in acts if a.get("start_date_local") and a.get("type")]
    print(f"activities {len(acts)}, {min(a['start_date_local'] for a in acts)[:10]} to "
          f"{max(a['start_date_local'] for a in acts)[:10]}")

    # What could be scored, were no threshold set anywhere.
    print("\nscoring basis each activity offers (power, else heart rate, else speed):")
    basis = collections.Counter()
    for a in acts:
        kind = a["type"]
        family = ("cycling" if kind in CYCLING else "running" if kind in RUNNING
                  else "swimming" if kind in SWIMMING else "other")
        has = ("power" if a.get("device_watts") and a.get("icu_weighted_avg_watts")
               else "heart rate" if a.get("has_heartrate")
               else "speed only" if (a.get("distance") or 0) > 0 and (a.get("moving_time") or 0) > 0
               else "nothing")
        basis[(family, has)] += 1
    for key in sorted(basis):
        print(f"  {key[0]:9} {key[1]:11} {basis[key]}")
    used = collections.Counter(
        (("swimming" if a["type"] in SWIMMING else "running" if a["type"] in RUNNING else "rest"),
         "power" if a.get("power_load") and a.get("icu_training_load") == a.get("power_load")
         else "heart rate" if a.get("hr_load") and a.get("icu_training_load") == a.get("hr_load")
         else "pace" if a.get("pace_load") and a.get("icu_training_load") == a.get("pace_load")
         else "none" if not a.get("icu_training_load") else "other")
        for a in acts)
    print("  the server's load came from:", dict(sorted(used.items())))

    # FTP from the linear fit.
    by_id = {a["id"]: a for a in acts}
    curves = []
    seen = set()
    for kind in CYCLING:
        body = fetch(f"/activity-power-curves?oldest=2000-01-01&newest=2100-01-01&type={kind}"
                     f"&secs={','.join(map(str, POWER_S))}", cache, f"power-{kind}.json")
        for c in body.get("curves", []):
            if c["id"] in seen or not c.get("watts"):
                continue
            seen.add(c["id"])
            curves.append((day_of(c["start_date_local"]), c["watts"], c["id"]))
    rides = [(d, w) for d, w, _ in curves]
    print(f"\ncycling: {len(curves)} rides with a power curve")
    same_day, before, server, kinds, none_before = [], [], [], collections.Counter(), 0
    load_shift = []
    for day, _, ride in curves:
        a = by_id.get(ride, {})
        set_ftp = a.get("icu_ftp")
        est, how = eftp(trailing(rides, len(POWER_S), day, False, True))
        prior, _ = eftp(trailing(rides, len(POWER_S), day, False, False))
        kinds[how] += 1
        if est and set_ftp:
            same_day.append(est / set_ftp)
            load_shift.append((set_ftp / est) ** 2)
        if prior and set_ftp:
            before.append(prior / set_ftp)
        elif not prior:
            none_before += 1
        if est and a.get("icu_rolling_ftp"):
            server.append(est / a["icu_rolling_ftp"])
    print("  estimate reached by:", dict(kinds))
    print(f"  set FTP values on these rides: "
          f"{dict(collections.Counter(by_id.get(r, {}).get('icu_ftp') for _, _, r in curves))}")
    spread("fit over the 90 days ending on the ride's day / set FTP", same_day)
    spread("fit over the 90 days before the ride's day / set FTP", before)
    print(f"  rides with no estimate from earlier days: {none_before}")
    spread("fit / the server's rolling estimate", server)
    spread("power load under the fit / under the set FTP", load_shift)
    print(f"  rides whose fit is within 10 % of the set FTP: "
          f"{sum(1 for r in same_day if abs(r - 1) <= 0.1)}, below 0.75 of it: "
          f"{sum(1 for r in same_day if r < 0.75)}")
    for days in (90, 180, 365):
        against = []
        for day, _, ride in curves:
            est, _ = eftp(trailing(rides, len(POWER_S), day, False, True, days))
            rolling = by_id.get(ride, {}).get("icu_rolling_ftp")
            if est and rolling:
                against.append(est / rolling)
        spread(f"fit over {days} days / the server's rolling estimate", against)
        print(f"    within 10 %: {sum(1 for r in against if abs(r - 1) <= 0.1)}, "
              f"below 0.75: {sum(1 for r in against if r < 0.75)}")
    daily = {day: eftp(trailing(rides, len(POWER_S), day, False, True))[0] for day, _, _ in curves}
    for label, target in (("set FTP", "icu_ftp"), ("the server's rolling estimate", "icu_rolling_ftp")):
        against = []
        for day, _, ride in curves:
            held = [v for d, v in daily.items() if day - 365 < d <= day and v]
            goal = by_id.get(ride, {}).get(target)
            if held and goal:
                against.append(max(held) / goal)
        spread(f"highest daily 90 day fit of the trailing year / {label}", against)
        print(f"    within 10 %: {sum(1 for r in against if abs(r - 1) <= 0.1)}, "
              f"below 0.75: {sum(1 for r in against if r < 0.75)}, "
              f"above 1.25: {sum(1 for r in against if r > 1.25)}")
    whole = eftp(trailing([(0, w) for _, w in rides], len(POWER_S), 0, False, True))[0]
    print(f"  fit over every ride at once: {whole:.0f} W")

    # Max HR from the highest seen.
    print("\nmax HR from the highest heart rate seen:")
    hr = sorted(((day_of(a["start_date_local"]), a) for a in acts
                 if a.get("has_heartrate") and a.get("max_heartrate")), key=lambda p: p[0])
    for name, kinds_of in (("cycling", CYCLING), ("running", RUNNING), ("every sport", None)):
        ratios, year_ratios, over, first_ok = [], [], 0, None
        peak, window = 0, []
        for day, a in hr:
            if kinds_of and a["type"] not in kinds_of:
                continue
            peak = max(peak, a["max_heartrate"])
            window.append((day, a["max_heartrate"]))
            window = [(d, v) for d, v in window if d > day - 365]
            target = a.get("athlete_max_hr")
            if not target:
                continue
            ratios.append(peak / target)
            year_ratios.append(max(v for _, v in window) / target)
            if a["max_heartrate"] > target:
                over += 1
            if first_ok is None and abs(peak / target - 1) <= 0.03:
                first_ok = len(ratios)
        print(f" {name}: {len(ratios)} activities, {over} read above the set max, "
              f"within 3 % of it from activity {first_ok}")
        spread("highest so far / set max", ratios)
        spread("highest in the trailing year / set max", year_ratios)

    # What heart rate load needs beside max HR.
    lthr = [a["lthr"] / a["athlete_max_hr"] for a in acts if a.get("lthr") and a.get("athlete_max_hr")]
    rest = [a["icu_resting_hr"] for a in acts if a.get("icu_resting_hr")]
    spread("set threshold HR / set max HR", lthr)
    spread("resting HR on the activity", rest)
    print("  heart rate load of a steady hour, against rest 60, max 200, threshold 174:")
    base = hr_weight(174, 60, 200)
    for label, rest_hr, peak_hr, thr in (("rest 50", 50, 200, 174), ("rest 70", 70, 200, 174),
                                         ("max 190", 60, 190, 174), ("threshold 0.85 of max", 60, 200, 170),
                                         ("threshold 0.90 of max", 60, 200, 180)):
        shifts = []
        for steady in (120, 140, 160):
            reference = hr_weight(steady, 60, 200) / base
            shifts.append(hr_weight(steady, rest_hr, peak_hr) / hr_weight(thr, rest_hr, peak_hr) / reference)
        print(f"    {label}: x{shifts[0]:.2f} at 120, x{shifts[1]:.2f} at 140, x{shifts[2]:.2f} at 160 bpm")

    # Threshold pace from the linear fit.
    for name, kinds_of in (("running", RUNNING), ("swimming", SWIMMING)):
        pace, seen = [], set()
        for kind in kinds_of:
            body = fetch(f"/activity-pace-curves?oldest=2000-01-01&newest=2100-01-01&type={kind}"
                         f"&distances={','.join(map(str, PACE_M))}", cache, f"pace-{kind}.json")
            for c in body.get("curves", []):
                if c["id"] in seen or not c.get("secs"):
                    continue
                seen.add(c["id"])
                pace.append((day_of(c["start_date_local"]), c["secs"], c["id"]))
        print(f"\n{name}: {len(pace)} activities with a pace curve")
        only = [(d, s) for d, s, _ in pace]
        ratios, missing, load = [], 0, []
        for day, _, ride in pace:
            target = by_id.get(ride, {}).get("threshold_pace")
            est = critical_speed(trailing(only, len(PACE_M), day, True, True))
            if est is None:
                missing += 1
            elif target:
                ratios.append(est / target)
                load.append((target / est) ** 2)
        print(f"  activities whose trailing 90 days support no fit: {missing}")
        spread("critical speed over the 90 days ending on the day / set threshold speed", ratios)
        spread("pace load under the fit / under the set pace", load)


if __name__ == "__main__":
    main()
