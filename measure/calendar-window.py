"""Counts the calendar events the data source holds over the windows a
calendar view would ask for, beside the fortnight the phone stores.

Reads the API key and athlete id from an env file given as the first
argument. Prints counts and byte sizes only, never an event's text.
"""

import base64
import datetime
import json
import sys
import time
import urllib.request


def env(path):
    out = {}
    for line in open(path):
        if "=" in line and not line.startswith("#"):
            key, value = line.strip().split("=", 1)
            out[key] = value.strip("\"'")
    return out


def fetch(key, athlete, oldest, newest):
    url = (
        f"https://intervals.icu/api/v1/athlete/{athlete}/events"
        f"?oldest={oldest}&newest={newest}&resolve=true"
    )
    token = base64.b64encode(f"API_KEY:{key}".encode()).decode()
    request = urllib.request.Request(url, headers={"Authorization": f"Basic {token}", "User-Agent": "calendar-window/1"})
    started = time.monotonic()
    with urllib.request.urlopen(request, timeout=60) as answer:
        body = answer.read()
    return body, time.monotonic() - started


def main():
    values = env(sys.argv[1])
    key = values["EXPO_PUBLIC_API_KEY"]
    athlete = values["EXPO_PUBLIC_ATHLETE_ID"]
    today = datetime.date.today()
    windows = [
        ("stored fortnight", 0, 14),
        ("next 6 weeks", 0, 42),
        ("next 90 days", 0, 90),
        ("next 365 days", 0, 365),
        ("past 90 days", -90, -1),
        ("past 365 days", -365, -1),
        ("month grid, 6 weeks around today", -21, 21),
    ]
    for name, start, end in windows:
        oldest = today + datetime.timedelta(days=start)
        newest = today + datetime.timedelta(days=end)
        body, seconds = fetch(key, athlete, oldest, newest)
        events = json.loads(body)
        categories = {}
        steps = 0
        loads = 0
        for event in events:
            category = event.get("category") or "none"
            categories[category] = categories.get(category, 0) + 1
            if (event.get("workout_doc") or {}).get("steps"):
                steps += 1
            if event.get("icu_training_load"):
                loads += 1
        largest = max((len(json.dumps(e)) for e in events), default=0)
        print(
            f"{name}: {len(events)} events, {len(body)} bytes, {seconds:.2f} s, "
            f"largest {largest} bytes, with steps {steps}, with a planned load {loads}, "
            f"by category {json.dumps(categories, sort_keys=True)}"
        )


main()
