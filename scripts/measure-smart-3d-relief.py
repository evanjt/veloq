#!/usr/bin/env python3
"""Census of route relief against route extent, for the smart 3D verdict.

For every GPS track with altitude it records the relief (highest less lowest,
and the 98th less the 2nd percentile), the ground diagonal of the track's
bounding box, and their ratio, then counts what a relief-over-extent cut would
draw in 3D beside the absolute floor used today.

Two sources:

  api      an intervals.icu account, read with the key and athlete id in the
           .env file named by --env (EXPO_PUBLIC_API_KEY, EXPO_PUBLIC_ATHLETE_ID)
  geolife  the GeoLife 1.3 public trajectories, labelled walk, run and bike
           legs only, from --geolife <Data directory>

Streams are cached under --cache, which must sit outside every repository:
the tracks are private. The per-track table is written there as CSV.

  python3 scripts/measure-smart-3d-relief.py api --env ../.env
  python3 scripts/measure-smart-3d-relief.py geolife --geolife <dir>/Data
  python3 scripts/measure-smart-3d-relief.py geolife --geolife <dir>/Data --dem

With --dem the GeoLife legs take their altitude from the terrarium terrain
tiles, since a logger's own altitude is noise of the size being measured.
"""

from __future__ import annotations

import argparse
import base64
import csv
import json
import math
import os
import sys
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from pathlib import Path

FLOOR_M = 30.0
CUTS = (0.02, 0.03, 0.04, 0.05, 0.06, 0.07, 0.08, 0.10)
USER_AGENT = 'Veloq research'
EARTH_M_PER_DEG = 111_320.0


def percentile(sorted_values: list[float], q: float) -> float:
    if not sorted_values:
        return math.nan
    pos = q * (len(sorted_values) - 1)
    lo = math.floor(pos)
    hi = math.ceil(pos)
    frac = pos - lo
    return sorted_values[lo] * (1 - frac) + sorted_values[hi] * frac


