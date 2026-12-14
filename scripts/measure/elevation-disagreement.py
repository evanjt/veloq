#!/usr/bin/env python3
"""
Compare the device altitude series with the corrected one across a library,
for each figure the engine derives from stored track elevation.

Fetches time, latlng, distance, altitude, fixed_altitude and grade_smooth for
every activity in the Ride and Run climbing families from intervals.icu with
the key in the root .env, keeps the streams in the scratchpad only, and
reports:

- which activities carry a corrected series that differs from the device one,
  against the activity's own correction flag, device and date;
- the six climbing window bests on each series under the engine's rules (net
  endpoint gain over the shortest run spanning the window, refused on a
  missing elevation, a step over 10 s or a step over 5 m/s), as a per-activity
  ratio of device to corrected, and the library holders under each ranking;
- elevation gain by the track rule (three-point mean, 3 m hysteresis) on each
  series against the upstream summary gain;
- the steepest grade held over 300 m and the grade of fixed 500 m slices on
  each series, and which series the upstream grade stream follows;
- loop closure on each series for activities ending where they began.

Usage: python3 -I scripts/measure/elevation-disagreement.py [--cache DIR]
"""

import argparse
import base64
import json
import math
import os
import sys
import time as clock
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
import requests

ROOT = Path(__file__).resolve().parents[2].parent
ENV = ROOT / ".env"
BASE = "https://intervals.icu/api/v1"
WINDOWS = [15, 30, 60, 300, 600, 1200]
MAX_STEP_S = 10
CAP = 5.0
HYSTERESIS_M = 3.0
SUSTAIN_M = 300.0
SLICE_M = 500.0
PERIOD_DAYS = {"7 d": 7, "30 d": 30, "90 d": 90, "180 d": 180, "365 d": 365, "all": 0}
TYPES = "time,latlng,distance,altitude,fixed_altitude,grade_smooth"

CYCLING = ["Ride", "MountainBikeRide", "GravelRide", "TrackRide", "Cyclocross",
           "Handcycle", "Velomobile"]
RUNNING = ["Run", "TrailRun"]
FAMILIES = {"Ride": CYCLING, "Run": RUNNING}


def env_value(key):
    for line in ENV.read_text().splitlines():
        if line.startswith(key + "="):
            return line.split("=", 1)[1].strip().strip('"')
    sys.exit(f"missing {key} in {ENV}")


def session():
    creds = base64.b64encode(f"API_KEY:{env_value('EXPO_PUBLIC_API_KEY')}".encode()).decode()
    s = requests.Session()
    s.headers.update({
        "Authorization": f"Basic {creds}",
        "Accept": "application/json",
        "User-Agent": "veloq-measure/1.0",
    })
    return s


def fetch_json(s, url, params=None):
    for attempt in range(5):
        r = s.get(url, params=params, timeout=60)
        if r.status_code == 429:
            clock.sleep(5 * (attempt + 1))
            continue
        if r.status_code == 404:
            return None
        r.raise_for_status()
        return r.json()
    r.raise_for_status()


def streams_for(s, cache, aid):
    path = cache / f"{aid}.json"
    if path.exists():
        return json.loads(path.read_text())
    body = fetch_json(s, f"{BASE}/activity/{aid}/streams", {"types": TYPES})
    path.write_text(json.dumps(body if body is not None else []))
    clock.sleep(0.15)
    return body


def is_storable(lat, lng):
    return (isinstance(lat, (int, float)) and isinstance(lng, (int, float))
            and math.isfinite(lat) and math.isfinite(lng)
            and -90 <= lat <= 90 and -180 <= lng <= 180 and not (lat == 0 and lng == 0))


def column(stream, mask, n):
    data = (stream or {}).get("data") or []
    if len(data) < n:
        return None
    return np.array([float(data[i]) if isinstance(data[i], (int, float)) else np.nan
                     for i in mask], dtype=np.float64)


