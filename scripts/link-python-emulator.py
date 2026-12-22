#!/usr/bin/env python3
"""Pairs the Python package with the real app on an emulator, in demo mode, and proves the link.

The run, in order, each step printed with what it saw:
  pair       a QR invitation asking read and edit, opened on the phone by a deep link and
             accepted on the approval sheet by a Maestro tap
  read       a page of the feed, and the rights the phone granted
  edit       a section renamed, its new name read back, then its first name restored
  reconnect  the link closed and opened again from the kept pairing, with no code shown
  remove     the device removed on its page on the phone, while it is still connected
  refused    the open link's next call and a new connection both fail, with Veloq in front
  control    a new pairing is then accepted, so it was the removal that refused the other

Usage:
  python3 scripts/link-python-emulator.py --serial emulator-5554
  python3 scripts/link-python-emulator.py --serial emulator-5554 --leave-linked NAME

With --leave-linked the run only pairs a device under NAME, accepted on the approval sheet,
and leaves it linked and the link closed, for a check of what a library wipe leaves behind
(scripts/wipe-leftover-run.sh).

Run it on demand and before a release; nothing runs it at landing. It needs a debug build of
this tree on the emulator (`scripts/android-debug-cached.sh`) and the package's library built
from this tree (`maturin develop` in python/veloq). Only an emulator is accepted: the run
relaunches the app and enters demo mode, so a phone someone uses is refused before any command
reaches it.

The link is set up through the relay the app uses. The emulator's network forwards no UDP port
from this host to the phone's direct listener, so the direct route cannot be proved here.

The application id comes from APP_ID, else the development build's, as for every Maestro run.
"""

import argparse
import asyncio
import os
import re
import secrets
import shlex
import subprocess
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import quote

ROOT = Path(__file__).resolve().parent.parent
LOCK = ROOT / "scripts/with-device-lock.sh"
MAESTRO = ROOT / "scripts/with-maestro.sh"
# Named in full, since the flow guard looks for a helper's path in the scripts that run it.
DEMO = ".maestro/helpers/setup-demo-mode.yaml"
ACCEPT = ".maestro/helpers/accept-link-request.yaml"
REMOVE = ".maestro/helpers/remove-linked-device.yaml"
EMULATOR = re.compile(r"emulator-\d+")

# A fresh demo library finds its sections after the home screen is up.
SECTIONS_WAIT = 180
# What the environment may say about another phone or route, which this run must not follow.
LINK_ENV = ("VELOQ_LINK_PHONE", "VELOQ_LINK_DIRECT_ONLY", "VELOQ_RELAY", "VELOQ_STUN")


class CheckFailed(Exception):
    """A step saw something other than what the link promises."""


def check(holds: bool, why: str) -> None:
    if not holds:
        raise CheckFailed(why)


def report(step: str, saw: str) -> None:
    print(f"{step:<10} {saw}", flush=True)


class Emulator:
    """The app on one emulator, driven by `adb` and by the Maestro helpers."""

    def __init__(self, serial: str):
        self.serial = serial
        self.app = os.environ.get("APP_ID") or subprocess.run(
            ["node", str(ROOT / "scripts/lib/app-identity.js"), "appId"],
            env={**os.environ, "APP_VARIANT": "dev"},
            check=True,
            capture_output=True,
            text=True,
        ).stdout.strip()

    def shell(self, *command: str) -> str:
        return subprocess.run(
            ["adb", "-s", self.serial, "shell", shlex.join(command)],
            check=True,
            capture_output=True,
            text=True,
        ).stdout

    def flow(self, helper: str, **env: str) -> None:
        """Run one Maestro helper, and fail with what it printed when it fails."""
        passed = [part for key, value in env.items() for part in ("-e", f"{key}={value}")]
        ran = subprocess.run(
            [str(MAESTRO), "test", *passed, helper, "--no-ansi"],
            env={**os.environ, "APP_ID": self.app},
            cwd=ROOT,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
        )
        check(ran.returncode == 0, f"the {helper} flow failed:\n{ran.stdout}")

    def open_invitation(self, text: str) -> None:
        self.shell(
            *("am", "start", "-a", "android.intent.action.VIEW", "-p", self.app),
            *("-d", f"veloq:///linked-devices?code={quote(text, safe='')}"),
        )

    def in_front(self) -> bool:
        windows = self.shell("dumpsys", "window").splitlines()
        return any("mCurrentFocus" in line and f"{self.app}/" in line for line in windows)