def track_metrics(lat: list[float], lng: list[float], alt: list[float]) -> dict | None:
    """Relief and extent of one track. Points lacking any of the three are dropped."""
    pts = [
        (a, b, c)
        for a, b, c in zip(lat, lng, alt)
        if a is not None and b is not None and c is not None
        and math.isfinite(a) and math.isfinite(b) and math.isfinite(c)
    ]
    if len(pts) < 2:
        return None
    lats = [p[0] for p in pts]
    lngs = [p[1] for p in pts]
    alts = sorted(p[2] for p in pts)
    mid_lat = (min(lats) + max(lats)) / 2
    height_m = (max(lats) - min(lats)) * EARTH_M_PER_DEG
    width_m = (max(lngs) - min(lngs)) * EARTH_M_PER_DEG * math.cos(math.radians(mid_lat))
    diagonal_m = math.hypot(height_m, width_m)
    path_m = 0.0
    scale = math.cos(math.radians(mid_lat))
    for i in range(1, len(pts)):
        dy = (pts[i][0] - pts[i - 1][0]) * EARTH_M_PER_DEG
        dx = (pts[i][1] - pts[i - 1][1]) * EARTH_M_PER_DEG * scale
        path_m += math.hypot(dx, dy)
    relief_raw = alts[-1] - alts[0]
    relief_p = percentile(alts, 0.98) - percentile(alts, 0.02)
    # The preview line the feed card judges holds about 100 points.
    step = max(1, len(pts) // 100)
    thin = sorted(p[2] for p in pts[::step])
    relief_thin_p = percentile(thin, 0.98) - percentile(thin, 0.02)
    return {
        'points': len(pts),
        'relief_raw_m': relief_raw,
        'relief_p_m': relief_p,
        'relief_thin_p_m': relief_thin_p,
        'diagonal_m': diagonal_m,
        'path_m': path_m,
        'ratio_raw': relief_raw / diagonal_m if diagonal_m > 0 else math.nan,
        'ratio_p': relief_p / diagonal_m if diagonal_m > 0 else math.nan,
        'ratio_thin_p': relief_thin_p / diagonal_m if diagonal_m > 0 else math.nan,
    }


def gain_prefilter(gain: float, distance_m: float) -> bool:
    """The verdict today when no altitude has loaded: 30 m of gain and 3 m per km."""
    if gain is None or not math.isfinite(gain) or gain < FLOOR_M:
        return False
    if distance_m is not None and math.isfinite(distance_m) and distance_m > 1000:
        if gain / (distance_m / 1000) < 3:
            return False
    return True


# ---------------------------------------------------------------- api source


def read_env(path: Path) -> dict[str, str]:
    out = {}
    for line in path.read_text().splitlines():
        if '=' in line and not line.lstrip().startswith('#'):
            key, value = line.split('=', 1)
            out[key.strip()] = value.strip().strip('"').strip("'")
    return out


def api_get(url: str, key: str, tries: int = 4):
    token = base64.b64encode(f'API_KEY:{key}'.encode()).decode()
    request = urllib.request.Request(
        url, headers={'Authorization': f'Basic {token}', 'User-Agent': USER_AGENT}
    )
    for attempt in range(tries):
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                return json.loads(response.read())
        except urllib.error.HTTPError as error:
            if error.code in (429, 500, 502, 503, 504) and attempt + 1 < tries:
                time.sleep(5 * (attempt + 1))
                continue
            if error.code in (404, 422):
                return None
            raise
        except (urllib.error.URLError, TimeoutError):
            if attempt + 1 < tries:
                time.sleep(5 * (attempt + 1))
                continue
            raise
    return None


def api_rows(env_path: Path, cache: Path) -> list[dict]:
    env = read_env(env_path)
    key = env['EXPO_PUBLIC_API_KEY']
    athlete = env['EXPO_PUBLIC_ATHLETE_ID']
    base = 'https://intervals.icu/api/v1'
    listing_path = cache / 'activities.json'
    if listing_path.exists():
        listing = json.loads(listing_path.read_text())
    else:
        today = datetime.now().strftime('%Y-%m-%d')
        listing = api_get(f'{base}/athlete/{athlete}/activities?oldest=1900-01-01&newest={today}', key)
        listing_path.write_text(json.dumps(listing))
    with_gps = [a for a in listing if 'latlng' in (a.get('stream_types') or [])]
    print(f'activities {len(listing)}, advertising latlng {len(with_gps)}', file=sys.stderr)

    streams_dir = cache / 'streams'
    streams_dir.mkdir(exist_ok=True)

    def fetch(activity: dict):
        path = streams_dir / f"{activity['id']}.json"
        if not path.exists():
            data = api_get(
                f"{base}/activity/{activity['id']}/streams.json?types=latlng,altitude,fixed_altitude",
                key,
            )
            path.write_text(json.dumps(data))
        return activity, json.loads(path.read_text())

    rows = []
    with ThreadPoolExecutor(max_workers=4) as pool:
        for activity, streams in pool.map(fetch, with_gps):
            by_type = {s['type']: s for s in (streams or [])}
            latlng = by_type.get('latlng')
            # The app prefers the corrected altitude when the source carries it.
            alt_stream = by_type.get('fixed_altitude') or by_type.get('altitude')
            if not latlng or not alt_stream or not latlng.get('data2'):
                continue
            metrics = track_metrics(latlng['data'], latlng['data2'], alt_stream['data'])
            if not metrics:
                continue
            gain = activity.get('total_elevation_gain')
            distance = activity.get('distance')
            rows.append({
                'id': activity['id'],
                'sport': activity.get('type'),
                'date': (activity.get('start_date_local') or '')[:10],
                'gain_m': gain if gain is not None else math.nan,
                'distance_m': distance if distance is not None else math.nan,
                'alt_source': alt_stream['type'],
                **metrics,
            })
    return rows


# ------------------------------------------------------------ geolife source


TERRAIN_TEMPLATE = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'
DEM_ZOOM = 12


class Dem:
    """Ground elevation from the terrarium tiles the 3D drape is drawn from."""

    def __init__(self, cache: Path):
        self.cache = cache / 'dem'
        self.cache.mkdir(parents=True, exist_ok=True)
        self.tiles: dict[tuple[int, int], object] = {}

    @staticmethod
    def locate(lat: float, lng: float) -> tuple[int, int, int, int]:
        n = 2 ** DEM_ZOOM
        x = (lng + 180) / 360 * n
        y = (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n
        return int(x), int(y), min(255, int((x % 1) * 256)), min(255, int((y % 1) * 256))

    def fetch(self, key: tuple[int, int]) -> None:
        path = self.cache / f'{DEM_ZOOM}-{key[0]}-{key[1]}.png'
        if path.exists():
            return
        url = TERRAIN_TEMPLATE.format(z=DEM_ZOOM, x=key[0], y=key[1])
        request = urllib.request.Request(url, headers={'User-Agent': USER_AGENT})
        for attempt in range(3):
            try:
                with urllib.request.urlopen(request, timeout=60) as response:
                    path.write_bytes(response.read())
                return
            except (urllib.error.URLError, TimeoutError):
                time.sleep(2 * (attempt + 1))

    def prefetch(self, keys: set[tuple[int, int]]) -> None:
        with ThreadPoolExecutor(max_workers=8) as pool:
            list(pool.map(self.fetch, keys))

    def elevation(self, lat: float, lng: float) -> float | None:
        from PIL import Image
        x, y, px, py = self.locate(lat, lng)
        if (x, y) not in self.tiles:
            path = self.cache / f'{DEM_ZOOM}-{x}-{y}.png'
            self.tiles[(x, y)] = Image.open(path).convert('RGB').load() if path.exists() else None
        tile = self.tiles[(x, y)]
        if tile is None:
            return None
        r, g, b = tile[px, py]
        return r * 256 + g + b / 256 - 32768


def geolife_rows(data_dir: Path, dem: Dem | None = None) -> list[dict]:
    rows = []
    kept_legs = []
    wanted = {'walk', 'run', 'bike'}
    for user_dir in sorted(data_dir.iterdir()):
        labels_path = user_dir / 'labels.txt'
        if not labels_path.exists():
            continue
        legs = []
        for line in labels_path.read_text().splitlines()[1:]:
            parts = line.split('\t')
            if len(parts) != 3 or parts[2] not in wanted:
                continue
            start = datetime.strptime(parts[0], '%Y/%m/%d %H:%M:%S')
            end = datetime.strptime(parts[1], '%Y/%m/%d %H:%M:%S')
            legs.append((start, end, parts[2]))
        if not legs:
            continue
        points = []
        for plt in sorted((user_dir / 'Trajectory').glob('*.plt')):
            for line in plt.read_text().splitlines()[6:]:
                f = line.split(',')
                if len(f) < 7:
                    continue
                altitude_ft = float(f[3])
                when = datetime.strptime(f'{f[5]} {f[6]}', '%Y-%m-%d %H:%M:%S')
                points.append((when, float(f[0]), float(f[1]),
                               None if altitude_ft == -777 else altitude_ft * 0.3048))
        points.sort(key=lambda p: p[0])
        times = [p[0] for p in points]
        import bisect
        for index, (start, end, mode) in enumerate(legs):
            lo = bisect.bisect_left(times, start)
            hi = bisect.bisect_right(times, end)
            leg = points[lo:hi]
            if len(leg) < 60:
                continue
            metrics = track_metrics([p[1] for p in leg], [p[2] for p in leg], [p[3] for p in leg])
            if not metrics or metrics['path_m'] < 1000 or metrics['diagonal_m'] > 300_000:
                continue
            rows.append({
                'id': f'{user_dir.name}-{index}',
                'sport': mode,
                'date': start.strftime('%Y-%m-%d'),
                'gain_m': math.nan,
                'distance_m': metrics['path_m'],
                'alt_source': 'gps',
                **metrics,
            })
            stride = max(1, len(leg) // 400)
            kept_legs.append([(p[1], p[2]) for p in leg[::stride]])
    if dem is None:
        return rows
    # The same legs with the ground under them in place of the logger's altitude.
    dem.prefetch({Dem.locate(lat, lng)[:2] for leg in kept_legs for lat, lng in leg})
    ground_rows = []
    for row, leg in zip(rows, kept_legs):
        ground = [dem.elevation(lat, lng) for lat, lng in leg]
        metrics = track_metrics([p[0] for p in leg], [p[1] for p in leg], ground)
        if not metrics:
            continue
        ground_rows.append({
            **row,
            'alt_source': 'dem',
            'gps_relief_p_m': row['relief_p_m'],
            'gps_ratio_p': row['ratio_p'],
            **metrics,
            'path_m': row['path_m'],
        })
    return ground_rows


# ------------------------------------------------------------------ report


def report(rows: list[dict], near: tuple[float, float], list_ids: bool) -> None:
    n = len(rows)
    print(f'\ntracks measured: {n}')
    by_sport: dict[str, list[dict]] = {}
    for row in rows:
        by_sport.setdefault(row['sport'] or '?', []).append(row)

    def passes(row, cut, key='ratio_p', relief='relief_p_m'):
        return row[relief] >= FLOOR_M and row[key] >= cut

    today = [r for r in rows if r['relief_raw_m'] >= FLOOR_M]
    print(f'3D today (raw relief >= {FLOOR_M:.0f} m): {len(today)} of {n}')
    floor_p = [r for r in rows if r['relief_p_m'] >= FLOOR_M]
    print(f'percentile relief >= {FLOOR_M:.0f} m: {len(floor_p)} of {n}')

    print('\ncut    3D   of  share   by sport (3D/total)')
    for cut in CUTS:
        kept = [r for r in rows if passes(r, cut)]
        sports = '  '.join(
            f'{s} {sum(1 for r in rs if passes(r, cut))}/{len(rs)}'
            for s, rs in sorted(by_sport.items(), key=lambda kv: -len(kv[1]))[:8]
        )
        print(f'{cut:.2f}  {len(kept):4d}  {n:4d}  {len(kept) / n:5.1%}   {sports}')

    ratios = sorted(r['ratio_p'] for r in floor_p if math.isfinite(r['ratio_p']))
    print('\nratio distribution among tracks over the floor (percentile relief / diagonal):')
    print('  ' + '  '.join(f'p{int(q * 100)}={percentile(ratios, q):.3f}' for q in (0.1, 0.25, 0.5, 0.75, 0.9)))
    print('  histogram, bins of 0.01 up to 0.15:')
    for b in range(15):
        lo, hi = b / 100, (b + 1) / 100
        count = sum(1 for x in ratios if lo <= x < hi)
        print(f'    {lo:.2f}-{hi:.2f} {count:4d} {"#" * min(count, 70)}')
    print(f'    >=0.15    {sum(1 for x in ratios if x >= 0.15):4d}')

    # One bad sample: tracks whose verdict at 0.05 differs between raw and percentile relief.
    flips = [r for r in rows if passes(r, 0.05, 'ratio_raw', 'relief_raw_m') != passes(r, 0.05)]
    print(f'\nverdict at 0.05 differs between raw and percentile relief: {len(flips)}')
    thin_flips = [r for r in rows if passes(r, 0.05, 'ratio_thin_p', 'relief_thin_p_m') != passes(r, 0.05)]
    print(f'verdict at 0.05 differs between the full track and a 100-point thinning: {len(thin_flips)}')

    # Long steady climbs a ratio cut sends flat.
    for relief_min in (150, 200, 300):
        flat_climbs = [r for r in rows if r['relief_p_m'] >= relief_min and r['ratio_p'] < 0.05]
        print(f'relief >= {relief_min} m and flat at 0.05: {len(flat_climbs)}'
              f' (of which ratio >= 0.03: {sum(1 for r in flat_climbs if r["ratio_p"] >= 0.03)},'
              f' >= 0.04: {sum(1 for r in flat_climbs if r["ratio_p"] >= 0.04)})')

    # The gain prefilter against the altitude verdict, per cut and per candidate rate.
    with_gain = [r for r in rows if math.isfinite(r['gain_m']) and math.isfinite(r['distance_m'])]
    if with_gain:
        print(f'\ngain prefilter against the altitude verdict, {len(with_gain)} tracks with gain and distance')
        print('  today (30 m, 3 m/km) against today\'s verdict:', confusion(
            with_gain, lambda r: gain_prefilter(r['gain_m'], r['distance_m']),
            lambda r: r['relief_raw_m'] >= FLOOR_M))
        for cut in (0.04, 0.05, 0.06):
            print(f'  cut {cut:.2f}:')
            print('    today\'s prefilter:        ', confusion(
                with_gain, lambda r: gain_prefilter(r['gain_m'], r['distance_m']),
                lambda r: passes(r, cut)))
            for rate in (5, 8, 10, 12, 15, 20, 25, 30):
                def pre(r, rate=rate):
                    if r['gain_m'] < FLOOR_M:
                        return False
                    return r['gain_m'] / max(r['distance_m'] / 1000, 0.001) >= rate
                print(f'    gain >= 30 m and {rate:2d} m/km: ', confusion(with_gain, pre, lambda r: passes(r, cut)))

    lo, hi = near
    band = sorted((r for r in floor_p if lo <= r['ratio_p'] < hi), key=lambda r: r['ratio_p'])
    print(f'\ntracks over the floor with ratio in [{lo}, {hi}): {len(band)}')
    print('  ratio  relief_m  diag_km  path_km  gain_m  sport' + ('  id' if list_ids else ''))
    for r in band:
        print(f"  {r['ratio_p']:.3f}  {r['relief_p_m']:7.0f}  {r['diagonal_m'] / 1000:7.1f}  "
              f"{r['path_m'] / 1000:7.1f}  {r['gain_m']:6.0f}  {r['sport']}"
              + (f"  {r['id']}" if list_ids else ''))


def confusion(rows, predicted, actual) -> str:
    tp = sum(1 for r in rows if predicted(r) and actual(r))
    fp = sum(1 for r in rows if predicted(r) and not actual(r))
    fn = sum(1 for r in rows if not predicted(r) and actual(r))
    tn = sum(1 for r in rows if not predicted(r) and not actual(r))
    return f'both 3D {tp:4d}  prefilter only {fp:4d}  altitude only {fn:4d}  both flat {tn:4d}  disagree {(fp + fn) / len(rows):5.1%}'


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('source', choices=('api', 'geolife'))
    parser.add_argument('--env', type=Path, default=Path('../.env'))
    parser.add_argument('--geolife', type=Path)
    parser.add_argument('--cache', type=Path, default=Path('/tmp/smart-3d-relief-cache'))
    parser.add_argument('--near', type=float, nargs=2, default=(0.035, 0.065))
    parser.add_argument('--dem', action='store_true',
                        help='geolife: take altitude from the terrain tiles, not the logger')
    parser.add_argument('--ids', action='store_true', help='print activity ids in the near-cut list')
    args = parser.parse_args()

    repo = Path(__file__).resolve().parent.parent
    if repo in args.cache.resolve().parents or args.cache.resolve() == repo:
        sys.exit('the cache holds private tracks and must sit outside the repository')
    cache = args.cache / args.source
    cache.mkdir(parents=True, exist_ok=True)

    if args.source == 'api':
        rows = api_rows(args.env, cache)
    else:
        if not args.geolife:
            sys.exit('--geolife <Data directory> is required')
        rows = geolife_rows(args.geolife, Dem(args.cache) if args.dem else None)

    if not rows:
        sys.exit('no tracks measured')
    table = cache / ('tracks-dem.csv' if args.dem else 'tracks.csv')
    with table.open('w', newline='') as handle:
        writer = csv.DictWriter(handle, fieldnames=list(rows[0].keys()))
        writer.writeheader()
        writer.writerows(rows)
    print(f'table: {table}', file=sys.stderr)
    report(rows, tuple(args.near), args.ids)


if __name__ == '__main__':
    main()
