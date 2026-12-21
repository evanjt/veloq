# Usage: python3 measure/rust-tests/mutants.py {plan,apply,run} CRATE_DIR OUT.json ...
"""Mutation sample over the engine's lib modules, compiled once behind an env switch.

`plan` picks, per module, functions outside test code whose return type has a
plain constant, and writes a guard at the top of each body:

    if crate::mutant_on(N) { return CONSTANT; }

so one build holds every mutant and `VELOQ_MUTANT=N` turns one on. `apply`
writes the guards into the tree (run it on a scratch tree, never commit the
result), `run` runs each module's own lib tests once per mutant and records the
tests that fail.

    python3 mutants.py plan  CRATE_DIR OUT.json PER_MODULE SEED module/path ...

With the environment variable COMPARISONS set to N, each chosen function also
gets up to N faults that negate one `if` comparison in its body (`<` for `>=`,
`==` for `!=`), written as `if (a < b) != crate::mutant_on(M) {` under the same
switch.

    python3 mutants.py apply CRATE_DIR OUT.json
    python3 mutants.py run   CRATE_DIR OUT.json RESULTS.json
"""

import json
import os
import random
import re
import subprocess
import sys
from pathlib import Path

INT = {"u8", "u16", "u32", "u64", "usize", "i8", "i16", "i32", "i64", "isize"}


def constant(ret):
    ret = ret.strip()
    if ret in ("", "()"):
        return "return;"
    if ret == "bool":
        return None  # chosen per site below
    if ret in INT:
        return "return 0;"
    if ret in ("f32", "f64"):
        return "return 0.0;"
    if re.fullmatch(r"Option<.*>", ret):
        return "return None;"
    if re.fullmatch(r"(Vec|HashMap|BTreeMap|HashSet|BTreeSet)<.*>", ret) or ret == "String":
        return "return Default::default();"
    m = re.fullmatch(r"Result<(.*)>", ret)
    if m:
        inner = split_generic(m.group(1))[0].strip()
        if inner == "()":
            return "return Ok(());"
        if inner == "bool":
            return "return Ok(false);"
        if inner in INT:
            return "return Ok(0);"
        if re.fullmatch(r"Option<.*>", inner):
            return "return Ok(None);"
        if re.fullmatch(r"(Vec|HashMap|BTreeMap|HashSet|BTreeSet)<.*>", inner) or inner == "String":
            return "return Ok(Default::default());"
    return None


def split_generic(s):
    depth, out, cur = 0, [], ""
    for ch in s:
        if ch == "<":
            depth += 1
        elif ch == ">":
            depth -= 1
        if ch == "," and depth == 0:
            out.append(cur)
            cur = ""
        else:
            cur += ch
    out.append(cur)
    return out


def match_brace(text, i):
    """Index of the brace closing the one at i, skipping strings and comments."""
    depth, n = 0, len(text)
    while i < n:
        c = text[i]
        if c == "/" and text.startswith("//", i):
            i = text.find("\n", i)
            if i < 0:
                return n
            continue
        if c == "/" and text.startswith("/*", i):
            i = text.find("*/", i) + 2
            continue
        if c == "r" and re.match(r'r#*"', text[i:]) and not text[i - 1].isalnum():
            hashes = re.match(r"r(#*)\"", text[i:]).group(1)
            end = text.find('"' + hashes, i + len(hashes) + 2)
            i = end + 1 + len(hashes)
            continue
        if c == '"':
            j = i + 1
            while text[j] != '"':
                j += 2 if text[j] == "\\" else 1
            i = j + 1
            continue
        if c == "'" and re.match(r"'(\\.|[^\\'])'", text[i:]):
            i += len(re.match(r"'(\\.|[^\\'])'", text[i:]).group(0))
            continue
        if c == "{":
            depth += 1
        elif c == "}":
            depth -= 1
            if depth == 0:
                return i
        i += 1
    return n


def test_spans(text):
    spans = []
    for m in re.finditer(r"#\[cfg\(test\)\]\s*(pub(\([^)]*\))?\s+)?mod\s+\w+\s*\{", text):
        start = m.end() - 1
        spans.append((m.start(), match_brace(text, start)))
    return spans


FN = re.compile(r"\n(\s*)(pub(\([^)]*\))?\s+)?(unsafe\s+)?fn\s+(\w+)\s*(<[^{;]*?>)?\s*\(")


