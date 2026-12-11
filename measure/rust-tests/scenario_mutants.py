# Usage: python3 measure/rust-tests/scenario_mutants.py {reach,run,report} ...
"""Which scenario-binary tests catch a mutant no other core test catches.

Works on a scratch tree that `mutants.py apply` has written its guards into,
built once with `cargo nextest list -p veloqrs --features synthetic`. Core only:
the vault feature is never on, so a vault test neither reaches nor kills.

    reach  LIST.json TRACE_DIR REACH.json
        LIST.json is `cargo nextest list --message-format json`, TRACE_DIR the
        files a whole core run wrote under VELOQ_MUTANT_TRACE. Writes, per test,
        the mutant sites it reached.
    run    CRATE_DIR BINARIES.json CARGO_META.json REACH.json RESULTS.json
        BINARIES.json is `cargo nextest list --list-type binaries-only
        --message-format json` and CARGO_META.json is `cargo metadata`, so no
        run rebuilds. Each pass resumes from RESULTS.json:
          outside   each mutant a scenario test reaches, against the core tests
                    outside the scenario binaries that reach it, stopping at the
                    first failure, which is confirmed by running it again alone.
          only      each mutant no outside test kills, against every scenario
                    test that reaches it.
          any       for each scenario test the first two passes left movable,
                    one confirmed kill among the mutants outside tests also kill.
          full      with SCENARIO_MUTANTS_FULL set, every remaining mutant against
                    every scenario test that reaches it, so the table counts each
                    test's kills in full; without it a movable test's count is
                    the kills the passes above happened to see.
    report PLAN.json REACH.json RESULTS.json
        The per-test table: mutants killed, killed by no outside core test,
        killed by no other core test, and move or keep.

A test moves only when it kills at least one mutant and every mutant it kills
an outside core test also kills. A test that kills none stays: the mutants are a
proxy, and a test the proxy cannot see is not shown redundant.
"""

import json
import os
import re
import subprocess
import sys
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

SCENARIOS = {
    "veloqrs::suite2",
    "veloqrs::app_synthetic",
    "veloqrs::detection_synthetic",
    "veloqrs::section_synthetic",
    "veloqrs::detection_global",
}
FAILED = re.compile(r"^\s*(?:FAIL|TIMEOUT|SIG[A-Z]+|ABORT)\s+\[[^\]]*\]\s+(?:\([^)]*\)\s+)?(\S+)\s+(\S+)\s*$", re.MULTILINE)
EXPR_CHUNK = 60_000


def scenario(key):
    return key.split(" ", 1)[0] in SCENARIOS


def reach(list_json, trace_dir, out):
    listed = json.loads(Path(list_json).read_text())
    by_path = {s["binary-path"]: bid for bid, s in listed["rust-suites"].items()}
    found = defaultdict(set)
    for f in Path(trace_dir).iterdir():
        lines = f.read_text().split("\n")
        args = lines[0][2:].split(" ")
        bid = by_path.get(args[0])
        if bid is None or "--exact" not in args:
            continue
        name = args[args.index("--exact") + 1]
        found[f"{bid} {name}"].update(int(x) for x in lines[1:] if x.strip())
    Path(out).write_text(json.dumps({k: sorted(v) for k, v in sorted(found.items())}, indent=0))


def filters(tests):
    by_bin = defaultdict(list)
    for key in tests:
        bid, name = key.split(" ", 1)
        by_bin[bid].append(name)
    out = []
    for bid, names in sorted(by_bin.items()):
        cur = []
        for n in sorted(names):
            cur.append(f"test(={n})")
            if sum(len(c) + 3 for c in cur) > EXPR_CHUNK:
                out.append(f"binary_id({bid}) & ({' | '.join(cur)})")
                cur = []
        if cur:
            out.append(f"binary_id({bid}) & ({' | '.join(cur)})")
    return out


class Runner:
    def __init__(self, crate, binaries, meta):
        self.cwd = Path(crate)
        self.base = [
            "cargo", "nextest", "run", "--binaries-metadata", binaries, "--cargo-metadata", meta,
            "--profile", "ci", "--hide-progress-bar", "--status-level", "fail",
            "--final-status-level", "none",
        ]

    def run(self, mutant, tests, threads, fail_fast):
        if not tests:
            return []
        cmd = self.base + ["--test-threads", str(threads)]
        cmd += ["--max-fail", "1"] if fail_fast else ["--no-fail-fast"]
        for e in filters(tests):
            cmd += ["-E", e]
        env = dict(os.environ, VELOQ_MUTANT=str(mutant))
        env.pop("VELOQ_MUTANT_TRACE", None)
        p = subprocess.run(cmd, check=False, cwd=self.cwd, env=env, capture_output=True, text=True)
        out = p.stdout + p.stderr
        failed = sorted({f"{b} {n}" for b, n in FAILED.findall(out)} & set(tests))
        if p.returncode != 0 and not failed and "tests run" not in out:
            raise RuntimeError(f"mutant {mutant}: nextest did not run\n{out[-2000:]}")
        return failed

    def confirmed(self, mutant, test):
        return self.run(mutant, [test], 1, False) == [test]


def save(path, results):
    tmp = Path(str(path) + ".tmp")
    tmp.write_text(json.dumps(results, indent=0))
    tmp.replace(path)


