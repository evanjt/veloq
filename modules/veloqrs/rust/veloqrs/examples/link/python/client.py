#!/usr/bin/env python3
"""Pair this computer with Veloq once by QR, then reconnect and read the library.

    uv run client.py                  pair on the first run, reconnect after, then read
    python3 client.py --self-check    recompute vectors.json (standard library only)

The protocol lives in link.py beside this file; this one is the flow.
"""

import argparse
import asyncio
import contextlib
import hmac
import json
import os
import socket
import sys
import time
from datetime import date, timedelta
from pathlib import Path

from link import (
    FAREWELL,
    MIN_PROTOCOL,
    PROTOCOL,
    TTL,
    VECTORS,
    Link,
    LinkError,
    Reassembler,
    b64,
    fingerprint,
    frames,
    load_state,
    new_identity,
    open_link,
    own_fingerprint,
    proof,
    room_for,
    save_state,
    state_path,
    unb64,
)

DAY = 86_400
DATE0 = date(1970, 1, 1)


async def pair(key, cert, name: str) -> Link:
    import qrcode

    secret, room, own = os.urandom(32), b64(os.urandom(16)), own_fingerprint(cert)
    invitation = {
        "v": 2, "room": room, "secret": b64(secret), "fp": own,
        "exp": int(time.time()) + TTL, "kind": "computer", "scope": ["read"],
    }
    print("Scan this in Veloq, Linked devices, within two minutes:", file=sys.stderr)
    code = qrcode.QRCode(border=2)
    code.add_data(json.dumps(invitation))
    code.print_ascii(out=sys.stderr, invert=True)
    link, phone = await open_link(key, cert, room, None, TTL)
    mine = {"proof": b64(proof(secret, "browser", own, phone)), "name": name}
    result = await link.ask("pair.prove", mine, versioned=False)
    if not hmac.compare_digest(unb64(result["phoneProof"]), proof(secret, "phone", own, phone)):
        raise LinkError("the phone could not prove the secret")
    deadline = time.monotonic() + TTL
    while (status := await link.ask("pair.status", versioned=False)) != "confirmed":
        if status in ("declined", "refused"):
            raise LinkError(FAREWELL["declined"])
        if time.monotonic() > deadline:
            raise LinkError("the pairing was not confirmed in time")
        await asyncio.sleep(0.5)
    save_state(key, cert, secret, phone)
    print(f"Paired. The pairing is kept in {state_path()}.", file=sys.stderr)
    return link


def day(wall: int) -> str:
    return (DATE0 + timedelta(days=wall // DAY)).isoformat()


async def timed(link: Link, method: str, params, versioned: bool = True) -> dict:
    started = time.perf_counter()
    result = await link.ask(method, params, versioned=versioned)
    size = len(json.dumps(result).encode())
    print(f"{method:<16}{size:>9,} B{(time.perf_counter() - started) * 1000:9.1f} ms")
    return result


async def read(link: Link, wall: int) -> None:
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
        timed(link, "feed.page", feed),
        timed(link, "feed.summary", {"nowWallSeconds": float(wall)}),
        timed(link, "fitness.screen", fitness),
    )
    if page.get("cards"):
        await timed(link, "activity.detail", {"id": page["cards"][0]["id"]})


async def run(args) -> None:
    state = load_state()
    if state is None:
        key, cert = new_identity()
        link = await pair(key, cert, args.name)
    else:
        key, cert, secret, phone = state
        room = room_for(secret, own_fingerprint(cert), phone)
        link, _ = await open_link(key, cert, room, phone, 20)
    try:
        hello = {
            "protocol": PROTOCOL, "minProtocol": MIN_PROTOCOL, "page": "veloq-link-python",
            "client": {"kind": "tool", "userAgent": None, "tool": "veloq-link-python",
                       "toolVersion": "0.1.0"},
        }
        info = await timed(link, "link.hello", hello, versioned=False)
        link.protocol = info["protocol"]
        print(f"Connected to {info.get('device') or 'the phone'} (Veloq {info['app']}).")
        await read(link, int(time.time()) + time.localtime().tm_gmtoff)
        with contextlib.suppress(TimeoutError):
            await asyncio.wait_for(link.gone.wait(), args.linger)
        if link.gone.is_set():
            print(f"The phone left: {link.reason}")
    finally:
        await link.pc.close()


def self_check(path) -> int:
    """Recompute each derivation from the vectors' inputs and compare with its output."""
    try:
        vectors = json.loads(path.read_text())
    except OSError as error:
        print(error, file=sys.stderr)
        return 2
    i, o = vectors["inputs"], vectors["outputs"]
    secret = bytes.fromhex(i["secretHex"])
    browser, phone = i["browserFingerprint"], i["phoneFingerprint"]
    reader, text = Reassembler(), None
    for frame in o["longFrames"]:
        text = reader.push(bytes.fromhex(frame)) or text
    checks = {
        "room": room_for(secret, browser, phone) == o["room"],
        "browserProof": proof(secret, "browser", browser, phone).hex() == o["browserProof"],
        "phoneProof": proof(secret, "phone", browser, phone).hex() == o["phoneProof"],
        "fingerprint": fingerprint(bytes.fromhex(i["certificateHex"])) == o["fingerprint"],
        "shortFrames": [f.hex() for f in frames(i["shortReply"])] == o["shortFrames"],
        "longFrames": text is not None and text[1] == i["longReply"],
    }
    failed = [name for name, ok in checks.items() if not ok]
    if failed:
        print(f"does not match the vectors: {', '.join(failed)}", file=sys.stderr)
        return 1
    print(f"every derivation matches {path}")
    return 0


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="Read the Veloq library over the link.")
    parser.add_argument("--self-check", action="store_true", help="recompute vectors.json")
    parser.add_argument("--vectors", type=Path, default=VECTORS, help="the file --self-check reads")
    parser.add_argument("--name", default=f"veloq-link-python on {socket.gethostname()}")
    parser.add_argument("--linger", type=float, default=0, metavar="SECONDS",
                        help="stay connected after the reads, to hear why the phone leaves")
    args = parser.parse_args(argv)
    if args.self_check:
        return self_check(args.vectors)
    try:
        asyncio.run(run(args))
    except (LinkError, OSError, TimeoutError) as error:
        print(error, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
