#!/usr/bin/env python3
"""Measure which wellness paths a Garmin Personal key serves.

Reads GARMIN_API_KEY from an env file, exchanges it for a token, and sends one
request per path over a seven-day range, then seven-day ranges further back,
then longer ranges. Requests are spaced by the gap the engine's Garmin lane
keeps. Prints status, bytes, rate headers and the shape of each answer: field
names, types and counts, never a value, the key or the token.

    python3 scripts/measure-garmin-wellness.py [--env PATH] [--gap SECONDS]
"""

import argparse
import datetime as dt
import json
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

BASE = "https://personal.connectapi.garmin.com"
TOKEN_PATH = "/personalapitoken-service/personal-api/personal-api-key/token"
DATE_KEY = re.compile(r"^\d{4}-\d{2}-\d{2}")
RATE_HEADERS = ("retry-after", "x-ratelimit-limit", "x-ratelimit-remaining", "x-ratelimit-reset")

# name -> (path template, query template). {s} and {e} are inclusive days.
PATHS = {
    "dailysummaries": ("/usersummary-service/v2/dailysummaries", {"startDate": "{s}", "endDate": "{e}"}),
    "sleep": ("/sleep-service/sleep/dailySleepSummariesByDate", {"startDate": "{s}", "endDate": "{e}"}),
    "hrv": ("/hrv-service/hrv/daily/{s}/{e}", {}),
    "stress": ("/usersummary-service/stats/stress/daily/{s}/{e}", {}),
    "bodybattery": ("/wellness-service/wellness/bodyBattery/reports/daily", {"startDate": "{s}", "endDate": "{e}"}),
    "weight": ("/weight-service/weight/range/{s}/{e}", {"includeAll": "true"}),
    "maxmet": ("/metrics-service/metrics/maxmet/daily/{s}/{e}", {}),
    "dailyheartrate": ("/wellness-service/wellness/dailyHeartRate", {"date": "{e}"}),
    "steps": ("/usersummary-service/stats/steps/daily/{s}/{e}", {}),
    "trainingstatus": ("/metrics-service/metrics/trainingstatus/aggregated/{e}", {}),
}

last_sent = 0.0
refused = False


def read_key(env_path):
    with open(env_path, encoding="utf-8") as f:
        for line in f:
            if line.startswith("GARMIN_API_KEY="):
                return line.split("=", 1)[1].strip().strip("'\"")
    sys.exit(f"no GARMIN_API_KEY in {env_path}")


def send(method, path, query, auth, gap):
    """One paced request. Returns (status, headers, body bytes)."""
    global last_sent, refused
    wait = last_sent + gap - time.monotonic()
    if wait > 0:
        time.sleep(wait)
    url = BASE + path + ("?" + urllib.parse.urlencode(query) if query else "")
    req = urllib.request.Request(url, method=method, data=b"" if method == "POST" else None)
    req.add_header("Authorization", auth)
    # The token answers as plain text and refuses a JSON-only Accept with 406.
    req.add_header("Accept", "text/plain" if method == "POST" else "application/json")
    req.add_header("User-Agent", "wellness-measure/1")
    last_sent = time.monotonic()
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            return resp.status, resp.headers, resp.read()
    except urllib.error.HTTPError as e:
        if e.code == 429:
            refused = True
        return e.code, e.headers, e.read()


def shape(value, depth=0):
    """Field names, types and counts of a decoded answer, with no value."""
    if isinstance(value, dict):
        keys = list(value)
        if keys and all(DATE_KEY.match(k) for k in keys):
            return {f"<{len(keys)} date keys>": shape(value[keys[0]], depth + 1)}
        return {k: shape(v, depth + 1) for k, v in value.items()}
    if isinstance(value, list):
        if not value:
            return "[0]"
        if all(isinstance(v, dict) for v in value):
            merged, filled = {}, {}
            for v in value:
                for k, inner in v.items():
                    merged.setdefault(k, shape(inner, depth + 1))
                    if inner is not None:
                        filled[k] = filled.get(k, 0) + 1
                        if merged[k] == "null":
                            merged[k] = shape(inner, depth + 1)
            return {f"[{len(value)}]": {f"{k} ({filled.get(k, 0)}/{len(value)})": s for k, s in merged.items()}}
        return f"[{len(value)} x {type(value[0]).__name__}]"
    if value is None:
        return "null"
    return type(value).__name__