def parse(body):
    """Both elevation series on the stored track's index space, or None."""
    by = {s.get("type"): s for s in body or []}
    latlng, tm = by.get("latlng"), by.get("time")
    if not latlng or not tm:
        return None
    lats, lngs = latlng.get("data") or [], latlng.get("data2") or []
    n = min(len(lats), len(lngs))
    mask = [i for i in range(n) if is_storable(lats[i], lngs[i])]
    if len(mask) < 2 or len(tm["data"]) < n:
        return None
    t = np.array([int(tm["data"][i]) if isinstance(tm["data"][i], (int, float)) else 0
                  for i in mask], dtype=np.int64)
    lat = np.array([lats[i] for i in mask], dtype=np.float64)
    lng = np.array([lngs[i] for i in mask], dtype=np.float64)
    return {
        "t": t, "lat": lat, "lng": lng,
        "fixed": column(by.get("fixed_altitude"), mask, n),
        "device": column(by.get("altitude"), mask, n),
        "grade": column(by.get("grade_smooth"), mask, n),
    }


def usable(e):
    return e is not None and bool(np.isfinite(e).any())


def haversine(lat, lng):
    r = 6371000.0
    p1, p2 = np.radians(lat[:-1]), np.radians(lat[1:])
    dp = p2 - p1
    dl = np.radians(lng[1:] - lng[:-1])
    a = np.sin(dp / 2) ** 2 + np.cos(p1) * np.cos(p2) * np.sin(dl / 2) ** 2
    return 2 * r * np.arcsin(np.sqrt(a))


def best_windows(t, e):
    """{w: (vam, i, j)} under the engine's window rules."""
    n = len(t)
    d = np.diff(t)
    ok = (d > 0) & (d <= MAX_STEP_S)
    both = np.isfinite(e[1:]) & np.isfinite(e[:-1])
    with np.errstate(divide="ignore", invalid="ignore"):
        rate = np.abs(np.diff(e)) / d
    ok &= ~(both & ok & (rate > CAP))
    bad_pt = np.concatenate([[0], np.cumsum(~np.isfinite(e))])
    bad_st = np.concatenate([[0], np.cumsum(~ok)])
    out = {}
    for w in WINDOWS:
        j = np.searchsorted(t, t + w, side="left")
        i = np.arange(n)
        keep = j < n
        i, j = i[keep], j[keep]
        keep = (t[j] > t[i]) & (bad_pt[j + 1] - bad_pt[i] == 0) & (bad_st[j] - bad_st[i] == 0)
        i, j = i[keep], j[keep]
        if len(i) == 0:
            continue
        vam = (e[j] - e[i]) / (t[j] - t[i]) * 3600.0
        k = int(np.argmax(vam))
        out[w] = (float(vam[k]), int(i[k]), int(j[k]))
    return out


def smooth3(e):
    n = len(e)
    out = np.empty(n)
    for i in range(n):
        lo, hi = max(0, i - 1), min(n - 1, i + 1)
        out[i] = e[lo:hi + 1].mean()
    return out


def track_gain(e):
    """Gain and loss by the track rule, or None under 90 % coverage."""
    fin = e[np.isfinite(e)]
    if len(e) < 2 or len(fin) < 0.9 * len(e) or len(fin) < 2:
        return None
    c = np.concatenate([[0.0], np.cumsum(fin)])
    n = len(fin)
    idx = np.arange(n)
    lo, hi = np.maximum(idx - 1, 0), np.minimum(idx + 1, n - 1)
    sm = (c[hi + 1] - c[lo]) / (hi - lo + 1)
    gain = loss = 0.0
    anchor = sm[0]
    for v in sm[1:]:
        d = v - anchor
        if d >= HYSTERESIS_M:
            gain += d
            anchor = v
        elif d <= -HYSTERESIS_M:
            loss -= d
            anchor = v
    return gain, loss


def max_sustained_grade(cum, e):
    fin = np.isfinite(e)
    if fin.sum() < 2:
        return None
    n = len(e)
    z = np.where(fin, e, 0.0)
    c = np.concatenate([[0.0], np.cumsum(z)])
    k = np.concatenate([[0], np.cumsum(fin)])
    idx = np.arange(n)
    lo, hi = np.maximum(idx - 1, 0), np.minimum(idx + 1, n - 1)
    cnt = k[hi + 1] - k[lo]
    with np.errstate(invalid="ignore", divide="ignore"):
        sm = np.where(cnt > 0, (c[hi + 1] - c[lo]) / cnt, np.nan)
    total = cum[-1]
    window = min(SUSTAIN_M, max(total, 1.0))
    i = idx[cum + window <= total + 1e-9]
    if len(i) == 0:
        return 0.0
    j = np.minimum(np.searchsorted(cum, cum[i] + window, side="left"), n - 1)
    d = cum[j] - cum[i]
    with np.errstate(invalid="ignore", divide="ignore"):
        g = np.abs(sm[j] - sm[i]) / d * 100.0
    g = g[(d > 1.0) & np.isfinite(g)]
    return float(g.max()) if len(g) else 0.0


