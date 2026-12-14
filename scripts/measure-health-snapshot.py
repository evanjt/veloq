#!/usr/bin/env python3
"""Size of a lossless snapshot of a health session's samples and locations.

A health store hands over a session as separate series: a route of timed
locations and one list of timed readings per sensor. This script builds such a
session from the streams of real rides (read from the intervals.icu API, 1 Hz),
in the fields each platform's read returns, and measures three exact forms of
it: the JSON text, the JSON deflated, and a column container (time deltas,
integers as delta varints, doubles in the smallest exact form) in one deflate
frame. Every container is decoded and compared bit for bit before it counts.

A stream from the API is already rounded, and a phone's location is a full
double, so each ride is measured twice: `served` keeps the values as they
come, `noisy` adds noise below the last served digit to every double a
platform reports as one, which is the worst case for an exact form.

Reads EXPO_PUBLIC_API_KEY and EXPO_PUBLIC_ATHLETE_ID from the environment or
from the `.env` file named by --env. Prints counts and sizes only.

    python3 scripts/measure-health-snapshot.py --env ../.env --rides 40
"""

import argparse
import base64
import gzip
import json
import os
import random
import statistics
import struct
import sys
import urllib.error
import urllib.request
import zlib

API = "https://intervals.icu/api/v1"
STREAMS = "time,latlng,altitude,heartrate,watts,cadence,velocity_smooth,distance"


def read_env(path):
    values = dict(os.environ)
    if path and os.path.exists(path):
        with open(path, encoding="utf-8") as handle:
            for line in handle:
                name, sep, value = line.strip().partition("=")
                if sep and not name.startswith("#"):
                    values.setdefault(name, value.strip().strip('"'))
    return values


def fetch(url, key):
    token = base64.b64encode(f"API_KEY:{key}".encode()).decode()
    request = urllib.request.Request(
        url,
        headers={"Authorization": f"Basic {token}", "User-Agent": "curl/8.0", "Accept": "*/*"},
    )
    with urllib.request.urlopen(request, timeout=60) as response:
        return response.read()


def deflate(data):
    packer = zlib.compressobj(9, zlib.DEFLATED, -15)
    return packer.compress(data) + packer.flush()


def inflate(data):
    return zlib.decompress(data, -15)


# ---- the column container ------------------------------------------------


def varint(n, out):
    while n >= 0x80:
        out.append((n & 0x7F) | 0x80)
        n >>= 7
    out.append(n)


def read_varint(data, at):
    shift = n = 0
    while True:
        byte = data[at]
        at += 1
        n |= (byte & 0x7F) << shift
        if byte < 0x80:
            return n, at
        shift += 7


def zigzag(n):
    return (n << 1) ^ (n >> 63)


def unzigzag(n):
    return (n >> 1) ^ -(n & 1)


def pack_ints(values):
    out = bytearray()
    previous = 0
    for value in values:
        varint(zigzag(value - previous) & 0xFFFFFFFFFFFFFFFF, out)
        previous = value
    return bytes(out)


def unpack_ints(data, count):
    values, at, previous = [], 0, 0
    for _ in range(count):
        step, at = read_varint(data, at)
        previous += unzigzag(step)
        values.append(previous)
    return values


def bits(value):
    return struct.unpack("<Q", struct.pack("<d", value))[0]


def decimal_scale(values):
    """The smallest k for which every value is exactly an integer over 10^k."""
    for k in range(0, 10):
        scale = 10**k
        ints = [round(v * scale) for v in values]
        if all(bits(i / scale) == bits(v) for i, v in zip(ints, values)):
            return k, ints
    return None, None


def shuffle(raw, count):
    """Byte planes of 8-byte words, so the slow-moving bytes sit together."""
    return b"".join(raw[plane::8] for plane in range(8)) if count else b""


def unshuffle(data, count):
    out = bytearray(count * 8)
    for plane in range(8):
        out[plane::8] = data[plane * count : (plane + 1) * count]
    return bytes(out)


def pack_doubles(values):
    """(mode byte, payload): the smallest of three exact encodings."""
    count = len(values)
    raw = struct.pack(f"<{count}d", *values)
    words = struct.unpack(f"<{count}Q", raw)
    xored = [words[0]] + [words[i] ^ words[i - 1] for i in range(1, count)] if count else []
    choices = [
        (1, shuffle(raw, count)),
        (2, shuffle(struct.pack(f"<{count}Q", *xored), count)),
    ]
    k, ints = decimal_scale(values)
    if k is not None:
        choices.append((16 + k, pack_ints(ints)))
    return min(choices, key=lambda choice: len(deflate(choice[1])))


def unpack_doubles(mode, data, count):
    if mode == 1:
        return list(struct.unpack(f"<{count}d", unshuffle(data, count)))
    if mode == 2:
        words = list(struct.unpack(f"<{count}Q", unshuffle(data, count)))
        for i in range(1, count):
            words[i] ^= words[i - 1]
        return list(struct.unpack(f"<{count}d", struct.pack(f"<{count}Q", *words)))
    scale = 10 ** (mode - 16)
    return [i / scale for i in unpack_ints(data, count)]


