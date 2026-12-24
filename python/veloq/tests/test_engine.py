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
import json
import os
import re
import queue
import shutil
import subprocess
import sys
import threading
import zipfile
from pathlib import Path

import pytest

ENGINE = os.environ.get("VELOQ_TEST_ENGINE")
REQUIRED = os.environ.get("VELOQ_REQUIRE_ENGINE") == "1"
# Seconds the test engine may take to answer one line before the test fails.
ANSWER_WITHIN = 60.0

TABLE = json.loads((Path(__file__).resolve().parents[3] / "web/connect/methods.json").read_text())
RIGHTS = list(dict.fromkeys(method["scope"] for method in TABLE["methods"]))
# One method needing each right, with params an empty library answers.
NEEDING = {
    "read": ("feed.page", {"limit": 1}),
    "edit": ("section.acceptAll", {}),
    "import": ("import.stop", {}),
    "delete": ("labels.remove", {"label": "Unused"}),
}


def needs(reason):
    if REQUIRED:
        pytest.fail(reason)
    pytest.skip(reason)


class Engine:
    """The test engine as a process, driven one line at a time."""

    def __init__(
        self,
        folder: Path,
        command=None,
        answer_within: float = ANSWER_WITHIN,
        ready_within: float = ANSWER_WITHIN,
    ):
        self.answer_within = answer_within
        self.process = subprocess.Popen(
            command or [ENGINE, str(folder)],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            text=True,
            bufsize=1,
        )
        self.lines = queue.Queue()
        threading.Thread(target=self.pump, daemon=True).start()
        ready = self.next_line("ready", ready_within).split()
        assert ready[:1] == ["ready"], ready
        self.address = f"127.0.0.1:{ready[1]}"

    def pump(self):
        for line in self.process.stdout:
            self.lines.put(line)
        self.lines.put(None)

    def next_line(self, waiting_for: str, within: float | None = None) -> str:
        """The engine's next line, or a failure when it says nothing within its bound."""
        bound = self.answer_within if within is None else within
        try:
            line = self.lines.get(timeout=bound)
        except queue.Empty:
            self.process.kill()
            pytest.fail(f"the engine said nothing for {bound} s, waiting for {waiting_for}")
        assert line is not None, f"the engine ended, waiting for {waiting_for}"
        return line

    def command(self, line: str) -> str:
        self.process.stdin.write(line + "\n")
        self.process.stdin.flush()
        reply = self.next_line(line).strip()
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


def test_a_slow_start_does_not_spend_the_bound_on_answering(tmp_path):
    slow = [
        sys.executable, "-c",
        "import time; time.sleep(1.5); print('ready 1', flush=True); time.sleep(300)",
    ]
    engine = Engine(tmp_path, command=slow, answer_within=1.0, ready_within=30.0)
    try:
        assert engine.address == "127.0.0.1:1"
    finally:
        engine.process.kill()


def test_an_engine_that_never_answers_fails_its_test_within_the_bound(tmp_path):
    silent = [sys.executable, "-c", "import time; print('ready 1', flush=True); time.sleep(300)"]
    stuck = Engine(tmp_path, command=silent, answer_within=1.0, ready_within=30.0)
    try:
        with pytest.raises(pytest.fail.Exception, match="said nothing"):
            stuck.command("invite anything")
    finally:
        stuck.close()


def test_an_engine_that_never_says_ready_fails_its_test_within_the_bound(tmp_path):
    silent = [sys.executable, "-c", "import time; time.sleep(300)"]
    with pytest.raises(pytest.fail.Exception, match="waiting for ready"):
        Engine(tmp_path, command=silent, answer_within=1.0, ready_within=1.0)


@pytest.fixture
def engine(tmp_path, monkeypatch):
    if not ENGINE or not Path(ENGINE).exists():
        needs("no test engine: build link_test_engine and set VELOQ_TEST_ENGINE")
    try:
        import veloq._native  # noqa: F401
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
    from veloq import connect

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
    # The phone's departure reaches the client as its farewell or, when the
    # connection closes first, as silence; both end the wait the same way.
    assert waiting and waiting[0]["reason"] in {"background", "silent"}, events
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