def no_code(kind: str, _text: str) -> None:
    raise CheckFailed(f"a kept pairing showed a {kind}")


async def a_section(phone) -> str:
    """The id of one section, once the demo library has found its sections."""
    deadline = time.monotonic() + SECTIONS_WAIT
    while time.monotonic() < deadline:
        sections = (await phone.routes.screen(sectionLimit=1))["sections"]
        if sections:
            return sections[0]["id"]
        await asyncio.sleep(2)
    raise CheckFailed(f"the demo library held no section within {SECTIONS_WAIT} seconds")


async def rename_and_restore(phone, name: str) -> str:
    section = await a_section(phone)

    async def shown() -> str | None:
        return (await phone.section.detail(id=section))["section"]["name"]

    before, names = await shown(), await phone.sections.names()
    await phone.section.rename(id=section, name=name)
    renamed = await shown()
    await phone.section.rename(id=section, name=before or "")
    after = await shown()
    check(renamed == name, f"section {section} read {renamed!r} after it was renamed {name!r}")
    check(after == before, f"section {section} read {after!r} restored, {before!r} before")
    check(await phone.sections.names() == names, "the names held differ once restored")
    return f"section {section}: {before!r}, renamed {renamed!r}, restored {after!r}"


async def pair(emulator: Emulator, name: str):
    """Pair by an invitation the phone opens from a link, accepted on its approval sheet."""
    from veloq import LinkError, connect

    with ThreadPoolExecutor(1) as taps:
        accepting = []

        def invite(_kind: str, text: str) -> None:
            # The offer is made once this returns, so the tap waits beside it.
            emulator.open_invitation(text)
            accepting.append(taps.submit(emulator.flow, ACCEPT))

        try:
            phone = await connect(name, scope=("read", "edit"), show=invite)
        except LinkError as error:
            for tap in accepting:
                tap.result()
            raise CheckFailed(f"the pairing failed: {error}") from error
        for tap in accepting:
            tap.result()
    check(len(accepting) == 1, f"a first pairing showed {len(accepting)} codes, not one")
    return phone


async def prove(emulator: Emulator, kept: Path) -> None:
    from veloq import LinkError, connect

    name = f"Link check {secrets.token_hex(3)}"
    os.environ["VELOQ_LINK_STATE"] = str(kept / "pairing.json")
    async with await pair(emulator, name) as phone:
        hello = phone.hello
        report("pair", f"{name} linked, app {hello['app']}, phone named {hello['device']!r}")

        listed = await phone.status.linkedDevices()
        device = listed["thisBrowser"]
        mine = next(d for d in listed["devices"] if d["id"] == device)
        check(sorted(mine["scope"]) == ["edit", "read"], f"the phone granted {mine['scope']}")
        page = await phone.feed.page(limit=5)
        check(len(page["cards"]) > 0, "the feed held no activity")
        cards, matched = len(page["cards"]), page["matchedCount"]
        report("read", f"{cards} of {matched} activities, rights read, edit")
        report("edit", await rename_and_restore(phone, name))

    async with await connect(name, show=no_code) as phone:
        check(
            (await phone.status.linkedDevices())["thisBrowser"] == device,
            "the phone knows the reconnected client as another device",
        )
        again = await phone.feed.page(limit=5)
        check(
            [card["id"] for card in again["cards"]] == [card["id"] for card in page["cards"]],
            "the feed read differs after the reconnect",
        )
        latest = (await phone.status.connections(limit=1))["connections"][0]
        check(latest["route"] == "relay", f"the reconnect was set up by {latest['route']}")
        report("reconnect", "from the kept pairing, no code shown, set up through the relay")

        emulator.flow(REMOVE, DEVICE_ID=device)
        report("remove", f"{name} removed on its page")
        try:
            await phone.feed.page(limit=1)
        except LinkError as error:
            report("refused", f"the open link: {error}")
        else:
            raise CheckFailed("the open link still read the feed after its device was removed")

    try:
        phone = await connect(name, show=no_code)
    except LinkError as error:
        # A phone that left the front refuses everyone, which would prove nothing.
        check(emulator.in_front(), "Veloq was not in front when the connection was refused")
        report("refused", f"a new connection: {error}")
    else:
        await phone.close()
        raise CheckFailed("a removed device connected again")

    # The refusal reads as a wait that ran out, as it would from a phone whose link had died,
    # so the same phone has to take a new pairing. An invitation is read when the screen
    # mounts, so the screen the removal left open is left first.
    emulator.shell("input", "keyevent", "KEYCODE_BACK")
    os.environ["VELOQ_LINK_STATE"] = str(kept / "control.json")
    async with await pair(emulator, f"{name} control") as phone:
        check(len((await phone.feed.page(limit=1))["cards"]) == 1, "the new pairing read no feed")
        await phone.link.unlink()
    report("control", "a new pairing on the same phone was accepted, read the feed and unlinked")


