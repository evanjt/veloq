#!/usr/bin/env python3
"""How Garmin's own record of an activity differs from the copy intervals.icu holds.

Read only, against Garmin's Personal API and intervals.icu. Pairs the newest
Garmin activities with the intervals.icu activity whose external_id names the
Garmin id, and prints the spread of start, length, distance, sport and track.
Prints counts and differences, never an id, a name or a key.

    python3 -I measure/garmin-original-against-copy.py <path to .env, or - for stdin> [count]
"""

import base64
import collections
import datetime
import json
import statistics
import sys
import urllib.request

ICU = "https://intervals.icu/api/v1"
GARMIN = "https://personal.connectapi.garmin.com"
AGENT = "curl/8"
# The window the library's same-ride rule allows between two starts, seconds.
JOIN_SECS = 60
PAGE = 100


def read_env(path):
    source = sys.stdin if path == "-" else open(path, encoding="utf-8")
    env = {}
    for line in source:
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


def at(text):
    return datetime.datetime.fromisoformat(text.replace(" ", "T").rstrip("Z")[:19])


def spread(label, values, unit):
    values = sorted(values)
    if not values:
        print(f"  {label}: none")
        return
    absolute = sorted(abs(v) for v in values)
    p95 = absolute[min(len(absolute) - 1, int(0.95 * len(absolute)))]
    print(
        f"  {label}: n {len(values)}, min {values[0]:.1f}, median {statistics.median(values):.1f}, "
        f"max {values[-1]:.1f}, p95 of |d| {p95:.1f} {unit}, zero {sum(1 for v in values if v == 0)}"
    )


