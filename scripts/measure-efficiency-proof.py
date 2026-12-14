#!/usr/bin/env python3
"""Check the engine's matched-pace efficiency trend against a separate regression.

Reads the athlete named by EXPO_PUBLIC_ATHLETE_ID / EXPO_PUBLIC_API_KEY (the
environment, or an env file given with --env) from the intervals.icu API and
works in three steps:

  sets      builds effort sets and writes them as JSON. For every route with at
            least --min-efforts efforts carrying heart rate: the whole route
            from the activity's own moving time, mean heart rate and distance,
            and stretches of 0.5, 1 and 2 km tiled along the distance stream,
            each on elapsed time, on moving time, and on elapsed time without
            the efforts that hold a stop (more than --stop-secs under 0.5 m/s). --pin ROUTE:FROM:TO adds a dated
            subset of one route, and --stretch ROUTE:START_M:END_M named
            stretches of it.
  harness   prints a Rust test that feeds that JSON to the engine's trend and
            writes what it returned. It is placed in the crate by hand, run
            once and removed; the header it prints says where.
  compare   fits heart rate on day and speed by ordinary least squares over
            each set, with the engine's filters, and compares the change, the
            95 % interval and the call with the engine's. Then prints how
            often a trend shows across the library, and what stops do.

Every count is one athlete's library. Streams are cached under --cache.
"""

import argparse
import base64
import json
import os
import sys
import urllib.request
from collections import defaultdict
from datetime import datetime
from pathlib import Path

import numpy as np
from scipy import stats

API = "https://intervals.icu/api/v1"
MIN_EFFORT_SECS = 180.0
MIN_EFFORTS = 3
MIN_DIRECTION_EFFORTS = 8
MIN_CHANGE = 0.02
PACE_BOUNDS = (60.0, 1800.0)
CYCLING = {"Ride", "VirtualRide", "GravelRide", "MountainBikeRide", "EBikeRide", "EMountainBikeRide", "Velomobile"}

HARNESS = r"""// Place as src/persistence/fitness/tests/efficiency_proof_scratch.rs in the
// engine crate and declare it at the end of src/persistence/fitness/derivations.rs:
//
//     #[cfg(test)]
//     #[path = "tests/efficiency_proof_scratch.rs"]
//     mod efficiency_proof_scratch;
//
// Run: EFFICIENCY_PROOF_SETS=sets.json EFFICIENCY_PROOF_OUT=engine.json \
//      cargo test -p veloqrs --lib efficiency_proof_scratch
// Remove both afterwards.
use super::{Effort, efficiency_trend};

#[test]
fn efficiency_proof_scratch() {
    let Ok(sets_path) = std::env::var("EFFICIENCY_PROOF_SETS") else {
        return;
    };
    let out_path = std::env::var("EFFICIENCY_PROOF_OUT").expect("EFFICIENCY_PROOF_OUT");
    let sets: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(sets_path).expect("sets file"))
            .expect("sets json");
    let mut out = Vec::new();
    for set in sets.as_array().expect("an array of sets") {
        let efforts: Vec<Effort> = set["efforts"]
            .as_array()
            .expect("efforts")
            .iter()
            .map(|e| Effort {
                time_secs: e["time_secs"].as_f64().expect("time_secs"),
                avg_hr: e["avg_hr"].as_f64().expect("avg_hr"),
                distance_meters: e["distance_meters"].as_f64().expect("distance_meters"),
                date: e["date"].as_i64().expect("date"),
                avg_power: e["avg_power"].as_f64(),
            })
            .collect();
        let sport = set["sport"].as_str().expect("sport");
        let trend = efficiency_trend("subject", sport, "Subject", &efforts).map(|t| {
            serde_json::json!({
                "hr_change_bpm": t.hr_change_bpm,
                "hr_change_interval_bpm": t.hr_change_interval_bpm,
                "direction": format!("{:?}", t.direction),
                "effort_count": t.effort_count,
                "efforts_needed": t.efforts_needed,
                "reference_pace_secs_per_km": t.reference_pace_secs_per_km,
                "reference_power_watts": t.reference_power_watts,
            })
        });
        out.push(serde_json::json!({ "label": set["label"], "trend": trend }));
    }
    std::fs::write(out_path, serde_json::to_string(&out).expect("json")).expect("write");
}
"""


