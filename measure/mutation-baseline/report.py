# Usage: python3 measure/mutation-baseline/report.py OUT_DIR
"""Per module: faults, caught, sole-catcher tests and reaching tests that catch nothing.

A Rust fault counts as caught by a test that failed, or by one that timed out
and timed out or failed again when run alone (`confirmed`). A fault whose only
catch is a timeout that passed alone is a survivor, because a loaded host stalls
a test without the fault. Firm and timeout-only catches are counted apart.
"""
import json
import sys
from collections import defaultdict
from pathlib import Path

out = Path(sys.argv[1])
GROUP = [
    ("migration and upgrade", ("persistence::schema", "persistence::pre_upgrade_copy", "persistence::init", "persistence::open_run")),
    ("sync and the governor", ("net::governor", "net::sync", "routeSyncPlan", "syncRangeSeed")),
    ("backup and restore", ("persistence::record_backup", "persistence::record_restore", "persistence::seal", "autoBackup", "rideBackup")),
    ("removal and sign-out", ("persistence::activity::removal", "signOut", "holdRecordingOnSignOut")),
    ("fitness and curves", ("persistence::fitness", "persistence::curves", "form", "stats", "fitness.ts", "curveRecords", "splitPaceCalculator")),
    ("units", ("units", "format.ts", "number.ts", "thresholdPace", "weight")),
]


def group(name):
    for g, keys in GROUP:
        if any(name == k or name.endswith("/" + k) or name.endswith("/" + k + ".ts") for k in keys):
            return g
    return "?"


rows = []  # (language, module, fault, reached tests, killers, vault killers, firm)
plan = json.loads((out / "rust-plan.json").read_text())
res = json.loads((out / "rust-results.json").read_text())
vault = json.loads((out / "rust-vault.json").read_text()) if (out / "rust-vault.json").exists() else {}
reach = defaultdict(set)
for t, ids in json.loads((out / "rust-reach.json").read_text()).items():
    for i in ids:
        reach[i].add(t)
for m in plan:
    r = res[str(m["id"])]
    killers = set(r["failed"]) | set(r.get("confirmed", []))
    rows.append(("rust", m["module"], f"{m['fn']} -> {m['replacement']}", reach[m["id"]], killers, vault.get(str(m["id"]), {}).get("failed", []), bool(r["failed"])))
for f in sorted(out.glob("ts-*.jsonl")):
    tests = {}
    for line in f.read_text().splitlines():
        d = json.loads(line)
        if d["kind"] == "module":
            tests[d["file"]] = set(d["tests"])
        elif d["failed"] is not None:
            rows.append(("ts", d["file"], f"{d['line']} {d['from']} -> {d['to']}", tests[d["file"]], set(d["failed"]), d["vaultOnly"], bool(d["failed"])))

by_mod = defaultdict(list)
for row in rows:
    by_mod[(row[0], row[1])].append(row)
sole_all, idle_all = defaultdict(list), {}
print("promise | module | faults | unreached | firm catches | timeout-only catches | score | caught by one test only | sole-catcher tests | reaching tests | catch nothing | survivors a vault test catches")
totals = defaultdict(lambda: [0, 0])
for (lang, mod), rs in sorted(by_mod.items(), key=lambda kv: (group(kv[0][1]), kv[0])):
    caught = [r for r in rs if r[4]]
    firm = sum(1 for r in caught if r[6])
    one = [r for r in rs if len(r[4]) == 1]
    sole = {next(iter(r[4])) for r in one}
    reaching = set().union(*(r[3] for r in rs))
    killers = set().union(*(r[4] for r in rs))
    idle = reaching - killers
    unreached = sum(1 for r in rs if not r[3])
    vault_caught = sum(1 for r in rs if not r[4] and r[5])
    g = group(mod)
    totals[g][0] += len(rs)
    totals[g][1] += len(caught)
    totals[lang][0] += len(rs)
    totals[lang][1] += len(caught)
    sole_all[mod] = sorted(sole)
    idle_all[mod] = sorted(idle)
    print(f"{g} | {mod} | {len(rs)} | {unreached} | {firm} | {len(caught) - firm} | {100 * len(caught) // len(rs)} % | {len(one)} | {len(sole)} | {len(reaching)} | {len(idle)} | {vault_caught}")
print()
for k, (n, c) in totals.items():
    print(f"{k}: {c} of {n} caught, {100 * c // n} %")
print("\n# survivors")
for lang, mod, fault, reached, killers, v, _ in rows:
    if not killers:
        print(f"{mod} :: {fault} (reached by {len(reached)}{', vault catches' if v else ''})")
(out / "sole-catchers.json").write_text(json.dumps(sole_all, indent=1))
(out / "catch-nothing.json").write_text(json.dumps(idle_all, indent=1))