def encode(session):
    """`session` is {"head": {...}, "tables": {name: {column: [values]}}}."""
    directory, payloads = [], []
    for name, table in session["tables"].items():
        for column, values in table.items():
            if all(isinstance(v, int) for v in values):
                mode, payload = 0, pack_ints(values)
            else:
                mode, payload = pack_doubles([float(v) for v in values])
            directory.append([name, column, mode, len(values), len(payload)])
            payloads.append(payload)
    head = json.dumps({"head": session["head"], "columns": directory}, separators=(",", ":"))
    head = head.encode()
    out = bytearray([1, 0])  # container version, frame codec (0 is deflate)
    varint(len(head), out)
    return bytes(out) + deflate(head + b"".join(payloads))


def decode(container):
    assert container[0] == 1 and container[1] == 0
    head_len, at = read_varint(container, 2)
    body = inflate(container[at:])
    head = json.loads(body[:head_len])
    at = head_len
    tables = {}
    for name, column, mode, count, size in head["columns"]:
        payload = body[at : at + size]
        at += size
        values = unpack_ints(payload, count) if mode == 0 else unpack_doubles(mode, payload, count)
        tables.setdefault(name, {})[column] = values
    return {"head": head["head"], "tables": tables}


def same(a, b):
    if a["head"] != b["head"] or a["tables"].keys() != b["tables"].keys():
        return False
    for name, table in a["tables"].items():
        other = b["tables"][name]
        if table.keys() != other.keys():
            return False
        for column, values in table.items():
            theirs = other[column]
            if len(values) != len(theirs):
                return False
            for x, y in zip(values, theirs):
                if isinstance(x, int) != isinstance(y, int):
                    return False
                if x != y if isinstance(x, int) else bits(x) != bits(y):
                    return False
    return True


# ---- a platform session from a ride's streams ----------------------------


def session_of(streams, start_ms, platform, noisy, rng):
    """The series a platform's read returns for one ride, as tables of columns.

    `android` holds what the session, its route and the series records carry:
    route points with both accuracies, heart rate as whole beats, distance as
    interval records. `ios` holds what a workout route location and a quantity
    series reading carry: ten doubles a location, and a start, an end and a
    double a reading.
    """
    time = streams.get("time") or []
    at = [start_ms + int(t) * 1000 for t in time]

    def jitter(value, quantum):
        return value + rng.uniform(-quantum, quantum) if noisy else value

    def series(name):
        data = streams.get(name) or []
        return [(at[i], v) for i, v in enumerate(data[: len(at)]) if v is not None]

    tables = {}
    lat, lon = streams.get("lat") or [], streams.get("lon") or []
    alt = streams.get("altitude") or []
    speed = streams.get("velocity_smooth") or []
    fixes = [i for i in range(min(len(at), len(lat), len(lon))) if lat[i] is not None and lon[i] is not None]
    if fixes:
        route = {
            # A location's time is a sub-second instant on both platforms.
            "time": [at[i] + (rng.randrange(1000) if noisy else 0) for i in fixes],
            "lat": [jitter(float(lat[i]), 5e-7) for i in fixes],
            "lon": [jitter(float(lon[i]), 5e-7) for i in fixes],
            "altitude": [
                jitter(float(alt[i]), 0.05) if i < len(alt) and alt[i] is not None else 0.0
                for i in fixes
            ],
            "hAccuracy": [jitter(float(rng.choice((3, 4, 5, 8, 12))), 0.5) for _ in fixes],
            "vAccuracy": [jitter(float(rng.choice((2, 3, 4, 6))), 0.5) for _ in fixes],
        }
        if platform == "ios":
            route["speed"] = [
                jitter(float(speed[i]), 0.0005) if i < len(speed) and speed[i] is not None else -1.0
                for i in fixes
            ]
            route["course"] = [jitter(float(rng.randrange(360)), 0.5) for _ in fixes]
            route["speedAccuracy"] = [jitter(float(rng.choice((0.3, 0.5, 1.0))), 0.05) for _ in fixes]
            route["courseAccuracy"] = [jitter(float(rng.choice((5, 10, 20))), 0.5) for _ in fixes]
        tables["route"] = route

    def readings(table, source, whole, quantum):
        rows = series(source)
        if not rows:
            return
        columns = {"time": [t for t, _ in rows]}
        if platform == "ios":
            columns["end"] = [t + 1000 for t, _ in rows]
        if whole and (platform == "android" or not noisy):
            columns["value"] = [int(round(v)) for _, v in rows]
        else:
            columns["value"] = [jitter(float(v), quantum) for _, v in rows]
        tables[table] = columns

    readings("heartRate", "heartrate", True, 0.5)
    readings("power", "watts", False, 0.5)
    readings("speed", "velocity_smooth", False, 0.0005)
    readings("cadence", "cadence", False, 0.5)

    covered = series("distance")
    if len(covered) > 1:
        tables["distance"] = {
            "start": [covered[i - 1][0] for i in range(1, len(covered))],
            "end": [covered[i][0] for i in range(1, len(covered))],
            "metres": [
                jitter(max(float(covered[i][1]) - float(covered[i - 1][1]), 0.0), 0.05)
                for i in range(1, len(covered))
            ],
        }

    head = {
        "platform": platform,
        "recordId": "00000000-0000-4000-8000-000000000000",
        "kind": "BIKING",
        "startMs": start_ms,
        "endMs": at[-1] if at else start_ms,
        "utcOffsetSecs": 3600,
        "origin": "com.example.recorder",
        "device": {"manufacturer": "Example", "model": "Watch 1", "type": "WATCH"},
        "lastModifiedMs": start_ms + 7_200_000,
    }
    return {"head": head, "tables": tables}


