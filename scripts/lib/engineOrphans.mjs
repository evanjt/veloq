/**
 * Engine orphans: public PersistentEngine methods whose only callers are tests.
 * Such a method is dead app surface, the app cannot reach it, tests keep it
 * compiling, and its semantics can silently drift from the path the app
 * actually uses (the rename_section case: promoted on rename, no FFI caller,
 * deleted 2026-07-28).
 *
 * `scripts/ffi-usage-report.ts --orphans` lists them and `--check` fails when a
 * method with no callers, or a test-only method, is missing from
 * scripts/engine-orphan-allowlist.json, or when a listed method no longer
 * exists, so the list only shrinks.
 */

// Reads the crate off the disk on purpose: it judges the tree it is run in, and a test
// hands it a fixture root that is not a repository.
import fs from 'fs';
import path from 'path';
import { withoutTestItems } from './rustTestItems.mjs';

function rustFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...rustFiles(p));
    else if (entry.name.endsWith('.rs')) out.push(p);
  }
  return out;
}

// Public methods declared inside `impl PersistentEngine` blocks.
// Brace-count from each impl header; collect `pub fn` names in that span.
//
// A method carrying `#[doc(hidden)]` is declared test support by its author
// and is skipped: it is reachable, so the compiler keeps the tests honest,
// but it is not app surface and listing it every run buries the ones that are.
function engineMethods(root, srcDir) {
  const methods = new Map(); // name -> file
  for (const file of rustFiles(srcDir)) {
    const text = fs.readFileSync(file, 'utf8');
    const lines = text.split('\n');
    let depth = 0;
    let inImpl = false;
    let hidden = false;
    for (const line of lines) {
      if (!inImpl && /^impl\s+PersistentEngine\b/.test(line)) {
        inImpl = true;
        depth = 0;
      }
      if (inImpl) {
        if (/^\s*#\[doc\(hidden\)\]/.test(line)) hidden = true;
        const m = line.match(/^\s*pub\s+fn\s+([a-z0-9_]+)/);
        if (m) {
          if (!hidden) methods.set(m[1], path.relative(root, file));
          hidden = false;
        }
        for (const ch of line) {
          if (ch === '{') depth += 1;
          if (ch === '}') depth -= 1;
        }
        if (depth <= 0 && line.includes('}')) inImpl = depth > 0;
      }
    }
  }
  return methods;
}

/**
 * Call sites of `name`, in either shape Rust offers.
 *
 * `.name(` is a method call on a receiver; `Type::name(` and `Self::name(` are
 * how an associated function is reached, which is every constructor. Matching
 * only the first called `PersistentEngine::new` uncalled, and it has hundreds
 * of call sites. The declaration itself is `pub fn name(`, which neither shape
 * matches, so a declaration is never counted as its own caller.
 */
function callers(name, sources) {
  let count = 0;
  const re = new RegExp(`(?:\\.|\\b[A-Za-z_][A-Za-z0-9_]*::)${name}\\s*\\(`);
  for (const source of sources) {
    // A file that never spells the name has no call to it, so its lines are not read.
    if (!source.text.includes(name)) continue;
    for (const line of source.lines) {
      if (re.test(line) && !line.trim().startsWith('//')) count += 1;
    }
  }
  return count;
}

const toSource = (text) => ({ text, lines: text.split('\n') });

// A file under a `tests` directory, or one named `tests.rs` or `*_tests.rs`, is test
// code even though it sits in `src`.
const isTestFile = (file) => /(?:^|[\\/])tests[\\/]/.test(file) || /(?:^|_)tests\.rs$/.test(file);

// A `src` file split into the text the app runs and the text only tests run: its
// `#[cfg(test)]` items are the second, the rest is the first.
function srcSources(file) {
  const text = fs.readFileSync(file, 'utf8');
  if (isTestFile(file)) return { app: toSource(''), test: toSource(text) };
  const app = withoutTestItems(text);
  return { app: toSource(app), test: toSource(app === text ? '' : text) };
}

/** The two lists and every refusal, for the tree at `root`. */
export function orphanFindings(root) {
  const crate = path.join(root, 'modules/veloqrs/rust/veloqrs');
  const srcDir = path.join(crate, 'src');
  const methods = engineMethods(root, srcDir);

  // The app is the `src` text outside test items. Tests, benches and examples
  // all compile the crate without running it, so a call from any of them keeps a
  // method compiling and does not make it app surface.
  const appSources = [];
  const testSources = [];
  for (const file of rustFiles(srcDir)) {
    const { app, test } = srcSources(file);
    appSources.push(app);
    testSources.push(test);
  }
  for (const dir of ['tests', 'benches', 'examples']) {
    const full = path.join(crate, dir);
    if (!fs.existsSync(full)) continue;
    for (const file of rustFiles(full)) testSources.push(toSource(fs.readFileSync(file, 'utf8')));
  }

  const orphans = [];
  const testOnly = [];
  for (const [name, file] of [...methods.entries()].sort()) {
    if (callers(name, appSources) > 0) continue;
    const inTests = callers(name, testSources);
    if (inTests > 0) testOnly.push({ name, file, inTests });
    else orphans.push({ name, file });
  }

  const allow = JSON.parse(
    fs.readFileSync(path.join(root, 'scripts/engine-orphan-allowlist.json'), 'utf8')
  );
  const problems = [];
  const lists = [
    ['testOnly', testOnly, 'a test-only method'],
    ['noCallers', orphans, 'a method with no callers'],
  ];
  for (const [key, found, label] of lists) {
    const listed = allow[key] ?? {};
    const names = new Set(found.map((f) => f.name));
    for (const f of found) {
      if (!listed[f.name]) {
        problems.push(
          `${f.name} (${f.file}) is ${label} and is not in ${key}; call it from the app, delete it, or mark it #[doc(hidden)]`
        );
      }
    }
    for (const name of Object.keys(listed)) {
      if (!names.has(name))
        problems.push(`${name} is listed in ${key} but is no longer ${label}; remove the entry`);
    }
  }
  return { scanned: methods.size, testOnly, orphans, problems };
}

/** The report text `--orphans` prints. */
export function orphanReportText({ scanned, testOnly, orphans }) {
  const lines = [`Engine methods scanned: ${scanned}`];
  lines.push(`\n=== TEST-ONLY METHODS (${testOnly.length}), the rename_section class ===`);
  for (const t of testOnly) lines.push(`  ${t.name}  (${t.file}, ${t.inTests} test call sites)`);
  lines.push(`\n=== NO CALLERS AT ALL (${orphans.length}) ===`);
  for (const o of orphans) lines.push(`  ${o.name}  (${o.file})`);
  lines.push(
    '\nNote: a src caller can be another engine method or an FFI object; this report' +
      '\ndoes not prove reachability from the app, only that non-test code uses it.'
  );
  return lines.join('\n');
}
