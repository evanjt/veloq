/**
 * Scenario: a job finishes and its slot tree keeps generated native output.
 * Expected behaviour: the cleanup removes `android/`, an installed
 * `node_modules` and Rust `target/` directories from a finished tree, leaves a
 * tree with a running process in it alone, and never touches a main checkout.
 */
import { spawn, spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

import { gitFreeEnv } from '../__shared__/gitFixture';

const script = path.join(__dirname, '../../../scripts/clean-job-tree.sh');

function git(cwd: string, ...args: string[]) {
  const r = spawnSync('git', ['-c', 'commit.gpgsign=false', ...args], {
    cwd,
    encoding: 'utf8',
    env: gitFreeEnv(),
  });
  if (r.status !== 0) throw new Error(r.stderr);
  return r.stdout.trim();
}

function fixture() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-clean-')));
  const main = path.join(root, 'main');
  fs.mkdirSync(main);
  git(main, 'init', '-q', '-b', 'main');
  git(
    main,
    '-c',
    'user.name=t',
    '-c',
    'user.email=t@t',
    'commit',
    '-q',
    '--allow-empty',
    '-m',
    'x'
  );
  const tree = path.join(root, 'slot');
  git(main, 'worktree', 'add', '-q', tree, '-b', 'slot');
  for (const d of [
    'android/app/build',
    'node_modules/pkg',
    'target/debug',
    'modules/veloqrs/rust/target/x',
  ]) {
    fs.mkdirSync(path.join(tree, d), { recursive: true });
  }
  return { main, tree };
}

describe('clean-job-tree', () => {
  it('removes generated native output from a finished tree', () => {
    const { tree } = fixture();
    const r = spawnSync(script, [], { cwd: tree, encoding: 'utf8', env: gitFreeEnv() });
    expect(r.status).toBe(0);
    for (const d of ['android', 'node_modules', 'target', 'modules/veloqrs/rust/target']) {
      expect(fs.existsSync(path.join(tree, d))).toBe(false);
    }
    expect(fs.existsSync(path.join(tree, '.git'))).toBe(true);
  });

  it('leaves a tree with a running process in it alone', async () => {
    const { tree } = fixture();
    const running = spawn('sleep', ['30'], { cwd: path.join(tree, 'android'), env: gitFreeEnv() });
    // The process must exist with its working directory set before the cleanup looks for it.
    await new Promise<void>((resolve, reject) => {
      running.once('spawn', () => resolve());
      running.once('error', reject);
    });
    try {
      const r = spawnSync(script, [], { cwd: tree, encoding: 'utf8', env: gitFreeEnv() });
      expect(r.status).toBe(0);
      expect(fs.existsSync(path.join(tree, 'android/app/build'))).toBe(true);
      expect(fs.existsSync(path.join(tree, 'target'))).toBe(true);
    } finally {
      running.kill();
    }
  }, 60_000);

  it('does not remove a symlinked node_modules target, only the link', () => {
    const { tree } = fixture();
    fs.rmSync(path.join(tree, 'node_modules'), { recursive: true });
    const shared = fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-shared-'));
    fs.mkdirSync(path.join(shared, 'pkg'));
    fs.symlinkSync(shared, path.join(tree, 'node_modules'));
    spawnSync(script, [], { cwd: tree, env: gitFreeEnv() });
    expect(fs.existsSync(path.join(shared, 'pkg'))).toBe(true);
  });

  it('refuses a main checkout', () => {
    const { main } = fixture();
    fs.mkdirSync(path.join(main, 'target'));
    const r = spawnSync(script, [], { cwd: main, encoding: 'utf8', env: gitFreeEnv() });
    expect(r.status).not.toBe(0);
    expect(fs.existsSync(path.join(main, 'target'))).toBe(true);
  });
});

/**
 * Scenario: a job checks its change with scripts/job-check.sh, in a repository whose npm, npx and
 * cargo are stand-ins that record their arguments.
 * Expected behaviour: the typecheck always runs, Jest runs the changed files, and Rust runs one
 * nextest call carrying a filter and no vault feature. A Rust change with no filter to build
 * stops the script without running cargo.
 */
