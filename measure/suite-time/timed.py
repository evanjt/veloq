#!/usr/bin/env python3
"""Run one command, print wall seconds, CPU seconds of the whole process tree and its peak RSS.

Usage: timed.py LABEL OUTFILE -- COMMAND...
Appends one JSON line {label, wall, cpu, peak_rss_mb, exit, load1} to OUTFILE.
"""
import json, os, resource, subprocess, sys, threading, time

label, out = sys.argv[1], sys.argv[2]
cmd = sys.argv[sys.argv.index('--') + 1:]

def tree_rss(root):
    children = {}
    for pid in os.listdir('/proc'):
        if not pid.isdigit():
            continue
        try:
            with open(f'/proc/{pid}/stat') as f:
                fields = f.read().rsplit(')', 1)[1].split()
            children.setdefault(int(fields[1]), []).append(int(pid))
        except OSError:
            pass
    total, stack = 0, [root]
    while stack:
        pid = stack.pop()
        try:
            with open(f'/proc/{pid}/statm') as f:
                total += int(f.read().split()[1]) * os.sysconf('SC_PAGE_SIZE')
        except OSError:
            pass
        stack.extend(children.get(pid, []))
    return total

load1 = os.getloadavg()[0]
before = resource.getrusage(resource.RUSAGE_CHILDREN)
start = time.monotonic()
proc = subprocess.Popen(cmd)
peak = [0]
done = threading.Event()
def sample():
    while not done.is_set():
        peak[0] = max(peak[0], tree_rss(proc.pid))
        done.wait(0.5)
t = threading.Thread(target=sample); t.start()
code = proc.wait()
done.set(); t.join()
wall = time.monotonic() - start
after = resource.getrusage(resource.RUSAGE_CHILDREN)
cpu = (after.ru_utime - before.ru_utime) + (after.ru_stime - before.ru_stime)
row = dict(label=label, wall=round(wall, 1), cpu=round(cpu, 1), peak_rss_mb=round(peak[0] / 2**20), exit=code, load1=round(load1, 1), at=time.strftime('%H:%M:%S'))
print(json.dumps(row), file=sys.stderr)
with open(out, 'a') as f:
    f.write(json.dumps(row) + '\n')
sys.exit(0)
