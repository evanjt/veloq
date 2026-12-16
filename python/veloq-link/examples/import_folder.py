#!/usr/bin/env python3
"""Import the rides in a folder, or a zip of them, into the library on the phone.

    python3 import_folder.py PATH

Each ride is named by its digest, the phone is asked which it already holds, and only the
rest are sent. The phone scans them and stores them. Veloq must be open in front on the
phone: when it leaves the front the import waits and carries on once it is back.

Needs the `read` and `import` rights. Needs only the veloq-link package.
"""

import argparse
import asyncio
import sys

import veloq_link


def show(event: dict) -> None:
    reason = f" ({event['reason']})" if "reason" in event else ""
    print(f"  {event['event']}{reason}", file=sys.stderr)


async def main(path: str) -> None:
    async with await veloq_link.connect(scope=("read", "import")) as phone:
        imported = await phone.import_files(path, progress=show)
        print(
            f"{imported['files']} files: {imported['sent']} sent, "
            f"{imported['held']} already held, {imported['unreadable']} unreadable"
        )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("path", help="a folder of rides, or a zip of them")
    arguments = parser.parse_args()
    try:
        asyncio.run(main(arguments.path))
    except (veloq_link.LinkError, OSError, TimeoutError) as error:
        print(error, file=sys.stderr)
        sys.exit(1)
