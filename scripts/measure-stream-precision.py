#!/usr/bin/env python3
"""Measure the precision intervals.icu serves for every activity stream field.

Reads the athlete named by EXPO_PUBLIC_ATHLETE_ID / EXPO_PUBLIC_API_KEY (the
environment, or an env file given with --env). It lists the whole library,
takes a sample that covers every sport, source, device and stream type the
list names, and fetches each sampled activity's streams twice: once with no
`types` parameter, which answers what the server holds, and once naming those
types plus the computed ones in CANDIDATES with `includeDefaults=true`, which
answers what it will compute on request.

Numbers are read as the decimal text the server sent, never through a float,
so the decimals counted are the ones on the wire. Per field it prints:

  acts       sampled activities carrying the field
  samples    values seen, and how many were null
  decimals   the most decimals any value carried, trailing zeros dropped
  f32        whether every value is the shortest decimal naming a 32-bit float
  scale      the store's current counts per unit for the field
  inexact    values that do not read back equal after rounding to that scale
  10^k       the smallest power-of-ten scale at which every value is exact

`latlng` is reported as two fields, its latitudes (`data`) and longitudes
(`data2`), against the track grid, and each elevation against both the track
grid and the series scale, since an activity with no track stores it there.

Responses are cached under --cache. Nothing is written elsewhere.
"""

import argparse
import base64
import json
import os
import struct
import sys
import time
import urllib.error
import urllib.request
from collections import Counter, defaultdict
from decimal import Decimal
from pathlib import Path

API = "https://intervals.icu/api/v1"

# The request the engine makes today, and the scales its store rounds to.
ASKED_TODAY = (
    "time,distance,latlng,velocity_smooth,heartrate,watts,altitude,fixed_altitude,"
    "cadence,grade_smooth,temp,w_bal,ga_velocity"
).split(",")
SERIES_SCALE = {"velocity_smooth": 100, "ga_velocity": 100, "grade_smooth": 100, "distance": 10, "temp": 10}
TRACK_DEGREE_SCALE = 1_000_000
TRACK_ELEVATION_SCALE = 10

# Names the list endpoint never reports, because the server computes them or
# only some sensors produce them. The server refuses a request naming a type it
# does not know (422, "Invalid stream type"), so this is every name it accepted
# out of about 330 tried one at a time; it has no published list.
CANDIDATES = (
    "grade_smooth,w_bal,ga_velocity,fixed_watts,raw_watts,fixed_heartrate,raw_heartrate,"
    "moving,bearing,vertical_speed,dfa_a1,artifacts,smo2,thb,smo2_2,thb_2,"
    "core_temperature,skin_temperature,heat_strain_index,tidal_volume,lactate,strain,"
    "stride_length,leg_spring_stiffness,impact_loading_rate,flight_time,"
    "yaw,wind_speed,wind_gust,wind_deg,weather_temp,feels_like"
).split(",")


def read_env(path):
    env = dict(os.environ)
    if path and Path(path).exists():
        for line in Path(path).read_text().splitlines():
            if "=" in line and not line.lstrip().startswith("#"):
                key, value = line.split("=", 1)
                env.setdefault(key.strip(), value.strip().strip('"'))
    return env


def fetch(url, key, cache_file):
    """The response body as text, from the cache when it is there."""
    if cache_file.exists():
        return cache_file.read_text()
    token = base64.b64encode(f"API_KEY:{key}".encode()).decode()
    request = urllib.request.Request(url, headers={"Authorization": f"Basic {token}", "User-Agent": "curl/8"})
    for attempt in range(4):
        try:
            with urllib.request.urlopen(request, timeout=120) as response:
                body = response.read().decode()
            break
        except urllib.error.HTTPError as error:
            if error.code == 429 and attempt < 3:
                time.sleep(20 * (attempt + 1))
                continue
            body = json.dumps({"http_error": error.code})
            break
    cache_file.write_text(body)
    time.sleep(0.25)
    return body


