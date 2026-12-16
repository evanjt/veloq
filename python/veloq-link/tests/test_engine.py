"""Scenario: a script pairs with the engine's own link over loopback, reads the feed,
imports a folder of rides, imports it again, and exports the library while the phone
leaves the front and comes back.

Expected behaviour: the pairing goes to the phone's listener with no relay; the first
import sends every ride and the phone stores them; the second sends nothing, the local
scan having found every ride held; the export waits while the phone is away, resumes
from the bytes it holds, and returns the whole archive with the phone's digest.

The engine is `link_test_engine`, an example of the engine crate, named by
`VELOQ_TEST_ENGINE`. With no engine built the test is skipped, unless
`VELOQ_REQUIRE_ENGINE=1`, as in CI, where it fails instead.
"""

import asyncio
import hashlib
import os
import subprocess
import zipfile
from pathlib import Path

import pytest

ENGINE = os.environ.get("VELOQ_TEST_ENGINE")
REQUIRED = os.environ.get("VELOQ_REQUIRE_ENGINE") == "1"


def needs(reason):
    if REQUIRED:
        pytest.fail(reason)
    pytest.skip(reason)


class Engine:
    """The test engine as a process, driven one line at a time."""

    def __init__(self, folder: Path):
        self.process = subprocess.Popen(
            [ENGINE, str(folder)],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            text=True,
            bufsize=1,
        )
        ready = self.process.stdout.readline().split()
        assert ready[:1] == ["ready"], ready
        self.address = f"127.0.0.1:{ready[1]}"

    def command(self, line: str) -> str:
        self.process.stdin.write(line + "\n")
        self.process.stdin.flush()
        reply = self.process.stdout.readline().strip()
        assert not reply.startswith("error"), f"{line}: {reply}"
        return reply

    def invite(self, text: str) -> None:
        """Scan an invitation, which opens the listener at the address `ready` named."""
        opened = self.command(f"invite {text}")
        assert opened == f"listening {self.address}", opened

    def close(self):
        if self.process.poll() is None:
            self.process.stdin.write("quit\n")
            self.process.stdin.flush()
            try:
                self.process.wait(timeout=20)
            except subprocess.TimeoutExpired:
                self.process.kill()


@pytest.fixture
def engine(tmp_path, monkeypatch):
    if not ENGINE or not Path(ENGINE).exists():
        needs("no test engine: build link_test_engine and set VELOQ_TEST_ENGINE")
    try:
        import veloq_link._native  # noqa: F401
    except ImportError:
        needs("the compiled link library is not built: run maturin develop")
    monkeypatch.setenv("VELOQ_LINK_STATE", str(tmp_path / "pairing.json"))
    for name in ("VELOQ_LINK_PHONE", "VELOQ_LINK_DIRECT_ONLY", "VELOQ_RELAY", "VELOQ_STUN"):
        monkeypatch.delenv(name, raising=False)
    folder = tmp_path / "phone"
    folder.mkdir()
    running = Engine(folder)
    yield running
    running.close()


def rides_in(engine: Engine, folder: Path, count: int) -> None:
    folder.mkdir()
    for day in range(count):
        start = 1_773_471_600 + day * 86_400
        engine.command(f"ride {folder / f'ride-{day}.fit'} {start} 21600")


def test_a_script_pairs_reads_imports_once_and_exports_across_the_phone_leaving(
    engine, tmp_path
):
    from veloq_link import connect

    async def script():
        shown = []

        def scan(kind, text):
            shown.append(kind)
            engine.invite(text)

        async with await connect(
            by="qr", address=engine.address, scope=("read", "import"), show=scan
        ) as phone:
            assert shown == ["qr"]
            assert phone.direct == engine.address
            empty = await phone.feed.page(limit=5)
            assert empty["cards"] == []

            rides = tmp_path / "rides"
            rides_in(engine, rides, 6)
            first = await phone.import_files(rides)
            assert (first["files"], first["held"], first["sent"]) == (6, 0, 6), first
            assert first["confirmed"] is True
            assert first["status"]["state"] == "done", first["status"]
            assert first["status"]["stored"] == 6, first["status"]

            again = await phone.import_files(rides)
            assert (again["files"], again["held"], again["sent"]) == (6, 6, 0), again

            page = await phone.feed.page(limit=10)
            assert len(page["cards"]) == 6

            events, cut = [], []

            def progress(event):
                events.append(event)
                if event["event"] == "reading" and not cut:
                    cut.append(event)
                    engine.command("background")
                elif event["event"] == "waiting":
                    engine.command("front")

            archive = tmp_path / "library.zip"
            exported = await phone.export_library(archive, "fit", progress=progress)
        return exported, archive, events, cut

    exported, archive, events, cut = asyncio.run(script())

    assert cut and cut[0]["written"] < cut[0]["bytes"], "the export fit in one read: no cut"
    waiting = [event for event in events if event["event"] == "waiting"]
    assert waiting and waiting[0]["reason"] == "background", events
    assert {"event": "resumed"} in events, events
    written = [event["written"] for event in events if event["event"] == "reading"]
    assert written == sorted(set(written)), f"a range was read twice: {written}"
    data = archive.read_bytes()
    assert exported["bytes"] == len(data)
    assert exported["sha256"] == hashlib.sha256(data).hexdigest()
    assert exported["rides"] == 6
    with zipfile.ZipFile(archive) as zipped:
        fits = [name for name in zipped.namelist() if name.endswith(".fit")]
    assert len(fits) == 6, fits


def test_a_kept_pairing_reconnects_with_no_code_shown(engine):
    from veloq_link import connect

    async def twice():
        async with await connect(
            address=engine.address, show=lambda kind, text: engine.invite(text)
        ) as phone:
            await phone.feed.page(limit=1)

        def never(kind, text):
            raise AssertionError("a kept pairing showed a code")

        async with await connect(show=never) as phone:
            return await phone.feed.page(limit=1)

    assert asyncio.run(twice())["cards"] == []


def test_a_dead_kept_address_ahead_of_the_live_one_still_connects_with_no_relay(engine):
    """The kept addresses are dialled together, so a dead one first costs nothing."""
    import json

    from veloq_link import connect
    from veloq_link._link import LinkError

    async def pair_then_reconnect():
        async with await connect(
            address=engine.address, show=lambda kind, text: engine.invite(text)
        ) as phone:
            await phone.feed.page(limit=1)

        state = Path(os.environ["VELOQ_LINK_STATE"])
        kept = json.loads(state.read_text())
        kept.pop("phoneAddress", None)
        kept["phoneAddresses"] = ["192.0.2.1:9", engine.address]
        state.write_text(json.dumps(kept))

        async with await connect(direct_only=True) as phone:
            page = await phone.feed.page(limit=1)
        return page, json.loads(state.read_text())["phoneAddresses"]

    try:
        page, kept = asyncio.run(pair_then_reconnect())
    except LinkError as error:
        pytest.fail(f"a live kept address behind a dead one was not reached: {error}")
    assert page["cards"] == []
    assert kept[0] == engine.address
