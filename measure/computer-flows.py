#!/usr/bin/env python3
"""Runs the `veloq` command against the engine's stand-in phone and records each run.

Every run prints its arguments, exit code, time and the start of both streams, so a page about
the command can state what was seen. Nothing leaves this machine: the phone is
`link_test_engine` on loopback and every pairing is direct.

Usage, from modules/veloqrs/rust, after
`cargo build -p veloq-cli --bins && cargo build -p veloqrs --example link_test_engine`:

    python3 ../../../measure/computer-flows.py target/debug [--full]

`--full` prints both streams whole.
"""

import json
import os
import pty
import re
import select
import signal
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
from pathlib import Path

BUILT = Path(sys.argv[1]).resolve()
FULL = "--full" in sys.argv
CLI = BUILT / "veloq"
DAY = 86_400
START = 1_773_471_600
ROOT = Path(tempfile.mkdtemp(prefix="computer-flows-"))
ENV = {k: v for k, v in os.environ.items() if not k.startswith("VELOQ_")}
ENV["VELOQ_STATE"] = str(ROOT / "pairing.json")


class Phone:
    def __init__(self, folder):
        folder.mkdir()
        self.process = subprocess.Popen(
            [BUILT / "examples/link_test_engine", folder],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
            text=True, bufsize=1,
        )
        self.address = "127.0.0.1:" + self.process.stdout.readline().split()[1]

    def ask(self, line):
        self.process.stdin.write(line + "\n")
        return self.process.stdout.readline().strip()


def trimmed(text):
    text = text.replace(str(ROOT), "SCRATCH").strip()
    if FULL or len(text) < 700:
        return text
    return text[:700] + f" ... ({len(text)} characters)"


def record(label, args, code, seconds, out, err):
    print(f"\n### {label}\n$ veloq {' '.join(map(str, args))}".replace(str(ROOT), "SCRATCH"))
    print(f"exit {code}, {seconds:.1f} s")
    for name, text in (("stdout", out), ("stderr", err)):
        if text.strip():
            print(f"{name}: {trimmed(text)}")
    sys.stdout.flush()


def run(label, *args, stdin="", env=None, limit=200):
    began = time.monotonic()
    try:
        done = subprocess.run([CLI, *map(str, args)], input=stdin, capture_output=True,
                              text=True, errors="replace", env=env or ENV, timeout=limit)
        code, out, err = done.returncode, done.stdout, done.stderr
    except subprocess.TimeoutExpired as late:
        code = "none, stopped by the harness"
        out, err = ((s or b"").decode(errors="replace") for s in (late.stdout, late.stderr))
    record(label, args, code, time.monotonic() - began, out, err)
    return code, out, err


def pair(phone, label, *args, env=None):
    args = ("pair", "--json", "--direct-only", "--phone", phone.address, *args)
    began = time.monotonic()
    process = subprocess.Popen([CLI, *args], stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                               text=True, env=env or ENV)
    errors = []
    reader = threading.Thread(target=lambda: errors.append(process.stderr.read()))
    reader.start()
    first = process.stdout.readline()
    if first:
        print("phone:", phone.ask("invite " + json.loads(first)["text"]))
    rest = process.stdout.read()
    code = process.wait()
    reader.join()
    record(label, args, code, time.monotonic() - began, first + rest, errors[0])


def terminal(label, args, keys, wait=2.0, size=(40, 120)):
    """Runs on a pseudo-terminal, sends `keys` in turn, and returns what was drawn after each."""
    import fcntl, struct, termios
    began = time.monotonic()
    pid, fd = pty.fork()
    if pid == 0:
        os.execve(CLI, [str(CLI), *map(str, args)], {**ENV, "TERM": "xterm-256color"})
    fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", *size, 0, 0))
    seen = []

    def drain(seconds):
        got, end = b"", time.monotonic() + seconds
        while time.monotonic() < end:
            if select.select([fd], [], [], 0.1)[0]:
                try:
                    got += os.read(fd, 65536)
                except OSError:
                    break
        return got

    seen.append(drain(wait + 2))
    for key in keys:
        try:
            os.write(fd, key.encode())
        except OSError:
            break
        seen.append(drain(wait))
    # A run that did not end by itself is ended here and says so.
    for _ in range(20):
        ended, status = os.waitpid(pid, os.WNOHANG)
        if ended:
            code = os.waitstatus_to_exitcode(status)
            break
        time.sleep(0.1)
    else:
        os.kill(pid, signal.SIGKILL)
        os.waitpid(pid, 0)
        code = "none, stopped by the harness"
    return code, time.monotonic() - began, seen