def test_closing_the_phone_while_an_import_waits_in_its_confirm_ends_both(engine, tmp_path):
    from veloq import connect

    entered = threading.Event()
    release = threading.Event()
    beats = []

    def confirm(preview):
        entered.set()
        release.wait(30)
        return True

    async def script():
        async with await connect(
            by="qr", address=engine.address, scope=("read", "import"), show=lambda k, t: engine.invite(t)
        ) as phone:
            rides = tmp_path / "rides"
            rides_in(engine, rides, 2)
            importing = asyncio.create_task(phone.import_files(rides, confirm=confirm))
            while not entered.is_set():
                await asyncio.sleep(0.01)
            closing = asyncio.create_task(phone.close())
            await asyncio.sleep(0.2)
            # A third thread still runs while close waits for the import.
            ticker = threading.Thread(target=lambda: beats.append(True))
            ticker.start()
            ticker.join(5)
            release.set()
            await asyncio.wait_for(closing, 10)
            try:
                await asyncio.wait_for(importing, 10)
            except Exception:
                pass

    asyncio.run(script())
    assert beats == [True]


SERIES = ["time", "heartrate", "watts", "latlng", "altitude", "distance", "cadence"]


def test_gathered_reads_are_outstanding_together_and_a_quick_one_overtakes_a_slow_one(
    engine, tmp_path
):
    from veloq import connect

    async def script():
        async with await connect(
            by="qr",
            address=engine.address,
            scope=("read", "import"),
            show=lambda kind, text: engine.invite(text),
        ) as phone:
            rides = tmp_path / "rides"
            rides.mkdir()
            engine.command(f"ride {rides / 'long.fit'} 1773471600 200000")
            await phone.import_files(rides)
            ride = (await phone.feed.page(limit=1))["cards"][0]["id"]

            answered = []

            async def read(name, call):
                await call
                answered.append(name)

            slow = asyncio.create_task(read("slow", phone.activity.streams(id=ride, types=SERIES)))
            await asyncio.sleep(0.05)
            quick = asyncio.create_task(read("quick", phone.feed.page(limit=1)))
            await asyncio.gather(slow, quick)

            # More than the link takes at once: the rest wait here, none is
            # turned away by the phone as busy.
            pages = await asyncio.gather(*(phone.feed.page(limit=1) for _ in range(40)))
        return answered, pages

    answered, pages = asyncio.run(script())
    assert answered == ["quick", "slow"]
    assert [page["cards"][0]["id"] for page in pages] == [pages[0]["cards"][0]["id"]] * 40


def test_a_client_the_phone_disconnects_stays_away_until_the_caller_connects_again(engine):
    from veloq import LinkError, connect

    async def script():
        async with await connect(
            address=engine.address, show=lambda kind, text: engine.invite(text)
        ) as phone:
            await phone.feed.page(limit=1)
            engine.command("disconnect")
            # The farewell is read by the idle link or by the next ask.
            for _ in range(2):
                with pytest.raises(LinkError, match="connect again"):
                    await phone.feed.page(limit=1)
            assert engine.command("connected") == "connected 0"

        # Disconnect all closed the listener; the app in front opens it again.
        engine.command("front")
        async with await connect() as phone:
            await phone.feed.page(limit=1)
            assert engine.command("connected") == "connected 1"

    asyncio.run(script())


def test_a_kept_pairing_reconnects_with_no_code_shown(engine):
    from veloq import connect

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

    from veloq import connect
    from veloq._link import LinkError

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


def test_each_right_the_table_names_has_a_method_to_ask():
    assert sorted(NEEDING) == sorted(RIGHTS)
    scopes = {method["name"]: method["scope"] for method in TABLE["methods"]}
    assert {right: scopes[name] for right, (name, _) in NEEDING.items()} == {
        right: right for right in NEEDING
    }


