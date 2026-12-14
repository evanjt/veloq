#!/usr/bin/env python3
"""
Compare each section's wellness and speed correlations with and without the
attempt's date controlled.

Reads the JSON lines `section_wellness_dated_dump` prints and the wellness.json
`fetch-section-wellness-library.py` writes. For every direction of every
section read it rebuilds the engine's pairs (the fastest counted lap of each
activity, joined to that day's wellness row), checks the rebuilt label against
the one the engine dumped, and then computes the partial correlation of speed
and each variable given the attempt's date. A partial r on a linear date term
equals r on both series detrended against date. It costs one degree of
freedom, so its Fisher z uses n - 4 and its floor is one pair higher.

Each row is labelled four ways under Holm at 0.05: raw or date-controlled,
with the family as built or with ctl and atl left out.

    python3 scripts/measure/section-wellness-date-control.py \
        points.jsonl wellness.json [--rows]
"""

import datetime
import json
import math
import sys
from collections import Counter

FLOOR = 10
ALPHA = 0.05
VARIABLES = {
    "ctl": "ctl",
    "atl": "atl",
    "hrv": "hrv",
    "resting_hr": "restingHR",
    "weight": "weight",
    "sleep_secs": "sleepSecs",
    "sleep_score": "sleepScore",
    "soreness": "soreness",
    "fatigue": "fatigue",
    "stress": "stress",
    "mood": "mood",
    "motivation": "motivation",
}
LOAD = ("ctl", "atl")


def pearson(xs, ys):
    n = len(xs)
    mx, my = sum(xs) / n, sum(ys) / n
    sxy = sum((x - mx) * (y - my) for x, y in zip(xs, ys))
    sxx = sum((x - mx) ** 2 for x in xs)
    syy = sum((y - my) ** 2 for y in ys)
    if sxx <= 0 or syy <= 0:
        return None
    return max(-1.0, min(1.0, sxy / math.sqrt(sxx * syy)))


def p_of(r, dof):
    """Two-sided p through Fisher's z with standard error 1 / sqrt(dof)."""
    if abs(r) >= 1:
        return 0.0
    return math.erfc(abs(math.atanh(r)) * math.sqrt(dof) / math.sqrt(2))


def holm(ps):
    order = sorted(range(len(ps)), key=lambda i: ps[i])
    held = [False] * len(ps)
    for rank, i in enumerate(order):
        if ps[i] > ALPHA / (len(ps) - rank):
            break
        held[i] = True
    return held


def partial(xs, ys, ts):
    rxy, rxt, ryt = pearson(xs, ys), pearson(xs, ts), pearson(ys, ts)
    if rxy is None or rxt is None or ryt is None:
        return None
    denominator = math.sqrt((1 - rxt**2) * (1 - ryt**2))
    if denominator <= 0:
        return None
    return max(-1.0, min(1.0, (rxy - rxt * ryt) / denominator))


def links(rows, key, dof_loss, floor, without_load):
    """Variables of one direction that hold under Holm, by the r under `key`."""
    family = [
        row
        for row in rows
        if row[key] is not None
        and row["n"] >= floor
        and not (without_load and row["variable"] in LOAD)
    ]
    ps = [p_of(row[key], row["n"] - 3 - dof_loss) for row in family]
    return {row["variable"] for row, held in zip(family, holm(ps)) if held}