def main():
    env = read_env(sys.argv[1])
    wanted = int(sys.argv[2]) if len(sys.argv) > 2 else 60
    bearer = fetch(
        f"{GARMIN}/personalapitoken-service/personal-api/personal-api-key/token",
        f"ApiKey {env['GARMIN_API_KEY']}",
        method="POST",
    ).decode().strip()
    garmin = []
    while len(garmin) < wanted:
        page = json.loads(
            fetch(
                f"{GARMIN}/activitylist-service/activities/search/activities"
                f"?start={len(garmin)}&limit={min(PAGE, wanted - len(garmin))}",
                f"Bearer {bearer}",
            )
        )
        if not page:
            break
        garmin.extend(page)
    oldest = min(at(a["startTimeLocal"]) for a in garmin).date() - datetime.timedelta(days=2)
    newest = datetime.date.today() + datetime.timedelta(days=1)
    token = base64.b64encode(f"API_KEY:{env['EXPO_PUBLIC_API_KEY']}".encode()).decode()
    copies = json.loads(
        fetch(
            f"{ICU}/athlete/{env['EXPO_PUBLIC_ATHLETE_ID']}/activities?oldest={oldest}&newest={newest}"
            "&fields=id,type,start_date,start_date_local,moving_time,elapsed_time,distance,"
            "stream_types,source,external_id,_note",
            f"Basic {token}",
        )
    )
    print(f"Garmin lists {len(garmin)} activities from {oldest}; intervals.icu holds {len(copies)} in that window")
    print(f"  intervals.icu sources: {dict(collections.Counter(str(c.get('source')) for c in copies))}")
    print(f"  Garmin list keys: {sorted(garmin[0].keys())}")

    by_external = collections.defaultdict(list)
    for c in copies:
        by_external[str(c.get("external_id") or "")].append(c)
    held_back = sum(1 for c in copies if c.get("_note") is not None)
    print(f"  intervals.icu copies held back (a note and no figures): {held_back}")

    pairs, alone, several = [], [], 0
    for a in garmin:
        named = by_external.get(str(a["activityId"]), [])
        several += len(named) > 1
        if named:
            pairs.append((a, named[0]))
        else:
            alone.append(a)
    print(f"paired by Garmin id: {len(pairs)}; Garmin activities no copy names: {len(alone)}; ids named by more than one copy: {several}")

    starts = [at(a["startTimeLocal"]) for a in garmin]
    gaps = sorted(
        abs((x - y).total_seconds()) for i, x in enumerate(starts) for y in starts[i + 1 :]
    )
    print(f"  nearest two Garmin starts: {gaps[0]:.0f} s apart; pairs of Garmin activities starting within {JOIN_SECS} s: {sum(1 for g in gaps if g <= JOIN_SECS)}")
    parents = collections.Counter(
        (bool(a.get("parent")), bool(a.get("isMultiSportParent")), bool(a.get("manualActivity"))) for a in garmin
    )
    print(f"  (parent, multisport parent, manual): {dict(parents)}")

    local, utc, fraction, elapsed, moving, distance = [], [], [], [], [], []
    sports = collections.Counter()
    track = collections.Counter()
    by_sport_moving = collections.defaultdict(list)
    by_sport_start = collections.defaultdict(list)
    for a, c in pairs:
        if c.get("_note") is not None:
            continue
        d_local = (at(c["start_date_local"]) - at(a["startTimeLocal"])).total_seconds()
        local.append(d_local)
        if c.get("start_date") and a.get("startTimeGMT"):
            utc.append((at(c["start_date"]) - at(a["startTimeGMT"])).total_seconds())
        if a.get("beginTimestamp") is not None:
            fraction.append(a["beginTimestamp"] % 1000)
        key = a.get("activityType", {}).get("typeKey")
        by_sport_start[key].append(d_local)
        if a.get("elapsedDuration") is not None and c.get("elapsed_time") is not None:
            elapsed.append(c["elapsed_time"] - a["elapsedDuration"])
        if a.get("movingDuration") is not None and c.get("moving_time") is not None:
            moving.append(c["moving_time"] - a["movingDuration"])
            by_sport_moving[key].append(c["moving_time"] - a["movingDuration"])
        if a.get("distance") and c.get("distance"):
            distance.append(100.0 * (c["distance"] - a["distance"]) / a["distance"])
        sports[(key, c.get("type"))] += 1
        track[(key, "latlng" in (c.get("stream_types") or []))] += 1
    print("intervals.icu copy minus Garmin original, over pairs with figures:")
    spread("start, wall clock", local, "s")
    spread("start, UTC", utc, "s")
    spread("elapsed time", elapsed, "s")
    spread("moving time", moving, "s")
    spread("distance", distance, "%")
    print(f"  starts outside {JOIN_SECS} s: {sum(1 for d in local if abs(d) > JOIN_SECS)} of {len(local)}")
    if fraction:
        print(f"  Garmin starts with a sub-second part: {sum(1 for f in fraction if f)} of {len(fraction)}")
    for key, values in sorted(by_sport_start.items(), key=lambda kv: -len(kv[1])):
        print(f"  start by Garmin sport {key}: n {len(values)}, min {min(values):.0f}, max {max(values):.0f} s")
    print(f"  (Garmin sport, intervals.icu type): {dict(sports)}")
    for key, values in sorted(by_sport_moving.items(), key=lambda kv: -len(kv[1])):
        print(f"  moving time by Garmin sport {key}: n {len(values)}, min {min(values):.0f}, median {statistics.median(values):.0f}, max {max(values):.0f} s")
    # Garmin's list carries no track flag, so only the copy's is counted.
    print(f"  (Garmin sport, copy has a track): {dict(track)}")

    unnamed = [c for c in copies if not str(c.get("external_id") or "").isdigit()]
    near = collections.Counter()
    for a in alone:
        start = at(a["startTimeLocal"])
        hits = [
            c for c in unnamed
            if c.get("start_date_local") and abs((at(c["start_date_local"]) - start).total_seconds()) <= JOIN_SECS
        ]
        near[len(hits)] += 1
        for c in hits:
            d = (at(c["start_date_local"]) - start).total_seconds()
            print(
                f"  unnamed near pair: start {d:+.0f} s, source {c.get('source')}, "
                f"Garmin sport {a.get('activityType', {}).get('typeKey')}, copy type {c.get('type')}, "
                f"elapsed {((c.get('elapsed_time') or 0) - (a.get('elapsedDuration') or 0)):+.0f} s"
            )
    print(f"Garmin activities no copy names, by copies of another source starting within {JOIN_SECS} s: {dict(near)}")
    print(f"  their Garmin sports: {dict(collections.Counter(a.get('activityType', {}).get('typeKey') for a in alone))}")


if __name__ == "__main__":
    main()
