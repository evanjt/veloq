#!/usr/bin/env python3
"""Count the Garmin imports intervals.icu answers as stubs, and probe the file read.

Read only. Prints counts, key names and statuses, never a value.

    python3 -I measure/garmin-stub-census.py <path to .env>
"""

import base64
import collections
import datetime
import json
import sys
import urllib.error
import urllib.request

BASE = "https://intervals.icu/api/v1"
# The field set the list sync asks for (net/intervals/wire.rs, ACTIVITY_FIELDS).
FIELDS = (
    "id,name,type,start_date_local,moving_time,elapsed_time,distance,"
    "total_elevation_gain,average_speed,max_speed,average_heartrate,max_heartrate,"
    "icu_average_watts,icu_pm_p_max,average_cadence,calories,icu_training_load,"
    "icu_intensity,decoupling,has_weather,average_weather_temp,icu_ftp,lthr,"
    "athlete_max_hr,stream_types,skyline_chart_bytes,description,source,external_id,_note"
)
PROBES = 3


def read_env(path):
    env = {}
    for line in open(path, encoding="utf-8"):
        if "=" in line and not line.lstrip().startswith("#"):
            key, value = line.strip().split("=", 1)
            env[key] = value.strip("\"'")
    return env


def get(auth, path):
    request = urllib.request.Request(BASE + path, headers={"Authorization": auth, "User-Agent": "curl/8"})
    try:
        with urllib.request.urlopen(request, timeout=120) as response:
            return response.status, response.headers.get("Content-Type", ""), response.read()
    except urllib.error.HTTPError as e:
        return e.code, e.headers.get("Content-Type", ""), e.read()


def held_back(row):
    return row.get("_note") is not None


def census(label, rows):
    by_source = collections.Counter(str(r.get("source")) for r in rows)
    stubs = collections.Counter(str(r.get("source")) for r in rows if held_back(r))
    print(f"{label}: {len(rows)} activities")
    for source, count in by_source.most_common():
        print(f"  source {source}: {count}, held back {stubs.get(source, 0)}")
    garmin = [r for r in rows if r.get("source") == "GARMIN_CONNECT"]
    with_id = sum(1 for r in garmin if str(r.get("external_id") or "").isdigit())
    print(f"  GARMIN_CONNECT with a numeric external_id: {with_id} of {len(garmin)}")
    by_year = collections.Counter(str(r.get("start_date_local", ""))[:4] for r in garmin)
    print("  GARMIN_CONNECT by year:", dict(sorted(by_year.items())))
    keys = collections.Counter(len(r) for r in garmin)
    print("  GARMIN_CONNECT key counts (keys: rows):", dict(sorted(keys.items())))
    return garmin


def main():
    env = read_env(sys.argv[1])
    token = base64.b64encode(f"API_KEY:{env['EXPO_PUBLIC_API_KEY']}".encode()).decode()
    auth = f"Basic {token}"
    athlete = env["EXPO_PUBLIC_ATHLETE_ID"]
    newest = (datetime.date.today() + datetime.timedelta(days=1)).isoformat()
    window = f"oldest=2000-01-01&newest={newest}"

    status, _, body = get(auth, f"/athlete/{athlete}/activities?{window}&fields={FIELDS}")
    print("list with the sync's fields: status", status)
    garmin = census("fields list", json.loads(body))

    status, _, body = get(auth, f"/athlete/{athlete}/activities?{window}")
    print("list with no fields: status", status)
    full = json.loads(body)
    census("full list", full)
    stub_keys = collections.Counter()
    for row in full:
        if held_back(row):
            stub_keys.update(row.keys())
    print("  keys on held back rows:", dict(stub_keys))

    stubs = [r for r in garmin if held_back(r)]
    probes = stubs[:PROBES] if stubs else garmin[:PROBES]
    print(f"probing {len(probes)} GARMIN_CONNECT activities, held back: {bool(stubs)}")
    for n, row in enumerate(probes, 1):
        status, _, body = get(auth, f"/activity/{row['id']}")
        detail = json.loads(body) if status == 200 else {}
        print(
            f"  {n}. detail status {status}, keys {len(detail)},"
            f" held back {held_back(detail)}, source {detail.get('source')}"
        )
        status, kind, body = get(auth, f"/activity/{row['id']}/file")
        print(f"     file status {status}, content type {kind}, bytes {len(body)}")


if __name__ == "__main__":
    main()
