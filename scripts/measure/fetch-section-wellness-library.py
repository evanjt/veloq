#!/usr/bin/env python3
"""
Fetch what a date-controlled wellness correlation measurement needs from an
intervals.icu account: the activity list for a window, the position and time
series of each activity that has positions, and the wellness rows.

Reads EXPO_PUBLIC_API_KEY and EXPO_PUBLIC_ATHLETE_ID from the .env file named
by --env. Writes activities.json, wellness.json and streams/<id>.json under
--out. A stream already on disk is not fetched again.

    python3 scripts/measure/fetch-section-wellness-library.py \
        --env ../.env --out /tmp/library --years 5
"""

import argparse
import datetime
import json
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import requests

BASE = "https://intervals.icu/api/v1"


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


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--env", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--years", type=int, default=5)
    args = parser.parse_args()

    session = requests.Session()
    session.auth = ("API_KEY", env_value(args.env, "EXPO_PUBLIC_API_KEY"))
    athlete = env_value(args.env, "EXPO_PUBLIC_ATHLETE_ID")
    out = Path(args.out)
    (out / "streams").mkdir(parents=True, exist_ok=True)

    today = datetime.date.today()
    oldest = today.replace(year=today.year - args.years).isoformat()
    newest = today.isoformat()

    activities = get(
        session, f"{BASE}/athlete/{athlete}/activities", oldest=oldest, newest=newest
    ).json()
    (out / "activities.json").write_text(json.dumps(activities))
    wellness = get(
        session, f"{BASE}/athlete/{athlete}/wellness", oldest=oldest, newest=newest
    ).json()
    (out / "wellness.json").write_text(json.dumps(wellness))
    print(f"{len(activities)} activities, {len(wellness)} wellness days", flush=True)

    with_positions = [
        a for a in activities if "latlng" in (a.get("stream_types") or [])
    ]
    owed = [
        a["id"] for a in with_positions if not (out / "streams" / f"{a['id']}.json").exists()
    ]
    print(f"{len(with_positions)} with positions, {len(owed)} to fetch", flush=True)

    def fetch(activity_id):
        response = get(
            session, f"{BASE}/activity/{activity_id}/streams.json", types="latlng,time"
        )
        if response.status_code != 200:
            return activity_id, response.status_code
        (out / "streams" / f"{activity_id}.json").write_text(response.text)
        time.sleep(0.6)
        return activity_id, 200

    failed = 0
    with ThreadPoolExecutor(max_workers=4) as pool:
        for done, (activity_id, status) in enumerate(pool.map(fetch, owed), 1):
            if status != 200:
                failed += 1
                print(f"{activity_id}: {status}", flush=True)
            if done % 100 == 0:
                print(f"{done}/{len(owed)}", flush=True)
    print(f"fetched {len(owed) - failed}, failed {failed}")


if __name__ == "__main__":
    main()
