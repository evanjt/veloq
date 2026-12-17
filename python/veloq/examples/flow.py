# /// script
# requires-python = ">=3.11"
# dependencies = ["veloq"]
# ///
"""Pair with Veloq, list recent activities, read one, export it and reconnect.

The first run prints a QR code to scan in Veloq, Linked devices. Every run after it
reconnects from the kept pairing and shows nothing. It asks for the `read` right only.
"""

import asyncio
import sys
from pathlib import Path

import veloq


def show(kind, text):
    print(text, file=sys.stderr)  # what the code carries
    veloq.show_pairing(kind, text)


def refuse(kind, text):
    raise SystemExit("the kept pairing was not used")


async def recent(phone):
    cards = (await phone.feed.page(limit=5))["cards"]
    for card in cards:
        print(f"{card['startDateLocal'][:10]}  {card['sportType'] or '-'}  {card['name']}")
    return cards


async def main():
    async with await veloq.connect(show=show) as phone:
        newest = (await recent(phone))[0]["id"]

        record = (await phone.activity.record(id=newest))["record"]
        print(f"Read {record['name']}: moving {int(record['movingTime'])} s")

        exported = await phone.export.activityGpx(id=newest)
        if exported["outcome"] == "ready":
            name = Path(exported["file"]["filename"]).name
            Path(name).write_text(exported["file"]["content"])
            print(f"Exported {name}")
        else:
            print(f"Not exported: {exported['outcome']}")

    async with await veloq.connect(show=refuse) as phone:
        print("Reconnected with no new pairing:")
        await recent(phone)


asyncio.run(main())
