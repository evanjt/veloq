/**
 * Scenario: core Jest suites failed on a merged tree that nothing had run them against.
 * Expected behaviour: `scripts/land-jest.sh` runs the core suites the changed files reach and
 * exits non-zero when one fails.
 */

import { spawnSync } from 'node:child_process';
import {
  cpSync,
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
  for (const script of ['land-jest.sh']) {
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

function runLane(root: string, base: string) {
  return spawnSync('sh', ['scripts/land-jest.sh'], {
    cwd: root,
    env: laneEnv(gitFreeEnv(), base),
    encoding: 'utf8',
    timeout: 120_000,
  });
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
  /** `npx` stub that records its arguments, so the lane's project selection is read without running Jest. */
  function selected(root: string, base: string, args: string[]): string {
    mkdirSync(join(root, 'stub'), { recursive: true });
    write(root, 'stub/npx', '#!/bin/sh\necho "$@" > "$STUB_OUT"\n');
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
    expect(run.status).toBe(0);
    return readFileSync(out, 'utf8');
  }

  it('selects app and dom for a source change', () => {
    const { root, base } = fixture();
    write(root, 'src/a.ts', 'export const a = 1;\n');
    commit(root, 'Add a');

    expect(selected(root, base, [])).toMatch(/--selectProjects app dom --/);
  });

  it('adds tooling for a change under scripts', () => {
    const { root, base } = fixture();
    write(root, 'scripts/b.mjs', 'export const b = 1;\n');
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
    write(root, 'src/a.ts', 'export const a = 1;\n');
    commit(root, 'Add a');

    expect(selected(root, base, ['--all'])).toMatch(/--selectProjects app dom --/);
  });

  it('selects tooling under --tooling even when no tooling path changed', () => {
    const { root, base } = fixture();
    write(root, 'src/a.ts', 'export const a = 1;\n');
    commit(root, 'Add a');

    expect(selected(root, base, ['--tooling', '--all'])).toMatch(
      /--selectProjects app dom tooling --/
    );
  });

  it('never selects tooling under --no-tooling, even when scripts changed', () => {
    const { root, base } = fixture();
    write(root, 'scripts/b.mjs', 'export const b = 1;\n');
    commit(root, 'Add b');

    expect(selected(root, base, ['--no-tooling', '--all'])).toMatch(/--selectProjects app dom --/);
  });
});