@pytest.mark.parametrize("right", RIGHTS)
def test_a_script_is_granted_each_right_and_answered_a_method_needing_it(engine, right):
    from veloq import connect

    name, params = NEEDING[right]

    async def script():
        async with await connect(
            address=engine.address,
            scope=("read", right),
            show=lambda kind, text: engine.invite(text),
        ) as phone:
            return await phone.call(name, params)

    assert asyncio.run(script()) is not None


EXAMPLES = Path(__file__).resolve().parents[1] / "examples"
SOURCE = Path(__file__).resolve().parents[1] / "src"


def run_example(name: str, *args) -> subprocess.CompletedProcess:
    """One example as its own process, the way a person runs it: it reconnects from the
    kept pairing and asks for no code."""
    environment = dict(os.environ, VELOQ_LINK_DIRECT_ONLY="1")
    environment["PYTHONPATH"] = os.pathsep.join(
        part for part in (str(SOURCE), os.environ.get("PYTHONPATH")) if part
    )
    return subprocess.run(
        [sys.executable, str(EXAMPLES / name), *map(str, args)],
        capture_output=True,
        text=True,
        timeout=120,
        env=environment,
    )


def assert_ran_to_its_end(result: subprocess.CompletedProcess) -> None:
    assert result.returncode == 0, result.stderr
    assert "Traceback" not in result.stderr, result.stderr
    assert "Scan this" not in result.stderr and "Enter this code" not in result.stderr, (
        "a kept pairing showed a code"
    )


def library_of_rides(engine: Engine, tmp_path: Path, count: int = 6) -> Path:
    """Pair the engine as a first run does, then import a folder of rides through the
    import example, so the reads that follow have a library to read."""
    from veloq import connect

    async def pair():
        async with await connect(
            by="qr",
            address=engine.address,
            scope=("read", "import"),
            show=lambda kind, text: engine.invite(text),
        ) as phone:
            await phone.feed.page(limit=1)

    asyncio.run(pair())
    rides = tmp_path / "rides"
    rides_in(engine, rides, count)
    assert_ran_to_its_end(run_example("import_folder.py", rides))
    return rides


@pytest.mark.parametrize(
    "example", ["connect_and_list.py", "training_summary.py"]
)
def test_a_read_example_runs_to_its_end_against_the_engine(engine, tmp_path, example):
    library_of_rides(engine, tmp_path)
    assert_ran_to_its_end(run_example(example))


def test_the_import_example_sends_a_folder_once_and_finds_it_held_the_second_time(
    engine, tmp_path
):
    rides = library_of_rides(engine, tmp_path)
    again = run_example("import_folder.py", rides)
    assert_ran_to_its_end(again)
    assert "6 files: 0 sent, 6 already held" in again.stdout, again.stdout


@pytest.mark.timeout(300)
def test_the_export_example_leaves_a_zip_of_rides_that_imports_again(engine, tmp_path):
    library_of_rides(engine, tmp_path)
    archive = tmp_path / "library.zip"
    assert_ran_to_its_end(run_example("export_library.py", archive))
    with zipfile.ZipFile(archive) as zipped:
        fits = [name for name in zipped.namelist() if name.endswith(".fit")]
    assert len(fits) == 6, fits
    again = run_example("import_folder.py", archive)
    assert_ran_to_its_end(again)
    assert "6 files: 0 sent, 6 already held" in again.stdout, again.stdout


REPOSITORY = Path(__file__).resolve().parents[3]
LINK_EXAMPLES = REPOSITORY / "modules/veloqrs/rust/veloqrs/examples/link"
# The veloq command and the Rust example, built by the caller as the engine is.
VELOQ = os.environ.get("VELOQ_BIN")
RUST_FLOW = os.environ.get("VELOQ_RUST_FLOW")
# The languages of the one flow, with the tool each needs to run.
FLOWS = {
    "python": sys.executable,
    "rust": RUST_FLOW,
    "shell": "jq",
    "javascript": "node",
    "go": "go",
}
ACTIVITY_LINE = re.compile(r"\d{4}-\d{2}-\d{2}  ")