const ENGINE = 'modules/veloqrs/rust/veloqrs';
const jobCheckRoots: string[] = [];

afterAll(() => {
  for (const root of jobCheckRoots) fs.rmSync(root, { recursive: true, force: true });
});

function jobCheckWrite(root: string, file: string, text: string, mode = 0o644): void {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), text);
  fs.chmodSync(path.join(root, file), mode);
}

/** A committed repository with the script and recording stand-ins; `changed` is then edited. */
function jobCheck(
  changed: string[],
  staleBindings = false
): { status: number; out: string; calls: string[] } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'job-check-'));
  jobCheckRoots.push(root);
  const files = [
    `${ENGINE}/src/sections/overlap.rs`,
    `${ENGINE}/src/lib.rs`,
    `${ENGINE}/tests/ride_store.rs`,
    `${ENGINE}/tests/app/main.rs`,
    `${ENGINE}/tests/ledger_support/mod.rs`,
    `${ENGINE}/tests/ledger_support/sealed.rs`,
    `${ENGINE}/tests/orphan_support/mod.rs`,
  ];
  for (const f of files) jobCheckWrite(root, f, 'one\n');
  jobCheckWrite(
    root,
    `${ENGINE}/tests/ledger/main.rs`,
    '#[path = "../ledger_support/mod.rs"]\nmod ledger_support;\n'
  );
  jobCheckWrite(
    root,
    `${ENGINE}/src/persistence/foo.rs`,
    '#[cfg(test)]\n#[path = "tests/foo.rs"]\nmod tests;\n'
  );
  jobCheckWrite(root, `${ENGINE}/src/persistence/tests/foo.rs`, '#[test]\nfn a() {}\n');
  jobCheckWrite(
    root,
    `${ENGINE}/src/persistence/bar.rs`,
    '#[cfg(test)]\n#[path = "tests/bar.rs"]\nmod bar_tests;\n'
  );
  jobCheckWrite(root, `${ENGINE}/src/persistence/tests/bar.rs`, '#[test]\nfn b() {}\n');
  jobCheckWrite(root, `${ENGINE}/tests/replay_probe.rs`, 'mod ledger_support;\n');
  const sources: Record<string, string> = {
    'src/features/alpha.ts': 'export const alpha = 1;\n',
    'src/features/beta.ts': 'export const beta = 2;\n',
    'src/features/index.ts': "export { alpha } from './alpha';\nexport { beta } from './beta';\n",
    'src/features/late.ts': 'export const late = 3;\n',
    'src/features/user.ts': "export const use = () => require('./late').late;\n",
    'src/features/shape.ts': 'export type Shape = { sides: number };\n',
    'src/data/rows.json': '[]\n',
    'src/__tests__/alpha.test.ts': "import { alpha } from '@/features';\nit('a', () => alpha);\n",
    'src/__tests__/beta.test.ts': "import { beta } from '@/features';\nit('b', () => beta);\n",
    'src/__tests__/user.test.ts':
      "import { use } from '../features/user';\nit('u', () => use());\n",
    'src/__tests__/shape.test.ts':
      "import type { Shape } from '../features/shape';\nit('s', () => {});\n",
  };
  for (const [f, text] of Object.entries(sources)) jobCheckWrite(root, f, text);
  fs.mkdirSync(path.join(root, 'scripts/lib/importGraph'), { recursive: true });
  const repoScripts = path.join(__dirname, '../../../scripts');
  for (const f of [
    'job-check.sh',
    'related-suites.mjs',
    'lib/indexedSources.mjs',
    'lib/generator-inputs.mjs',
    'lib/rust-mount-path.mjs',
    'lib/contract-paths.regex',
    'lib/importGraph/relatedSuites.mjs',
    'lib/importGraph/resolve.mjs',
  ]) {
    fs.copyFileSync(path.join(repoScripts, f), path.join(root, 'scripts', f));
  }
  fs.symlinkSync(path.join(repoScripts, '../node_modules'), path.join(root, 'node_modules'));
  fs.chmodSync(path.join(root, 'scripts/job-check.sh'), 0o755);
  const log = `${root}.calls`;
  for (const name of ['npm', 'npx', 'cargo']) {
    jobCheckWrite(root, `bin/${name}`, `#!/bin/sh\necho "${name} $*" >> "${log}"\n`, 0o755);
  }
  jobCheckWrite(
    root,
    'scripts/check-bindings-fresh.mjs',
    `import { appendFileSync } from 'node:fs';\n` +
      `appendFileSync(${JSON.stringify(log)}, 'node scripts/check-bindings-fresh.mjs\\n');\n` +
      (staleBindings ? `console.error('stale bindings');\nprocess.exitCode = 1;\n` : '')
  );
  jobCheckWrite(root, '.gitignore', 'bin/\nnode_modules\n');
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'add', '-A');
  git(
    root,
    '-c',
    'user.name=fixture',
    '-c',
    'user.email=f@example.invalid',
    'commit',
    '-q',
    '-m',
    'base'
  );
  for (const f of changed) fs.appendFileSync(path.join(root, f), '\n// two\n');
  fs.writeFileSync(log, '');
  const run = spawnSync('sh', ['scripts/job-check.sh'], {
    cwd: root,
    encoding: 'utf8',
    env: { ...gitFreeEnv(), PATH: `${path.join(root, 'bin')}:${process.env.PATH}` },
  });
  const calls = spawnSync('cat', [log], { encoding: 'utf8', env: gitFreeEnv() });
  return {
    status: run.status ?? -1,
    out: `${run.stdout}${run.stderr}`,
    calls: calls.stdout.split('\n').filter(Boolean),
  };
}

