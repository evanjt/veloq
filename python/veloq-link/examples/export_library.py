#!/usr/bin/env python3
"""Export a span of the library from the phone into a zip of FIT files, one per ride.

    python3 export_library.py PATH [--form fit] [--since EPOCH] [--until EPOCH]

The archive is written to PATH and checked against the phone's digest before the call
returns. `--form` is `fit` (the default, one file a ride), `gpx`, `table` (a CSV of the
activity list), `decrypted` or `encrypted`. `--since` and `--until` are Unix seconds.
While Veloq is away from the front the export waits and resumes where it stopped.

Needs the `read` right only. Needs only the veloq-link package.
"""

import argparse
import asyncio
import sys

import veloq_link


def show(event: dict) -> None:
    reason = f" ({event['reason']})" if "reason" in event else ""
    print(f"  {event['event']}{reason}", file=sys.stderr)


async def main(path: str, form: str, since: float | None, until: float | None) -> None:
    async with await veloq_link.connect() as phone:
        exported = await phone.export_library(
            path, form, since=since, until=until, progress=show
        )
        print(
            f"{exported['rides']} rides in {exported['path']}, "
            f"{exported['bytes']} bytes, sha256 {exported['sha256']}"
        )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("path", help="the archive to write")
    parser.add_argument("--form", default="fit", help="fit, gpx, table, decrypted or encrypted")
    parser.add_argument("--since", type=float, help="the earliest start, Unix seconds")
    parser.add_argument("--until", type=float, help="the latest start, Unix seconds")
    arguments = parser.parse_args()
    try:
        asyncio.run(main(arguments.path, arguments.form, arguments.since, arguments.until))
    except (veloq_link.LinkError, OSError, TimeoutError) as error:
        print(error, file=sys.stderr)
        sys.exit(1)