def read_env(path):
    env = dict(os.environ)
    if path and Path(path).exists():
        for line in Path(path).read_text().splitlines():
            if "=" in line and not line.lstrip().startswith("#"):
                key, value = line.split("=", 1)
                env.setdefault(key.strip(), value.strip().strip('"'))
    return env


def fetch(url, key, cache_file):
    if cache_file.exists():
        return json.loads(cache_file.read_text())
    token = base64.b64encode(f"API_KEY:{key}".encode()).decode()
    request = urllib.request.Request(url, headers={"Authorization": f"Basic {token}", "User-Agent": "curl/8"})
    with urllib.request.urlopen(request, timeout=120) as response:
        body = response.read().decode()
    cache_file.write_text(body)
    return json.loads(body)


def column(values):
    return np.array([v if v is not None else np.nan for v in values], dtype=float)


def cut(streams, start_m, end_m):
    """One effort between two distances of the stream, or None when the
    activity does not cover them or heart rate is mostly missing."""
    time, dist, hr = streams["time"], streams["distance"], streams["heartrate"]
    if end_m is None:
        end_m = np.nanmax(dist)
    if np.nanmax(dist) < end_m - 1.0:
        return None
    inside = (dist >= start_m) & (dist <= end_m)
    if inside.sum() < 10:
        return None
    index = np.where(inside)[0]
    first, last = index[0], index[-1]
    elapsed = time[last] - time[first]
    metres = dist[last] - dist[first]
    if elapsed <= 0 or metres <= 0:
        return None
    steps_t = np.diff(time[first : last + 1])
    steps_d = np.diff(dist[first : last + 1])
    moving = steps_t[(steps_d / np.maximum(steps_t, 1e-9)) > 0.5].sum()
    inside_hr = hr[first : last + 1]
    if np.isnan(inside_hr).mean() > 0.2:
        return None
    return {
        "elapsed": float(elapsed),
        "moving": float(moving),
        "metres": float(metres),
        "hr": float(np.nanmean(inside_hr)),
    }


def effort_row(time_secs, hr, metres, date, power=None):
    return {
        "time_secs": float(time_secs),
        "avg_hr": float(hr),
        "distance_meters": float(metres),
        "date": int(date),
        "avg_power": power,
    }