def slice_grades(cum, e):
    """Net grade (%) of each consecutive 500 m slice."""
    edges = np.arange(0.0, cum[-1], SLICE_M)
    idx = np.searchsorted(cum, edges, side="left")
    idx = idx[idx < len(e)]
    out = []
    for a, b in zip(idx[:-1], idx[1:]):
        if b > a and np.isfinite(e[a]) and np.isfinite(e[b]) and cum[b] - cum[a] > 1.0:
            out.append((e[b] - e[a]) / (cum[b] - cum[a]) * 100.0)
        else:
            out.append(np.nan)
    return np.array(out)


def pct(a, q):
    a = np.asarray(a, dtype=float)
    a = a[np.isfinite(a)]
    return float(np.percentile(a, q)) if len(a) else float("nan")


def dist_row(a):
    return f"{pct(a, 50):.2f} | {pct(a, 90):.2f} | {np.nanmax(a) if len(a) else float('nan'):.2f}"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--cache", default=f"/tmp/claude-{os.getuid()}/elevation-disagreement")
    args = ap.parse_args()
    cache = Path(args.cache)
    cache.mkdir(parents=True, exist_ok=True)

    s = session()
    athlete = env_value("EXPO_PUBLIC_ATHLETE_ID")
    acts = fetch_json(s, f"{BASE}/athlete/{athlete}/activities",
                      {"oldest": "2000-01-01T00:00:00", "limit": 5000})
    settings = fetch_json(s, f"{BASE}/athlete/{athlete}/sport-settings") or []
    print("Sport settings, elevation_correction by sport types:")
    for st in settings:
        print(f"  {st.get('types')}: {st.get('elevation_correction')}")

    now = datetime.now(timezone.utc)
    eligible = [(fam, a) for a in acts for fam, sports in FAMILIES.items()
                if a.get("type") in sports]
    rows = []
    for k, (fam, a) in enumerate(eligible, 1):
        p = parse(streams_for(s, cache, a["id"]))
        if k % 100 == 0:
            print(f"  {k}/{len(eligible)}", file=sys.stderr)
        if p is None:
            continue
        start = datetime.fromisoformat(a["start_date"].replace("Z", "+00:00"))
        if start.tzinfo is None:
            start = start.replace(tzinfo=timezone.utc)
        hav = haversine(p["lat"], p["lng"])
        p.update(fam=fam, id=a["id"], start=start, date=a["start_date_local"][:10],
                 flag=a.get("use_elevation_correction"), dev=a.get("device_name"),
                 up_gain=a.get("total_elevation_gain"), src=a.get("source"),
                 cum=np.concatenate([[0.0], np.cumsum(hav)]))
        hf, hd = usable(p["fixed"]), usable(p["device"])
        if hf and hd:
            both = np.isfinite(p["fixed"]) & np.isfinite(p["device"])
            same = float((np.abs(p["fixed"][both] - p["device"][both]) < 0.01).mean()) if both.any() else 0
            p["kind"] = "equal" if same > 0.95 else ("differs" if same < 0.05 else "mixed")
        elif hf:
            p["kind"] = "corrected only"
        elif hd:
            p["kind"] = "device only"
        else:
            p["kind"] = "neither"
        rows.append(p)

    print(f"\nLibrary: {len(acts)} activities, {len(eligible)} in the Ride and Run climbing "
          f"families, {len(rows)} with a track. Run {now:%Y-%m-%d}.")

    print("\n## Which series the corrected stream is\n")
    c = Counter((r["fam"], r["kind"], r["flag"]) for r in rows)
    print("| family | corrected stream | use_elevation_correction | activities |\n|---|---|---|---|")
    for k in sorted(c, key=str):
        print(f"| {k[0]} | {k[1]} | {k[2]} | {c[k]} |")
    c = Counter((r["fam"], r["kind"], r["dev"], r["date"][:7] >= "2025-12") for r in rows)
    print("\n| family | corrected stream | device | from 2025-12 | activities |\n|---|---|---|---|---|")
    for k in sorted(c, key=str):
        print(f"| {k[0]} | {k[1]} | {k[2]} | {k[3]} | {c[k]} |")
    diff = [r for r in rows if r["kind"] in ("differs", "mixed")]
    if diff:
        print(f"\nDiffering: {len(diff)}, first {min(r['date'] for r in diff)}, "
              f"last {max(r['date'] for r in diff)}.")
        for fam in FAMILIES:
            eq_after = [r for r in rows if r["fam"] == fam and r["kind"] == "equal"
                        and r["date"] >= min(x["date"] for x in diff)]
            print(f"{fam}: {len(eq_after)} equal-series activities on or after the first differing one"
                  + (f", last {max(r['date'] for r in eq_after)}" if eq_after else ""))
        ints = [r for r in diff if np.all(r["fixed"][np.isfinite(r["fixed"])]
                                          == np.round(r["fixed"][np.isfinite(r["fixed"])]))]
        print(f"Whole-metre corrected series: {len(ints)}"
              + (f", {min(r['date'] for r in ints)} to {max(r['date'] for r in ints)}" if ints else ""))
        off = [float(np.nanmedian(np.abs(r["fixed"] - r["device"]))) for r in diff]
        print(f"Median absolute offset between the series, per activity (m): median {pct(off, 50):.1f}, "
              f"p90 {pct(off, 90):.1f}, max {max(off):.1f}")

    for r in rows:
        r["bf"] = best_windows(r["t"], r["fixed"]) if usable(r["fixed"]) else {}
        r["bd"] = best_windows(r["t"], r["device"]) if usable(r["device"]) else {}

    print("\n## Climbing window bests, device over corrected, activities whose series differ\n")
    print("| family | window | n | median | p90 | max | p10 | within 5 % | within 10 % | "
          "device best is no climb |\n|---|---|---|---|---|---|---|---|---|---|")
    for fam in FAMILIES:
        for w in WINDOWS:
            ratio, noclimb = [], 0
            for r in diff:
                if r["fam"] != fam or w not in r["bf"] or w not in r["bd"]:
                    continue
                f, d = r["bf"][w][0], r["bd"][w][0]
                if f <= 0:
                    continue
                if d <= 0:
                    noclimb += 1
                ratio.append(d / f)
            if not ratio:
                continue
            a = np.array(ratio)
            print(f"| {fam} | {w} s | {len(a)} | {pct(a, 50):.2f} | {pct(a, 90):.2f} | {a.max():.2f} | "
                  f"{pct(a, 10):.2f} | {(np.abs(a - 1) <= 0.05).mean() * 100:.0f} % | "
                  f"{(np.abs(a - 1) <= 0.10).mean() * 100:.0f} % | {noclimb} |")

    print("\nSame window, both series: gain the device shows over the corrected best's own samples, "
          "as a share of the corrected gain\n")
    print("| family | window | n | median | p10 | p90 | device gain under half | device shows a descent |\n"
          "|---|---|---|---|---|---|---|---|")
    for fam in FAMILIES:
        for w in WINDOWS:
            share = []
            for r in diff:
                if r["fam"] != fam or w not in r["bf"]:
                    continue
                v, i, j = r["bf"][w]
                gf = r["fixed"][j] - r["fixed"][i]
                gd = r["device"][j] - r["device"][i]
                if gf > 0 and np.isfinite(gd):
                    share.append(gd / gf)
            if share:
                a = np.array(share)
                print(f"| {fam} | {w} s | {len(a)} | {pct(a, 50):.2f} | {pct(a, 10):.2f} | {pct(a, 90):.2f} | "
                      f"{(a < 0.5).mean() * 100:.0f} % | {(a < 0).mean() * 100:.0f} % |")

    print("\n## Library holders under each ranking\n")
    rankings = {
        "today (corrected stream)": lambda r: r["bf"],
        "device stream alone": lambda r: r["bd"],
        "corrected only where it equals the device": lambda r: r["bf"] if r["kind"] == "equal" else {},
    }
    changed = Counter()
    cells = 0
    print("| family | period | window | today | device alone | equal-only |\n|---|---|---|---|---|---|")
    for fam in FAMILIES:
        for pname, days in PERIOD_DAYS.items():
            since = now - timedelta(days=days) if days else None
            pool = [r for r in rows if r["fam"] == fam and (since is None or r["start"] >= since)]
            for w in WINDOWS:
                held = {}
                for name, pick in rankings.items():
                    cands = [(pick(r)[w][0], r["id"]) for r in pool if w in pick(r)]
                    held[name] = max(cands) if cands else None
                if held["today (corrected stream)"] is None:
                    continue
                cells += 1
                base = held["today (corrected stream)"]
                txt = []
                for name in rankings:
                    h = held[name]
                    if h is None:
                        txt.append("none")
                        changed[(fam, name)] += 1
                    else:
                        txt.append(f"{h[0]:.0f} m/h {h[1]}")
                        if h[1] != base[1]:
                            changed[(fam, name)] += 1
                print(f"| {fam} | {pname} | {w} s | " + " | ".join(txt) + " |")
    print(f"\n{cells} family, period and window cells hold a best today. Holder differs from today's:")
    for k, v in sorted(changed.items()):
        print(f"  {k[0]}, {k[1]}: {v}")
    for fam in FAMILIES:
        n = sum(1 for r in rows if r["fam"] == fam and r["bd"])
        m = sum(1 for r in rows if r["fam"] == fam and r["bf"])
        print(f"{fam}: {m} activities rank today, {n} would rank on the device stream")

    print("\n## Elevation gain by the track rule against the upstream summary\n")
    print("| family | corrected stream | n | track gain on corrected over upstream: median | p10 | p90 | "
          "track gain on device over upstream: median | p10 | p90 | device over corrected: median | p10 | p90 |\n"
          "|---|---|---|---|---|---|---|---|---|---|---|---|")
    sums = defaultdict(lambda: [0.0, 0.0, 0.0, 0])
    for fam in FAMILIES:
        for kind in ("equal", "differs"):
            fu, du, dfr = [], [], []
            for r in rows:
                if r["fam"] != fam or r["kind"] != kind:
                    continue
                gf, gd = track_gain(r["fixed"]), track_gain(r["device"])
                if gf is None or gd is None:
                    continue
                r["gf"], r["gd"] = gf[0], gd[0]
                up = r["up_gain"]
                if isinstance(up, (int, float)):
                    acc = sums[(fam, kind)]
                    acc[0] += up
                    acc[1] += gf[0]
                    acc[2] += gd[0]
                    acc[3] += 1
                    if up >= 20:
                        fu.append(gf[0] / up)
                        du.append(gd[0] / up)
                if gf[0] >= 20:
                    dfr.append(gd[0] / gf[0])
            if dfr:
                print(f"| {fam} | {kind} | {len(dfr)} | {pct(fu, 50):.2f} | {pct(fu, 10):.2f} | {pct(fu, 90):.2f} | "
                      f"{pct(du, 50):.2f} | {pct(du, 10):.2f} | {pct(du, 90):.2f} | "
                      f"{pct(dfr, 50):.2f} | {pct(dfr, 10):.2f} | {pct(dfr, 90):.2f} |")
    print("\n| family | corrected stream | n | upstream summary total | track rule on corrected | "
          "track rule on device |\n|---|---|---|---|---|---|")
    for k, v in sorted(sums.items()):
        print(f"| {k[0]} | {k[1]} | {v[3]} | {v[0]:.0f} m | {v[1]:.0f} m | {v[2]:.0f} m |")
    closer = Counter()
    for r in diff:
        if "gf" in r and isinstance(r["up_gain"], (int, float)):
            closer["corrected" if abs(r["gf"] - r["up_gain"]) < abs(r["gd"] - r["up_gain"]) else "device"] += 1
    print(f"\nUpstream summary gain sits nearer the track rule on: {dict(closer)}")

    print("\n## Grade, activities whose series differ\n")
    msg_f, msg_d, sl_abs, flips, follow = [], [], [], 0, Counter()
    n_sl = 0
    for r in diff:
        a, b = max_sustained_grade(r["cum"], r["fixed"]), max_sustained_grade(r["cum"], r["device"])
        if a is not None and b is not None:
            msg_f.append(a)
            msg_d.append(b)
        sf, sd = slice_grades(r["cum"], r["fixed"]), slice_grades(r["cum"], r["device"])
        ok = np.isfinite(sf) & np.isfinite(sd)
        sl_abs.extend(np.abs(sf[ok] - sd[ok]).tolist())
        n_sl += int(ok.sum())
        flips += int(((np.sign(sf[ok]) != np.sign(sd[ok])) & (np.abs(sf[ok] - sd[ok]) > 1.0)).sum())
        g = r["grade"]
        if g is not None and np.isfinite(g).sum() > 100:
            dc = np.gradient(r["cum"])
            with np.errstate(invalid="ignore", divide="ignore"):
                gf = np.gradient(smooth3(np.nan_to_num(r["fixed"], nan=np.nanmedian(r["fixed"])))) / dc * 100
                gd = np.gradient(smooth3(np.nan_to_num(r["device"], nan=np.nanmedian(r["device"])))) / dc * 100
            ok = np.isfinite(g) & np.isfinite(gf) & np.isfinite(gd) & (dc > 0.5)
            if ok.sum() > 100:
                cf = np.corrcoef(g[ok], np.clip(gf[ok], -50, 50))[0, 1]
                cd = np.corrcoef(g[ok], np.clip(gd[ok], -50, 50))[0, 1]
                follow["corrected" if cf > cd else "device"] += 1
    mf, md = np.array(msg_f), np.array(msg_d)
    print(f"Steepest grade held over 300 m, whole activity (n={len(mf)}): corrected median {pct(mf, 50):.1f} %, "
          f"p90 {pct(mf, 90):.1f} %, max {mf.max():.1f} %; device median {pct(md, 50):.1f} %, "
          f"p90 {pct(md, 90):.1f} %, max {md.max():.1f} %. Corrected over device: {dist_row(mf / np.maximum(md, 0.1))} "
          f"(median, p90, max).")
    print(f"500 m slices (n={n_sl}): absolute grade difference in points: median {pct(sl_abs, 50):.2f}, "
          f"p90 {pct(sl_abs, 90):.2f}, max {max(sl_abs):.2f}; {flips} slices ({flips / max(1, n_sl) * 100:.1f} %) "
          f"change sign with more than 1 point between them; "
          f"{(np.array(sl_abs) > 2).mean() * 100:.1f} % differ by over 2 points.")
    print(f"Upstream grade stream follows: {dict(follow)}")

    print("\n## Loop closure, activities ending within 50 m of their start\n")
    print("| corrected stream | n | corrected end minus start, absolute: median | p90 | "
          "device: median | p90 |\n|---|---|---|---|---|---|")
    for kind in ("equal", "differs"):
        cf, cd = [], []
        for r in rows:
            if r["kind"] != kind or r["fam"] != "Run":
                continue
            d = haversine(np.array([r["lat"][0], r["lat"][-1]]), np.array([r["lng"][0], r["lng"][-1]]))[0]
            if d > 50:
                continue
            f, v = r["fixed"][np.isfinite(r["fixed"])], r["device"][np.isfinite(r["device"])]
            if len(f) > 20 and len(v) > 20:
                cf.append(abs(f[-5:].mean() - f[:5].mean()))
                cd.append(abs(v[-5:].mean() - v[:5].mean()))
        if cf:
            print(f"| {kind} (Run) | {len(cf)} | {pct(cf, 50):.1f} m | {pct(cf, 90):.1f} m | "
                  f"{pct(cd, 50):.1f} m | {pct(cd, 90):.1f} m |")

    print("\n## Plausibility of the 15 s best on each series, activities whose series differ\n")
    for name, key in (("corrected", "bf"), ("device", "bd")):
        gr = []
        for r in diff:
            if 15 not in r[key]:
                continue
            v, i, j = r[key][15]
            run = r["cum"][j] - r["cum"][i]
            e = r["fixed"] if key == "bf" else r["device"]
            if run > 5:
                gr.append((e[j] - e[i]) / run * 100)
        a = np.array(gr)
        print(f"{name}: slope of the holding window, median {pct(a, 50):.0f} %, p90 {pct(a, 90):.0f} %, "
              f"max {a.max():.0f} %; over 30 %: {(a > 30).sum()} of {len(a)}")


if __name__ == "__main__":
    main()
