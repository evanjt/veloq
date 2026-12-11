// Change one behaviour at a time in 30 source modules, ten changes a module,
// and count the Jest tests that fail for each change.
//
//   node measure/test-suite-census/mutate.mjs OUT.jsonl [--modules N] [--per M]
//
// Modules are drawn with a fixed seed, ten from each size tercile of the
// TypeScript sources that have at least `per` places to change. A change is
// one operator or literal swapped at one site (=== to !==, && to ||, true to
// false, <= to <, + 1 to - 1 and their reverses), sites spread evenly through
// the file. A change that no longer parses is skipped for the next site. The
// tests run are every suite Jest names related to the module, in all four
// projects with the vault on, and a test failing before the change is not
// counted. The file is restored after each run, and on exit.
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, appendFileSync, existsSync, rmSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const OUT = process.argv[2];
const arg = (name, dflt) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? Number(process.argv[i + 1]) : dflt;
};
const MODULES = arg('--modules', 30);
const PER = arg('--per', 10);
const WORKERS = process.env.JEST_WORKERS ?? '8';

let seed = 569;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);

const SWAPS = [
  [/ === /, ' !== '],
  [/ !== /, ' === '],
  [/ && /, ' || '],
  [/ \|\| /, ' && '],
  [/ <= /, ' < '],
  [/ >= /, ' > '],
  [/ < /, ' <= '],
  [/ > /, ' >= '],
  [/\btrue\b/, 'false'],
  [/\bfalse\b/, 'true'],
  [/ \+ 1\b/, ' - 1'],
  [/ - 1\b/, ' + 1'],
  [/ \?\? /, ' || '],
];

function sites(text) {
  const out = [];
  const lines = text.split('\n');
  let inBlock = false;
  lines.forEach((line, i) => {
    const t = line.trim();
    if (inBlock) {
      if (t.includes('*/')) inBlock = false;
      return;
    }
    if (t.startsWith('/*')) {
      if (!t.includes('*/')) inBlock = true;
      return;
    }
    if (t.startsWith('//') || t.startsWith('*') || t.startsWith('import ') || t.startsWith('export type') || t.startsWith('type ') || t.startsWith('interface ')) return;
    const code = line.replace(/\/\/.*$/, '');
    if (/=>\s*$|^\s*[|&]/.test(code) && !/[=!]==/.test(code)) return;
    for (const [re, to] of SWAPS) {
      const m = code.match(re);
      if (m && !/['"`][^'"`]*$/.test(code.slice(0, m.index))) {
        out.push({ line: i, from: m[0], to, at: m.index });
        break;
      }
    }
  });
  return out;
}

const parses = (file, text) => {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  return sf.parseDiagnostics.length === 0;
};

const candidates = execFileSync('git', ['ls-files', 'src', 'modules/veloqrs/src'], { cwd: ROOT, encoding: 'utf8' })
  .split('\n')
  .filter((f) => /\.tsx?$/.test(f) && !/__tests__|\.test\.|\.d\.ts$|\/generated\/|\/i18n\/|\/demo\/|\/index\.tsx?$/.test(f))
  .map((f) => {
    const text = readFileSync(path.join(ROOT, f), 'utf8');
    return { file: f, lines: text.split('\n').length, sites: sites(text).length };
  })
  .filter((c) => c.sites >= PER)
  .sort((a, b) => a.lines - b.lines);

const third = Math.ceil(candidates.length / 3);
const chosen = [];
for (let k = 0; k < 3; k++) {
  const band = candidates.slice(k * third, (k + 1) * third);
  const want = Math.round(MODULES / 3);
  while (chosen.filter((c) => c.band === k).length < want && band.length) {
    const [c] = band.splice(Math.floor(rand() * band.length), 1);
    chosen.push({ ...c, band: k });
  }
}

const jest = (extra) =>
  spawnSync(
    path.join(ROOT, 'node_modules/.bin/jest'),
    ['--config', 'config/jest.config.js', '--selectProjects', 'app', 'dom', 'vault', 'tooling', '--silent', ...extra],
    { cwd: ROOT, encoding: 'utf8', env: { ...process.env, VELOQ_VAULT: '1', JEST_WORKERS: WORKERS, CI: '1' }, maxBuffer: 1 << 28, timeout: 1_200_000 },
  );

const JSON_OUT = path.join(ROOT, 'measure/test-suite-census/.jest-result.json');
function run(paths) {
  if (existsSync(JSON_OUT)) rmSync(JSON_OUT);
  const t0 = Date.now();
  jest(['--json', '--outputFile', JSON_OUT, '--runTestsByPath', ...paths]);
  const secs = (Date.now() - t0) / 1000;
  if (!existsSync(JSON_OUT)) return { secs, failed: null };
  const r = JSON.parse(readFileSync(JSON_OUT, 'utf8'));
  const failed = new Set();
  const failedFiles = new Set();
  for (const s of r.testResults) {
    const rel = path.relative(ROOT, s.name);
    if (s.status === 'failed' && s.assertionResults.length === 0) {
      failed.add(`${rel} :: (suite failed to run)`);
      failedFiles.add(rel);
    }
    for (const a of s.assertionResults) {
      if (a.status === 'failed') {
        failed.add(`${rel} :: ${a.fullName}`);
        failedFiles.add(rel);
      }
    }
  }
  return { secs, failed, failedFiles, total: r.numTotalTests };
}

let restore = null;
const doRestore = () => {
  if (restore) {
    writeFileSync(restore.abs, restore.text);
    restore = null;
  }
};
process.on('exit', doRestore);
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => process.exit(130));

