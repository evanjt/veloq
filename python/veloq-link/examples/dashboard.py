#!/usr/bin/env python3
"""A small terminal dashboard: the newest activities, this week against the week before,
and the hours a week by sport for the last twelve weeks.

    python3 dashboard.py

Each figure is the phone's own. The bars only scale the hours to the terminal's width. Needs
the `read` right only. Needs only the veloq-link package.
"""

import argparse
import asyncio
import sys
import time
from datetime import date, timedelta

import veloq_link

DAY = 86_400
DATE0 = date(1970, 1, 1)
BAR = 40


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
        page, screen = await asyncio.gather(
            phone.feed.page(limit=5),
            phone.fitness.screen(spanDays=[42], windows=windows(wall_now())),
        )
    print("Newest activities")
    for card in page["cards"]:
        print(f"  {card['startDateLocal'][:10]}  {card['sportType'] or '-':<12}{card['name']}")
    week = screen["comparisons"]["week"]
    stats = week["currentStats"]
    print()
    print(
        f"This week: {stats['count']} activities, {stats['totalDuration'] / 3600:.1f} h, "
        f"load {stats['totalTss']:.0f}, against last week {change(week['load'])}"
    )
    print()
    print("Hours a week, the last twelve weeks")
    totals = [sum(family["hours"] for family in week["hours"]) for week in screen["weeklyHours"]]
    busiest = max(totals, default=0) or 1
    for week_hours, total in zip(screen["weeklyHours"], totals):
        families = ", ".join(
            f"{family['family']} {family['hours']:.1f}" for family in week_hours["hours"]
        )
        bar = "#" * round(total / busiest * BAR)
        line = f"  {week_hours['weekStart']}  {bar:<{BAR}}  {total:5.1f} h  {families}"
        print(line.rstrip())


if __name__ == "__main__":
    argparse.ArgumentParser(description=__doc__.splitlines()[0]).parse_args()
    try:
        asyncio.run(main())
    except (veloq_link.LinkError, OSError, TimeoutError) as error:
        print(error, file=sys.stderr)
        sys.exit(1)
