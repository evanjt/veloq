"""Jest files that mock the engine, classed by whether any assertion reaches past the mock.

    python3 jest_mock_echo.py REPO > report.txt

A file mocks the engine when it calls jest.mock on 'veloqrs' or on
'@/shared/native/engine'. Each `expect(...)` statement in it is one of:

- echo: every literal its matcher or query names is a literal the engine mock
  hands back (mockReturnValue, mockResolvedValue, mockImplementation, the
  jest.mock factory), so it asserts the mock's own answer;
- call: a toHaveBeenCalled* matcher, which asserts that a mock was asked;
- other: anything else, which may test real behaviour.

A file is `echo-only` when it has at least one echo and no other, and
`echo-or-call` when it has no other assertion at all.
"""

import re
import subprocess
import sys
from collections import Counter
from pathlib import Path

ENGINE = re.compile(r"jest\.mock\(\s*['\"](veloqrs|@/shared/native/engine)['\"]")
MOCK_ARGS = re.compile(r"\.(mockReturnValue(?:Once)?|mockResolvedValue(?:Once)?|mockImplementation(?:Once)?)\(")
LITERAL = re.compile(r"'((?:\\.|[^'\\])*)'|\"((?:\\.|[^\"\\])*)\"|`([^`$]*)`|(?<![\w.])(-?\d[\d_]*\.\d+|-?\d[\d_]+)n?(?![\w.])")


def balanced(text, i):
    """Text of the parenthesised group opening at i."""
    depth, j = 0, i
    while j < len(text):
        c = text[j]
        if c in "([{":
            depth += 1
        elif c in ")]}":
            depth -= 1
            if depth == 0:
                return text[i + 1 : j]
        elif c in "'\"`":
            q = c
            j += 1
            while j < len(text) and text[j] != q:
                j += 2 if text[j] == "\\" else 1
        j += 1
    return text[i + 1 :]


def literals(s):
    out = set()
    for m in LITERAL.finditer(s):
        v = next(g for g in m.groups() if g is not None)
        if v and len(v) > 1 and v not in ("true", "false"):
            out.add(v)
    return out


def classify(text):
    mock_src = []
    for m in ENGINE.finditer(text):
        mock_src.append(balanced(text, text.index("(", m.start())))
    for m in MOCK_ARGS.finditer(text):
        mock_src.append(balanced(text, m.end() - 1))
    joined = "\n".join(mock_src)
    # one level of indirection: a const the mock hands back by name
    for m in re.finditer(r"\b(?:const|let)\s+(\w+)\s*(?::[^=]+)?=", text):
        if re.search(r"\b" + re.escape(m.group(1)) + r"\b", joined):
            start = m.end()
            end = text.find("\n\n", start)
            mock_src.append(text[start : end if end > 0 else start + 2000])
    mocked = literals("\n".join(mock_src))
    kinds = Counter()
    for m in re.finditer(r"\bexpect\(", text):
        subject = balanced(text, m.end() - 1)
        rest = text[m.end() + len(subject) + 1 : m.end() + len(subject) + 400]
        matcher = re.match(r"\s*(?:\.\w+)*?\.(\w+)\(", rest)
        name = matcher.group(1) if matcher else ""
        if name.startswith("toHaveBeenCalled") or name.startswith("toHaveBeenLastCalled") or name.startswith("toHaveBeenNthCalled"):
            kinds["call"] += 1
            continue
        arg = balanced(rest, rest.index("(", matcher.start(1))) if matcher else ""
        named = literals(arg) | literals(subject if re.search(r"(get|find|query)(All)?By\w+\(", subject) else "")
        if named and named <= mocked:
            kinds["echo"] += 1
        else:
            kinds["other"] += 1
    return kinds


def main(repo):
    files = subprocess.run(
        ["git", "-C", repo, "ls-files", "*.test.ts", "*.test.tsx"], capture_output=True, text=True
    ).stdout.split()
    mocking, echo_only, echo_or_call, no_expect = [], [], [], []
    by_dir = Counter()
    total = 0
    for f in files:
        total += 1
        text = Path(repo, f).read_text(errors="replace")
        if not ENGINE.search(text):
            continue
        mocking.append(f)
        k = classify(text)
        d = "/".join(f.split("/")[:3])
        if sum(k.values()) == 0:
            no_expect.append(f)
        elif k["other"] == 0 and k["echo"] > 0:
            echo_only.append(f) if k["call"] == 0 else echo_or_call.append(f)
            by_dir[d] += 1
        elif k["other"] == 0:
            echo_or_call.append(f)
            by_dir[d] += 1
    print(f"test files {total}, mock the engine {len(mocking)}")
    print(f"every assertion echoes an engine mock value: {len(echo_only)}")
    print(f"every assertion echoes a mock value or asserts a mock call: {len(echo_only) + len(echo_or_call)}")
    print(f"no expect at all: {len(no_expect)}")
    print("\n# by directory (echo or call)")
    for d, n in by_dir.most_common(20):
        print(f"{n:5d} {d}")
    print("\n# echo-only")
    for f in echo_only:
        print(f)
    print("\n# echo-or-call")
    for f in echo_or_call:
        print(f)


if __name__ == "__main__":
    main(sys.argv[1])