def background(args, until, act, stop=signal.SIGINT, label=""):
    """Starts a command that stays, waits for `until` in its output, acts, then stops it."""
    began = time.monotonic()
    process = subprocess.Popen([CLI, *map(str, args)], stdout=subprocess.PIPE,
                               stderr=subprocess.STDOUT, text=True, env=ENV)
    lines = []
    reader = threading.Thread(target=lambda: lines.extend(process.stdout))
    reader.start()
    for _ in range(100):
        if any(until in line for line in lines):
            break
        time.sleep(0.1)
    act(process, lines)
    process.send_signal(stop)
    code = process.wait(timeout=20)
    reader.join()
    record(label, args, code, time.monotonic() - began, "".join(lines), "")


def without_a_phone():
    run("version", "--version")
    run("help", "--help")
    for name in ("pair", "phones", "import", "export", "get", "call", "dash", "agent",
                 "methods", "connect", "relay"):
        run(f"help {name}", name, "--help")
    run("no command")
    run("unknown command", "sync")
    run("mistyped flag", "methods", "--jsn")
    run("mistyped flag with --json", "methods", "--json", "--jsn")
    run("import with no path", "import")
    run("watch without yes", "import", "--watch", ROOT)
    run("unknown form", "export", "--form", "sealed", ROOT / "out")
    run("unknown right", "pair", "--scope", "write")
    run("phone address without a port", "phones", "--phone", "192.0.2.20")
    for name, args in (("get", ("get", "feed.page")), ("import", ("import", "-y", ROOT)),
                       ("export", ("export", "--form", "fit", ROOT / "out")),
                       ("agent", ("agent",)), ("phones", ("phones",))):
        run(f"{name} unpaired", *args)
        run(f"{name} unpaired, json", *args, "--json")
    run("dash without a terminal", "dash")
    code, out, _ = run("methods", "methods", "--json")
    rights = {}
    for line in out.splitlines():
        method = json.loads(line)
        rights[method["right"]] = rights.get(method["right"], 0) + 1
    print("methods by right:", rights, sum(rights.values()))