def sites(path):
    text = path.read_text()
    if text.lstrip().startswith("#![cfg(test)]"):
        return []
    skip = test_spans(text)
    # a file holding a #[test] outside any cfg(test) module is itself a test module
    if any(not any(a <= t.start() <= b for a, b in skip) for t in re.finditer(r"#\[test\]", text)):
        return []
    found = []
    for m in FN.finditer(text):
        if any(a <= m.start() <= b for a, b in skip):
            continue
        prefix = text[max(0, m.start() - 200) : m.start()]
        if re.search(r"#\[test\]\s*$", prefix) or re.search(r"(const|async)\s*$", text[m.start() : m.start(5)]):
            continue
        if m.group(6):  # generic functions may return a type parameter
            continue
        # find the end of the parameter list, then the body's brace
        i, depth = m.end() - 1, 0
        while True:
            if text[i] == "(":
                depth += 1
            elif text[i] == ")":
                depth -= 1
                if depth == 0:
                    break
            i += 1
        head_end = text.find("{", i)
        semi = text.find(";", i)
        if semi != -1 and semi < head_end:
            continue  # a declaration with no body
        head = text[i + 1 : head_end]
        ret = ""
        if "->" in head:
            ret = head.split("->", 1)[1]
            ret = re.split(r"\bwhere\b", ret)[0]
        if "impl " in ret or "Self" in ret or "'" in ret and "&" in ret or ret.strip().startswith("&"):
            continue
        body_end = match_brace(text, head_end)
        lines = text.count("\n", head_end, body_end)
        if lines < 4:
            continue
        found.append(
            {"file": str(path), "fn": m.group(5), "offset": head_end, "ret": ret.strip(), "lines": lines}
        )
    return found


CMP = re.compile(r"^(\s*(?:\}\s*else\s+)?if\s+)(?!let\b)(?P<cond>[^{}|&!]*?\S\s(?:<=|>=|==|!=|<|>)\s\S[^{}|&]*?)(\s*\{\s*)$")


def comparisons(text, start, end):
    """Single-line `if` conditions in text[start:end] holding one plain comparison."""
    found, pos = [], start
    for line in text[start:end].split("\n"):
        m = CMP.match(line)
        ops = re.findall(r" (?:<=|>=|==|!=|<|>) ", m.group("cond")) if m else []
        cond = m.group("cond") if m else ""
        if m and len(ops) == 1 and "->" not in cond and "::<" not in cond and "=>" not in cond:
            found.append({"cond_start": pos + m.start("cond"), "cond_end": pos + m.end("cond"), "cond": cond.strip()})
        pos += len(line) + 1
    return found


def plan(crate, out, per_module, seed, modules):
    rng = random.Random(int(seed))
    mutants, n = [], 1
    for mod in modules:
        base = Path(crate, "src", mod)
        files = []
        if base.with_suffix(".rs").is_file():
            files.append(base.with_suffix(".rs"))
        if base.is_dir():
            files += sorted(p for p in base.rglob("*.rs") if "test" not in p.name)
        candidates = []
        for f in files:
            for s in sites(f):
                c = constant(s["ret"])
                if c is None and s["ret"] == "bool":
                    c = rng.choice(["return true;", "return false;"])
                if c:
                    s["replacement"] = c
                    candidates.append(s)
        rng.shuffle(candidates)
        chosen = candidates[: int(per_module)]
        for s in chosen:
            s.update({"id": n, "module": mod.replace("/", "::"), "kind": "constant"})
            n += 1
            mutants.append(s)
        per_fn = int(os.environ.get("COMPARISONS", "0"))
        for s in chosen if per_fn else []:
            text = Path(s["file"]).read_text()
            sites_ = comparisons(text, s["offset"], match_brace(text, s["offset"]))
            rng.shuffle(sites_)
            for c in sites_[:per_fn]:
                mutants.append(
                    {**c, "id": n, "module": s["module"], "file": s["file"], "fn": s["fn"], "offset": c["cond_start"], "kind": "comparison", "replacement": f"negate `{c['cond']}`"}
                )
                n += 1
        print(f"{mod}: {len(candidates)} eligible, {len(chosen)} chosen", file=sys.stderr)
    Path(out).write_text(json.dumps(mutants, indent=1))


