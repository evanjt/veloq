"""The phone as an object: one callable per published method, by its name, and the
transfers that bring rides in and take the library out."""

import json
import os

from ._link import LinkError, run
from .methods import METHODS, help_text
from .tables import streams_table


class Group:
    """The methods under one prefix: `phone.feed.page(...)` asks `feed.page`."""

    def __init__(self, phone, prefix: str):
        self.phone, self.prefix = phone, prefix

    def __getattr__(self, leaf: str):
        name = f"{self.prefix}.{leaf}"
        if name not in METHODS:
            raise AttributeError(f"{name} is not a published method")

        async def call(params=None, /, **fields):
            return await self.phone.call(name, params if params is not None else fields or None)

        call.__name__, call.__doc__ = leaf, help_text(name)
        return call


def reporter(progress):
    """The native progress callback: each event as a dict, handed to `progress`."""
    if progress is None:
        return None
    return lambda text: progress(json.loads(text))


class Phone:
    """An open link with its protocol agreed. Methods answer as the phone does.

    The link reconnects by itself: a read after the phone left the front opens a new
    connection, and an import or an export waits for the phone to come back and
    carries on from where it stopped. A connection ended with Disconnect on the phone
    is not opened again: every later call fails until you connect again.
    """

    def __init__(self, link, hello: dict):
        self._link, self._hello = link, hello
        self._answered = set(hello["methods"]) if "methods" in hello else None
        self._groups = {name.split(".")[0] for name in METHODS}

    @property
    def hello(self) -> dict:
        """The phone's answer to the hello: its app version, device and methods."""
        return dict(self._hello)

    @property
    def direct(self) -> str | None:
        """The address and port the phone's direct listener is open at, when it named one."""
        return self._hello.get("direct")

    async def call(self, name: str, params=None):
        """One request by its published name."""
        if name not in METHODS:
            raise LinkError(f"{name} is not a published method")
        if self._answered is not None and name not in self._answered:
            raise LinkError(f"{name}: this phone does not answer it. Update Veloq on your phone.")
        result = json.loads(await run(self._link.ask, name, json.dumps(params)))
        return streams_table(result) if name == "activity.streams" else result

    async def import_files(self, *paths, confirm=None, progress=None, wait_limit=None) -> dict:
        """Bring the rides in the files and folders at `paths` into the library.

        The files are read here: each ride is named by its digest, the phone is asked
        which it holds, and only the rest cross the link. The phone scans them and
        `confirm(preview)` decides whether they are stored; with no `confirm` they are.
        `progress(event)` hears `sending`, `importing`, `waiting` with its `reason`, and
        `resumed`. Imports run with Veloq in front: while it is away the call waits, up
        to `wait_limit` seconds when given. The pairing must hold the `import` scope.

        Returns the counts (`files`, `held`, `sent`, `skipped`, `unreadable`) and, when
        anything was sent, the phone's `preview`, final `status` and `confirmed`.
        """
        if not paths:
            raise LinkError("name at least one file or folder to import")
        decide = confirm or (lambda preview: True)
        summary = await run(
            self._link.import_paths,
            [os.path.expanduser(os.fspath(path)) for path in paths],
            lambda text: bool(decide(json.loads(text))),
            reporter(progress),
            wait_limit,
        )
        return json.loads(summary)

    async def export_library(
        self,
        path,
        form: str = "fit",
        *,
        since: float | None = None,
        until: float | None = None,
        sports: list[str] | None = None,
        keys: list[str] | None = None,
        progress=None,
        wait_limit=None,
    ) -> dict:
        """Export the library into the file at `path`, checked against the phone's digest.

        `form` is `fit` or `gpx` (a zip of one file a ride), `table` (a CSV of the
        activity list), `decrypted` (the record and every ride, open) or `encrypted`.
        `since` and `until` are local wall-clock seconds, the clock read as UTC (the space
        activity dates are stored in), `sports` the feed's sport families.
        `progress(event)` hears `building`, `reading`, `waiting` and `resumed`; while
        Veloq is away the call waits, up to `wait_limit` seconds when given.

        Returns the `path`, `bytes`, `sha256` and `rides` of the archive.
        """
        options = {"form": form}
        for field, value in (("since", since), ("until", until), ("sports", sports), ("keys", keys)):
            if value is not None:
                options[field] = value
        summary = await run(
            self._link.export,
            os.path.expanduser(os.fspath(path)),
            json.dumps(options),
            reporter(progress),
            wait_limit,
        )
        return json.loads(summary)

    async def close(self):
        await run(self._link.close)

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        await self.close()

    def __getattr__(self, group: str):
        if group in self.__dict__.get("_groups", ()):
            return Group(self, group)
        raise AttributeError(group)
