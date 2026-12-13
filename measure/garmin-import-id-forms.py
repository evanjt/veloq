#!/usr/bin/env python3
"""Which forms a Garmin import's external_id takes, and whether each names Garmin's id.

Read only, against intervals.icu and Garmin's Personal API. Prints counts and
masked shapes, never a value.

    python3 -I measure/garmin-import-id-forms.py <path to .env> [YYYY-MM ...]
"""

import base64
import calendar
import collections
import datetime
import json
import re
import sys
import urllib.request

ICU = "https://intervals.icu/api/v1"
GARMIN = "https://personal.connectapi.garmin.com"
AGENT = "curl/8"
# Months to compare with Garmin's own list when none is given.
MONTHS = ["2023-06", "2024-03", "2025-02", "2026-06"]
NEAR_SECS = 120


def read_env(path):
    env = {}
    for line in open(path, encoding="utf-8"):
        if "=" in line and not line.lstrip().startswith("#"):
            key, value = line.strip().split("=", 1)
            env[key] = value.strip("\"'")
    return env


def fetch(url, auth, method="GET"):
    request = urllib.request.Request(
        url, method=method, headers={"Authorization": auth, "User-Agent": AGENT}
    )
    with urllib.request.urlopen(request, timeout=120) as response:
        return response.read()


def mask(text):
    text = re.sub(r"\d+", "9", text)
    text = re.sub(r"[A-Z]", "A", text)
    return re.sub(r"[a-z]", "a", text)


def digit_run(external):
    """The id a filename form carries after the account name."""
    match = re.fullmatch(r"[^_]+@[^_]+_(\d+)(_.*)?\.fit", external)
    return int(match.group(1)) if match else None


def at(text):
    return datetime.datetime.fromisoformat(text.replace(" ", "T")[:19])


def main():
    env = read_env(sys.argv[1])
    months = sys.argv[2:] or MONTHS
    token = base64.b64encode(f"API_KEY:{env['EXPO_PUBLIC_API_KEY']}".encode()).decode()
    newest = (datetime.date.today() + datetime.timedelta(days=1)).isoformat()
    rows = json.loads(
        fetch(
            f"{ICU}/athlete/{env['EXPO_PUBLIC_ATHLETE_ID']}/activities?oldest=2000-01-01"
            f"&newest={newest}&fields=id,source,external_id,start_date_local",
            f"Basic {token}",
        )
    )
    imports = [r for r in rows if r.get("source") == "GARMIN_CONNECT"]
    shapes = collections.Counter()
    years = collections.defaultdict(collections.Counter)
    for r in imports:
        external = r.get("external_id")
        shape = "absent" if external is None else mask(external)
        if digit_run(external or "") is not None:
            shape = "account_9[_name].fit"
        shapes[shape] += 1
        years[shape][r["start_date_local"][:4]] += 1
    print(f"{len(imports)} GARMIN_CONNECT imports of {len(rows)} activities")
    for shape, count in shapes.most_common():
        print(f"  {count} {shape} {dict(sorted(years[shape].items()))}")

    bearer = fetch(
        f"{GARMIN}/personalapitoken-service/personal-api/personal-api-key/token",
        f"ApiKey {env['GARMIN_API_KEY']}",
        method="POST",
    ).decode().strip()
    for month in months:
        year, mon = (int(part) for part in month.split("-"))
        last = calendar.monthrange(year, mon)[1]
        listed = json.loads(
            fetch(
                f"{GARMIN}/activitylist-service/activities/search/activities?start=0&limit=200"
                f"&startDate={month}-01&endDate={month}-{last:02d}",
                f"Bearer {bearer}",
            )
        )
        garmin = [(at(a["startTimeLocal"]), int(a["activityId"])) for a in listed]
        ids = {gid for _, gid in garmin}
        tally = collections.Counter()
        for r in imports:
            if not r["start_date_local"].startswith(month):
                continue
            external = r.get("external_id") or ""
            start = at(r["start_date_local"])
            near = [g for t, g in garmin if abs((t - start).total_seconds()) <= NEAR_SECS]
            if external.isdigit():
                tally["bare"] += 1
                tally["bare, id is in Garmin's list"] += int(external) in ids
            else:
                run = digit_run(external)
                tally["filename"] += 1
                tally["filename, digit run is in Garmin's list"] += run in ids
                tally["filename, one Garmin activity starts within 120 s"] += len(near) == 1
                tally["filename, that activity's id is the digit run"] += near == [run]
        print(f"{month}: Garmin lists {len(garmin)}; {dict(tally)}")


if __name__ == "__main__":
    main()