describe('job-check', () => {
  it('runs only the typecheck when nothing changed', () => {
    const r = jobCheck([]);
    expect(r.status).toBe(0);
    expect(r.calls).toEqual(['npm run typecheck']);
  });

  it('runs Jest on the suites the import graph reaches, by path', () => {
    const r = jobCheck(['src/features/beta.ts']);
    expect(r.status).toBe(0);
    expect(r.calls.some((c) => c.startsWith('cargo'))).toBe(false);
    const jest = r.calls.filter((c) => c.startsWith('npx jest'));
    expect(jest).toHaveLength(1);
    expect(jest[0]).not.toContain('--findRelatedTests');
    expect(jest[0]).toContain('--runTestsByPath');
    expect(jest[0]).toContain('src/__tests__/beta.test.ts');
    expect(jest[0]).not.toContain('user.test.ts');
    expect(jest[0]).not.toContain('vault');
  });

  it('reads a name through its barrel, so the suite of the other name is not run', () => {
    const r = jobCheck(['src/features/beta.ts']);
    const jest = r.calls.filter((c) => c.startsWith('npx jest'));
    const paths = jest[0].split('--runTestsByPath ')[1].split(' ');
    expect(paths).toHaveLength(2);
    expect(paths.filter((p) => p.includes('alpha.test') || p.includes('beta.test'))).toHaveLength(
      2
    );
    expect(paths).toContain('src/__tests__/beta.test.ts');
  });

  it('runs the suite of a module another reaches only through require() in a function', () => {
    const r = jobCheck(['src/features/late.ts']);
    const jest = r.calls.filter((c) => c.startsWith('npx jest'));
    expect(jest[0]).toContain('src/__tests__/user.test.ts');
  });

  it('runs no Jest for a module imported only as a type', () => {
    const r = jobCheck(['src/features/shape.ts']);
    expect(r.status).toBe(0);
    expect(r.calls.some((c) => c.startsWith('npx jest'))).toBe(false);
    expect(r.out).toMatch(/no Jest suite reaches/);
  });

  it('hands a changed JSON file to Jest by its own selection and says so', () => {
    const r = jobCheck(['src/data/rows.json']);
    expect(r.status).toBe(0);
    expect(r.out).toMatch(/does not hold src\/data\/rows\.json/);
    expect(
      r.calls.some((c) => c.includes('--listTests --findRelatedTests src/data/rows.json'))
    ).toBe(true);
  });

  it('runs one filtered nextest call for a changed Rust module and never the vault feature', () => {
    const r = jobCheck([`${ENGINE}/src/sections/overlap.rs`]);
    expect(r.status).toBe(0);
    const cargo = r.calls.filter((c) => c.startsWith('cargo'));
    expect(cargo).toHaveLength(1);
    expect(cargo[0]).toContain('nextest run');
    expect(cargo[0]).toContain('-E');
    expect(cargo[0]).toContain('sections::overlap::');
    expect(cargo[0]).not.toContain('vault');
    expect(r.out).toContain('cargo nextest');
  });

  it('builds the term of a #[path]-mounted test file from its mount line, and fails on zero tests', () => {
    const r = jobCheck([`${ENGINE}/src/persistence/tests/foo.rs`]);
    const cargo = r.calls.filter((c) => c.startsWith('cargo'));
    expect(cargo).toHaveLength(1);
    expect(cargo[0]).toContain('persistence::foo::tests::');
    expect(cargo[0]).not.toContain('persistence::tests::foo::');
    expect(cargo[0]).toContain('--no-tests=fail');
    expect(r.out).toContain('src/persistence/tests/foo.rs');
  });

  it('takes the mod name from the mount line rather than assuming tests', () => {
    const r = jobCheck([`${ENGINE}/src/persistence/tests/bar.rs`]);
    expect(r.calls.filter((c) => c.startsWith('cargo'))[0]).toContain(
      'persistence::bar::bar_tests::'
    );
  });

  it('lets a changed source file with no tests of its own select none', () => {
    const r = jobCheck([`${ENGINE}/src/sections/overlap.rs`]);
    expect(r.calls.filter((c) => c.startsWith('cargo'))[0]).toContain('--no-tests=pass');
  });

  it('filters a changed integration test file by its binary', () => {
    const r = jobCheck([`${ENGINE}/tests/ride_store.rs`]);
    const cargo = r.calls.filter((c) => c.startsWith('cargo'));
    expect(cargo).toHaveLength(1);
    expect(cargo[0]).toContain('binary(ride_store)');
  });

  it('runs the binaries that include a changed support module, never a binary named for it', () => {
    for (const file of ['mod.rs', 'sealed.rs']) {
      const r = jobCheck([`${ENGINE}/tests/ledger_support/${file}`]);
      expect(r.status).toBe(0);
      const cargo = r.calls.filter((c) => c.startsWith('cargo'));
      expect(cargo).toHaveLength(1);
      expect(cargo[0]).toContain('binary(ledger)');
      expect(cargo[0]).toContain('binary(replay_probe)');
      expect(cargo[0]).not.toContain('binary(ledger_support)');
    }
  });

  it('stops when a changed support module is included by no binary', () => {
    const r = jobCheck([`${ENGINE}/tests/orphan_support/mod.rs`]);
    expect(r.status).not.toBe(0);
    expect(r.calls.some((c) => c.startsWith('cargo'))).toBe(false);
    expect(r.out).toMatch(/no filter/);
  });

  it('checks the engine bindings are fresh when a Rust source changed, and fails when they are stale', () => {
    const fresh = jobCheck([`${ENGINE}/src/sections/overlap.rs`]);
    expect(fresh.status).toBe(0);
    expect(fresh.calls).toContain('node scripts/check-bindings-fresh.mjs');
    const stale = jobCheck([`${ENGINE}/src/sections/overlap.rs`], true);
    expect(stale.status).not.toBe(0);
    expect(stale.out).toMatch(/regenerate-link-files/);
  });

  it('does not check the bindings when no generator input changed', () => {
    const r = jobCheck(['src/features/beta.ts']);
    expect(r.calls).not.toContain('node scripts/check-bindings-fresh.mjs');
  });

  it('stops without running cargo when Rust changed and no filter can be built', () => {
    const r = jobCheck([`${ENGINE}/src/lib.rs`]);
    expect(r.status).not.toBe(0);
    expect(r.calls.some((c) => c.startsWith('cargo'))).toBe(false);
    expect(r.out).toMatch(/no filter/);
  });
});