def main():
    points_path, wellness_path = sys.argv[1], sys.argv[2]
    show_rows = "--rows" in sys.argv
    wellness = {day["id"]: day for day in json.load(open(wellness_path))}

    schemes = ("raw", "raw_no_load", "dated", "dated_no_load")
    link_rows = {s: Counter() for s in schemes}
    link_cards = {s: 0 for s in schemes}
    cards = with_figure = mismatched = compared = 0
    attempts_per_figure = []
    span_years = []
    printed = []

    for line in open(points_path):
        read = json.loads(line)
        cards += 1
        card_links = {s: False for s in schemes}
        card_has_figure = False
        for direction in ("same", "reverse"):
            fastest = {}
            for p in read["points"]:
                if p["direction"] != direction or p["outside"]:
                    continue
                best = fastest.get(p["activity"])
                if best is None or p["speed"] > best[0]:
                    fastest[p["activity"]] = (p["speed"], p["date"])
            rows = []
            for name, key in VARIABLES.items():
                triples = []
                for speed, date in fastest.values():
                    day = datetime.datetime.fromtimestamp(
                        date, datetime.timezone.utc
                    ).strftime("%Y-%m-%d")
                    value = wellness.get(day, {}).get(key)
                    if value is not None:
                        triples.append((float(value), speed, float(date)))
                if not triples:
                    continue
                xs, ys, ts = (list(c) for c in zip(*triples))
                n = len(xs)
                raw = pearson(xs, ys) if n >= FLOOR else None
                dated = partial(xs, ys, ts) if n >= FLOOR + 1 else None
                rows.append(
                    {
                        "variable": name,
                        "n": n,
                        "raw": raw,
                        "dated": dated,
                        "years": (max(ts) - min(ts)) / 31_557_600,
                    }
                )
            held = {
                "raw": links(rows, "raw", 0, FLOOR, False),
                "raw_no_load": links(rows, "raw", 0, FLOOR, True),
                "dated": links(rows, "dated", 1, FLOOR + 1, False),
                "dated_no_load": links(rows, "dated", 1, FLOOR + 1, True),
            }
            engine = {
                c["variable"]: c["result"]["state"]
                for c in read["correlations"]
                if c["direction"] == direction
            }
            for row in rows:
                state = engine.get(row["variable"])
                compared += 1
                mine = (
                    "TooFew"
                    if row["n"] < FLOOR
                    else "Undefined"
                    if row["raw"] is None
                    else "Mover"
                    if row["variable"] in held["raw"]
                    else "Inconclusive"
                )
                if state != mine:
                    mismatched += 1
                if row["raw"] is not None:
                    card_has_figure = True
                    attempts_per_figure.append(row["n"])
                labels = {s: row["variable"] in held[s] for s in schemes}
                for s in schemes:
                    if labels[s]:
                        link_rows[s][row["variable"]] += 1
                        card_links[s] = True
                if any(labels.values()):
                    span_years.append(row["years"])
                    printed.append(
                        "| {section} {sport} {direction} | {variable} | {n} | {years:.1f} | {raw} | {dated} | {marks} |".format(
                            section=read["section"],
                            sport=read["sport"],
                            direction=direction,
                            variable=row["variable"],
                            n=row["n"],
                            years=row["years"],
                            raw="-" if row["raw"] is None else f"{row['raw']:+.2f}",
                            dated="-" if row["dated"] is None else f"{row['dated']:+.2f}",
                            marks=" ".join("L" if labels[s] else "." for s in schemes),
                        )
                    )
        with_figure += card_has_figure
        for s in schemes:
            link_cards[s] += card_links[s]

    attempts_per_figure.sort()
    print(f"section reads: {cards}, with a figure: {with_figure}")
    if attempts_per_figure:
        print(
            "attempts per figure: min {} median {} max {}".format(
                attempts_per_figure[0],
                attempts_per_figure[len(attempts_per_figure) // 2],
                attempts_per_figure[-1],
            )
        )
    print(f"rows rebuilt: {compared}, label differs from the engine's: {mismatched}")
    for s in schemes:
        counts = link_rows[s]
        total = sum(counts.values())
        load = sum(counts[v] for v in LOAD)
        print(
            f"{s}: {total} links on {link_cards[s]} cards; ctl or atl {load}, day-level {total - load}; "
            + ", ".join(f"{v} {c}" for v, c in sorted(counts.items()))
        )
    if show_rows:
        print("\n| read | variable | n | years | raw r | dated r | " + " ".join(schemes) + " |")
        print("|---|---|---|---|---|---|---|")
        print("\n".join(printed))


if __name__ == "__main__":
    main()
