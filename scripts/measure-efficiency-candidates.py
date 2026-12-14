#!/usr/bin/env python3
"""Compare candidate aerobic efficiency measures on one athlete's repeated efforts.

Reads the athlete named by EXPO_PUBLIC_ATHLETE_ID / EXPO_PUBLIC_API_KEY (the
environment, or an env file given with --env) from the intervals.icu API. For
every route with at least --min-efforts efforts carrying heart rate it takes
the whole route and fixed stretches cut from the distance stream, then fits
each candidate measure over the efforts:

  hr@pace    heart rate regressed on day and speed; change at matched speed, bpm
  hr@power   the same matched on running power, where the stream carries it
  pace@hr    speed regressed on day and heart rate; change at matched HR, s/km
  ef         speed / heart rate (m/min per bpm) regressed on day
  beats/km   heart rate x pace / 60 regressed on day
  reserve    (heart rate - resting) / speed, beats above rest per km, on day
  decouple   second-half over first-half speed/HR within one effort, on day

For each it prints the change over the window with its 95 % interval, the
residual scatter, and whether the interval excludes zero. A second table adds
air temperature to the matched-pace fit, and a third replays the fit on random
subsets of n efforts to show how often a direction survives at small counts.

Streams are cached under --cache. Nothing is written elsewhere.
"""

import argparse
import base64
import json
import os
import sys
import urllib.request
from datetime import datetime
from pathlib import Path

import numpy as np
from scipy import stats

API = "https://intervals.icu/api/v1"
MIN_EFFORT_SECS = 180.0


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
    with urllib.request.urlopen(request, timeout=60) as response:
        body = response.read().decode()
    cache_file.write_text(body)
    return json.loads(body)


def stream_map(streams):
    return {s["type"]: s["data"] for s in streams}


def cut(streams, start_m, end_m):
    """One effort between two distances: time, mean HR, speed, power, halves."""
    time = np.array(streams["time"], dtype=float)
    dist = np.array([d if d is not None else np.nan for d in streams["distance"]], dtype=float)
    hr = np.array([h if h is not None else np.nan for h in streams["heartrate"]], dtype=float)
    watts = None
    if "watts" in streams:
        watts = np.array([w if w is not None else np.nan for w in streams["watts"]], dtype=float)
    if end_m is None:
        end_m = np.nanmax(dist)
    if np.nanmax(dist) < end_m - 1.0:
        return None
    inside = (dist >= start_m) & (dist <= end_m)
    if inside.sum() < 30:
        return None
    index = np.where(inside)[0]
    first, last = index[0], index[-1]
    elapsed = time[last] - time[first]
    metres = dist[last] - dist[first]
    if elapsed <= 0 or metres <= 0:
        return None
    # Moving time: seconds whose sample advanced; a stop is a gap in distance.
    steps_t = np.diff(time[first : last + 1])
    steps_d = np.diff(dist[first : last + 1])
    moving = steps_t[(steps_d / np.maximum(steps_t, 1e-9)) > 0.5].sum()
    seg_hr = hr[first : last + 1]
    if np.isnan(seg_hr).mean() > 0.2:
        return None
    mid = first + (last - first) // 2

    def half(a, b):
        t = time[b] - time[a]
        d = dist[b] - dist[a]
        h = np.nanmean(hr[a : b + 1])
        return (d / t) / h if t > 0 and h > 0 else np.nan

    tail = time >= time[last] - 60.0
    tail &= inside
    return {
        "elapsed": elapsed,
        "moving": moving,
        "metres": metres,
        "hr": float(np.nanmean(seg_hr)),
        "hr_tail": float(np.nanmean(hr[tail])),
        "watts": float(np.nanmean(watts[first : last + 1])) if watts is not None else np.nan,
        "decouple": 100.0 * (half(first, mid) / half(mid, last) - 1.0),
        "stopped": elapsed - moving,
    }