def build_sets(args):
    env = read_env(args.env)
    key, athlete = env.get("EXPO_PUBLIC_API_KEY"), env.get("EXPO_PUBLIC_ATHLETE_ID")
    if not key or not athlete:
        sys.exit("EXPO_PUBLIC_API_KEY and EXPO_PUBLIC_ATHLETE_ID are required")
    cache = Path(args.cache)
    cache.mkdir(parents=True, exist_ok=True)
    activities = fetch(
        f"{API}/athlete/{athlete}/activities?oldest=2010-01-01&newest=2100-01-01", key, cache / "activities.json"
    )

    by_route = defaultdict(list)
    for activity in activities:
        if activity.get("route_id") and activity.get("type"):
            by_route[(activity["route_id"], activity["type"])].append(activity)

    library = {"activities": len(activities), "routes": [], "stop_secs": args.stop_secs}
    for (route_id, sport), acts in by_route.items():
        with_hr = [a for a in acts if a.get("has_heartrate") and a.get("average_heartrate")]
        with_power = [a for a in with_hr if a.get("device_watts") and (a.get("icu_average_watts") or 0) > 0]
        library["routes"].append(
            {
                "route": route_id,
                "sport": sport,
                "efforts": len(acts),
                "with_hr": len(with_hr),
                "with_device_power": len(with_power),
            }
        )

    pins = {}
    for spec in args.pin:
        route, start, end = spec.split(":")
        pins[int(route)] = (start, end)
    named = defaultdict(list)
    for spec in args.stretch:
        route, start, end = spec.split(":")
        named[int(route)].append((float(start), float(end)))

    sets = []

    def add(label, sport, efforts, **meta):
        sets.append({"label": label, "sport": sport, "efforts": efforts, **meta})

    def stretch_sets(prefix, route_id, sport, loaded, start, end, kind, length):
        cuts = []
        for a, streams, date in loaded:
            effort = cut(streams, start, end)
            if effort is not None:
                cuts.append((effort, date))
        base = {"route": route_id, "kind": kind, "length_m": length, "start_m": start, "end_m": end}
        stopped = [e["elapsed"] - e["moving"] > args.stop_secs for e, _ in cuts]
        variants = {
            "elapsed": [effort_row(e["elapsed"], e["hr"], e["metres"], d) for e, d in cuts],
            "moving": [effort_row(e["moving"], e["hr"], e["metres"], d) for e, d in cuts],
            "elapsed-no-stops": [
                effort_row(e["elapsed"], e["hr"], e["metres"], d) for (e, d), s in zip(cuts, stopped) if not s
            ],
        }
        for timing, efforts in variants.items():
            add(f"{prefix} [{timing}]", sport, efforts, timing=timing, stops=int(sum(stopped)), **base)

    for (route_id, sport), acts in sorted(by_route.items(), key=lambda kv: -len(kv[1])):
        acts = [a for a in acts if a.get("has_heartrate") and a.get("average_heartrate")]
        if len(acts) < args.min_efforts:
            continue
        acts.sort(key=lambda a: a["start_date_local"])
        loaded = []
        for a in acts:
            raw = fetch(
                f"{API}/activity/{a['id']}/streams?types=time,distance,heartrate",
                key,
                cache / f"streams-{a['id']}.json",
            )
            streams = {s["type"]: column(s["data"]) for s in raw}
            date = int(datetime.fromisoformat(a["start_date_local"]).timestamp())
            loaded.append((a, streams if {"time", "distance", "heartrate"} <= streams.keys() else None, date))

        def activity_efforts(rows):
            power = sport in CYCLING
            return [
                effort_row(
                    a["moving_time"],
                    a["average_heartrate"],
                    a["distance"],
                    date,
                    float(a["icu_average_watts"]) if power and a.get("device_watts") and a.get("icu_average_watts") else None,
                )
                for a, _, date in rows
            ]

        name = f"route {route_id} {sport}"
        add(f"{name} whole [activity]", sport, activity_efforts(loaded), route=route_id, kind="route", timing="activity")
        streamed = [(a, s, d) for a, s, d in loaded if s is not None]
        if not streamed:
            continue
        shortest = min(float(np.nanmax(s["distance"])) for _, s, _ in streamed)
        for length in (500.0, 1000.0, 2000.0):
            start = 0.0
            while start + length <= shortest - 100.0:
                stretch_sets(
                    f"{name} {start / 1000:.1f}-{(start + length) / 1000:.1f} km",
                    route_id, sport, streamed, start, start + length, "stretch", length,
                )
                start += length

        if route_id in pins:
            first, last = pins[route_id]
            pinned = [row for row in loaded if first <= row[0]["start_date_local"][:10] <= last]
            pinned_streamed = [row for row in pinned if row[1] is not None]
            add(f"pinned {name} whole [activity]", sport, activity_efforts(pinned), route=route_id, kind="pinned", timing="activity")
            whole = [(cut(s, 0.0, None), d) for _, s, d in pinned_streamed]
            add(
                f"pinned {name} whole [stream moving]",
                sport,
                [effort_row(e["moving"], e["hr"], e["metres"], d) for e, d in whole if e],
                route=route_id, kind="pinned", timing="moving",
            )
            for start, end in named.get(route_id, []):
                stretch_sets(
                    f"pinned {name} {start / 1000:.1f}-{end / 1000:.1f} km",
                    route_id, sport, pinned_streamed, start, end, "pinned", end - start,
                )

    Path(args.out).write_text(json.dumps({"library": library, "sets": sets}))
    Path(args.out).with_suffix(".engine-input.json").write_text(json.dumps(sets))
    print(f"{len(activities)} activities, {len(by_route)} routes, {len(sets)} effort sets written to {args.out}")
    print(f"engine input: {Path(args.out).with_suffix('.engine-input.json')}")


