/**
 * Scenario: core Jest suites failed on a merged tree that nothing had run them against.
 * Expected behaviour: `scripts/land-jest.sh` runs the core suites the changed files reach and
 * exits non-zero when one fails.
 */

import { execFileSync, spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import { gitFreeEnv, runGit } from '../__shared__/gitFixture';

const ROOT = resolve(__dirname, '../../..');
const roots: string[] = [];

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function write(root: string, path: string, text: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
}

function commit(root: string, message: string): void {
  runGit(['add', '-A'], root);
  runGit(['commit', '-q', '-m', message], root);
}

/** A tree whose one core suite imports `src/total.js`, with node_modules linked as a job tree has it. */
function fixture(): { root: string; base: string } {
  const root = mkdtempSync(join(tmpdir(), 'land-gate-jest-'));
  roots.push(root);
  mkdirSync(join(root, 'scripts'));
  mkdirSync(join(root, 'scripts/lib/importGraph'), { recursive: true });
  for (const script of [
    'land-jest.sh',
    'related-suites.mjs',
    'lib/indexedSources.mjs',
    'lib/importGraph/relatedSuites.mjs',
    'lib/importGraph/resolve.mjs',
  ]) {
    cpSync(join(ROOT, 'scripts', script), join(root, 'scripts', script));
  }
  symlinkSync(realpathSync(join(ROOT, 'node_modules')), join(root, 'node_modules'));
  write(
    root,
    'jest.config.js',
    "module.exports = { testMatch: ['**/__tests__/**/*.test.js'], testPathIgnorePatterns: ['/node_modules/'] };\n"
  );
  write(root, 'src/total.js', 'exports.total = (a, b) => a + b;\n');
  write(root, 'src/unrelated.js', 'exports.unrelated = 1;\n');
  write(root, 'src/i18n/locales/fr.json', '{ "key": "translated" }\n');
  write(
    root,
    'src/__tests__/i18n/bundle.test.js',
    "const fr = require('../../i18n/locales/fr.json');\nit('has the key', () => expect(fr.key).toBe('translated'));\n"
  );
  write(
    root,
    'src/__tests__/total.test.js',
    "const { total } = require('../total');\nit('adds', () => expect(total(1, 2)).toBe(3));\n"
  );
  write(
    root,
    'src/__tests__/unrelated.test.js',
    "const { unrelated } = require('../unrelated');\nit('is one', () => expect(unrelated).toBe(2));\n"
  );
  write(root, '.gitignore', 'node_modules\n');
  runGit(['init', '-q', '-b', 'main'], root);
  commit(root, 'Base');
  const base = runGit(['rev-parse', 'HEAD'], root).trim();
  return { root, base };
}

function laneEnv(clean: NodeJS.ProcessEnv, base: string): NodeJS.ProcessEnv {
  for (const key of Object.keys(clean)) if (key.endsWith('_LAND_BASE')) delete clean[key];
  return {
    ...clean,
    VELOQ_MERGE_BASE: base,
    VELOQ_JEST_CONFIG: 'jest.config.js',
    VELOQ_JEST_PROJECTS: '',
  };
}

function runLane(root: string, base: string, args: string[] = []) {
  return spawnSync('sh', ['scripts/land-jest.sh', ...args], {
    cwd: root,
    env: laneEnv(gitFreeEnv(), base),
    encoding: 'utf8',
    timeout: 120_000,
  });
}

/** Runs the lane with an `npx` stub that records its arguments and then runs `body`. */
function runWithNpxStub(root: string, base: string, args: string[], body: string) {
  mkdirSync(join(root, 'stub'), { recursive: true });
  write(root, 'stub/npx', `#!/bin/sh\n${body}\n`);
  spawnSync('chmod', ['+x', join(root, 'stub/npx')]);
  const out = join(root, 'stub/out.txt');
  const env = gitFreeEnv();
  for (const key of Object.keys(env)) if (key.endsWith('_LAND_BASE')) delete env[key];
  delete env.VELOQ_JEST_PROJECTS;
  const run = spawnSync('sh', ['scripts/land-jest.sh', ...args], {
    cwd: root,
    env: {
      ...gitFreeEnv(env),
      PATH: `${join(root, 'stub')}:${env.PATH ?? ''}`,
      STUB_OUT: out,
      VELOQ_MERGE_BASE: base,
    },
    encoding: 'utf8',
  });
  return { run, recorded: existsSync(out) ? readFileSync(out, 'utf8') : '' };
}

/** The lane's project selection and suites, read from the `npx` stub without running Jest. */
function selected(root: string, base: string, args: string[]): string {
  const { run, recorded } = runWithNpxStub(root, base, args, 'echo "$@" > "$STUB_OUT"');
  expect(run.status).toBe(0);
  return recorded;
}

describe('the Jest lane runs the core suites a change reaches', () => {
  it('fails when a changed source file breaks a suite that imports it', () => {
    const { root, base } = fixture();
    write(root, 'src/total.js', 'exports.total = (a, b) => a - b;\n');
    commit(root, 'Break total');

    const run = runLane(root, base);

    expect(run.status).not.toBe(0);
    expect(run.stdout + run.stderr).toMatch(/total\.test\.js/);
  });

  it('passes when the suites the change reaches pass, whatever an unreached suite does', () => {
    const { root, base } = fixture();
    write(root, 'src/total.js', 'exports.total = (a, b) => b + a;\n');
    commit(root, 'Reorder total');

    expect(runLane(root, base).status).toBe(0);
  });

  it('runs nothing when the landing deleted its only changed source file', () => {
    const { root, base } = fixture();
    rmSync(join(root, 'src/__tests__/unrelated.test.js'));
    rmSync(join(root, 'src/unrelated.js'));
    commit(root, 'Remove unrelated');

    expect(runLane(root, base).status).toBe(0);
  });
});

describe('the tooling project runs only when the landing touches a path it tests', () => {
  it('selects app and dom for a source change', () => {
    const { root, base } = fixture();
    write(root, 'src/total.js', 'exports.total = (a, b) => b + a;\n');
    commit(root, 'Add a');

    expect(selected(root, base, [])).toMatch(/--selectProjects app dom --/);
  });

  it('adds tooling for a change under scripts', () => {
    const { root, base } = fixture();
    write(root, 'scripts/b.mjs', 'export const b = 1;\n');
    write(root, 'src/total.js', 'exports.total = (a, b) => b + a;\n');
    commit(root, 'Add b');

    expect(selected(root, base, [])).toMatch(/--selectProjects app dom tooling --/);
  });

  it('adds tooling when package.json changes', () => {
    const { root, base } = fixture();
    write(root, 'package.json', '{}\n');
    commit(root, 'Add manifest');

    expect(selected(root, base, ['--all'])).toMatch(/--selectProjects app dom tooling --/);
  });

  it('leaves tooling out of --all when no tooling path changed', () => {
    const { root, base } = fixture();
    write(root, 'src/total.js', 'exports.total = (a, b) => b + a;\n');
    commit(root, 'Add a');

    expect(selected(root, base, ['--all'])).toMatch(/--selectProjects app dom --/);
  });

  it('selects tooling under --tooling even when no tooling path changed', () => {
    const { root, base } = fixture();
    write(root, 'src/total.js', 'exports.total = (a, b) => b + a;\n');
    commit(root, 'Add a');

    expect(selected(root, base, ['--tooling', '--all'])).toMatch(
      /--selectProjects app dom tooling --/
    );
  });

  it('never selects tooling under --no-tooling, even when scripts changed', () => {
    const { root, base } = fixture();
    write(root, 'scripts/b.mjs', 'export const b = 1;\n');
    write(root, 'src/total.js', 'exports.total = (a, b) => b + a;\n');
    commit(root, 'Add b');

    expect(selected(root, base, ['--no-tooling', '--all'])).toMatch(/--selectProjects app dom --/);
  });
});

describe('the locale suites run for a change to a locale bundle', () => {
  it('selects the locale suites and nothing else for a landing whose only path is a locale bundle', () => {
    const { root, base } = fixture();
    write(root, 'src/i18n/locales/fr.json', '{ "key": "traduit" }\n');
    commit(root, 'Translate key');

    const recorded = selected(root, base, ['--locale']);

    expect(recorded).toMatch(/src\/__tests__\/i18n\/bundle\.test\.js/);
    expect(recorded).not.toMatch(/total\.test\.js|unrelated\.test\.js/);
  });

  it('exits 1 when the locale suites fail under a stand-in', () => {
    const { root, base } = fixture();
    write(root, 'src/i18n/locales/fr.json', '{}\n');
    commit(root, 'Drop key');

    const { run } = runWithNpxStub(root, base, ['--locale'], 'exit 1');

    expect(run.status).toBe(1);
  });

  it('fails a locale-only landing whose bundle lacks a key a suite reads', () => {
    const { root, base } = fixture();
    write(root, 'src/i18n/locales/fr.json', '{}\n');
    commit(root, 'Drop key');

    const run = runLane(root, base, ['--locale']);

    expect(run.status).not.toBe(0);
    expect(run.stdout + run.stderr).toMatch(/bundle\.test\.js/);
  });
});

describe('a later canary zone runs only the suites that reach local time', () => {
  it('passes the selected suites and leaves the others out', () => {
    const { root, base } = fixture();
    for (const lib of ['local-time-suites.mjs', 'indexedSources.mjs', 'importGraph/resolve.mjs']) {
      mkdirSync(dirname(join(root, 'scripts/lib', lib)), { recursive: true });
      cpSync(join(ROOT, 'scripts/lib', lib), join(root, 'scripts/lib', lib));
    }
    write(root, 'src/lib/clock.ts', 'export const hour = (d: Date) => d.getHours();\n');
    write(
      root,
      'src/__tests__/clock.test.ts',
      "import { hour } from '@/lib/clock';\nit('reads', () => hour(new Date(0)));\n"
    );
    commit(root, 'Add clock');

    const recorded = selected(root, base, ['--no-tooling', '--local-time']);

    expect(recorded).toMatch(/src\/__tests__\/clock\.test\.ts/);
    expect(recorded).not.toMatch(/total\.test\.js|unrelated\.test\.js/);
  });
});

const SELECTOR = join(ROOT, 'scripts/lib/local-time-suites.mjs');

function selectionFixture(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'local-time-suites-'));
  for (const [path, contents] of Object.entries(files)) {
    const full = join(root, path);
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, contents);
  }
  return root;
}

