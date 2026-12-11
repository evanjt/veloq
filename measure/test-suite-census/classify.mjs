// Put each Jest test file in one class by what its assertions reach, and map
// each to the source unit it tests. Reads the tree only.
//
//   node measure/test-suite-census/classify.mjs > census.json
//
// Classes, first match wins:
//   source-text  reads a repository source file (.ts .tsx .rs .swift .kt .java
//                .gradle .xml .yml .mjs .js .sh) and most of its assertions
//                are string or pattern matches
//   mock         most assertions are on a mock: toHaveBeenCalled*, .mock.calls
//   snapshot     most assertions are snapshots, or restate an imported constant
//                against a literal
//   bug-repeat   a file under bugs/ whose unit also has a test file elsewhere
//   behaviour    the rest: calls the unit and asserts what it returns or renders
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

const USAGE = `Usage: node measure/test-suite-census/classify.mjs > census.json
  Prints one JSON row per git-tracked Jest test file. Takes no other arguments.
  --help, -h  print this usage and exit
`;
if (process.argv.slice(2).some((arg) => arg === '--help' || arg === '-h')) {
  process.stdout.write(USAGE);
  process.exit(0);
}

const ROOT =path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const tooling = (() => {
  const t = readCommonJs(path.join(ROOT, 'config/jest.tooling.js'));
  return (rel) =>
    t.toolingDirectories.some((d) => rel.startsWith(d)) || t.toolingSuites.includes(rel);
})();

function readCommonJs(p) {
  // config/jest.tooling.js is CommonJS.
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', readFileSync(p, 'utf8'))(mod, mod.exports, () => ({}));
  return mod.exports;
}

const files = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' })
  .split('\n')
  .filter((f) => /\.test\.(ts|tsx|js|mjs)$/.test(f));

const EXT = ['.ts', '.tsx', '.js', '.mjs', '/index.ts', '/index.tsx', '/index.js'];
function resolveImport(from, spec) {
  let base;
  if (spec.startsWith('@/')) base = path.join(ROOT, 'src', spec.slice(2));
  else if (spec.startsWith('.')) base = path.resolve(path.dirname(path.join(ROOT, from)), spec);
  else return null;
  for (const e of ['', ...EXT]) {
    const p = base + e;
    if (existsSync(p) && statSync(p).isFile()) return path.relative(ROOT, p);
  }
  return null;
}

// Helpers every suite leans on are not the unit under test.
const NOT_A_UNIT = /(^src\/__tests__\/|^src\/theme\/|^src\/i18n\/|^config\/|test-utils|testUtils|__mocks__|^src\/shared\/ui\/tokens)/;

function dirOf(rel) {
  const p = rel.split('/');
  if (p[0] === 'src' && p[1] === '__tests__') return p.length > 3 ? `__tests__/${p[2]}` : '__tests__/(root)';
  if (p[0] === 'src') return `beside:${p[1]}/${p[2]}`;
  return p[0];
}

function project(rel) {
  if (/\.vault\.test\./.test(rel)) return 'vault';
  if (/\.dom\.test\./.test(rel)) return 'dom';
  if (tooling(rel)) return 'tooling';
  if (/\/__tests__\//.test(rel)) return 'app';
  return 'none';
}

const count = (s, re) => (s.match(re) || []).length;

const rows = [];
for (const rel of files) {
  const src = readFileSync(path.join(ROOT, rel), 'utf8');
  const imports = [];
  for (const m of src.matchAll(/(?:import[^'"]*?from\s*|require\(|import\()\s*['"]([^'"]+)['"]/g)) {
    const r = resolveImport(rel, m[1]);
    if (r && !NOT_A_UNIT.test(r) && !imports.includes(r)) imports.push(r);
  }
  const mocked = new Set();
  for (const m of src.matchAll(/jest\.mock\(\s*['"]([^'"]+)['"]/g)) {
    const r = resolveImport(rel, m[1]);
    if (r) mocked.add(r);
  }
  const units = imports.filter((u) => !mocked.has(u));
  const stem = path.basename(rel).replace(/\.(vault|dom|browser)?\.?test\.\w+$/, '').toLowerCase();
  const named = units.find((u) => {
    const b = path.basename(u).replace(/\.\w+$/, '').toLowerCase();
    return b !== 'index' && (stem.includes(b) || b.includes(stem));
  });
  const unit = named ?? units[0] ?? null;

  const tests = count(src, /\b(?:it|test|vaultIt|vaultTest)(?:\.each\([\s\S]*?\))?(?:\.only|\.skip)?\s*\(\s*['"`]/g);
  const expects = count(src, /\bexpect\s*\(/g);
  const mockExpects =
    count(src, /\.(?:toHaveBeenCalled\w*|toBeCalled\w*|toHaveBeenLastCalledWith|toHaveBeenNthCalledWith)\s*\(/g) +
    count(src, /expect\s*\([^)\n]*\.mock\.(?:calls|results)/g);
  const snapshots = count(src, /\.toMatch(?:Inline)?Snapshot\s*\(/g);
  const constRestated = count(src, /expect\s*\(\s*[A-Z][A-Z0-9_]{2,}(?:\.[\w.]+|\[[^\]]+\])?\s*\)\s*\.(?:toBe|toEqual|toStrictEqual)\s*\(\s*(?:-?[\d.]+|['"`][^'"`]*['"`])\s*\)/g);
  const textMatches = count(src, /\.(?:not\.)?(?:toMatch|toContain)\s*\(/g);
  const readsFile = /readFileSync|readFile\s*\(|fs\.promises\.readFile/.test(src);
  const SOURCE_EXT = /\.(?:tsx?|rs|swift|kt|java|gradle|xml|ya?ml|mjs|cjs|sh|plist|pbxproj|m|h)['"`]/;
  const readsSource =
    readsFile &&
    (SOURCE_EXT.test(src) || /['"`](?:\.\.\/)*(?:src|modules|scripts|android|ios|\.github|\.maestro|web|widget)\//.test(src) ||
      /join\([^)]*['"`](?:src|modules|scripts|\.github|\.maestro)['"`]/.test(src));
  const renders = /\b(?:render|renderHook|create|act)\s*\(/.test(src) && /@testing-library\/react-native|react-test-renderer|renderHook/.test(src);

  let cls;
  const share = (n) => (expects ? n / expects : 0);
  if (readsSource && (share(textMatches) >= 0.5 || units.length === 0)) cls = 'source-text';
  else if (expects && share(mockExpects) >= 0.6) cls = 'mock';
  else if (expects && share(snapshots + constRestated) >= 0.5) cls = 'snapshot';
  else cls = 'behaviour';

  rows.push({
    file: rel,
    dir: dirOf(rel),
    project: project(rel),
    lines: src.split('\n').length,
    tests,
    expects,
    mockExpects,
    snapshots,
    constRestated,
    textMatches,
    readsSource,
    renders,
    unit,
    units,
    cls,
  });
}

// A bug file repeats when its unit is also tested by a file outside bugs/.
const byUnit = new Map();
for (const r of rows) if (r.unit) byUnit.set(r.unit, [...(byUnit.get(r.unit) ?? []), r.file]);
for (const r of rows) {
  if (r.dir !== '__tests__/bugs' || r.cls !== 'behaviour' || !r.unit) continue;
  if (byUnit.get(r.unit).some((f) => !f.includes('/__tests__/bugs/'))) r.cls = 'bug-repeat';
}

process.stdout.write(JSON.stringify(rows));