def fit(sport, efforts):
    """The trend by ordinary least squares, with the engine's filters. Returns
    None under three usable efforts."""
    rows = []
    for e in efforts:
        if e["time_secs"] < MIN_EFFORT_SECS or not np.isfinite(e["avg_hr"]) or e["distance_meters"] <= 0:
            continue
        pace = e["time_secs"] / (e["distance_meters"] / 1000.0)
        if not PACE_BOUNDS[0] <= pace <= PACE_BOUNDS[1]:
            continue
        power = e["avg_power"] if e["avg_power"] and e["avg_power"] > 0 else None
        rows.append((e["date"], 1000.0 / pace, e["avg_hr"], power))
    short = sum(1 for e in efforts if e["time_secs"] < MIN_EFFORT_SECS)
    if len(rows) < MIN_EFFORTS:
        return None, short
    rows.sort(key=lambda r: r[0])
    on_power = sport in CYCLING and sum(1 for r in rows if r[3]) >= MIN_EFFORTS
    if on_power:
        rows = [r for r in rows if r[3]]
    days = np.array([(r[0] - rows[0][0]) / 86400.0 for r in rows])
    load = np.array([r[3] if on_power else r[1] for r in rows])
    hr = np.array([r[2] for r in rows])
    n = len(rows)
    window = days[-1] - days[0]

    def solve(design):
        beta, _, rank, _ = np.linalg.lstsq(design, hr, rcond=None)
        dof = n - design.shape[1]
        if rank < design.shape[1] or dof < 1:
            return None
        residual = hr - design @ beta
        cov = (residual @ residual / dof) * np.linalg.inv(design.T @ design)
        return beta[1], float(np.sqrt(cov[1, 1])), dof

    solved = None
    if n >= 4 and np.ptp(load) > 1e-6 * abs(load.mean()):
        solved = solve(np.column_stack([np.ones(n), days, load]))
    if solved is None and window > 0:
        solved = solve(np.column_stack([np.ones(n), days]))
    if solved is None:
        change = half = 0.0
        called = "Flat"
    else:
        slope, se, dof = solved
        change = slope * window
        half = float(stats.t.ppf(0.975, dof)) * se * window
        called = "Flat"
        if n >= MIN_DIRECTION_EFFORTS and abs(change) > half and abs(change) > MIN_CHANGE * hr.mean():
            called = "Improving" if change < 0 else "Worsening"
    return {"change": change, "half": half, "called": called, "n": n, "on_power": on_power, "window": window}, short