def apply(crate, plan_file):
    mutants = json.loads(Path(plan_file).read_text())
    by_file = {}
    for m in mutants:
        by_file.setdefault(m["file"], []).append(m)
    for f, ms in by_file.items():
        text = Path(f).read_text()
        for m in sorted(ms, key=lambda m: -m["offset"]):
            if m.get("kind") == "comparison":
                cond = text[m["cond_start"] : m["cond_end"]]
                text = text[: m["cond_start"]] + f"({cond}) != crate::mutant_on({m['id']})" + text[m["cond_end"] :]
                continue
            o = m["offset"] + 1
            text = text[:o] + f" if crate::mutant_on({m['id']}) {{ {m['replacement']} }}" + text[o:]
        Path(f).write_text(text)
    lib = Path(crate, "src", "lib.rs")
    lib.write_text(lib.read_text() + MUTANT_ON)


# `VELOQ_MUTANT=N` turns mutant N on. `VELOQ_MUTANT_TRACE=DIR` writes, per test
# process, a file whose first line is the process's arguments (nextest passes
# `--exact NAME`) and whose other lines are the mutant sites the process reached,
# each once, so a mutant need only be run against the tests that reach it.
MUTANT_ON = """
#[doc(hidden)]
pub fn mutant_on(n: u32) -> bool {
    use std::io::Write as _;
    type Trace = std::sync::Mutex<(std::collections::HashSet<u32>, std::fs::File)>;
    static ACTIVE: std::sync::OnceLock<Option<u32>> = std::sync::OnceLock::new();
    static TRACE: std::sync::OnceLock<Option<Trace>> = std::sync::OnceLock::new();
    let trace = TRACE.get_or_init(|| {
        let dir = std::env::var_os("VELOQ_MUTANT_TRACE")?;
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| d.as_nanos());
        let name = format!("{}-{nanos}", std::process::id());
        let mut file = std::fs::File::create(std::path::Path::new(&dir).join(name)).ok()?;
        let args: Vec<String> = std::env::args().collect();
        writeln!(file, "# {}", args.join(" ")).ok()?;
        Some(std::sync::Mutex::new((std::collections::HashSet::new(), file)))
    });
    if let Some(trace) = trace {
        let mut guard = trace.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        if guard.0.insert(n) {
            let _ = writeln!(guard.1, "{n}");
        }
    }
    *ACTIVE.get_or_init(|| std::env::var("VELOQ_MUTANT").ok().and_then(|v| v.parse().ok())) == Some(n)
}
"""


def run_one(crate, module, mutant):
    env = dict(os.environ, VELOQ_MUTANT=str(mutant))
    cmd = [
        "cargo", "nextest", "run", "-p", "veloqrs", "--features", "synthetic,vault", "--lib",
        "--no-fail-fast", "--profile", "ci", "--cargo-quiet", "--hide-progress-bar",
        "--status-level", "fail", "--final-status-level", "none",
        "-E", f"test(/^{module}::/)",
    ]
    p = subprocess.run(cmd, check=False, cwd=Path(crate).parent, env=env, capture_output=True, text=True)
    out = p.stdout + p.stderr
    failed = sorted(set(re.findall(r"(?:FAIL|TIMEOUT|SIGSEGV|SIGABRT) \[[^\]]*\] (?:\([^)]*\) )?veloqrs (\S+)", out)))
    ran = re.search(r"(\d+) tests? run", out)
    return {"failed": failed, "ran": int(ran.group(1)) if ran else None, "tail": out[-400:] if ran is None else ""}


def run(crate, plan_file, results_file):
    mutants = json.loads(Path(plan_file).read_text())
    results = json.loads(Path(results_file).read_text()) if Path(results_file).exists() else {}
    for module in sorted({m["module"] for m in mutants}):
        key = f"baseline:{module}"
        if key not in results:
            results[key] = run_one(crate, module, 0)
            Path(results_file).write_text(json.dumps(results, indent=1))
    for m in mutants:
        key = str(m["id"])
        if key in results:
            continue
        r = run_one(crate, m["module"], m["id"])
        base = set(results[f"baseline:{m['module']}"]["failed"])
        r["failed"] = [t for t in r["failed"] if t not in base]
        results[key] = r
        print(m["id"], m["module"], m["fn"], m["replacement"], len(r["failed"]), r["ran"], flush=True)
        Path(results_file).write_text(json.dumps(results, indent=1))


if __name__ == "__main__":
    {"plan": lambda a: plan(a[0], a[1], a[2], a[3], a[4:]), "apply": lambda a: apply(*a), "run": lambda a: run(*a)}[
        sys.argv[1]
    ](sys.argv[2:])