function suitesFor(files: Record<string, string>): string[] {
  const output = execFileSync('node', [SELECTOR, selectionFixture(files)], {
    encoding: 'utf8',
    env: gitFreeEnv(),
  });
  return output.split('\n').filter(Boolean);
}

describe('local-time suite selection', () => {
  it('selects a suite that reaches a local getter through an intermediate module, and only that one', () => {
    const suites = suitesFor({
      'src/lib/weekday.ts': 'export const weekday = (d: Date) => d.getDay();\n',
      'src/lib/label.ts':
        "import { weekday } from './weekday';\nexport const label = (d: Date) => `d${weekday(d)}`;\n",
      'src/lib/pure.ts': 'export const double = (n: number) => n * 2;\n',
      'src/__tests__/reaches.test.ts':
        "import { label } from '@/lib/label';\ntest('x', () => label(new Date()));\n",
      'src/__tests__/pure.test.ts':
        "import { double } from '@/lib/pure';\ntest('x', () => double(2));\n",
    });
    expect(suites).toEqual(['src/__tests__/reaches.test.ts']);
  });

  it('selects a suite that calls a locale formatter itself', () => {
    const suites = suitesFor({
      'src/__tests__/own.test.ts': "test('x', () => new Date(0).toLocaleDateString('en-AU'));\n",
      'src/__tests__/none.test.ts': "test('x', () => new Date(0).getUTCDay());\n",
    });
    expect(suites).toEqual(['src/__tests__/own.test.ts']);
  });

  it('follows a jest.mock path and a require, and leaves vault suites out', () => {
    const suites = suitesFor({
      'src/lib/clock.ts': 'export const hour = (d: Date) => d.getHours();\n',
      'src/__tests__/mocked.test.ts': "jest.mock('@/lib/clock');\ntest('x', () => {});\n",
      'src/__tests__/required.test.ts': "const c = require('../lib/clock');\ntest('x', () => c);\n",
      'src/__tests__/edge.vault.test.ts':
        "import { hour } from '@/lib/clock';\ntest('x', () => hour);\n",
    });
    expect(suites).toEqual(['src/__tests__/mocked.test.ts', 'src/__tests__/required.test.ts']);
  });

  it('survives an import cycle and selects nothing when no source reads local time', () => {
    const suites = suitesFor({
      'src/lib/a.ts': "import { b } from './b';\nexport const a = () => b;\n",
      'src/lib/b.ts': "import { a } from './a';\nexport const b = () => a;\n",
      'src/__tests__/cycle.test.ts': "import { a } from '@/lib/a';\ntest('x', () => a);\n",
    });
    expect(suites).toEqual([]);
  });

  it('treats Intl.DateTimeFormat as local only when it names no timeZone', () => {
    const suites = suitesFor({
      'src/lib/zoned.ts': "export const f = new Intl.DateTimeFormat('en', { timeZone: 'UTC' });\n",
      'src/lib/floating.ts':
        "export const f = new Intl.DateTimeFormat('en', { month: 'short' });\n",
      'src/__tests__/zoned.test.ts': "import { f } from '@/lib/zoned';\ntest('x', () => f);\n",
      'src/__tests__/floating.test.ts':
        "import { f } from '@/lib/floating';\ntest('x', () => f);\n",
    });
    expect(suites).toEqual(['src/__tests__/floating.test.ts']);
  });
});