def run(crate, binaries, meta, reach_file, results_file):
    reached = {k: set(v) for k, v in json.loads(Path(reach_file).read_text()).items()}
    res = json.loads(Path(results_file).read_text()) if Path(results_file).exists() else {}
    res.setdefault("outside", {})
    res.setdefault("scenario", {})
    res.setdefault("any", {})
    r = Runner(crate, binaries, meta)
    scen_reach, out_reach = defaultdict(set), defaultdict(set)
    for k, ids in reached.items():
        for i in ids:
            (scen_reach if scenario(k) else out_reach)[i].add(k)
    universe = sorted(scen_reach)

    def outside(m):
        tests = sorted(out_reach.get(m, ()))
        flakes = []
        for fail_fast in (True, False):
            for t in r.run(m, tests, 4, fail_fast):
                if t in flakes:
                    continue
                if r.confirmed(m, t):
                    return m, {"killer": t, "flakes": flakes}
                flakes.append(t)
        return m, {"killer": None, "flakes": flakes}

    todo = [m for m in universe if str(m) not in res["outside"]]
    with ThreadPoolExecutor(4) as pool:
        for n, (m, v) in enumerate(pool.map(outside, todo), 1):
            res["outside"][str(m)] = v
            print(f"outside {n}/{len(todo)} mutant {m}: {v['killer']}", flush=True)
            save(results_file, res)

    def scen(m):
        return m, r.run(m, sorted(scen_reach[m]), 8, False)

    only = [m for m in universe if res["outside"][str(m)]["killer"] is None and str(m) not in res["scenario"]]
    with ThreadPoolExecutor(2) as pool:
        for n, (m, failed) in enumerate(pool.map(scen, only), 1):
            res["scenario"][str(m)] = failed
            print(f"only {n}/{len(only)} mutant {m}: {len(failed)} scenario kills", flush=True)
            save(results_file, res)

    if os.environ.get("SCENARIO_MUTANTS_FULL"):
        rest = [m for m in universe if str(m) not in res["scenario"]]
        with ThreadPoolExecutor(2) as pool:
            for n, (m, failed) in enumerate(pool.map(scen, rest), 1):
                res["scenario"][str(m)] = failed
                print(f"full {n}/{len(rest)} mutant {m}: {len(failed)} scenario kills", flush=True)
                save(results_file, res)

    keep = {t for m, f in res["scenario"].items() if res["outside"][m]["killer"] is None for t in f}
    known = {t for m, f in res["scenario"].items() if res["outside"][m]["killer"] for t in f}
    known |= set(res["any"])
    open_tests = {k for k in reached if scenario(k)} - keep - known
    tried = set(res.get("any_tried", []))
    while open_tests:
        best = max(
            (m for m in universe if res["outside"][str(m)]["killer"] and m not in tried),
            key=lambda m: len(scen_reach[m] & open_tests),
            default=None,
        )
        if best is None or not scen_reach[best] & open_tests:
            break
        tried.add(best)
        tests = sorted(scen_reach[best] & open_tests)
        for t in r.run(best, tests, 8, False):
            if r.confirmed(best, t):
                res["any"][t] = best
                open_tests.discard(t)
        res["any_tried"] = sorted(tried)
        print(f"any mutant {best}: {len(tests)} tried, {len(open_tests)} still without a kill", flush=True)
        save(results_file, res)


def report(plan_file, reach_file, results_file):
    plan = {m["id"]: m for m in json.loads(Path(plan_file).read_text())}
    reached = json.loads(Path(reach_file).read_text())
    res = json.loads(Path(results_file).read_text())
    killed_outside = {int(m) for m, v in res["outside"].items() if v["killer"]}
    kills = defaultdict(set)
    for m, failed in res["scenario"].items():
        for t in failed:
            kills[t].add(int(m))
    for t, m in res["any"].items():
        kills[t].add(int(m))
    scen_kill_count = defaultdict(int)
    for t, ms in kills.items():
        for m in ms:
            scen_kill_count[m] += 1
    full = os.environ.get("SCENARIO_MUTANTS_FULL") is not None
    print(f"mutants in universe {len(plan)}, reached by a scenario test {len(res['outside'])}, "
          f"killed outside {len(killed_outside)}, run against the scenarios {len(res['scenario'])}")
    print("test | reached | killed | killed by no outside core test | killed by no other core test | verdict")
    moves = keeps = 0
    for t in sorted(k for k in reached if scenario(k)):
        ms = kills.get(t, set())
        not_outside = sorted(m for m in ms if m not in killed_outside)
        only_it = [m for m in not_outside if scen_kill_count[m] == 1]
        verdict = "move" if ms and not not_outside else "keep"
        moves += verdict == "move"
        keeps += verdict == "keep"
        killed = str(len(ms)) if full or not_outside else f">={len(ms)}"
        names = ", ".join(f"{plan[m]['module']}::{plan[m]['fn']}" for m in not_outside)
        print(f"{t} | {len(reached[t])} | {killed} | {len(not_outside)} | {len(only_it)} | {verdict}"
              + (f" ({names})" if names else ""))
    print(f"move {moves}, keep {keeps}")


if __name__ == "__main__":
    cmd, args = sys.argv[1], sys.argv[2:]
    {"reach": reach, "run": run, "report": report}[cmd](*args)
