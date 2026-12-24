#!/usr/bin/env python3
"""Compare the intervals.icu profile's weight and resting heart rate with its
own wellness days.

Reads EXPO_PUBLIC_API_KEY and EXPO_PUBLIC_ATHLETE_ID from the environment or
from the .env file named as the first argument. Prints the profile figures,
the newest wellness day holding each, the lag in days and how many distinct
values the wellness days hold. Prints no key.
"""
import base64
import datetime
import json
import os
import sys
import urllib.request


def env(path):
    out = dict(os.environ)
    if path:
        for line in open(path):
            if "=" in line and not line.startswith("#"):
                k, v = line.strip().split("=", 1)
                out.setdefault(k, v.strip("'\""))
    return out


def get(url, key):
    token = base64.b64encode(f"API_KEY:{key}".encode()).decode()
    req = urllib.request.Request(url, headers={"Authorization": f"Basic {token}", "User-Agent": "curl/8"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r)


def main():
    e = env(sys.argv[1] if len(sys.argv) > 1 else None)
    key, athlete = e["EXPO_PUBLIC_API_KEY"], e["EXPO_PUBLIC_ATHLETE_ID"]
    base = f"https://intervals.icu/api/v1/athlete/{athlete}"
    profile = get(base, key)
    today = datetime.date.today()
    oldest = today - datetime.timedelta(days=3 * 365)
    days = get(f"{base}/wellness?oldest={oldest}&newest={today}", key)
    days.sort(key=lambda d: d["id"])
    print(f"today {today}, wellness days served {len(days)}")
    for label, profile_key, day_key in (
        ("weight", "icu_weight", "weight"),
        ("resting HR", "icu_resting_hr", "restingHR"),
    ):
        held = [(d["id"], d[day_key]) for d in days if d.get(day_key)]
        print(f"\n{label}: profile {profile_key} = {profile.get(profile_key)}")
        for extra in ("weight", "icu_weight_sync") if label == "weight" else ():
            print(f"  profile {extra} = {profile.get(extra)}")
        print(f"  wellness days holding it: {len(held)}, distinct values {len({v for _, v in held})}")
        if not held:
            continue
        newest_day, newest = held[-1]
        lag = (today - datetime.date.fromisoformat(newest_day)).days
        print(f"  newest wellness day {newest_day} ({lag} d ago) = {newest}")
        print(f"  last 10: {held[-10:]}")
        matches = [day for day, v in held if v == profile.get(profile_key)]
        print(f"  days equal to the profile: {len(matches)}, newest {matches[-1] if matches else None}")
        values = sorted(v for _, v in held)
        print(f"  range {values[0]} to {values[-1]}, median {values[len(values) // 2]}")
        last30 = [v for day, v in held if day >= str(today - datetime.timedelta(days=30))]
        if last30:
            print(f"  last 30 d: {len(last30)} days, {min(last30)} to {max(last30)}")
    sources = {}
    for d in days:
        for k in ("weight", "restingHR"):
            if d.get(k):
                sources.setdefault(k, set()).add(json.dumps(d.get("sources") or d.get("updated") and "n/a"))
    print("\nwellness keys of the newest day:", sorted(days[-1].keys()) if days else None)
    print("profile keys naming weight or resting:", sorted(k for k in profile if "weight" in k.lower() or "rest" in k.lower()))


main()
