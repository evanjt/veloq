#!/usr/bin/env python3
"""Print the training summary: this week, this month, the last three and six months, each
against the same span before, with the fitness constants the phone is using.

    python3 training_summary.py

Every figure is the fitness screen's own and is printed as it arrives. Needs the `read`
right only. Needs only the veloq-link package.
"""

import argparse
import asyncio
import sys
import time
from datetime import date, timedelta

import veloq_link

DAY = 86_400
DATE0 = date(1970, 1, 1)
PERIODS = (
    ("this week", "week"),
    ("this month", "month"),
    ("three months", "threeMonths"),
    ("six months", "sixMonths"),
)


def wall_now() -> int:
    """The local date and time as wall-clock seconds, read as if they were UTC."""
    return int(time.time()) + time.localtime().tm_gmtoff


def day(wall: int) -> str:
    return (DATE0 + timedelta(days=wall // DAY)).isoformat()


def windows(wall: int) -> dict:
    """The heatmap runs over the last 365 days; the monthly rows run from the start of last
    year to the end of today."""
    start = wall // DAY * DAY
    year = (DATE0 + timedelta(days=wall // DAY)).year
    last_year = (date(year - 1, 1, 1) - DATE0).days * DAY
    return {
        "heatmapFirstDay": day(wall - 364 * DAY),
        "heatmapLastDay": day(wall),
        "months": {"startTs": float(last_year), "endTs": float(start + DAY - 1)},
        "nowWallSeconds": float(wall),
    }


def change(trend: dict | None) -> str:
    """The move against the span before, as the phone words it."""
    if trend is None:
        return "-"
    if trend["percent"] is None:
        return trend["glyph"]
    return f"{trend['glyph']} {trend['percent']}%"


async def main() -> None:
    async with await veloq_link.connect() as phone:
        screen = await phone.fitness.screen(
            spanDays=[42, 90, 180, 365], windows=windows(wall_now())
        )
    print(f"Fitness over {screen['fitnessDays']} days, fatigue over {screen['fatigueDays']} days")
    if screen["cyclingFtpSetting"] is not None:
        print(f"Cycling FTP {screen['cyclingFtpSetting']:.0f} W")
    if screen["runningLthr"] is not None:
        print(f"Running LTHR {screen['runningLthr']:.0f} bpm")
    print()
    print(f"{'period':<14}{'activities':>11}{'hours':>8}{'km':>9}{'load':>8}  against the span before")
    for label, key in PERIODS:
        comparison = screen["comparisons"][key]
        stats = comparison["currentStats"]
        print(
            f"{label:<14}{stats['count']:>11}{stats['totalDuration'] / 3600:>8.1f}"
            f"{stats['totalDistance'] / 1000:>9.1f}{stats['totalTss']:>8.0f}  "
            f"{change(comparison['load'])}"
        )


if __name__ == "__main__":
    argparse.ArgumentParser(description=__doc__.splitlines()[0]).parse_args()
    try:
        asyncio.run(main())
    except (veloq_link.LinkError, OSError, TimeoutError) as error:
        print(error, file=sys.stderr)
        sys.exit(1)
