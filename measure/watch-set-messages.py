#!/usr/bin/env python3
"""Every set message in one strength activity's FIT file, with every field.

Read only. Fetches the activity from Garmin's Personal API (original file), or
the copy intervals.icu serves, or reads --file. Prints counts and field values,
never a key. Decoder has no dependencies and keeps fields it has no name for.

    python3 -I measure/watch-set-messages.py <.env> --at 2026-12-25T10:14 [--typed 4,5] [--source garmin|icu]
    python3 -I measure/watch-set-messages.py --file lift.fit [--typed 4,5]
"""

import argparse
import base64
import collections
import datetime
import io
import json
import struct
import sys
import urllib.request
import zipfile

ICU = "https://intervals.icu/api/v1"
GARMIN = "https://personal.connectapi.garmin.com"
AGENT = "curl/8"
EPOCH = 631065600
SET_MESG = 225
NAMES = {20: "record", 21: "event", 18: "session", 19: "lap", 225: "set", 233: "exercise_title",
         312: "split", 313: "split_summary", 34: "activity", 23: "device_info", 0: "file_id",
         140: "physiological_metrics", 216: "time_in_zone", 370: "workout_step_ext"}
SET_FIELDS = {0: "duration", 3: "repetitions", 4: "weight", 5: "set_type", 6: "start_time",
              7: "category", 8: "category_subtype", 9: "weight_display_unit", 10: "message_index",
              11: "wkt_step_index", 254: "timestamp"}
BASE = {0: ("B", 1), 1: ("b", 1), 2: ("B", 1), 3: ("h", 2), 4: ("H", 2), 5: ("i", 4), 6: ("I", 4),
        7: ("s", 1), 8: ("f", 4), 9: ("d", 8), 10: ("B", 1), 11: ("H", 2), 12: ("I", 4),
        13: ("B", 1), 14: ("q", 8), 15: ("Q", 8), 16: ("Q", 8)}
INVALID = {0: 0xFF, 1: 0x7F, 2: 0xFF, 3: 0x7FFF, 4: 0xFFFF, 5: 0x7FFFFFFF, 6: 0xFFFFFFFF,
           10: 0, 11: 0xFFFF, 12: 0xFFFFFFFF, 13: 0xFF}


def read_env(path):
    env = {}
    for line in open(path, encoding="utf-8"):
        if "=" in line and not line.lstrip().startswith("#"):
            key, value = line.strip().split("=", 1)
            env[key] = value.strip("\"'")
    return env


def fetch(url, auth, method="GET"):
    request = urllib.request.Request(url, method=method, headers={"Authorization": auth, "User-Agent": AGENT})
    with urllib.request.urlopen(request, timeout=120) as response:
        return response.read()


