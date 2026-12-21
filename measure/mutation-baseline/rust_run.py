# Usage: python3 measure/mutation-baseline/rust_run.py WORKSPACE_DIR OUT_DIR [MIN_REACH MAX_REACH]
"""Run each planned fault against every core test that reaches it, in full.

Works on a tree `measure/rust-tests/mutants.py apply` wrote its guards into and
`cargo nextest list -p veloqrs --features synthetic` built. OUT_DIR holds
rust-plan.json, rust-reach.json, rust-binaries.json and rust-meta.json. Each
fault's failing and timed-out tests go to rust-results.json, which a second
call resumes. MIN_REACH and MAX_REACH bound the faults a call takes by how many
tests reach them. A test over 90 s is stopped and recorded as a timeout. A fault whose only catch
is a timeout is run again, each timed-out test alone, and the tests that fail or
time out again are recorded as `confirmed`: a loaded host stalls a test with no
fault in the tree, so a timeout that passes alone is no catch.
"""
import json
import os
import re
import subprocess
import sys
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ws, out = Path(sys.argv[1]), Path(sys.argv[2])
lo = int(sys.argv[3]) if len(sys.argv) > 3 else 0
hi = int(sys.argv[4]) if len(sys.argv) > 4 else 10**9
THREADS = int(os.environ.get("MUTANT_THREADS", "8"))
PARALLEL = int(os.environ.get("MUTANT_PARALLEL", "2"))
LINE = re.compile(r"^\s*(FAIL|TIMEOUT|SIG[A-Z]+|ABORT)\s+\[[^\]]*\]\s+(?:\([^)]*\)\s+)?(\S+)\s+(\S+)\s*$", re.MULTILINE)

config = out / "nextest-mutants.toml"
config.write_text(
    (ws / ".config/nextest.toml").read_text()
    + '\n[profile.mutants]\nslow-timeout = { period = "30s", terminate-after = 3 }\nfail-fast = false\n'
    + '\n[profile.confirm]\nslow-timeout = { period = "60s", terminate-after = 3 }\nfail-fast = false\n'
)
plan = json.loads((out / "rust-plan.json").read_text())
reach = defaultdict(list)
for test, ids in json.loads((out / "rust-reach.json").read_text()).items():
    for i in ids:
        reach[i].append(test)
results_file = out / "rust-results.json"
results = json.loads(results_file.read_text()) if results_file.exists() else {}


def filters(tests):
    by_bin = defaultdict(list)
    for key in tests:
        bid, name = key.split(" ", 1)
        by_bin[bid].append(name)
    exprs = []
    for bid, names in sorted(by_bin.items()):
        cur = []
        for n in sorted(names):
            cur.append(f"test(={n})")
            if sum(len(c) + 3 for c in cur) > 60_000:
                exprs.append(f"binary_id({bid}) & ({' | '.join(cur)})")
                cur = []
        if cur:
            exprs.append(f"binary_id({bid}) & ({' | '.join(cur)})")
    return exprs


def nextest(m, profile, threads, exprs):
    cmd = [
        "cargo", "nextest", "run", "--config-file", str(config), "--profile", profile,
        "--binaries-metadata", str(out / "rust-binaries.json"), "--cargo-metadata", str(out / "rust-meta.json"),
        "--test-threads", str(threads), "--no-fail-fast", "--hide-progress-bar",
        "--status-level", "fail", "--final-status-level", "none",
    ]
    for e in exprs:
        cmd += ["-E", e]
    env = dict(os.environ, VELOQ_MUTANT=str(m["id"]))
    env.pop("VELOQ_MUTANT_TRACE", None)
    p = subprocess.run(cmd, check=False, cwd=ws, env=env, capture_output=True, text=True)
    text = p.stdout + p.stderr
    if not re.search(r"tests? run", text):
        return None, text
    failed, timeout = set(), set()
    for kind, bid, name in LINE.findall(text):
        (timeout if kind == "TIMEOUT" else failed).add(f"{bid} {name}")
    return (failed, timeout), text


def confirm(m, timed_out):
    """The timed-out tests that fail or time out again with the host to themselves."""
    again = []
    for key in timed_out:
        got, _ = nextest(m, "confirm", 1, filters([key]))
        if got and (got[0] | got[1]):
            again.append(key)
    return sorted(again)


def run(m):
    tests = reach.get(m["id"], [])
    if not tests:
        return m, {"reached": 0, "failed": [], "timeout": [], "confirmed": []}
    got, text = nextest(m, "mutants", THREADS, filters(tests))
    if got is None:
        return m, {"reached": len(tests), "failed": None, "timeout": [], "confirmed": [], "tail": text[-600:]}
    known = set(tests)
    failed, timeout = sorted(got[0] & known), sorted(got[1] & known)
    return m, {"reached": len(tests), "failed": failed, "timeout": timeout, "confirmed": [] if failed else confirm(m, timeout)}


todo = sorted(
    (m for m in plan if str(m["id"]) not in results and lo <= len(reach.get(m["id"], [])) <= hi),
    key=lambda m: len(reach.get(m["id"], [])),
)
with ThreadPoolExecutor(PARALLEL) as pool:
    for n, (m, r) in enumerate(pool.map(run, todo), 1):
        results[str(m["id"])] = r
        tmp = Path(str(results_file) + ".tmp")
        tmp.write_text(json.dumps(results, indent=0))
        tmp.replace(results_file)
        kills = "unrun" if r["failed"] is None else len(r["failed"])
        print(f"{n}/{len(todo)} {m['module']}::{m['fn']} reached {r['reached']} failed {kills} timeout {len(r['timeout'])}", flush=True)
