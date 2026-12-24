"""Pair with the phone once by QR or typed code, then reconnect from the kept pairing."""

import json
import os
import socket
import sys
from pathlib import Path

from ._link import LinkError, native, run
from .phone import Phone

WAYS = ("qr", "code")


def state_path() -> Path:
    """Where the pairing is kept: `$VELOQ_LINK_STATE`, else the user's config directory."""
    if os.environ.get("VELOQ_LINK_STATE"):
        return Path(os.environ["VELOQ_LINK_STATE"])
    config = os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config"
    return Path(config) / "veloq-link-python.json"


def show(kind: str, text: str) -> None:
    """Show the athlete how to pair: a QR code drawn in the terminal, or a code to type."""
    if kind == "qr":
        print("Scan this in Veloq, Linked devices, within two minutes:\n", file=sys.stderr)
        print(native().render_qr(text), file=sys.stderr)
    else:
        print(
            f"Enter this code in Veloq, Linked devices, within two minutes: {text}",
            file=sys.stderr,
        )


async def connect(
    name: str | None = None,
    by: str = "qr",
    address: str | None = None,
    *,
    scope=("read",),
    relay: str | None = None,
    stun: str | None = None,
    direct_only: bool | None = None,
    pair: bool = False,
    show=show,
) -> Phone:
    """Open the phone: pair on the first call, reconnect from the kept pairing after.

    `by` is how the first call pairs: "qr" prints a code to scan, "code" prints a
    twelve-character code to type in Veloq, Linked devices. Later calls ignore it, unless
    `pair` is set.
    `pair=True` pairs afresh even when a pairing is kept, for a phone that has removed
    this computer: the new pairing replaces the kept one once the athlete accepts it.
    Without it, a phone that is away is reconnected to, never repaired.
    `scope` is the rights the pairing asks for: `read` always, `edit` to change the
    library, `import` to send rides and `delete` to remove from it. The athlete may
    grant less than asked.

    `address` is the phone's direct listener as `ADDR:PORT` or `[ADDR]:PORT`, the
    one Veloq shows under Linked devices. A first QR pairing goes there with no
    relay, a reconnect tries it first, and it wins over `VELOQ_LINK_PHONE` and the
    kept addresses. A reconnect tries the kept addresses together, then browses the
    local network for the phone with the pinned fingerprint, then uses the relay.
    Every address that worked is kept, newest first, five at most. `relay` and `stun` name a relay and a STUN server of your own,
    else `VELOQ_RELAY` and `VELOQ_STUN`. With `direct_only`, or
    `VELOQ_LINK_DIRECT_ONLY=1`, the relay is never contacted.

    `show(kind, text)` is called once before a pairing waits, with `("qr", text)`
    or `("code", spelled)`; the default prints it.

    Close it with `await phone.close()`, or use it as `async with`.
    """
    if by not in WAYS:
        raise LinkError("pair by qr or code")
    address = address or os.environ.get("VELOQ_LINK_PHONE") or None
    if direct_only is None:
        direct_only = os.environ.get("VELOQ_LINK_DIRECT_ONLY") == "1"
    state = state_path()
    paired_before = state.exists()
    link = await run(
        native().open,
        str(state),
        name or f"veloq-python on {socket.gethostname() or 'a computer'}",
        by,
        list(scope),
        show,
        address=address,
        relay=relay,
        stun=stun,
        direct_only=direct_only,
        pair=pair,
    )
    if pair or not paired_before:
        print(f"Paired. The pairing is kept in {state}.", file=sys.stderr)
    return Phone(link, json.loads(link.hello()))


async def discover(wait: float = 3.0) -> list[dict]:
    """The phones announcing the link on this network within `wait` seconds.

    Each is a dict of its `addresses`, `port`, `address` (the first, as `ADDR:PORT`),
    `protocol` and `fingerprint` tag. Finding a phone grants nothing: pass its
    `address` to `connect` and pair as usual.
    """
    return json.loads(await run(native().discover, wait))


def protocol_range() -> tuple[int, int]:
    """The oldest and the newest protocol version this package speaks."""
    return tuple(native().protocol_range())
