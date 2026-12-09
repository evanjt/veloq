#!/usr/bin/env python3
"""Pair this computer with Veloq by a code typed on the phone, then read the library.

    python3 client.py       pair on the first run, reconnect after, then read

This is the veloq-link package in use: install python/veloq-link from the root of this
repository first, which brings what it needs.
"""

import asyncio
import json
import sys
import time
from datetime import date, timedelta

import veloq_link

DAY = 86_400
DATE0 = date(1970, 1, 1)


def day(wall: int) -> str:
    return (DATE0 + timedelta(days=wall // DAY)).isoformat()


async def timed(method: str, call, params):
    started = time.perf_counter()
    result = await call(params)
    size = len(json.dumps(result).encode())
    print(f"{method:<16}{size:>9,} B{(time.perf_counter() - started) * 1000:9.1f} ms")
    return result


async def read(phone, wall: int) -> None:
    """Dates are wall-clock seconds: the local date and time read as if they were UTC."""
    start = wall // DAY * DAY
    last_year = (date((DATE0 + timedelta(days=wall // DAY)).year - 1, 1, 1) - DATE0).days
    feed = {"limit": 5, "oldestTs": float(start - 29 * DAY), "newestTs": float(start + DAY - 1)}
    months = {"startTs": float(last_year * DAY), "endTs": float(start + DAY - 1)}
    windows = {
        "heatmapFirstDay": day(wall - 364 * DAY),
        "heatmapLastDay": day(wall),
        "months": months,
        "nowWallSeconds": float(wall),
    }
    fitness = {"spanDays": [42, 90, 180, 365], "windows": windows}
    page, _, _ = await asyncio.gather(
        timed("feed.page", phone.feed.page, feed),
        timed("feed.summary", phone.feed.summary, {"nowWallSeconds": float(wall)}),
        timed("fitness.screen", phone.fitness.screen, fitness),
    )
    if page.get("cards"):
        await timed("activity.detail", phone.activity.detail, {"id": page["cards"][0]["id"]})


async def main() -> None:
    async with await veloq_link.connect(by="code") as phone:
        print("Connected to the phone.")
        await read(phone, int(time.time()) + time.localtime().tm_gmtoff)


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except (veloq_link.LinkError, OSError, TimeoutError) as error:
        print(error, file=sys.stderr)
        sys.exit(1)
