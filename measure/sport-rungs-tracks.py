#!/usr/bin/env python3
"""Download one athlete's tracks for the sport rungs measurement.

Writes one JSON file per activity that has a GPS series into the directory
given, in the shape `sport_rungs_measure.rs` reads. The key and the athlete id
come from the environment, as the app's own `.env` names them:

    set -a; . ../.env; set +a
    python3 measure/sport-rungs-tracks.py /path/outside/the/checkout 2025-06-01

The directory holds private tracks: keep it outside every checkout.
"""

import base64
import datetime
import json
import os
import sys
import urllib.request

API = "https://intervals.icu/api/v1"


def get(path, key):
    request = urllib.request.Request(f"{API}{path}")
    token = base64.b64encode(f"API_KEY:{key}".encode()).decode()
    request.add_header("Authorization", f"Basic {token}")
    with urllib.request.urlopen(request) as response:
        return json.load(response)


def main():
    out, oldest = sys.argv[1], sys.argv[2]
    key = os.environ["EXPO_PUBLIC_API_KEY"]
    athlete = os.environ["EXPO_PUBLIC_ATHLETE_ID"]
    os.makedirs(out, exist_ok=True)
    newest = (datetime.date.today() + datetime.timedelta(days=1)).isoformat()
    listed = get(f"/athlete/{athlete}/activities?oldest={oldest}&newest={newest}", key)
    written = 0
    for activity in listed:
        if "latlng" not in (activity.get("stream_types") or []):
            continue
        path = os.path.join(out, f"{activity['id']}.json")
        if os.path.exists(path):
            continue
        series = {s["type"]: s for s in get(f"/activity/{activity['id']}/streams?types=latlng,time", key)}
        if "latlng" not in series:
            continue
        start = datetime.datetime.fromisoformat(activity["start_date_local"])
        with open(path, "w") as handle:
            json.dump(
                {
                    "id": activity["id"],
                    "sport": activity["type"],
                    "start": int(start.replace(tzinfo=datetime.timezone.utc).timestamp()),
                    "distance": activity.get("distance") or 0,
                    "moving_time": activity.get("moving_time") or 0,
                    "lat": series["latlng"]["data"],
                    "lng": series["latlng"].get("data2"),
                    "time": (series.get("time") or {}).get("data") or [],
                },
                handle,
            )
        written += 1
    print(f"{written} tracks written to {out}")


if __name__ == "__main__":
    main()