def flow_command(language: str) -> list[str]:
    tool = FLOWS[language]
    if not tool or not shutil.which(tool):
        needs(f"nothing to run the {language} flow with: {tool or 'VELOQ_RUST_FLOW is unset'}")
    if language in ("shell", "javascript", "go") and not (VELOQ and Path(VELOQ).exists()):
        needs("no veloq command: build veloq-cli and set VELOQ_BIN")
    return {
        "python": [sys.executable, str(EXAMPLES / "flow.py")],
        "rust": [RUST_FLOW],
        "shell": ["sh", str(LINK_EXAMPLES / "flow.sh")],
        "javascript": ["node", str(LINK_EXAMPLES / "flow.mjs")],
        "go": ["go", "run", str(LINK_EXAMPLES / "flow.go")],
    }[language]


def scanned_text(line: str) -> str | None:
    """The invitation a line of a flow's output carries, if it carries one."""
    if not line.startswith("{"):
        return None
    try:
        value = json.loads(line)
    except ValueError:
        return None
    if value.get("event") == "invitation":
        return value["text"]
    return line.strip() if "room" in value and "secret" in value else None


def run_flow(engine: Engine, language: str, folder: Path):
    """Run one flow in `folder`, scanning on the phone each invitation it shows."""
    folder.mkdir(exist_ok=True)
    environment = dict(
        os.environ,
        VELOQ_LINK_PHONE=engine.address,
        VELOQ_LINK_DIRECT_ONLY="1",
        VELOQ_LINK_STATE=str(folder / "link.json"),
        VELOQ_STATE=str(folder / "command.json"),
    )
    environment["PYTHONPATH"] = os.pathsep.join(
        part for part in (str(SOURCE), os.environ.get("PYTHONPATH")) if part
    )
    if VELOQ:
        environment["PATH"] = os.pathsep.join([str(Path(VELOQ).parent), environment["PATH"]])
    process = subprocess.Popen(
        flow_command(language),
        cwd=folder,
        env=environment,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    out, err, scanned, failures = [], [], [], []
    one_at_a_time = threading.Lock()

    def read(stream, lines):
        for line in stream:
            lines.append(line.rstrip("\n"))
            text = scanned_text(line)
            if text is None:
                continue
            with one_at_a_time:
                # The command says it on stdout alone, the libraries on stderr.
                if text not in scanned:
                    scanned.append(text)
                    try:
                        engine.invite(text)
                    except AssertionError as error:
                        failures.append(error)

    readers = [
        threading.Thread(target=read, args=pair, daemon=True)
        for pair in ((process.stdout, out), (process.stderr, err))
    ]
    for reader in readers:
        reader.start()
    try:
        process.wait(timeout=240)
    finally:
        process.kill()
    for reader in readers:
        reader.join(timeout=10)
    assert not failures, failures
    assert process.returncode == 0, "\n".join(err + out)
    return out, len(scanned)


@pytest.mark.parametrize("language", list(FLOWS))
def test_the_flow_in_every_language_prints_the_same_activities(engine, tmp_path, language):
    from veloq import connect

    library_of_rides(engine, tmp_path)

    async def on_the_phone():
        async with await connect() as phone:
            return (await phone.feed.page(limit=5))["cards"]

    cards = asyncio.run(on_the_phone())
    listed = [
        f"{card['startDateLocal'][:10]}  {card['sportType']}  {card['name']}" for card in cards
    ]
    assert len(listed) == 5

    folder = tmp_path / language
    out, pairings = run_flow(engine, language, folder)
    assert pairings == 1, out
    assert [line for line in out if ACTIVITY_LINE.match(line)] == listed * 2, out
    assert f"Read {cards[0]['name']}: moving {int(cards[0]['movingTime'])} s" in out, out
    exported = [line.removeprefix("Exported ") for line in out if line.startswith("Exported ")]
    assert len(exported) == 1, out
    assert "<trkpt" in (folder / exported[0]).read_text()

    again, pairings = run_flow(engine, language, folder)
    assert pairings == 0, again
    assert [line for line in again if ACTIVITY_LINE.match(line)] == listed * 2, again