def ols(y, columns):
    """Least squares with an intercept. Returns coefficients, their standard
    errors, the residual standard deviation and the degrees of freedom."""
    x = np.column_stack([np.ones(len(y))] + list(columns))
    beta, *_ = np.linalg.lstsq(x, y, rcond=None)
    residual = y - x @ beta
    dof = len(y) - x.shape[1]
    if dof <= 0:
        return None
    sigma2 = residual @ residual / dof
    cov = sigma2 * np.linalg.pinv(x.T @ x)
    return beta, np.sqrt(np.diag(cov)), float(np.sqrt(sigma2)), dof


def day_change(y, days, extra=()):
    """Change over the window from the day coefficient, with its 95 % half-width."""
    fit = ols(y, [days, *extra])
    if fit is None:
        return None
    beta, se, sd, dof = fit
    window = days.max() - days.min()
    crit = stats.t.ppf(0.975, dof)
    return {
        "change": beta[1] * window,
        "half": crit * se[1] * window,
        "sd": sd,
        "beta": beta,
        "se": se,
        "dof": dof,
    }


def pace_text(secs_per_km):
    sign = "-" if secs_per_km < 0 else ""
    secs = abs(secs_per_km)
    return f"{sign}{int(secs // 60)}:{int(round(secs % 60)):02d}"


def candidates(efforts, resting_hr):
    days = np.array([e["day"] for e in efforts], dtype=float)
    hr = np.array([e["hr"] for e in efforts])
    speed = np.array([e["metres"] / e["time"] for e in efforts])  # m/s
    pace = 1000.0 / speed
    watts = np.array([e["watts"] for e in efforts])
    out = {}

    fit = day_change(hr, days, [speed])
    if fit:
        out["hr@pace"] = (fit, "bpm", hr.mean())
    has_power = ~np.isnan(watts) & (watts > 0)
    if has_power.sum() >= 5:
        fit = day_change(hr[has_power], days[has_power], [watts[has_power]])
        if fit:
            out["hr@power"] = (fit, "bpm", hr[has_power].mean())
    # Pace at a matched heart rate, fitted in speed and restated as pace at
    # the mean speed: d(pace) = -1000 / v^2 * d(speed).
    fit = day_change(speed, days, [hr])
    if fit:
        scale = -1000.0 / speed.mean() ** 2
        restated = dict(fit, change=fit["change"] * scale, half=abs(fit["half"] * scale), sd=abs(fit["sd"] * scale))
        out["pace@hr"] = (restated, "s/km", pace.mean())
    ef = speed * 60.0 / hr
    fit = day_change(ef, days)
    if fit:
        out["ef"] = (fit, "m/min/bpm", ef.mean())
    beats = hr * pace / 60.0
    fit = day_change(beats, days)
    if fit:
        out["beats/km"] = (fit, "beats/km", beats.mean())
    reserve = (hr - resting_hr) * pace / 60.0
    fit = day_change(reserve, days)
    if fit:
        out["reserve"] = (fit, "beats/km", reserve.mean())
    dec = np.array([e["decouple"] for e in efforts])
    long_enough = np.array([e["time"] >= 1200.0 for e in efforts]) & ~np.isnan(dec)
    if long_enough.sum() >= 5:
        fit = day_change(dec[long_enough], days[long_enough])
        if fit:
            out["decouple"] = (fit, "%", dec[long_enough].mean())
    return out


def report(label, efforts, resting_hr):
    days = np.array([e["day"] for e in efforts], dtype=float)
    hr = np.array([e["hr"] for e in efforts])
    pace = np.array([1000.0 * e["time"] / e["metres"] for e in efforts])
    print(f"\n## {label}: {len(efforts)} efforts over {days.max() - days.min():.0f} days")
    print(
        f"   mean HR {hr.mean():.1f} bpm (sd {hr.std(ddof=1):.1f}), "
        f"pace {pace_text(pace.mean())}/km (sd {pace.std(ddof=1):.0f} s), "
        f"raw HR first-to-last fit {day_change(hr, days)['change']:+.1f} bpm, "
        f"raw pace {day_change(pace, days)['change']:+.0f} s/km"
    )
    print(f"   {'measure':<10}{'change':>10}{'95% +/-':>10}{'unit':>11}{'resid sd':>10}{'sd %':>7}{'|t|':>6}  called")
    rows = {}
    for name, (fit, unit, mean) in candidates(efforts, resting_hr).items():
        t = abs(fit["change"]) / (fit["half"] / stats.t.ppf(0.975, fit["dof"])) if fit["half"] else float("nan")
        called = abs(fit["change"]) > fit["half"]
        print(
            f"   {name:<10}{fit['change']:>+10.2f}{fit['half']:>10.2f}{unit:>11}"
            f"{fit['sd']:>10.2f}{100 * fit['sd'] / abs(mean):>7.1f}{t:>6.2f}  {'yes' if called else 'no'}"
        )
        rows[name] = (fit, called)
    return rows