def streams_of(raw):
    out = {}
    for stream in raw:
        if stream.get("type") == "latlng":
            out["lat"], out["lon"] = stream.get("data"), stream.get("data2")
        else:
            out[stream.get("type")] = stream.get("data")
    return out


def original_fit(activity_id, key):
    try:
        data = fetch(f"{API}/activity/{activity_id}/file", key)
    except urllib.error.HTTPError:
        return None
    if data[:2] == b"\x1f\x8b":
        data = gzip.decompress(data)
    return data if data[8:12] == b".FIT" else None


def share(part, whole):
    return f"{part / whole:.3f}" if whole else "n/a"


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--env", default=None, help="a .env file holding the API key and athlete id")
    parser.add_argument("--rides", type=int, default=40)
    parser.add_argument("--oldest", default="2023-01-01")
    args = parser.parse_args()
    env = read_env(args.env)
    key, athlete = env.get("EXPO_PUBLIC_API_KEY"), env.get("EXPO_PUBLIC_ATHLETE_ID")
    if not key or not athlete:
        sys.exit("EXPO_PUBLIC_API_KEY and EXPO_PUBLIC_ATHLETE_ID are not set")

    listing = json.loads(
        fetch(f"{API}/athlete/{athlete}/activities?oldest={args.oldest}&newest=2100-01-01", key)
    )
    rng = random.Random(1)
    rows, fits = [], []
    for activity in listing:
        if len({row["id"] for row in rows}) >= args.rides:
            break
        activity_id = activity.get("id")
        if not activity_id or activity.get("source") == "STRAVA":
            continue
        try:
            streams = streams_of(json.loads(fetch(f"{API}/activity/{activity_id}/streams.json?types={STREAMS}", key)))
        except (urllib.error.HTTPError, ValueError):
            continue
        if len(streams.get("time") or []) < 300:
            continue
        fit = original_fit(activity_id, key)
        if fit:
            fits.append((activity_id, len(fit), len(deflate(fit))))
        for platform in ("android", "ios"):
            for noisy in (False, True):
                session = session_of(streams, 1_700_000_000_000, platform, noisy, rng)
                text = json.dumps(session, separators=(",", ":")).encode()
                container = encode(session)
                if not same(decode(container), session):
                    sys.exit("a container did not decode to its session")
                rows.append(
                    {
                        "id": activity_id,
                        "platform": platform,
                        "noisy": noisy,
                        "secs": len(streams["time"]),
                        "fixes": len(session["tables"].get("route", {}).get("time", [])),
                        "values": sum(len(c) for t in session["tables"].values() for c in t.values()),
                        "json": len(text),
                        "json_deflate": len(deflate(text)),
                        "columns": len(container),
                    }
                )

    rides = {row["id"] for row in rows}
    with_route = {row["id"] for row in rows if row["fixes"]}
    seconds = [row["secs"] for row in rows if row["platform"] == "android" and not row["noisy"]]
    print(f"rides {len(rides)}, with a route {len(with_route)}, with a FIT original {len(fits)}")
    print(f"seconds per ride: median {statistics.median(seconds):.0f}, total {sum(seconds)}")
    if fits:
        raw, packed = sum(f[1] for f in fits), sum(f[2] for f in fits)
        print(f"FIT originals: {raw / len(fits) / 1024:.1f} KiB mean raw, {packed / len(fits) / 1024:.1f} KiB mean deflate-9, {share(packed, raw)} of raw")
    fit_of = {f[0]: f[2] for f in fits}
    print()
    print("platform precision  JSON KiB  JSON+deflate KiB  columns KiB  columns/JSON  bytes/second  columns/deflated FIT")
    for platform in ("android", "ios"):
        for noisy in (False, True):
            group = [r for r in rows if r["platform"] == platform and r["noisy"] == noisy]
            n = len(group)
            text = sum(r["json"] for r in group)
            packed = sum(r["json_deflate"] for r in group)
            columns = sum(r["columns"] for r in group)
            secs = sum(r["secs"] for r in group)
            paired = [r for r in group if r["id"] in fit_of]
            against = share(sum(r["columns"] for r in paired), sum(fit_of[r["id"]] for r in paired))
            print(
                f"{platform:8} {'noisy' if noisy else 'served':9} {text / n / 1024:9.1f} {packed / n / 1024:17.1f}"
                f" {columns / n / 1024:12.1f} {share(columns, text):>13} {columns / secs:13.2f} {against:>21}"
            )


if __name__ == "__main__":
    main()
