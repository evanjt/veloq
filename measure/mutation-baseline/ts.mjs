// Swap one operator or literal at a time in the named modules and record the
// core Jest tests that fail for each swap.
//
//   COVERAGE_BY_FILE=MAP.jsonl node measure/mutation-baseline/ts.mjs OUT.jsonl MODULE.ts [MODULE.ts ...]
//
// A swap is one of === to !==, && to ||, <= to <, true to false, + 1 to - 1,
// ?? to ||, * to /, + to - and their reverses, one a line, at most PER (12) lines a module
// spread evenly through it. The suites run are those the per-file coverage map
// (measure/test-suite-census/coverageByFile.cjs, from a core run) records as
// executing a statement of the module, every one, none left out for a cap. A
// swap that no core test fails is run again with the vault on, over those suites
// and the vault suites that name the module. A test failing
// before the swap is not counted. The file is restored after each run.
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, appendFileSync, existsSync, rmSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const [OUT, ...MODULES] = process.argv.slice(2);
const PER = Number(process.env.PER ?? 12);
const MAP = process.env.COVERAGE_BY_FILE;
if (!MAP || !existsSync(MAP)) throw new Error('COVERAGE_BY_FILE must name a coverage map written by coverageByFile.cjs');
const WORKERS = process.env.JEST_WORKERS ?? '6';
const JSON_OUT = path.join(ROOT, `measure/mutation-baseline/.jest-result-${process.pid}.json`);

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
  [/ \* /, ' / '],
  [/ \/ /, ' * '],
  [/ \+ /, ' - '],
  [/ - /, ' + '],
];

function sites(text) {
  const out = [];
  let inBlock = false;
  text.split('\n').forEach((line, i) => {
    const t = line.trim();
    if (inBlock) {
      if (t.includes('*/')) inBlock = false;
      return;
    }
    if (t.startsWith('/*')) {
      if (!t.includes('*/')) inBlock = true;
      return;
    }
    if (/^(\/\/|\*|import |export type|type |interface )/.test(t)) return;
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

const parses = (file, text) =>
  ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
    .parseDiagnostics.length === 0;

const jest = (projects, vault, extra) =>
  spawnSync(
    path.join(ROOT, 'node_modules/.bin/jest'),
    ['--config', 'config/jest.config.js', '--selectProjects', ...projects, '--silent', ...extra],
    {
      cwd: ROOT,
      encoding: 'utf8',
      env: { ...process.env, ...(vault ? { VELOQ_VAULT: '1' } : {}), JEST_WORKERS: WORKERS, CI: '1' },
      maxBuffer: 1 << 28,
      timeout: 900_000,
    },
  );

const coverage = new Map();
for (const line of readFileSync(MAP, 'utf8').split('\n').filter(Boolean)) {
  const row = JSON.parse(line);
  if (row.suiteFailed) continue;
  if (!coverage.has(row.file)) coverage.set(row.file, new Set());
  coverage.get(row.file).add(row.test);
}

function related(file, projects, vault) {
  const covered = [...(coverage.get(file) ?? [])];
  const listed = jest(projects, vault, ['--listTests', '--findRelatedTests', file]).stdout;
  const all = listed.split('\n').filter((l) => /\.test\.tsx?$/.test(l)).map((l) => path.relative(ROOT, l));
  const text = readFileSync(path.join(ROOT, file), 'utf8');
  const names = [...text.matchAll(/export\s+(?:async\s+)?(?:function|const|class)\s+(\w+)/g)].map((m) => m[1]);
  const base = path.basename(file).replace(/\.tsx?$/, '');
  const word = new RegExp(`\\b(${[base, ...names].join('|')})\\b`);
  const vaultNamed = vault ? all.filter((t) => /\.vault\.test\./.test(t) && word.test(readFileSync(path.join(ROOT, t), 'utf8'))) : [];
  const run = [...new Set([...covered, ...vaultNamed])].sort();
  return { all: all.length, direct: covered.length, run };
}

function run(projects, vault, paths) {
  if (existsSync(JSON_OUT)) rmSync(JSON_OUT);
  jest(projects, vault, ['--json', '--outputFile', JSON_OUT, '--runTestsByPath', ...paths]);
  if (!existsSync(JSON_OUT)) return null;
  const r = JSON.parse(readFileSync(JSON_OUT, 'utf8'));
  const failed = [];
  const tests = [];
  for (const s of r.testResults) {
    const rel = path.relative(ROOT, s.name);
    if (s.status === 'failed' && s.assertionResults.length === 0) failed.push(`${rel} :: (suite failed to run)`);
    for (const a of s.assertionResults) {
      if (a.status === 'pending') continue;
      tests.push(`${rel} :: ${a.fullName}`);
      if (a.status === 'failed') failed.push(`${rel} :: ${a.fullName}`);
    }
  }
  return { failed, tests };
}

let restore = null;
const doRestore = () => {
  if (restore) writeFileSync(restore.abs, restore.text);
  restore = null;
};
process.on('exit', doRestore);
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => process.exit(130));

const CORE = ['app', 'dom'];
const VAULT = ['app', 'dom', 'vault'];
for (const file of MODULES) {
  const abs = path.join(ROOT, file);
  const text = readFileSync(abs, 'utf8');
  const core = related(file, CORE, false);
  const vault = related(file, VAULT, true);
  const base = core.run.length ? run(CORE, false, core.run) : { failed: [], tests: [] };
  const vaultBase = vault.run.length ? run(VAULT, true, vault.run) : { failed: [], tests: [] };
  const all = sites(text);
  appendFileSync(OUT, JSON.stringify({ kind: 'module', file, sites: all.length, related: core.all, direct: core.direct, suites: core.run, tests: base.tests, baseFailed: base.failed, vaultTests: vaultBase.tests.length }) + '\n');
  process.stderr.write(`${file}: ${all.length} sites, ${core.run.length} of ${core.direct} direct suites, ${base.tests.length} tests\n`);
  const lines = text.split('\n');
  const step = all.length / Math.min(PER, all.length || 1);
  const order = [];
  for (let k = 0; k < Math.min(PER, all.length); k++) order.push(Math.floor(k * step));
  for (let i = 0; i < all.length; i++) if (!order.includes(i)) order.push(i);
  let done = 0;
  for (const idx of order) {
    if (done >= PER) break;
    const s = all[idx];
    const mutated = [...lines];
    const l = mutated[s.line];
    mutated[s.line] = l.slice(0, s.at) + l.slice(s.at).replace(s.from, s.to);
    const mtext = mutated.join('\n');
    if (mtext === text || !parses(file, mtext)) continue;
    done++;
    restore = { abs, text };
    writeFileSync(abs, mtext);
    const r = core.run.length ? run(CORE, false, core.run) : { failed: [] };
    const failed = r ? r.failed.filter((t) => !base.failed.includes(t)) : null;
    let vaultOnly = [];
    if (failed && failed.length === 0 && vault.run.length) {
      const v = run(VAULT, true, vault.run);
      vaultOnly = v ? v.failed.filter((t) => !vaultBase.failed.includes(t)) : [];
    }
    doRestore();
    appendFileSync(OUT, JSON.stringify({ kind: 'mutant', file, line: s.line + 1, from: s.from.trim(), to: s.to.trim(), code: l.trim().slice(0, 140), failed, vaultOnly }) + '\n');
    process.stderr.write(`  ${file}:${s.line + 1} ${s.from.trim()} -> ${s.to.trim()}: ${failed ? failed.length : 'unrun'} core, ${vaultOnly.length} vault only\n`);
  }
}