async def leave_linked(emulator: Emulator, kept: Path, name: str) -> None:
    """Pair a device under `name` and close the link, leaving the phone listing the device."""
    os.environ["VELOQ_LINK_STATE"] = str(kept / "pairing.json")
    async with await pair(emulator, name) as phone:
        listed = await phone.status.linkedDevices()
        mine = next(d for d in listed["devices"] if d["id"] == listed["thisBrowser"])
        report("linked", f"{name} left linked as {mine['id']}")


async def unlink_kept() -> None:
    """Take back the pairing a failed run left on the phone, when it can still be reached."""
    from veloq import LinkError, connect

    if not Path(os.environ.get("VELOQ_LINK_STATE", "")).is_file():
        return
    try:
        async with await connect(show=no_code) as phone:
            await phone.link.unlink()
    except (CheckFailed, LinkError) as error:
        print(f"the phone may still list the device this run linked: {error}", file=sys.stderr)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--serial", required=True, help="an emulator's serial, as adb lists it")
    parser.add_argument("--leave-linked", metavar="NAME", help="pair a device under NAME and stop")
    arguments = parser.parse_args()
    serial = arguments.serial
    if not EMULATOR.fullmatch(serial):
        print(f"link-python-emulator: {serial} is not an emulator.", file=sys.stderr)
        return 2

    os.environ["ANDROID_SERIAL"] = serial
    if not os.environ.get("VELOQ_DEVICE_LOCK_HELD"):
        os.execv(LOCK, [str(LOCK), sys.executable, __file__, *sys.argv[1:]])

    sys.path.insert(0, str(ROOT / "python/veloq/src"))
    from veloq import LinkError, protocol_range

    for variable in (*LINK_ENV, "VELOQ_LINK_STATE"):
        os.environ.pop(variable, None)
    try:
        protocol_range()
        emulator = Emulator(serial)
        emulator.flow(DEMO)
        with tempfile.TemporaryDirectory(prefix="veloq-") as kept:
            try:
                if arguments.leave_linked:
                    asyncio.run(leave_linked(emulator, Path(kept), arguments.leave_linked))
                else:
                    asyncio.run(prove(emulator, Path(kept)))
            except BaseException:
                asyncio.run(unlink_kept())
                raise
    except (CheckFailed, LinkError) as error:
        print(f"FAIL: {error}", file=sys.stderr)
        return 1
    except subprocess.CalledProcessError as error:
        print(f"FAIL: {error}\n{error.stderr}", file=sys.stderr)
        return 1
    if arguments.leave_linked:
        print(f"PASS: {arguments.leave_linked} left linked")
        return 0
    print("PASS: paired, read, edited, reconnected, and refused once removed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