def filled_days(value):
    """How many list entries, or date keys, an answer carries at its top."""
    if isinstance(value, list):
        return len(value)
    if isinstance(value, dict):
        for v in value.values():
            if isinstance(v, list):
                return len(v)
        return len(value)
    return 0


def probe(name, start, end, auth, gap, show_shape):
    path_t, query_t = PATHS[name]
    s, e = start.isoformat(), end.isoformat()
    path = path_t.format(s=s, e=e)
    query = {k: v.format(s=s, e=e) for k, v in query_t.items()}
    status, headers, body = send("GET", path, query, auth, gap)
    rate = {h: headers.get(h) for h in RATE_HEADERS if headers.get(h) is not None}
    days = (end - start).days + 1
    line = f"{name:15} {days:4}d ending {e} status {status} bytes {len(body):7} rate {rate or '-'}"
    decoded = None
    if status == 200 and body:
        try:
            decoded = json.loads(body)
            line += f" entries {filled_days(decoded)}"
        except ValueError:
            line += f" not JSON ({headers.get('content-type')})"
    elif status != 200:
        # An error body names the refusal and carries no figure.
        line += f" body {body[:160]!r}"
    print(line, flush=True)
    if show_shape and decoded is not None:
        print(json.dumps(shape(decoded), indent=1), flush=True)
    return status, decoded


def limits(end, auth, gap, only):
    """The longest range each capped path takes, whether the uncapped ones
    take five years at once, and the shape and unit scale of a weight entry."""
    for name in ("sleep", "stress", "bodybattery", "steps"):
        if only and name not in only:
            continue
        for days in (31, 60):
            status, _ = probe(name, end - dt.timedelta(days=days - 1), end, auth, gap, False)
            if refused:
                sys.exit("429: stopping")
            if status != 200:
                break
    for name in ("dailysummaries", "hrv", "maxmet", "weight"):
        if only and name not in only:
            continue
        probe(name, end - dt.timedelta(days=1826), end, auth, gap, False)
        if refused:
            sys.exit("429: stopping")
    _, decoded = probe("weight", end - dt.timedelta(days=365), end, auth, gap, True)
    weights = [
        d["latestWeight"]["weight"]
        for d in (decoded or {}).get("dailyWeightSummaries", [])
        if isinstance(d.get("latestWeight"), dict) and d["latestWeight"].get("weight")
    ]
    if weights:
        print(f"weight scale: {'grams' if min(weights) > 1000 else 'kilograms'} ({len(weights)} days)")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--env", default=".env")
    ap.add_argument("--gap", type=float, default=3.0)
    ap.add_argument("--only", default="")
    ap.add_argument("--limits", action="store_true", help="range limits and the weight entry shape only")
    args = ap.parse_args()

    key = read_key(args.env)
    status, headers, body = send("POST", TOKEN_PATH, {}, f"ApiKey {key}", args.gap)
    print(f"token status {status} bytes {len(body)}")
    if status != 200:
        sys.exit("token exchange refused")
    auth = "Bearer " + body.decode().strip()

    today = dt.date.today()
    end = today - dt.timedelta(days=1)
    names = [n for n in PATHS if not args.only or n in args.only.split(",")]
    started, sent = time.monotonic(), 1

    if args.limits:
        limits(end, auth, args.gap, [n for n in args.only.split(",") if n])
        return

    served = []
    print("\n== seven days ending yesterday")
    for name in names:
        status, _ = probe(name, end - dt.timedelta(days=6), end, auth, args.gap, True)
        sent += 1
        if refused:
            sys.exit("429: stopping")
        if status == 200:
            served.append(name)

    print("\n== seven days, further back")
    for name in served:
        for years in (1, 2, 5, 10):
            back = end - dt.timedelta(days=365 * years)
            probe(name, back - dt.timedelta(days=6), back, auth, args.gap, False)
            sent += 1
            if refused:
                sys.exit("429: stopping")

    print("\n== longer ranges ending yesterday")
    for name in served:
        if "{s}" not in PATHS[name][0] and "startDate" not in PATHS[name][1]:
            continue
        for days in (28, 90, 366):
            status, _ = probe(name, end - dt.timedelta(days=days - 1), end, auth, args.gap, False)
            sent += 1
            if refused:
                sys.exit("429: stopping")
            if status != 200:
                break

    print(f"\n{sent} requests in {time.monotonic() - started:.0f} s, no 429")


if __name__ == "__main__":
    main()
