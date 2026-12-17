#!/usr/bin/env python3
"""Times each window to its first drawn screen and reads its memory, on an X server of its own.

Usage: run.py <work dir> <rounds> [screen,...]

The work dir holds `page/` (package-connect-page.mjs --dir), `answers.json` (answers.ts) and the
built probes; `run.sh` makes them. Each start has an empty home, so nothing is warm but the disk
cache. Memory is the proportional set size of the process and everything it started, three seconds
after the screen is drawn, so a library shared with another process is counted once.
"""
import json, os, pathlib, re, shutil, signal, statistics, subprocess, sys, tempfile, time, urllib.request

WORK, ROUNDS = pathlib.Path(sys.argv[1]), int(sys.argv[2])
HERE = pathlib.Path(__file__).resolve().parent
PORT = 29377
ORIGIN = f"127.0.0.1:{PORT}"
# Chromium's own software renderer: the X server here has no graphics card, and the map page
# never finishes loading through the system's.
BROWSER = ["--no-first-run", "--disable-extensions", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"]


def get(path):
    return urllib.request.urlopen(f"http://{ORIGIN}{path}", timeout=5).read().decode()


def tree(root):
    parents = {}
    for stat in pathlib.Path("/proc").glob("[0-9]*/stat"):
        try:
            parents[int(stat.parent.name)] = int(stat.read_text().rsplit(")", 1)[1].split()[1])
        except OSError:
            pass
    held, grown = {root}, True
    while grown:
        more = {p for p, parent in parents.items() if parent in held} - held
        held |= more
        grown = bool(more)
    return held


def memory(root):
    total = unread = 0
    cpu = 0.0
    pids = tree(root)
    for pid in pids:
        try:
            rollup = pathlib.Path(f"/proc/{pid}/smaps_rollup").read_text()
            total += int(re.search(r"^Pss:\s+(\d+)", rollup, re.M)[1])
            fields = pathlib.Path(f"/proc/{pid}/stat").read_text().rsplit(")", 1)[1].split()
            cpu += (int(fields[11]) + int(fields[12])) / os.sysconf("SC_CLK_TCK")
        except OSError:
            unread += 1
    return {"mib": total / 1024, "processes": len(pids), "unread": unread, "cpu": cpu}


def environment(home):
    # Chromium waits on a portal call over the session bus before it loads a page; a bus that is
    # not there fails at once.
    keep = {k: os.environ[k] for k in ("PATH", "LANG") if k in os.environ}
    return keep | {"HOME": home, "DISPLAY": DISPLAY, "XDG_RUNTIME_DIR": home, "GDK_BACKEND": "x11", "QT_QPA_PLATFORM": "xcb",
                   "DBUS_SESSION_BUS_ADDRESS": "unix:path=/nonexistent"}


def drawn(run, process, limit=60):
    until = time.time() + limit
    while time.time() < until:
        mark = json.loads(get(f"/probe/wait?run={run}"))
        if mark:
            return mark
        if process.poll() is not None:
            break
        time.sleep(0.01)
    return None


def measure(name, command, run, shot=None):
    home = tempfile.mkdtemp(dir=WORK)
    os.chmod(home, 0o700)
    begun = time.time()
    process = subprocess.Popen(command(home), env=environment(home), start_new_session=True,
                               stdout=subprocess.DEVNULL, stderr=open(WORK / f"{name}.log", "w"))
    try:
        mark = drawn(run, process)
        if not mark:
            return None
        time.sleep(3)
        if shot:
            subprocess.run(["import", "-window", "root", str(shot)], env=environment(home), check=False)
        return memory(process.pid) | {"seconds": mark["at"] / 1000 - begun, "rtc": mark["rtc"]}
    finally:
        os.killpg(process.pid, signal.SIGKILL)
        process.wait()
        shutil.rmtree(home, ignore_errors=True)


def added_tab(url, run):
    """The page as one more tab of a browser that is already open."""
    home = tempfile.mkdtemp(dir=WORK)
    base = ["chromium", f"--user-data-dir={home}/profile", *BROWSER, "--window-size=1280,800"]
    process = subprocess.Popen(base + ["about:blank"], env=environment(home), start_new_session=True,
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        time.sleep(6)
        before = memory(process.pid)
        begun = time.time()
        subprocess.run(base + [url], env=environment(home), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=30)
        mark = drawn(run, process)
        if not mark:
            return None
        time.sleep(3)
        after = memory(process.pid)
        return {"seconds": mark["at"] / 1000 - begun, "rtc": mark["rtc"], "unread": after["unread"],
                **{k: after[k] - before[k] for k in ("mib", "processes", "cpu")}}
    finally:
        os.killpg(process.pid, signal.SIGKILL)
        process.wait()
        shutil.rmtree(home, ignore_errors=True)


number = next(n for n in range(90, 200) if not os.path.exists(f"/tmp/.X11-unix/X{n}"))
DISPLAY = f":{number}"
xvfb = subprocess.Popen(["Xvfb", DISPLAY, "-screen", "0", "1280x800x24"], stderr=subprocess.DEVNULL)
server = subprocess.Popen(["npx", "tsx", str(HERE / "serve.ts"), str(WORK / "page"), str(PORT)],
                          stdout=subprocess.PIPE, text=True, start_new_session=True)
try:
    while "serving" not in server.stdout.readline():
        assert server.poll() is None, "the measuring server did not start"
    shown = get("/probe/shown")
    routes = {"activities": "#/activities", "activity": f"#/activity/{shown}", "fitness": "#/fitness"}
    if len(sys.argv) > 3:
        routes = {screen: routes[screen] for screen in sys.argv[3].split(",")}
    results = {}
    for turn in range(ROUNDS):
        for screen, route in routes.items():
            def page(run):
                return f"http://{ORIGIN}/?mark={run}{route}"
            kinds = {
                "browser": lambda run: lambda home: ["chromium", f"--user-data-dir={home}/profile", *BROWSER, "--window-size=1280,800", page(run)],
                "app window": lambda run: lambda home: ["chromium", f"--user-data-dir={home}/profile", *BROWSER, "--window-size=1280,800", f"--app={page(run)}"],
                "webview": lambda run: lambda home: [str(WORK / "target/release/shell-probe"), page(run)],
                "native": lambda run: lambda home: [str(WORK / "target/release/native-probe"), str(WORK / "answers.json"), screen, f"{ORIGIN}/probe/mark?run={run}&rtc=none"],
            }
            if screen == "activities":
                kinds["empty qt"] = lambda run: lambda home: [str(WORK / "qt/qt-probe"), f"{ORIGIN}/probe/mark?run={run}&rtc=none"]
            for kind, command in kinds.items():
                run = f"{kind}-{screen}-{turn}".replace(" ", "")
                shot = WORK / f"{run}.png" if turn == 0 else None
                results.setdefault((kind, screen), []).append(measure(kind, command(run), run, shot))
            run = f"tab-{screen}-{turn}"
            results.setdefault(("added tab", screen), []).append(added_tab(page(run), run))
    print(f"load {os.getloadavg()[0]:.0f} on {os.cpu_count()} threads, {ROUNDS} rounds, medians")
    for (kind, screen), runs in sorted(results.items()):
        good = [r for r in runs if r]
        if not good:
            print(f"{kind:11} {screen:11} never drew")
            continue
        mid = lambda key: statistics.median(r[key] for r in good)
        low, high = min(r["seconds"] for r in good), max(r["seconds"] for r in good)
        print(f"{kind:11} {screen:11} {mid('seconds'):5.2f} s ({low:.2f}-{high:.2f})  {mid('mib'):5.0f} MiB  "
              f"{mid('processes'):3.0f} processes  {mid('cpu'):5.2f} cpu s  rtc {good[0]['rtc']}  "
              f"unread {good[0]['unread']}  {len(good)}/{len(runs)}")
finally:
    os.killpg(server.pid, signal.SIGKILL)
    xvfb.terminate()
