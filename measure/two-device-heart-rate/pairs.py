#!/usr/bin/env python3
"""Find the activities one athlete recorded on two devices at once.

Reads EXPO_PUBLIC_API_KEY and EXPO_PUBLIC_ATHLETE_ID from the .env named first,
writes the activity list and each pair's served series under the directory
named second, and prints counts only. Two activities are a pair when their
elapsed spans overlap by more than half of the shorter one.

    python3 pairs.py <.env> <data>
"""
import base64, json, os, sys, time, urllib.request, urllib.error
from datetime import datetime, timezone

env = dict(l.strip().split("=", 1) for l in open(sys.argv[1]) if "=" in l)
out = sys.argv[2]
key, athlete = env["EXPO_PUBLIC_API_KEY"], env["EXPO_PUBLIC_ATHLETE_ID"]
auth = "Basic " + base64.b64encode(f"API_KEY:{key}".encode()).decode()
base = "https://intervals.icu/api/v1"


def get(path):
    for attempt in range(6):
        try:
            req = urllib.request.Request(base + path, headers={"Authorization": auth, "User-Agent": "curl/8"})
            with urllib.request.urlopen(req, timeout=60) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code == 429:
                time.sleep(10 * (attempt + 1))
                continue
            if e.code in (404, 422):
                return None
            raise
        except Exception:
            time.sleep(3)
    return None


def epoch(text):
    return datetime.strptime(text[:19], "%Y-%m-%dT%H:%M:%S").replace(tzinfo=timezone.utc).timestamp()


listing = f"{out}/activities.json"
if not os.path.exists(listing):
    open(listing, "wb").write(get(f"/athlete/{athlete}/activities?oldest=2000-01-01&newest=2100-01-01"))
acts = [a for a in json.load(open(listing)) if a.get("start_date") and a.get("elapsed_time")]
acts.sort(key=lambda a: epoch(a["start_date"]))
print("activities", len(acts))

pairs = []
for i, a in enumerate(acts):
    a0 = epoch(a["start_date"])
    a1 = a0 + a["elapsed_time"]
    for b in acts[i + 1:]:
        b0 = epoch(b["start_date"])
        if b0 >= a1:
            break
        b1 = b0 + b["elapsed_time"]
        overlap = min(a1, b1) - b0
        if overlap > 0.5 * min(a["elapsed_time"], b["elapsed_time"]):
            pairs.append((a["id"], b["id"]))
print("pairs", len(pairs))
json.dump(pairs, open(f"{out}/pairs.json", "w"))

os.makedirs(f"{out}/streams", exist_ok=True)
os.makedirs(f"{out}/orig", exist_ok=True)
got = 0
for pair in pairs:
    for ident in pair:
        dest = f"{out}/streams/{ident}.json"
        if not os.path.exists(dest):
            time.sleep(0.3)
            body = get(f"/activity/{ident}/streams?types=time,heartrate,watts,cadence,distance,velocity_smooth,latlng,altitude")
            if body is not None:
                open(dest, "wb").write(body)
        dest = f"{out}/orig/{ident}"
        if not os.path.exists(dest):
            time.sleep(0.3)
            body = get(f"/activity/{ident}/file")
            if body is not None:
                open(dest, "wb").write(body)
        got += os.path.exists(f"{out}/streams/{ident}.json")
print("series fetched", got, "of", 2 * len(pairs))
