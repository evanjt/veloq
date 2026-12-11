"""Static census of a crate's Rust tests: database opens, fixture reads, literal-only twins.

    python3 static_tests.py ROOT [ROOT ...] > report.txt

Each `#[test]` function is read with its attributes and body. A test opens a
database when its body, or a helper it calls (followed by name to a fixed
point), opens a connection or an engine. Two tests are twins when their bodies
are the same after string, number and char literals are blanked: a table of
inputs would hold them as one test.
"""

import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

OPEN = re.compile(
    r"\b(PersistentEngine::new|Connection::open\w*|init_global_engine|VeloqEngine::create|in_memory)\s*\("
)
FIXTURE = re.compile(r"include_bytes!|include_str!|fixtures?/|\.fit\"|\.gpx\"|\.zip\"|corpus|golden")


def match_brace(text, i):
    depth, n = 0, len(text)
    while i < n:
        c = text[i]
        if text.startswith("//", i):
            i = text.find("\n", i)
            if i < 0:
                return n
            continue
        if text.startswith("/*", i):
            i = text.find("*/", i) + 2
            continue
        m = re.match(r'r(#*)"', text[i:])
        if c == "r" and m and not text[i - 1].isalnum() and text[i - 1] != "_":
            end = text.find('"' + m.group(1), i + len(m.group(0)))
            i = end + 1 + len(m.group(1))
            continue
        if c == '"':
            j = i + 1
            while text[j] != '"':
                j += 2 if text[j] == "\\" else 1
            i = j + 1
            continue
        m = re.match(r"'(\\.|\\u\{[0-9a-fA-F]+\}|[^\\'])'", text[i:])
        if c == "'" and m:
            i += len(m.group(0))
            continue
        if c == "{":
            depth += 1
        elif c == "}":
            depth -= 1
            if depth == 0:
                return i
        i += 1
    return n


FN = re.compile(r"((?:\s*#\[[^\n]*\]\s*)*)\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+(\w+)[^{;]*?\{", re.S)


def functions(path):
    text = path.read_text(errors="replace")
    for m in FN.finditer(text):
        start = m.end() - 1
        end = match_brace(text, start)
        yield m.group(2), m.group(1) or "", text[start : end + 1], text.count("\n", 0, m.start(2)) + 1


def normalise(body):
    body = re.sub(r"//[^\n]*", "", body)
    body = re.sub(r'r#*"(?:.|\n)*?"#*', '"S"', body)
    body = re.sub(r'"(\\.|[^"\\])*"', '"S"', body)
    body = re.sub(r"'(\\.|[^\\'])'", "'C'", body)
    body = re.sub(r"\b\d[\d_]*(\.\d+)?(e-?\d+)?([iuf](8|16|32|64|size))?\b", "0", body)
    return re.sub(r"\s+", " ", body).strip()


def main(roots):
    tests, helpers = [], {}
    for root in roots:
        for path in sorted(Path(root).rglob("*.rs")):
            if "/target/" in str(path):
                continue
            fns = list(functions(path))
            in_test_file = any(re.search(r"#\[(tokio::)?test\b", a) for _, a, _, _ in fns)
            for name, attrs, body, line in fns:
                if re.search(r"#\[(tokio::)?test\b", attrs):
                    vault = 'ignore = "vault"' in attrs
                    tests.append({"file": str(path), "name": name, "body": body, "line": line, "vault": vault})
                elif in_test_file:
                    # only helpers beside tests are followed, and only as free calls
                    helpers.setdefault(name, []).append(body)
    opens = {n for n, bodies in helpers.items() if any(OPEN.search(b) for b in bodies) and len(n) > 3}
    reads = {n for n, bodies in helpers.items() if any(FIXTURE.search(b) for b in bodies) and len(n) > 3}
    for _ in range(6):
        for n, bodies in helpers.items():
            if n in opens or len(n) <= 3:
                continue
            if any(re.search(r"(?<![.\w:])(" + "|".join(map(re.escape, opens)) + r")\s*\(", b) for b in bodies):
                opens.add(n)
    call_open = re.compile(r"(?<![.\w:])(" + "|".join(map(re.escape, sorted(opens))) + r")\s*\(")
    call_read = re.compile(r"(?<![.\w:])(" + "|".join(map(re.escape, sorted(reads))) + r")\s*\(") if reads else None

    def area(t):
        f = t["file"]
        m = re.search(r"veloqrs/(src|tests)/(.*)\.rs$", f)
        if not m:
            return f
        parts = m.group(2).split("/")
        return f"{m.group(1)}/" + "/".join(parts[:2])

    per = defaultdict(Counter)
    for t in tests:
        t["opens"] = bool(OPEN.search(t["body"]) or call_open.search(t["body"]))
        t["reads"] = bool(FIXTURE.search(t["body"]) or (call_read and call_read.search(t["body"])))
        a = area(t)
        per[a]["tests"] += 1
        per[a]["vault"] += t["vault"]
        per[a]["opens"] += t["opens"]
        per[a]["reads"] += t["reads"]

    groups = defaultdict(list)
    for t in tests:
        groups[(t["file"], normalise(t["body"]))].append(t)
    twins = [g for g in groups.values() if len(g) > 1]
    twin_tests = sum(len(g) for g in twins)
    for g in twins:
        per[area(g[0])]["twins"] += len(g)
        per[area(g[0])]["twin_groups"] += 1

    print(f"tests {len(tests)}  vault {sum(t['vault'] for t in tests)}")
    print(f"open a database {sum(t['opens'] for t in tests)}  (core {sum(t['opens'] and not t['vault'] for t in tests)})")
    print(f"read a fixture or corpus {sum(t['reads'] for t in tests)}")
    print(f"literal-only twins: {twin_tests} tests in {len(twins)} groups, {twin_tests - len(twins)} removable by a table")
    print("\n# by area: tests vault opens reads twins groups")
    for a, c in sorted(per.items(), key=lambda kv: -kv[1]["tests"])[:45]:
        print(f"{c['tests']:5d} {c['vault']:5d} {c['opens']:5d} {c['reads']:5d} {c['twins']:5d} {c['twin_groups']:4d}  {a}")
    print("\n# largest twin groups")
    for g in sorted(twins, key=len, reverse=True)[:25]:
        print(f"{len(g):3d}  {g[0]['file'].split('rust/')[-1]}:{g[0]['line']}  {', '.join(t['name'] for t in g[:4])}")


if __name__ == "__main__":
    main(sys.argv[1:])