def compare(args):
    bundle = json.loads(Path(args.sets).read_text())
    sets, library = bundle["sets"], bundle["library"]
    engine = {row["label"]: row["trend"] for row in json.loads(Path(args.engine).read_text())}

    worst_change = worst_half = 0.0
    disagree = []
    results = {}
    for s in sets:
        ours, short = fit(s["sport"], s["efforts"])
        theirs = engine[s["label"]]
        results[s["label"]] = (ours, theirs, short)
        if (ours is None) != (theirs is None):
            disagree.append((s["label"], "one side has no trend"))
            continue
        if ours is None:
            continue
        d_change = abs(ours["change"] - theirs["hr_change_bpm"])
        d_half = abs(ours["half"] - theirs["hr_change_interval_bpm"])
        worst_change, worst_half = max(worst_change, d_change), max(worst_half, d_half)
        if d_change > 0.5 or d_half > 0.5 or ours["called"] != theirs["direction"] or ours["n"] != theirs["effort_count"]:
            disagree.append((s["label"], f"script {ours['change']:+.2f} +/-{ours['half']:.2f} {ours['called']} n={ours['n']}; "
                             f"engine {theirs['hr_change_bpm']:+.2f} +/-{theirs['hr_change_interval_bpm']:.2f} {theirs['direction']} n={theirs['effort_count']}"))

    with_trend = sum(1 for ours, _, _ in results.values() if ours)
    print(f"## Engine against the script: {len(sets)} sets, {with_trend} with a trend on both sides")
    print(f"   largest difference in the change {worst_change:.2e} bpm, in the interval {worst_half:.2e} bpm")
    print(f"   sets outside 0.5 bpm, or with another call or count: {len(disagree)}")
    for label, why in disagree:
        print(f"   DISAGREE {label}: {why}")

    print("\n## The pinned sets")
    print(f"   {'set':<62}{'in':>4}{'<180s':>6}{'n':>4}  {'script':>16}  {'engine':>16}  call")
    for s in sets:
        if s["kind"] != "pinned":
            continue
        ours, theirs, short = results[s["label"]]
        if ours is None:
            print(f"   {s['label']:<62}{len(s['efforts']):>4}{short:>6}   -  no trend")
            continue
        print(
            f"   {s['label']:<62}{len(s['efforts']):>4}{short:>6}{ours['n']:>4}  "
            f"{ours['change']:>+7.2f} +/-{ours['half']:>5.2f}  "
            f"{theirs['hr_change_bpm']:>+7.2f} +/-{theirs['hr_change_interval_bpm']:>5.2f}  "
            f"{ours['called']}/{theirs['direction']}"
            + (f"  ({s['stops']} with a stop)" if "stops" in s else "")
        )

    print("\n## The library (one athlete)")
    routes = library["routes"]
    for sport in sorted({r["sport"] for r in routes}):
        mine = [r for r in routes if r["sport"] == sport]
        hr5 = [r for r in mine if r["with_hr"] >= 5]
        print(
            f"   {sport}: {len(mine)} routes, {sum(r['efforts'] for r in mine)} efforts, "
            f"{sum(r['with_hr'] for r in mine)} with heart rate, "
            f"{sum(r['with_device_power'] for r in mine)} with heart rate and measured power; "
            f"most efforts with heart rate on one route {max((r['with_hr'] for r in mine), default=0)}; "
            f"routes with >= 5: {len(hr5)}, >= 3: {sum(1 for r in mine if r['with_hr'] >= 3)}"
        )

    def tally(title, chosen):
        if not chosen:
            return
        taken = sum(len(s["efforts"]) for s in chosen)
        under = sum(results[s["label"]][2] for s in chosen)
        fits = [results[s["label"]][0] for s in chosen]
        kept = sum(f["n"] for f in fits if f)
        trends = [f for f in fits if f]
        usable = sum(len(s["efforts"]) - results[s["label"]][2] for s in chosen)
        halves = [f["half"] for f in trends if f["half"] > 0]
        print(
            f"   {title:<34} sets {len(chosen):>3}  efforts {taken:>4}  pass floor {usable:>4} ({100 * usable / max(taken, 1):>3.0f}%)  "
            f"trend {len(trends):>3} ({100 * len(trends) / len(chosen):>3.0f}%)  "
            f">=8 {sum(1 for f in trends if f['n'] >= 8):>3}  >=12 {sum(1 for f in trends if f['n'] >= 12):>3}  "
            f"called {sum(1 for f in trends if f['called'] != 'Flat'):>3}  "
            f"median +/-{np.median(halves) if halves else float('nan'):.1f} bpm"
            f"  falls {sum(1 for f in trends if f['change'] < 0)}/{len(trends)}"
        )
        del under, kept

    print("\n## How often a trend shows (routes with five or more efforts with heart rate)")
    tally("whole route, activity fields", [s for s in sets if s["kind"] == "route"])
    for length in (500.0, 1000.0, 2000.0):
        for timing in ("elapsed", "moving"):
            tally(
                f"{length / 1000:g} km stretches, {timing} time",
                [s for s in sets if s["kind"] == "stretch" and s["length_m"] == length and s["timing"] == timing],
            )
    print("   per route:")
    for s in sets:
        if s["kind"] != "route":
            continue
        ours, _, short = results[s["label"]]
        text = "no trend" if ours is None else f"n={ours['n']} {ours['change']:+.1f} +/-{ours['half']:.1f} {ours['called']} over {ours['window']:.0f} d"
        print(f"     {s['label']}: {len(s['efforts'])} efforts, {short} under 180 s, {text}")

    print("\n## Stops inside stretches (elapsed time against moving time)")
    by_stretch = defaultdict(dict)
    for s in sets:
        if s["kind"] in ("stretch", "pinned") and "start_m" in s:
            by_stretch[(s["kind"], s["route"], s["start_m"], s["end_m"])][s["timing"]] = s
    for length in (None, 500.0, 1000.0, 2000.0):
        rows = [
            v for (kind, *_), v in by_stretch.items()
            if (kind == "pinned") == (length is None) and (length is None or v["elapsed"]["length_m"] == length)
        ]
        if not rows:
            continue
        with_stop = [v for v in rows if v["elapsed"]["stops"] > 0]
        efforts = sum(len(v["elapsed"]["efforts"]) for v in rows)
        stops = sum(v["elapsed"]["stops"] for v in rows)
        moved_out = both = lost = 0
        shifts, basis = [], []
        for v in with_stop:
            all_in = results[v["elapsed"]["label"]][0]
            without = results[v["elapsed-no-stops"]["label"]][0]
            if all_in is None:
                continue
            on_moving = results[v["moving"]["label"]][0]
            if on_moving is not None:
                basis.append((abs(all_in["change"] - on_moving["change"]), all_in["half"]))
            if without is None:
                lost += 1
                continue
            both += 1
            shift = all_in["change"] - without["change"]
            shifts.append(abs(shift))
            if abs(shift) > all_in["half"]:
                moved_out += 1
        title = "pinned stretches" if length is None else f"{length / 1000:g} km stretches"
        print(
            f"   {title}: {len(rows)} stretches, {efforts} efforts, {stops} efforts hold a stop over {library['stop_secs']:.0f} s "
            f"({len(with_stop)} stretches hold one); elapsed against moving time: median shift "
            f"{np.median([b[0] for b in basis]) if basis else float('nan'):.1f} bpm, largest "
            f"{max((b[0] for b in basis), default=float('nan')):.1f}, beyond the interval on "
            f"{sum(1 for shift, half in basis if shift > half)} of {len(basis)}; "
            f"with and without the stopped efforts both give a trend on {both}, "
            f"only with them on {lost}; "
            f"median shift {np.median(shifts) if shifts else float('nan'):.1f} bpm, largest {max(shifts, default=float('nan')):.1f}; "
            f"shift beyond the interval on {moved_out}"
        )
        if args.verbose or length is None:
            for v in with_stop:
                e, m, w = (results[v[t]["label"]][0] for t in ("elapsed", "moving", "elapsed-no-stops"))
                show = lambda f: "no trend" if f is None else f"{f['change']:+.1f} +/-{f['half']:.1f} n={f['n']}"
                print(f"     {v['elapsed']['label']}: {v['elapsed']['stops']} stops; elapsed {show(e)}; moving {show(m)}; without {show(w)}")


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    sub = parser.add_subparsers(dest="step", required=True)
    s = sub.add_parser("sets")
    s.add_argument("--env", default=None, help="env file holding the API key and athlete id")
    s.add_argument("--cache", default="/tmp/efficiency-proof/cache")
    s.add_argument("--out", default="/tmp/efficiency-proof/sets.json")
    s.add_argument("--min-efforts", type=int, default=5)
    s.add_argument("--stop-secs", type=float, default=5.0, help="seconds under 0.5 m/s that make an effort one with a stop")
    s.add_argument("--pin", action="append", default=[], help="ROUTE:FROM:TO with ISO dates, repeatable")
    s.add_argument("--stretch", action="append", default=[], help="ROUTE:START_M:END_M on a pinned route, repeatable")
    sub.add_parser("harness")
    c = sub.add_parser("compare")
    c.add_argument("--sets", default="/tmp/efficiency-proof/sets.json")
    c.add_argument("--engine", default="/tmp/efficiency-proof/engine.json")
    c.add_argument("--verbose", action="store_true", help="list every stretch that holds a stop")
    args = parser.parse_args()
    if args.step == "sets":
        build_sets(args)
    elif args.step == "harness":
        print(HARNESS)
    else:
        compare(args)


if __name__ == "__main__":
    main()