def with_a_phone(phone):
    direct = ("--direct-only",)
    pair(phone, "pair, default rights")
    print("mode", oct((ROOT / "pairing.json").stat().st_mode & 0o777))
    run("get on an empty library", "get", "feed.page", '{"limit":2}', *direct)
    rides = ROOT / "rides"
    rides.mkdir()
    for day in range(6):
        phone.ask(f"ride {rides / f'ride-{day}.fit'} {START + day * DAY}")
    (rides / "broken.fit").write_bytes(b"not a ride")
    (rides / "notes.txt").write_text("nothing")
    run("import, declined by a script with no --yes", "import", rides, *direct)
    run("import, declined, json", "import", rides, *direct, "--json")
    run("import", "import", "-y", rides, *direct)
    run("import again", "import", "-y", rides, *direct)
    run("import again, json", "import", "-y", rides, *direct, "--json")
    run("import a path that is not there", "import", "-y", ROOT / "nowhere", *direct)
    empty = ROOT / "empty"
    empty.mkdir()
    run("import an empty folder", "import", "-y", empty, *direct)
    only_broken = ROOT / "only-broken"
    only_broken.mkdir()
    (only_broken / "broken.fit").write_bytes(b"not a ride")
    run("import only an unreadable file", "import", "-y", only_broken, *direct)

    extra = ROOT / "extra"
    extra.mkdir()
    phone.ask(f"ride {extra / 'extra.fit'} {START + 40 * DAY}")
    for answer in ("n\n", "y\n"):
        code, seconds, seen = terminal("", ("import", extra, *direct), [answer])
        record(f"import on a terminal, answering {answer.strip()}", ("import", extra), code,
               seconds, b"".join(seen).decode(errors="replace"), "")

    for form in ("fit", "gpx", "table", "decrypted"):
        out = ROOT / f"out-{form}"
        run(f"export {form}", "export", "--form", form, out, *direct)
        names = sorted(str(p.relative_to(out)) for p in out.rglob("*") if p.is_file())
        print("wrote:", len(names), names[:12])
    run("export again into the same folder", "export", "--form", "fit", ROOT / "out-fit", *direct)
    print("now:", sorted(p.name for p in (ROOT / "out-fit").iterdir())[:8])
    run("export a span, json", "export", "--form", "table", "--since", "2026-03-15", "--until",
        "2026-03-16", "--sports", "Ride", ROOT / "out-span", *direct, "--json")
    run("export nothing in the span", "export", "--form", "fit", "--since", "2030-01-01",
        ROOT / "out-none", *direct)
    run("export, a bad day", "export", "--form", "fit", "--since", "15/03/2026", ROOT / "x", *direct)
    run("export, a bad sport", "export", "--form", "fit", "--sports", "Cycling", ROOT / "x", *direct)

    run("get, params that are not JSON", "get", "feed.page", "{limit:2}", *direct)
    run("get, unknown method", "get", "feed.pages", *direct)
    run("get, a write", "get", "section.acceptAll", *direct)
    run("call, a right not granted", "call", "section.acceptAll", *direct)
    run("call, a right not granted, json", "call", "section.acceptAll", *direct, "--json")
    run("get, json", "get", "feed.page", '{"limit":1}', *direct, "--json")

    asks = [
        {"jsonrpc": "2.0", "id": 1, "method": "initialize",
         "params": {"protocolVersion": "2024-11-05", "capabilities": {},
                    "clientInfo": {"name": "harness", "version": "1"}}},
        {"jsonrpc": "2.0", "method": "notifications/initialized"},
        {"jsonrpc": "2.0", "id": 2, "method": "tools/list"},
        {"jsonrpc": "2.0", "id": 3, "method": "tools/call",
         "params": {"name": "activities", "arguments": {"limit": 2}}},
        {"jsonrpc": "2.0", "id": 4, "method": "tools/call",
         "params": {"name": "library", "arguments": {}}},
        {"jsonrpc": "2.0", "id": 5, "method": "tools/call",
         "params": {"name": "nothing", "arguments": {}}},
    ]
    code, out, _ = run("agent", "agent", *direct, stdin="".join(json.dumps(a) + "\n" for a in asks))
    for line in out.splitlines():
        reply = json.loads(line)
        tools = reply.get("result", {}).get("tools")
        print("agent reply", reply["id"],
              [t["name"] for t in tools] if tools else json.dumps(reply)[:400])

    watched = ROOT / "watched"
    watched.mkdir()

    def drop(process, lines):
        time.sleep(1)
        phone.ask(f"ride {watched / 'new.fit'} {START + 60 * DAY}")
        (watched / "bad.gpx").write_text("<gpx>")
        time.sleep(8)

    background(("import", "--watch", "--yes", watched, *direct), "never said", drop,
               label="watch a folder, stopped with Ctrl-C")

    phone.ask("background")
    run("get while the phone is away, 8 s limit", "get", "feed.page", *direct, "--wait-limit", 8)
    run("the same, json", "get", "feed.page", *direct, "--wait-limit", 8, "--json")
    print("phone:", phone.ask("front"))
    run("get once it is back", "get", "feed.page", '{"limit":1}', *direct, "--json")
    run("phones, paired", "phones")
    run("phones, paired, json", "phones", "--json")

    tabs = "1234567890-="
    code, seconds, seen = terminal("", ("dash", *direct), [*tabs, "q"], wait=2.5)
    record("dash, every tab, then q", ("dash",), code, seconds, "", "")
    (ROOT / "dash.raw").write_bytes(b"\x00\x00SPLIT\x00\x00".join(seen))
    print("dash screens kept in", ROOT / "dash.raw")
    copy = Path(ENV["VELOQ_STATE"] + ".copy")
    print("copy beside the pairing:", copy.exists(), len(list(copy.glob("*"))) if copy.exists() else 0)
    code, seconds, _ = terminal("", ("dash", "--no-copy", *direct), ["q"])
    record("dash --no-copy, then q", ("dash", "--no-copy"), code, seconds, "", "")
    print("copy left:", copy.exists())

    pair(phone, "pair again asking every right", "--scope", "read,edit,import,delete")
    run("call, an edit", "call", "section.acceptAll", *direct)
    run("call, unlink", "call", "link.unlink", *direct)
    print("pairing file left:", Path(ENV["VELOQ_STATE"]).exists())
    run("get after unlinking", "get", "feed.page", *direct, "--wait-limit", 8)
    pair(phone, "pair again after unlinking")
    phone.ask("disconnect")
    run("get after the phone disconnected it", "get", "feed.page", *direct, "--wait-limit", 8)


def servers():
    def page(process, lines):
        for path in ("", "phones", "nothing-here"):
            try:
                with urllib.request.urlopen(f"http://127.0.0.1:29371/{path}", timeout=5) as reply:
                    print("GET", path or "/", reply.status, reply.headers.get("content-type"),
                          len(reply.read()))
            except Exception as error:
                print("GET", path, error)
        run("connect on a port in use", "connect", "--no-open", "--port", 29371, limit=5)

    background(("connect", "--no-open", "--port", "29371"), "Ctrl-C", page,
               label="connect, stopped with Ctrl-C")

    def relay(process, lines):
        run("relay on a port in use", "relay", "--listen", "127.0.0.1:28787", limit=5)

    background(("relay", "--listen", "127.0.0.1:28787"), "Ctrl-C", relay,
               label="relay, stopped with Ctrl-C")


if __name__ == "__main__":
    print("scratch", ROOT)
    without_a_phone()
    phone = Phone(ROOT / "phone")
    try:
        with_a_phone(phone)
    finally:
        phone.ask("quit") if phone.process.poll() is None else None
    servers()
    run("pair with nobody scanning", "pair", "--direct-only", "--phone", "127.0.0.1:29999", limit=200)
