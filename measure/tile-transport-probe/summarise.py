#!/usr/bin/env python3
"""Prints one line per probe file and burst: summarise.py results/<serial>"""
import json, pathlib, sys

for path in sorted(pathlib.Path(sys.argv[1]).glob("*.txt")):
    fields = {}
    for line in path.read_text().splitlines():
        if line.startswith("INSTRUMENTATION_RESULT: "):
            key, _, value = line[len("INSTRUMENTATION_RESULT: "):].partition("=")
            fields[key] = value
    if "json" not in fields:
        continue
    print(f"== {path.stem}: sslCalls={fields.get('sslCalls')} {fields.get('sslLog', '')[:160]}")
    if fields.get("console"):
        print("   console:", fields["console"][:400])
    try:
        out = json.loads(fields["json"])
    except ValueError:
        print("   ", fields["json"][:300])
        continue
    print("   ", out["features"], "| first TLS:", out["firstTls"], "| errors:", out["errors"])
    for run in out["runs"]:
        print(f"   r{run['round']} {run['name']:<24} ok={run['ok']:>2} fail={run['failed']:>2} "
              f"p50={run['p50']} p95={run['p95']} wall={run['wall']} {run['protos']} {run['firstError'] or ''}")
