# Usage: python3 measure/mutation-baseline/rust_vault.py WORKSPACE_DIR OUT_DIR
"""Run each surviving fault against the ignored tests that reach it.

A vault test is compiled and ignored without the vault feature, so the build the
core run used holds it. One traced ignored-only run of each survivor's module
binds the module's ignored tests to the faults they reach, and a survivor then
runs only those tests. A survivor no ignored test reaches selects none and is
recorded with `ran` 0. Writes rust-vault.json: per fault, the ignored tests
selected, how many ran and which failed.
"""
import json
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from trace_reach import reach as trace_reach  # noqa: E402

ws, out = Path(sys.argv[1]), Path(sys.argv[2])
plan = json.loads((out / "rust-plan.json").read_text())
results = json.loads((out / "rust-results.json").read_text())
binaries = json.loads((out / "rust-binaries.json").read_text())
LINE = re.compile(r"^\s*(?:FAIL|TIMEOUT|SIG[A-Z]+|ABORT)\s+\[[^\]]*\]\s+(?:\([^)]*\)\s+)?(\S+)\s+(\S+)\s*$", re.MULTILINE)
BASE = [
    "cargo", "nextest", "run", "--config-file", str(out / "nextest-mutants.toml"), "--profile", "mutants",
    "--binaries-metadata", str(out / "rust-binaries.json"), "--cargo-metadata", str(out / "rust-meta.json"),
    "--run-ignored", "ignored-only", "--test-threads", "8", "--no-fail-fast", "--hide-progress-bar",
    "--status-level", "fail", "--final-status-level", "none", "--no-tests", "pass",
]


def nextest(expr, **env):
    p = subprocess.run(BASE + ["-E", expr], check=False, cwd=ws, env=dict(os.environ, **env), capture_output=True, text=True)
    text = p.stdout + p.stderr
    ran = re.search(r"(\d+) tests? run", text)
    return int(ran.group(1)) if ran else 0, sorted({f"{b} {n}" for b, n in LINE.findall(text)})


def ignored_reach(module):
    with tempfile.TemporaryDirectory() as trace:
        nextest(f"binary_id(=veloqrs) & test(/^{module}::/)", VELOQ_MUTANT="0", VELOQ_MUTANT_TRACE=trace)
        return trace_reach(trace, binaries)


survivors = [m for m in plan if not results[str(m["id"])]["failed"] and not results[str(m["id"])].get("confirmed")]
vault, by_module, base = {}, {}, {}
for m in survivors:
    mod = m["module"]
    if mod not in by_module:
        by_module[mod] = ignored_reach(mod)
        base[mod] = set(nextest(f"binary_id(=veloqrs) & test(/^{mod}::/)", VELOQ_MUTANT="0")[1])
    selected = sorted(t for t, ids in by_module[mod].items() if m["id"] in ids)
    if not selected:
        vault[str(m["id"])] = {"selected": [], "ran": 0, "failed": []}
    else:
        expr = " | ".join(f"(binary_id(={t.split(' ', 1)[0]}) & test(={t.split(' ', 1)[1]}))" for t in selected)
        ran, failed = nextest(expr, VELOQ_MUTANT=str(m["id"]))
        vault[str(m["id"])] = {"selected": selected, "ran": ran, "failed": [t for t in failed if t not in base[mod]]}
    v = vault[str(m["id"])]
    print(mod, m["fn"], len(v["selected"]), len(v["failed"]), flush=True)
    (out / "rust-vault.json").write_text(json.dumps(vault, indent=0))
