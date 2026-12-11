# Usage: python3 measure/test-suite-census/failHistory.py PATH...
"""Count, per Jest test file, the sessions in which it failed.

Reads agent session transcripts (JSONL) and kept gate logs given as
arguments or found under the directories given. A failure counts as a catch
when the session that saw it had not written or edited that test file: a red
run of a test being written is the test's own birth, not a regression caught.
Prints one JSON object: {path: {"fails": n, "caught": m}}.
"""
import json
import os
import re
import sys

FAIL = re.compile(rb"FAIL (?:app |tooling |vault |dom )?(src/[A-Za-z0-9_./-]+\.test\.tsx?)")
EDIT_PATH = re.compile(rb'"file_path"\s*:\s*"([^"]+\.test\.tsx?)"')


def files(roots):
    for root in roots:
        if os.path.isfile(root):
            yield root
            continue
        for d, _, names in os.walk(root):
            for n in names:
                if n.endswith((".jsonl", ".log")) or n in ("output", "stderr"):
                    yield os.path.join(d, n)


def main():
    out = {}
    for path in files(sys.argv[1:]):
        try:
            data = open(path, "rb").read()
        except OSError:
            continue
        failed = {m.decode() for m in FAIL.findall(data)}
        if not failed:
            continue
        edited = set()
        for m in EDIT_PATH.findall(data):
            p = m.decode()
            i = p.find("src/")
            if i >= 0:
                edited.add(p[i:])
        # A shell write (cat >, sed -i, tee) to the test file also counts as editing it.
        for f in failed:
            if f in edited:
                continue
            if re.search(rb"(?:> ?|sed -i[^\n]{0,200}|tee )[^\n]{0,80}" + re.escape(f.encode()), data):
                edited.add(f)
        for f in failed:
            row = out.setdefault(f, {"fails": 0, "caught": 0})
            row["fails"] += 1
            if f not in edited:
                row["caught"] += 1
    json.dump(out, sys.stdout)


main()