const SELECTOR = path.join(__dirname, '../../../scripts/related-suites.mjs');

/** The suites and stderr of the selector, run over a fixture tree of the given files. */
function select(files: Record<string, string>, changed: string[]) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'related-suites-'));
  jobCheckRoots.push(root);
  for (const [file, text] of Object.entries(files)) jobCheckWrite(root, file, text);
  git(root, 'init', '-q', '-b', 'main');
  const run = spawnSync('node', [SELECTOR, '--config', 'unused.js', ...changed], {
    cwd: root,
    encoding: 'utf8',
    env: gitFreeEnv(),
  });
  return { suites: run.stdout.split('\n').filter(Boolean), stderr: run.stderr };
}

/**
 * Scenario: the selector reads a barrel by symbol and a lazy require() as an edge.
 * Expected behaviour: a named import is read through its barrel to the module declaring the name,
 * a call to require() or import() is an edge wherever it sits, a type-only import is none.
 */
const BARREL = {
  'src/lib/index.ts': "export { alpha } from './alpha';\nexport { beta } from './beta';\n",
  'src/lib/alpha.ts': 'export const alpha = 1;\n',
  'src/lib/beta.ts': 'export const beta = 2;\n',
  'src/__tests__/alpha.test.ts':
    "import { alpha } from '@/lib';\nit('a', () => expect(alpha).toBe(1));\n",
  'src/__tests__/beta.test.ts':
    "import { beta } from '@/lib';\nit('b', () => expect(beta).toBe(2));\n",
};