describe('the canary reruns a failed Jest file once, alone', () => {
  /** A suite that fails on its first run and passes on every run after, counted in a file outside the tree. */
  function failsOnce(root: string, name: string): string {
    const counter = join(root, '..', `${name}.count`);
    rmSync(counter, { force: true });
    write(
      root,
      `src/__tests__/${name}.test.js`,
      `const fs = require('fs');\nit('settles', () => {\n  const seen = fs.existsSync(${JSON.stringify(counter)});\n  fs.writeFileSync(${JSON.stringify(counter)}, 'x');\n  expect(seen).toBe(true);\n});\n`
    );
    return counter;
  }

  function runCanary(root: string, base: string, rerun: boolean, record: string) {
    return spawnSync('sh', ['scripts/land-jest.sh', '--all'], {
      cwd: root,
      env: {
        ...laneEnv(gitFreeEnv(), base),
        ...(rerun ? { VELOQ_RERUN_FLAKY: '1' } : {}),
        VELOQ_FLAKE_RECORD: record,
      },
      encoding: 'utf8',
      timeout: 120_000,
    });
  }

  function withRerun(): { root: string; base: string; record: string } {
    const { root, base } = fixture();
    // The shared fixture's unrelated suite fails by design, which would hide what is under test.
    rmSync(join(root, 'src/__tests__/unrelated.test.js'));
    for (const script of ['rerun-flaky-jest.mjs', 'lib/flakyRerun.mjs']) {
      cpSync(join(ROOT, 'scripts', script), join(root, 'scripts', script));
    }
    return { root, base, record: join(root, '..', `${root.split('/').pop()}.flakes`) };
  }

  it('passes a file that fails once and passes alone, and records it', () => {
    const { root, base, record } = withRerun();
    failsOnce(root, 'timing');
    const run = runCanary(root, base, true, record);
    expect(run.stdout + run.stderr).toMatch(/flaky:/);
    expect(run.status).toBe(0);
    expect(readFileSync(record, 'utf8')).toContain('src/__tests__/timing.test.js');
  });

  it('keeps a failure in the gate, which sets no rerun', () => {
    const { root, base, record } = withRerun();
    failsOnce(root, 'timing');
    expect(runCanary(root, base, false, record).status).not.toBe(0);
    expect(existsSync(record)).toBe(false);
  });

  it.each(['restoreBackup', 'syncGovernor', 'signOutRemoval', 'recordingKept', 'migrationUpgrade'])(
    'never reruns the %s suite',
    (name) => {
      const { root, base, record } = withRerun();
      failsOnce(root, name);
      const run = runCanary(root, base, true, record);
      expect(run.status).not.toBe(0);
      expect(existsSync(record)).toBe(false);
    }
  );

  it('fails when the file fails again alone', () => {
    const { root, base, record } = withRerun();
    write(root, 'src/__tests__/broken.test.js', "it('fails', () => expect(1).toBe(2));\n");
    expect(runCanary(root, base, true, record).status).not.toBe(0);
  });
});
