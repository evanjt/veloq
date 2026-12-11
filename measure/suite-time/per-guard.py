#!/usr/bin/env python3
"""Time each guard of a run-guards set alone, one after another: wall and CPU seconds.

Usage: per-guard.py GUARDS.json OUT.tsv   (GUARDS.json from `node scripts/run-guards.mjs --set all --json`)
"""
import json, os, resource, subprocess, sys, time
guards = json.load(open(sys.argv[1]))
with open(sys.argv[2], 'w') as out:
    for g in guards:
        before = resource.getrusage(resource.RUSAGE_CHILDREN)
        t = time.monotonic()
        code = subprocess.run(g['cmd'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                              env={**os.environ, 'VELOQ_GUARD_SET': 'all'}).returncode
        wall = time.monotonic() - t
        after = resource.getrusage(resource.RUSAGE_CHILDREN)
        cpu = after.ru_utime - before.ru_utime + after.ru_stime - before.ru_stime
        out.write(f"{g['name']}\t{g['kind']}\t{wall:.2f}\t{cpu:.2f}\t{code}\n")
        out.flush()
