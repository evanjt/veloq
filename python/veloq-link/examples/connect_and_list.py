#!/usr/bin/env python3
"""Pair with Veloq, then list the newest activities on the phone.

    python3 connect_and_list.py [--count N] [--code]

The first run pairs: it prints a QR code to scan in Veloq, Linked devices, or with --code a
twelve-character code to type there. Later runs reconnect from the kept pairing and show
nothing. It asks for the `read` right and no other.

Needs only the veloq-link package.
"""

import argparse
import asyncio
import sys

import veloq_link


async def main(count: int, by: str) -> None:
    async with await veloq_link.connect(by=by) as phone:
        page = await phone.feed.page(limit=count)
        print(f"{page['matchedCount']} activities on the phone, the newest {len(page['cards'])}:")
        for card in page["cards"]:
            distance = (card["distance"] or 0) / 1000
            print(
                f"{card['startDateLocal'][:10]:<12}{card['sportType'] or '-':<14}"
                f"{distance:8.2f} km  {card['name']}"
            )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--count", type=int, default=10, help="how many activities to list")
    parser.add_argument("--code", action="store_true", help="pair by a typed code, not a QR")
    arguments = parser.parse_args()
    try:
        asyncio.run(main(arguments.count, "code" if arguments.code else "qr"))
    except (veloq_link.LinkError, OSError, TimeoutError) as error:
        print(error, file=sys.stderr)
        sys.exit(1)