if (process.env.DRY) { for (const c of chosen) console.log(c.band, c.lines, c.sites, c.file); process.exit(0); }
// One whole-suite run with coverage names the suites that execute each line
// (coverageByFile.cjs, digested by coverageDigest.py), and gives the tests
// already failing, so a change runs only the suites that reach its line.
const COVERING = JSON.parse(readFileSync(process.env.COVERING, 'utf8'));
const baseFailed = new Set();
for (const s of JSON.parse(readFileSync(process.env.FULL_RESULT, 'utf8')).testResults) {
  const rel = path.relative(ROOT, s.name);
  if (s.status === 'failed' && s.assertionResults.length === 0) baseFailed.add(`${rel} :: (suite failed to run)`);
  for (const a of s.assertionResults) if (a.status === 'failed') baseFailed.add(`${rel} :: ${a.fullName}`);
}

function covering(file, line) {
  const c = COVERING[file];
  if (!c || !c.statementMap) return [];
  let best = Infinity;
  let ids = [];
  for (const [id, [a, b]] of Object.entries(c.statementMap)) {
    if (line < a || line > b) continue;
    const span = b - a;
    if (span < best) {
      best = span;
      ids = [Number(id)];
    } else if (span === best) ids.push(Number(id));
  }
  return Object.entries(c.tests)
    .filter(([, hit]) => hit.some((h) => ids.includes(h)))
    .map(([t]) => t);
}

for (const mod of chosen) {
  if (process.env.ONLY && !readFileSync(process.env.ONLY, "utf8").split("\n").includes(mod.file)) continue;
  const abs = path.join(ROOT, mod.file);
  const text = readFileSync(abs, 'utf8');
  const loaders = Object.keys(COVERING[mod.file]?.tests ?? {}).length;
  appendFileSync(OUT, JSON.stringify({ kind: 'module', file: mod.file, lines: mod.lines, band: mod.band, loadedBy: loaders }) + '\n');
  process.stderr.write(`${mod.file}: loaded by ${loaders} suites\n`);
  const all = sites(text);
  const lines = text.split('\n');
  let done = 0;
  const step = all.length / PER;
  const order = [];
  for (let k = 0; k < PER; k++) order.push(Math.floor(k * step));
  for (let i = 0; i < all.length; i++) if (!order.includes(i)) order.push(i);
  for (const idx of order) {
    if (done >= PER) break;
    const s = all[idx];
    const mutated = [...lines];
    const l = mutated[s.line];
    mutated[s.line] = l.slice(0, s.at) + l.slice(s.at).replace(s.from, s.to);
    const mtext = mutated.join('\n');
    if (mtext === text || !parses(mod.file, mtext)) continue;
    done++;
    const reach = covering(mod.file, s.line + 1);
    const row = { kind: 'mutant', file: mod.file, line: s.line + 1, from: s.from.trim(), to: s.to.trim(), code: l.trim().slice(0, 140), reachedBy: reach.length };
    if (!reach.length) {
      appendFileSync(OUT, JSON.stringify({ ...row, failingTests: 0, failingFiles: 0, secs: 0 }) + '\n');
      process.stderr.write(`  line ${s.line + 1}: reached by no suite\n`);
      continue;
    }
    restore = { abs, text };
    writeFileSync(abs, mtext);
    let r;
    try {
      r = run(reach);
    } finally {
      doRestore();
    }
    const newly = r.failed ? [...r.failed].filter((f) => !baseFailed.has(f)) : null;
    const files = newly ? new Set(newly.map((f) => f.split(' :: ')[0])) : null;
    appendFileSync(OUT, JSON.stringify({ ...row, failingTests: newly ? newly.length : null, failingFiles: files ? files.size : null, files: files ? [...files] : null, secs: r.secs }) + '\n');
    process.stderr.write(`  line ${s.line + 1} ${s.from.trim()} -> ${s.to.trim()}: reached by ${reach.length}, ${newly ? newly.length : 'error'} tests fail in ${files ? files.size : '?'} files, ${r.secs}s\n`);
  }
}
if (existsSync(JSON_OUT)) rmSync(JSON_OUT);