def sample(activities, per_stratum, per_type):
    """Activity ids covering every stratum and every listed stream type."""
    chosen = {}
    strata = defaultdict(list)
    by_type = defaultdict(list)
    for a in activities:
        types = a.get("stream_types") or []
        stratum = (a.get("type"), a.get("source"), bool(a.get("trainer")), a.get("device_name"), a.get("file_type"))
        strata[stratum].append(a)
        for t in types:
            by_type[t].append(a)
    for group, count in ((strata, per_stratum), (by_type, per_type)):
        for members in group.values():
            members.sort(key=lambda a: a.get("start_date_local") or "")
            step = max(1, (len(members) - 1) // max(1, count - 1)) if count > 1 else len(members)
            picks = members[::step][:count] if count > 1 else members[-1:]
            for a in picks:
                chosen[a["id"]] = a
    return list(chosen.values())


def is_f32(value):
    """Whether the wire text is the shortest decimal that names a 32-bit float.

    A value served from a 32-bit float prints with at most nine significant
    digits, and the nearest 32-bit float prints back as the same decimal. Then
    the float's four bytes reproduce the wire value exactly.
    """
    try:
        nearest = struct.unpack("f", struct.pack("f", float(value)))[0]
    except OverflowError:
        return False
    for digits in range(1, 10):
        text = f"{nearest:.{digits}g}"
        if struct.unpack("f", struct.pack("f", float(text)))[0] == nearest:
            return Decimal(text) == value
    return False


def varint_len(n):
    zigzag = (n << 1) ^ (n >> 63)
    return max(1, (zigzag.bit_length() + 6) // 7)


def packed_bytes(values, scale):
    """Bytes of the store's delta varints for one series at `scale`."""
    total, prev = 0, 0
    for value in values:
        if value is None or isinstance(value, list):
            continue
        counts = round(float(value) * scale)
        total += varint_len(counts - prev)
        prev = counts
    return total


def decimals(value):
    exponent = value.normalize().as_tuple().exponent
    return max(0, -exponent)


class Field:
    def __init__(self):
        self.activities = set()
        self.samples = 0
        self.nulls = 0
        self.max_decimals = 0
        self.decimal_counts = Counter()
        self.all_f32 = True
        self.inexact = Counter()
        self.low = None
        self.high = None
        self.example = None
        self.arrays = 0
        self.other = 0
        self.bytes_now = 0
        self.bytes_exact = 0
        self.present = 0
        self.not_f32 = 0
        self.no_exact_scale = 0

    def add(self, activity_id, values, scales):
        self.activities.add(activity_id)
        scalars = [Decimal(v) for v in values if isinstance(v, (int, Decimal)) and not isinstance(v, bool)]
        if scalars:
            places = max(decimals(v) for v in scalars)
            self.present += len(scalars)
            self.bytes_now += packed_bytes(scalars, scales[0])
            # Past 2^53 counts a quantised sample no longer names one double.
            if max(abs(v) for v in scalars) * 10**places < 2**53:
                self.bytes_exact += packed_bytes(scalars, 10**places)
            else:
                self.no_exact_scale += 1
                self.bytes_exact += 4 * len(scalars)
        for value in values:
            if value is None:
                self.samples += 1
                self.nulls += 1
                continue
            if isinstance(value, list):
                # A sample that is itself a list: count it, then measure its members.
                self.samples += 1
                self.arrays += 1
                members = [Decimal(v) for v in value if isinstance(v, (int, Decimal))]
                for member in members:
                    self.measure(member, scales)
                continue
            if isinstance(value, (bool, str, dict)):
                self.samples += 1
                self.other += 1
                continue
            self.samples += 1
            self.measure(Decimal(value), scales)

    def measure(self, value, scales):
        places = decimals(value)
        self.decimal_counts[places] += 1
        if places > self.max_decimals:
            self.max_decimals = places
            self.example = value
        if not is_f32(value):
            self.not_f32 += 1
            self.all_f32 = False
        self.low = value if self.low is None or value < self.low else self.low
        self.high = value if self.high is None or value > self.high else self.high
        as_float = float(value)
        for scale in scales:
            # The store's own arithmetic: round to counts, divide back.
            if round(as_float * scale) / scale != as_float:
                self.inexact[scale] += 1


def scales_for(kind):
    if kind in ("latlng.lat", "latlng.lng"):
        return [TRACK_DEGREE_SCALE]
    if kind in ("altitude", "fixed_altitude"):
        return [TRACK_ELEVATION_SCALE, 1]
    return [SERIES_SCALE.get(kind, 1)]


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--env", help="env file holding the athlete id and API key")
    parser.add_argument("--cache", required=True, help="directory for cached responses")
    parser.add_argument("--per-stratum", type=int, default=1)
    parser.add_argument("--per-type", type=int, default=3)
    parser.add_argument("--oldest", default="2005-01-01")
    parser.add_argument("--newest", default="2030-01-01")
    args = parser.parse_args()

    env = read_env(args.env)
    key, athlete = env.get("EXPO_PUBLIC_API_KEY"), env.get("EXPO_PUBLIC_ATHLETE_ID")
    if not key or not athlete:
        sys.exit("EXPO_PUBLIC_API_KEY and EXPO_PUBLIC_ATHLETE_ID are required")
    cache = Path(args.cache)
    cache.mkdir(parents=True, exist_ok=True)

    listing = fetch(
        f"{API}/athlete/{athlete}/activities?oldest={args.oldest}&newest={args.newest}", key, cache / "activities.json"
    )
    activities = [a for a in json.loads(listing) if a.get("id")]
    listed = Counter(t for a in activities for t in (a.get("stream_types") or []))
    no_streams = sum(1 for a in activities if not a.get("stream_types"))
    print(f"library: {len(activities)} activities, {no_streams} with no stream types listed")
    print("listed stream types, activities carrying each:")
    for kind, count in listed.most_common():
        print(f"  {kind:28} {count:5}  {'' if kind in ASKED_TODAY else 'not asked today'}")

    chosen = sample(activities, args.per_stratum, args.per_type)
    print(f"\nsample: {len(chosen)} activities")
    for group, count in Counter((a.get("type"), a.get("source"), a.get("file_type")) for a in chosen).most_common():
        print(f"  {count:3}  {group}")

    named = sorted(set(listed) | set(ASKED_TODAY) | set(CANDIDATES))
    fields = defaultdict(Field)
    answered_named = Counter()
    answered_default = Counter()
    only_when_named = Counter()
    value_types = defaultdict(Counter)
    lengths_disagree = 0
    unstorable = Counter()
    all_null = Counter()
    failures = 0

    for a in chosen:
        activity_id = a["id"]
        default_body = fetch(f"{API}/activity/{activity_id}/streams", key, cache / f"{activity_id}-default.json")
        named_body = fetch(
            f"{API}/activity/{activity_id}/streams?types={','.join(named)}&includeDefaults=true", key, cache / f"{activity_id}-named.json"
        )
        default = json.loads(default_body, parse_float=Decimal)
        streams = json.loads(named_body, parse_float=Decimal)
        if not isinstance(default, list) or not isinstance(streams, list):
            failures += 1
            continue
        default_kinds = {s["type"] for s in default}
        for s in default:
            answered_default[s["type"]] += 1
        sizes = set()
        for s in streams:
            kind = s["type"]
            data = s.get("data") or []
            answered_named[kind] += 1
            if kind not in default_kinds:
                only_when_named[kind] += 1
            value_types[kind][(s.get("valueType"), bool(s.get("valueTypeIsArray")), bool(s.get("custom")))] += 1
            if s.get("allNull") or all(v is None for v in data):
                all_null[kind] += 1
            sizes.add(len(data))
            if kind == "latlng":
                lngs = s.get("data2") or []
                fields["latlng.lat"].add(activity_id, data, scales_for("latlng.lat"))
                fields["latlng.lng"].add(activity_id, lngs, scales_for("latlng.lng"))
                for lat, lng in zip(data, lngs):
                    if lat is None or lng is None:
                        unstorable["null"] += 1
                    elif not (-90 <= lat <= 90 and -180 <= lng <= 180):
                        unstorable["out of range"] += 1
                    elif lat == 0 and lng == 0:
                        unstorable["0,0"] += 1
                    else:
                        unstorable["kept"] += 1
            else:
                fields[kind].add(activity_id, data, scales_for(kind))
        # Streams the default answer holds that the named request did not return.
        for kind in default_kinds - {s["type"] for s in streams}:
            only_when_named[f"MISSING when named: {kind}"] += 1
        if len(sizes) > 1:
            lengths_disagree += 1

    print(f"\nfetched {len(chosen) - failures} of {len(chosen)}; {lengths_disagree} with series of differing length")
    print("\nstream types answered (sampled activities): by name / with no types parameter / only when named")
    for kind, count in answered_named.most_common():
        mark = "" if kind in ASKED_TODAY else "not asked today"
        shapes = ", ".join(f"{vt}{'[]' if arr else ''}{' custom' if custom else ''}" for (vt, arr, custom) in value_types[kind])
        print(
            f"  {kind:28} {count:4} {answered_default[kind]:4} {only_when_named[kind]:4}"
            f"  all-null in {all_null[kind]:3}  {shapes:14} {mark}"
        )
    for kind, count in only_when_named.items():
        if kind.startswith("MISSING"):
            print(f"  {kind}: {count}")
    never = [c for c in named if c not in answered_named]
    print(f"\nnamed and never answered: {', '.join(never)}")

    print("\nlatlng pairs:", dict(unstorable))
    print("\nfield                         acts   samples     nulls dec f32  scale   inexact (share)   10^k  range, example")
    for kind in sorted(fields, key=lambda k: (k not in ASKED_TODAY and not k.startswith("latlng"), k)):
        f = fields[kind]
        present = sum(f.decimal_counts.values())
        for scale in scales_for(kind):
            bad = f.inexact[scale]
            share = f"{100 * bad / present:.2f}%" if present else "-"
            print(
                f"{kind:28} {len(f.activities):5} {f.samples:9} {f.nulls:9} {f.max_decimals:3} "
                f"{'yes' if f.all_f32 else 'no ':3} {scale:7} {bad:9} {share:>8}  {f.max_decimals:3}  "
                f"{f.low}..{f.high}, {f.example}"
                + (f"  [{f.arrays} list samples]" if f.arrays else "")
                + (f"  [{f.other} non-numeric]" if f.other else "")
            )
        if f.present:
            print(
                f"{'':28} bytes/sample: {f.bytes_now / f.present:.2f} at today's scale, "
                f"{f.bytes_exact / f.present:.2f} at each series' own exact power of ten"
                f" ({f.no_exact_scale} series with none, counted at 4); not a 32-bit float: {f.not_f32}"
            )
        spread = ", ".join(f"{places}dp:{count}" for places, count in sorted(f.decimal_counts.items()))
        print(f"{'':28} decimals histogram: {spread}")


if __name__ == "__main__":
    main()
