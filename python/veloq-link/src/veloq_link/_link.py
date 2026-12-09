"""The compiled link library, loaded when first needed, and the one error it raises here."""

import asyncio


class LinkError(Exception):
    """The phone refused, could not be reached, or sent what could not be read."""


def native():
    """The compiled module. A source checkout holds none until it is built."""
    try:
        from . import _native
    except ImportError as missing:
        raise LinkError(
            "the compiled link library is missing: install veloq-link from its wheel, "
            "or build it here with `maturin develop`"
        ) from missing
    return _native


async def run(call, *args, **fields):
    """A native call in a worker thread, so the event loop runs while the phone answers."""
    failure = native().LinkError
    try:
        return await asyncio.to_thread(call, *args, **fields)
    except failure as error:
        raise LinkError(str(error)) from None