def decode(data):
    """Returns (messages, developer field descriptions). A message is (global num, fields, dev fields)."""
    header = data[0]
    pos, end = header, struct.unpack_from("<I", data, 4)[0] + header
    defs, out, dev_desc = {}, [], {}
    last_ts = 0
    while pos < end:
        h = data[pos]
        pos += 1
        if h & 0x80:
            local, compressed = (h >> 5) & 3, True
        else:
            local, compressed = h & 0x0F, False
        if not compressed and h & 0x40:
            arch = data[pos + 1]
            endian = ">" if arch else "<"
            num = struct.unpack_from(endian + "H", data, pos + 2)[0]
            count = data[pos + 4]
            pos += 5
            fields = []
            for _ in range(count):
                fields.append(tuple(data[pos:pos + 3]))
                pos += 3
            dev = []
            if h & 0x20:
                n = data[pos]
                pos += 1
                for _ in range(n):
                    dev.append(tuple(data[pos:pos + 3]))
                    pos += 3
            defs[local] = (endian, num, fields, dev)
            continue
        endian, num, fields, dev = defs[local]
        values = {}
        for fnum, size, btype in fields:
            raw = data[pos:pos + size]
            pos += size
            base = btype & 0x1F
            fmt, width = BASE.get(base, ("B", 1))
            if base == 7:
                values[fnum] = raw.split(b"\0")[0].decode("utf-8", "replace")
                continue
            items = []
            for i in range(size // width):
                v = struct.unpack_from(endian + fmt, raw, i * width)[0]
                items.append(None if INVALID.get(base) == v else v)
            values[fnum] = items[0] if len(items) == 1 else items
        devvals = {}
        for fnum, size, idx in dev:
            devvals[(idx, fnum)] = bytes(data[pos:pos + size])
            pos += size
        if compressed:
            values[253] = last_ts
        if 253 in values and values[253] is not None:
            last_ts = values[253]
        if num == 206:
            dev_desc[(values.get(0), values.get(1))] = {"name": values.get(3), "units": values.get(8), "base": values.get(2), "native": values.get(14)}
        out.append((num, values, devvals))
    return out, dev_desc


def fit_from(blob):
    if blob[:2] == b"PK":
        z = zipfile.ZipFile(io.BytesIO(blob))
        name = next(n for n in z.namelist() if n.lower().endswith(".fit"))
        return z.read(name)
    if blob[:2] == b"\x1f\x8b":
        import gzip
        return gzip.decompress(blob)
    return blob


def load(args):
    if args.file:
        return fit_from(open(args.file, "rb").read()), "file"
    env = read_env(args.env)
    token = base64.b64encode(f"API_KEY:{env['EXPO_PUBLIC_API_KEY']}".encode()).decode()
    icu_auth = f"Basic {token}"
    day = args.at[:10]
    nxt = (datetime.date.fromisoformat(day) + datetime.timedelta(days=1)).isoformat()
    acts = json.loads(fetch(f"{ICU}/athlete/{env['EXPO_PUBLIC_ATHLETE_ID']}/activities?oldest={day}&newest={nxt}", icu_auth))
    act = next(a for a in acts if a["start_date_local"].startswith(args.at))
    print(f"activity {act['type']} at {act['start_date_local']}, {act['moving_time']} s, source {act.get('source')}")
    if args.source in ("garmin", "auto"):
        try:
            bearer = fetch(f"{GARMIN}/personalapitoken-service/personal-api/personal-api-key/token",
                           f"ApiKey {env['GARMIN_API_KEY']}", method="POST").decode().strip()
            blob = fetch(f"https://personal.connectapi.garmin.com/download-service/files/activity/{act['external_id']}", f"Bearer {bearer}")
            print(f"file from Garmin original, {len(blob)} bytes")
            return fit_from(blob), "garmin"
        except Exception as error:
            print(f"Garmin download failed: {type(error).__name__} {error}")
    blob = fetch(f"{ICU}/activity/{act['id']}/file", icu_auth)
    print(f"file from intervals.icu copy, {len(blob)} bytes")
    return fit_from(blob), "icu"


def show(v):
    return f"{v}"


def clock(garmin_secs, origin):
    return f"{garmin_secs - origin:+d}s"


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("env", nargs="?")
    parser.add_argument("--at")
    parser.add_argument("--file")
    parser.add_argument("--typed", default="")
    parser.add_argument("--source", default="auto")
    args = parser.parse_args()
    data, origin = load(args)
    messages, dev_desc = decode(data)
    counts = collections.Counter(NAMES.get(n, f"mesg{n}") for n, _, _ in messages)
    print(f"messages by kind: {dict(counts)}")
    print(f"developer fields described: {dev_desc}")
    sets = [(v, d) for n, v, d in messages if n == SET_MESG]
    sess = next((v for n, v, _ in messages if n == 18), {})
    origin = sess.get(2) or sets[0][0].get(6)
    print(f"session start {origin} (garmin secs), fields {{k: x for k, x in sess.items() if k in (2, 7, 8, 9, 28, 29)}}".replace("{{", "{"))
    typed = {int(x) for x in args.typed.split(",") if x}
    keys = collections.Counter()
    for i, (v, d) in enumerate(sets, 1):
        keys.update(v.keys())
        named = {SET_FIELDS.get(k, f"f{k}"): show(x) for k, x in sorted(v.items())}
        dev = {f"{k[0]}:{k[1]}": b.decode("utf-8", "replace") for k, b in d.items()}
        t = f" start {clock(v[6], origin)} end {clock(v[254], origin)}" if v.get(6) and v.get(254) else ""
        print(f"set message {i}{' (typed)' if i in typed else ''}:{t} {named} dev {dev}")
    print(f"set message field numbers present: {dict(sorted(keys.items()))}")
    if typed:
        a = [v for i, (v, _) in enumerate(sets, 1) if i in typed]
        b = [v for i, (v, _) in enumerate(sets, 1) if i not in typed]
        for k in sorted(set().union(*[x.keys() for x in a + b])):
            va = {str(x.get(k)) for x in a}
            vb = {str(x.get(k)) for x in b}
            if va != vb:
                print(f"field {k} ({SET_FIELDS.get(k, '?')}): typed {sorted(va)} others {sorted(vb)}")
    other = [(NAMES.get(n, n), v) for n, v, _ in messages if n in (312, 313, 233, 21)]
    for name, v in other[:40]:
        print(f"{name}: { {k: x for k, x in v.items()} }")


if __name__ == "__main__":
    main()
