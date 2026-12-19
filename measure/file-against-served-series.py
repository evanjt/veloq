#!/usr/bin/env python3
"""How often an activity's original file addresses the samples the server serves.

For a sample of activities spread over the athlete's history it asks for the
original file and for the served series, and reports, per activity:

- the record messages in the file against the length of the served `time`;
- where the two agree, whether heart rate, distance and altitude read from the
  file equal the served series sample for sample, and at what precision the
  file holds them.

It prints counts only: no activity id, name, date or position.

    API_KEY=... ATHLETE_ID=... python3 measure/file-against-served-series.py [sample]
"""

import base64
import gzip
import json
import os
import struct
import sys
import time
import urllib.error
import urllib.request

BASE = "https://intervals.icu/api/v1"
RECORD = 20
SIZES = {0: 1, 1: 1, 2: 1, 3: 2, 4: 2, 5: 4, 6: 4, 7: 1, 8: 4, 9: 8, 10: 1, 11: 2, 12: 4, 13: 1, 14: 8, 15: 8, 16: 8}
FORMATS = {1: "b", 2: "B", 0: "B", 3: "h", 4: "H", 5: "i", 6: "I", 8: "f", 9: "d", 10: "B", 11: "H", 12: "I", 14: "q", 15: "Q", 16: "Q"}
INVALID = {0: 0xFF, 2: 0xFF, 4: 0xFFFF, 6: 0xFFFFFFFF, 1: 0x7F, 3: 0x7FFF, 5: 0x7FFFFFFF, 10: 0, 11: 0, 12: 0}


def get(path, key):
    request = urllib.request.Request(BASE + path)
    token = base64.b64encode(f"API_KEY:{key}".encode()).decode()
    request.add_header("Authorization", "Basic " + token)
    request.add_header("User-Agent", "curl/8.0")
    with urllib.request.urlopen(request, timeout=60) as response:
        return response.read()


def records_of(data):
    """The record messages of a FIT file, each a dict of field number to raw value."""
    if data[:2] == b"\x1f\x8b":
        data = gzip.decompress(data)
    if len(data) < 12 or data[8:12] != b".FIT":
        return None
    header = data[0]
    end = header + struct.unpack_from("<I", data, 4)[0]
    pos = header
    definitions = {}
    out = []
    while pos < end:
        head = data[pos]
        pos += 1
        if head & 0x80:
            local = (head >> 5) & 0x3
            is_definition = False
        else:
            local = head & 0x0F
            is_definition = bool(head & 0x40)
        if is_definition:
            big = data[pos + 1] == 1
            number = struct.unpack_from(">H" if big else "<H", data, pos + 2)[0]
            count = data[pos + 4]
            pos += 5
            fields = []
            for _ in range(count):
                fields.append((data[pos], data[pos + 1], data[pos + 2] & 0x1F))
                pos += 3
            developer = 0
            if head & 0x20:
                extra = data[pos]
                pos += 1
                for _ in range(extra):
                    developer += data[pos + 1]
                    pos += 3
            definitions[local] = (number, big, fields, developer)
            continue
        number, big, fields, developer = definitions[local]
        row = {}
        for field, size, base in fields:
            if number == RECORD and base in FORMATS and SIZES.get(base) == size:
                value = struct.unpack_from((">" if big else "<") + FORMATS[base], data, pos)[0]
                if INVALID.get(base) != value:
                    row[field] = value
            pos += size
        pos += developer
        if number == RECORD:
            out.append(row)
    return out


def series_of(records):
    """Heart rate, distance and altitude as the file holds them, one per record."""
    heart = [r.get(3) for r in records]
    distance = [r[5] / 100 if 5 in r else None for r in records]
    altitude = []
    for r in records:
        raw = r.get(78, r.get(2))
        altitude.append(raw / 5 - 500 if raw is not None else None)
    return {"heartrate": heart, "distance": distance, "altitude": altitude}


def agreement(file_values, served):
    """Share of samples both hold that are equal, and equal once the file's is rounded."""
    both = [(f, s) for f, s in zip(file_values, served) if f is not None and s is not None]
    if not both:
        return None
    exact = sum(1 for f, s in both if abs(f - s) < 1e-6)
    close = sum(1 for f, s in both if abs(f - s) <= 0.5 + 1e-6)
    return len(both), exact, close


def main():
    key = os.environ["API_KEY"]
    athlete = os.environ["ATHLETE_ID"]
    want = int(sys.argv[1]) if len(sys.argv) > 1 else 40
    listed = json.loads(get(f"/athlete/{athlete}/activities?oldest=2010-01-01&newest=2030-01-01", key))
    listed = [a for a in listed if a.get("id") and a.get("type")]
    step = max(1, len(listed) // want)
    sample = listed[::step][:want]
    print(f"activities listed {len(listed)}, sampled {len(sample)}")

    tally = {"no_file": 0, "not_fit": 0, "no_series": 0, "match": 0, "mismatch": 0}
    offsets = []
    kinds = {k: [0, 0, 0] for k in ("heartrate", "distance", "altitude")}
    for activity in sample:
        ident = activity["id"]
        try:
            body = get(f"/activity/{ident}/file", key)
        except urllib.error.HTTPError:
            tally["no_file"] += 1
            continue
        records = records_of(body) if body else None
        if records is None:
            tally["not_fit" if body else "no_file"] += 1
            continue
        try:
            served = json.loads(get(f"/activity/{ident}/streams?types=time,heartrate,distance,altitude", key))
        except urllib.error.HTTPError:
            tally["no_series"] += 1
            continue
        by_kind = {s["type"]: s["data"] for s in served}
        clock = by_kind.get("time")
        if not clock:
            tally["no_series"] += 1
            continue
        if len(clock) != len(records):
            tally["mismatch"] += 1
            offsets.append(len(records) - len(clock))
            continue
        tally["match"] += 1
        from_file = series_of(records)
        for kind, counts in kinds.items():
            result = agreement(from_file[kind], by_kind.get(kind) or [])
            if result:
                for i in range(3):
                    counts[i] += result[i]
        time.sleep(0.2)

    print("files against served samples:", json.dumps(tally))
    if offsets:
        offsets.sort()
        print("file records minus served samples, where they differ:", offsets)
    for kind, (both, exact, close) in kinds.items():
        if both:
            print(f"{kind}: {both} samples in both, {exact / both:.4f} equal, {close / both:.4f} within 0.5")


if __name__ == "__main__":
    main()