def temperature_table(label, efforts):
    with_temp = [e for e in efforts if e["temp"] is not None]
    if len(with_temp) < 8:
        return
    days = np.array([e["day"] for e in with_temp], dtype=float)
    hr = np.array([e["hr"] for e in with_temp])
    speed = np.array([e["metres"] / e["time"] for e in with_temp])
    temp = np.array([e["temp"] for e in with_temp])
    plain = day_change(hr, days, [speed])
    adjusted = day_change(hr, days, [speed, temp])
    crit = stats.t.ppf(0.975, adjusted["dof"])
    corr = np.corrcoef(days, temp)[0, 1]
    print(
        f"   {label}: temp {temp.min():.0f} to {temp.max():.0f} C, r(day,temp) {corr:+.2f}; "
        f"hr@pace {plain['change']:+.1f} (+/-{plain['half']:.1f}) -> with temp {adjusted['change']:+.1f} "
        f"(+/-{adjusted['half']:.1f}); temp {adjusted['beta'][3]:+.2f} bpm/C (+/-{crit * adjusted['se'][3]:.2f}), "
        f"resid sd {plain['sd']:.1f} -> {adjusted['sd']:.1f}"
    )


def subset_table(label, efforts, rng, draws=2000):
    """How a matched-pace fit behaves on n consecutive efforts of the series."""
    full = day_change(
        np.array([e["hr"] for e in efforts]),
        np.array([e["day"] for e in efforts], dtype=float),
        [np.array([e["metres"] / e["time"] for e in efforts])],
    )
    line = f"   {label} (all {len(efforts)}: {full['change']:+.1f} +/-{full['half']:.1f}):"
    for n in (5, 8, 12, 16):
        if n >= len(efforts):
            continue
        halves, called, flipped = [], 0, 0
        for _ in range(draws):
            pick = sorted(rng.choice(len(efforts), size=n, replace=False))
            sub = [efforts[i] for i in pick]
            days = np.array([e["day"] for e in sub], dtype=float)
            if days.max() - days.min() < 14:
                continue
            fit = day_change(
                np.array([e["hr"] for e in sub]), days, [np.array([e["metres"] / e["time"] for e in sub])]
            )
            if fit is None or not np.isfinite(fit["half"]):
                continue
            halves.append(fit["half"])
            if abs(fit["change"]) > fit["half"]:
                called += 1
                if np.sign(fit["change"]) != np.sign(full["change"]):
                    flipped += 1
        line += f"  n={n}: median +/-{np.median(halves):.1f} bpm, called {100 * called / len(halves):.0f}%, wrong sign {100 * flipped / len(halves):.1f}%"
    print(line)


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--env", default=None, help="env file holding the API key and athlete id")
    parser.add_argument("--cache", default="/tmp/efficiency-candidates-cache")
    parser.add_argument("--min-efforts", type=int, default=5)
    parser.add_argument("--stretch", action="append", default=[], help="ROUTE:START_M:END_M, repeatable")
    args = parser.parse_args()

    env = read_env(args.env)
    key, athlete = env.get("EXPO_PUBLIC_API_KEY"), env.get("EXPO_PUBLIC_ATHLETE_ID")
    if not key or not athlete:
        sys.exit("EXPO_PUBLIC_API_KEY and EXPO_PUBLIC_ATHLETE_ID are required")
    cache = Path(args.cache)
    cache.mkdir(parents=True, exist_ok=True)

    activities = fetch(
        f"{API}/athlete/{athlete}/activities?oldest=2010-01-01&newest=2100-01-01", key, cache / "activities.json"
    )
    routes = {}
    for activity in activities:
        if activity.get("route_id") and activity.get("has_heartrate"):
            routes.setdefault((activity["route_id"], activity["type"]), []).append(activity)
    routes = {k: v for k, v in routes.items() if len(v) >= args.min_efforts}
    resting = next((a["icu_resting_hr"] for a in activities if a.get("icu_resting_hr")), 60)
    print(f"{len(activities)} activities, {len(routes)} routes with >= {args.min_efforts} efforts with heart rate")
    print(f"resting HR used for the reserve measure: {resting} bpm")

    extra = {}
    for spec in args.stretch:
        route, start, end = spec.split(":")
        extra.setdefault(int(route), []).append((float(start), float(end)))

    rng = np.random.default_rng(1)
    all_sets = []
    for (route_id, sport), acts in sorted(routes.items(), key=lambda kv: -len(kv[1])):
        acts.sort(key=lambda a: a["start_date_local"])
        loaded = []
        for a in acts:
            streams = stream_map(
                fetch(
                    f"{API}/activity/{a['id']}/streams?types=time,distance,heartrate,watts",
                    key,
                    cache / f"streams-{a['id']}.json",
                )
            )
            if not {"time", "distance", "heartrate"} <= streams.keys():
                continue
            day = datetime.fromisoformat(a["start_date_local"]).timestamp() / 86400.0
            loaded.append((a, streams, day))
        shortest = min(a["distance"] for a, _, _ in loaded)
        stretches = [("whole", 0.0, None)]
        for start, end in extra.get(route_id, []):
            stretches.append((f"{start / 1000:.1f}-{end / 1000:.1f} km", start, end))
        if not extra.get(route_id):
            for length in (500.0, 1000.0, 2000.0):
                start = 500.0
                if start + length <= shortest - 200.0:
                    stretches.append((f"{start / 1000:.1f}-{(start + length) / 1000:.1f} km", start, start + length))
        for name, start, end in stretches:
            for timing in ("moving", "elapsed") if name != "whole" else ("moving",):
                efforts, short, stops = [], 0, 0
                for a, streams, day in loaded:
                    effort = cut(streams, start, end)
                    if effort is None:
                        continue
                    effort["time"] = effort[timing]
                    effort["day"] = day
                    effort["temp"] = a.get("average_weather_temp")
                    if effort["stopped"] > 5.0:
                        stops += 1
                    if effort["time"] < MIN_EFFORT_SECS:
                        short += 1
                        continue
                    efforts.append(effort)
                label = f"route {route_id} {sport} {name} ({timing} time)"
                if len(efforts) < 5:
                    print(f"\n## {label}: {len(efforts)} efforts pass the {MIN_EFFORT_SECS:.0f} s floor, {short} under it")
                    continue
                rows = report(label, efforts, resting)
                print(f"   {short} efforts under the {MIN_EFFORT_SECS:.0f} s floor, {stops} efforts hold a stop over 5 s")
                all_sets.append((label, efforts, rows))

    print("\n## Air temperature added to the matched-pace fit")
    for label, efforts, _ in all_sets:
        temperature_table(label, efforts)

    print("\n## Matched-pace fit on random subsets of n efforts")
    for label, efforts, _ in all_sets:
        if len(efforts) >= 12:
            subset_table(label, efforts, rng)

    print("\n## How often each measure's interval excludes zero, and sign agreement with hr@pace")
    tally = {}
    for _, _, rows in all_sets:
        base = rows.get("hr@pace")
        for name, (fit, called) in rows.items():
            entry = tally.setdefault(name, [0, 0, 0, 0])
            entry[0] += 1
            entry[1] += int(called)
            # A fall in heart rate at a pace is a rise in ef and a fall in pace at a heart rate.
            better = -1 if name in ("hr@pace", "hr@power", "pace@hr", "beats/km", "reserve", "decouple") else 1
            if base and name != "decouple":
                entry[2] += 1
                entry[3] += int(np.sign(fit["change"]) * better == -np.sign(base[0]["change"]))
    for name, (sets, called, compared, agree) in tally.items():
        print(f"   {name:<10} called on {called}/{sets} sets, same direction as hr@pace on {agree}/{compared}")


if __name__ == "__main__":
    main()