describe('related-suites', () => {
  it('selects the suite of the one name changed and one barrel suite, not every suite of the barrel', () => {
    const files = {
      ...BARREL,
      'src/__tests__/alphaToo.test.ts': "import { alpha } from '@/lib';\nit('a2', () => alpha);\n",
      'src/__tests__/alphaThree.test.ts':
        "import { alpha } from '@/lib';\nit('a3', () => alpha);\n",
    };
    const { suites, stderr } = select(files, ['src/lib/beta.ts']);
    expect(stderr).toBe('');
    expect(suites).toContain('src/__tests__/beta.test.ts');
    // The second suite is the one barrel suite, so a module that throws on load is still met.
    expect(suites).toHaveLength(2);
    expect(suites.filter((s) => s.includes('alpha'))).toHaveLength(1);
  });

  it('adds the barrel suite with the smallest closure when no suite names the changed module', () => {
    const files = {
      ...BARREL,
      'src/lib/gamma.ts': 'export const gamma = 3;\n',
      'src/lib/index.ts': `${BARREL['src/lib/index.ts']}export { gamma } from './gamma';\n`,
      'src/__tests__/heavy.test.ts':
        "import { alpha } from '@/lib';\nimport { beta } from '@/lib';\n",
    };
    const { suites } = select(files, ['src/lib/gamma.ts']);
    expect(suites).toEqual(['src/__tests__/alpha.test.ts']);
  });

  it('selects the suite of a module that another reaches only through require() in a function', () => {
    const files = {
      'src/late.ts': 'export const late = 1;\n',
      'src/user.ts': "export function use() { return require('./late').late; }\n",
      'src/__tests__/user.test.ts': "import { use } from '../user';\nit('u', () => use());\n",
    };
    expect(select(files, ['src/late.ts']).suites).toEqual(['src/__tests__/user.test.ts']);
  });

  it('selects nothing for a module imported only as a type', () => {
    const files = {
      'src/shape.ts': 'export type Shape = { sides: number };\n',
      'src/__tests__/shape.test.ts':
        "import type { Shape } from '../shape';\nimport { type Shape as S2 } from '../shape';\nit('s', () => {});\n",
    };
    expect(select(files, ['src/shape.ts']).suites).toEqual([]);
  });

  it('selects the suite that mocks a module without importing it', () => {
    const files = {
      'src/net.ts': 'export const net = 1;\n',
      'src/__tests__/net.test.ts': "jest.mock('../net');\nit('n', () => {});\n",
    };
    expect(select(files, ['src/net.ts']).suites).toEqual(['src/__tests__/net.test.ts']);
  });

  it('reaches a module through a namespace import of its barrel', () => {
    const files = {
      ...BARREL,
      'src/__tests__/all.test.ts': "import * as lib from '@/lib';\nit('x', () => lib);\n",
    };
    const { suites } = select(files, ['src/lib/alpha.ts']);
    expect(suites).toEqual(['src/__tests__/all.test.ts', 'src/__tests__/alpha.test.ts']);
  });
});
