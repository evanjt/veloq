# Usage: python3 measure/mutation-baseline/trace_reach.py TRACE_DIR BINARIES.json OUT.json
"""Turn the trace files a `VELOQ_MUTANT_TRACE` test run wrote into test -> fault ids.

Each file is one test process: a first line `# ARGV` (nextest passes
`--exact NAME`) and one fault id a line. The key is `BINARY_ID NAME`, the binary
id read from the nextest binaries metadata by the process's executable path.
"""
import json
import os
import sys
from pathlib import Path


def binary_ids(metadata):
    return {os.path.realpath(b["binary-path"]): bid for bid, b in metadata["rust-binaries"].items()}


def reach(trace_dir, metadata):
    ids, out = binary_ids(metadata), {}
    for f in Path(trace_dir).iterdir():
        lines = f.read_text().splitlines()
        if not lines or not lines[0].startswith("# "):
            continue
        argv = lines[0][2:].split(" ")
        if "--exact" not in argv or os.path.realpath(argv[0]) not in ids:
            continue
        name = argv[argv.index("--exact") + 1]
        faults = [int(n) for n in lines[1:] if n.strip().isdigit()]
        out.setdefault(f"{ids[os.path.realpath(argv[0])]} {name}", set()).update(faults)
    return {k: sorted(v) for k, v in sorted(out.items()) if v}


if __name__ == "__main__":
    trace_dir, binaries, dest = sys.argv[1:4]
    Path(dest).write_text(json.dumps(reach(trace_dir, json.loads(Path(binaries).read_text()))))
