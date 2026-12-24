#!/usr/bin/env python3
"""Median p50/p95 per transport over the three processes: table.py results/<serial>"""
import json, pathlib, statistics, sys

def runs(path):
    for line in path.read_text().splitlines():
        if line.startswith("INSTRUMENTATION_RESULT: json="):
            return json.loads(line.split("=", 1)[1])["runs"]
    return []

root = pathlib.Path(sys.argv[1])
for delay in ("d0", "d100"):
    cells = {}
    for path in sorted(root.glob(f"{delay}-*.txt")):
        for run in runs(path):
            kind = "cold" if run["round"] == 1 else "warm"
            cells.setdefault((run["name"], kind), []).append((run["p50"], run["p95"]))
    print(f"{root.name} {delay}: transport, cold p50/p95 (3 processes), warm p50/p95 (6 bursts), ms")
    for name in dict.fromkeys(name for name, _ in cells):
        row = []
        for kind in ("cold", "warm"):
            got = cells[(name, kind)]
            row.append(f"{statistics.median(p for p, _ in got):6.1f}/{statistics.median(p for _, p in got):6.1f}")
        print(f"  {name:<24} {row[0]}   {row[1]}")
