/**
 * Scenario: builds landed through the gate while core Jest suites failed on the merged tree,
 * because the gate ran no suite and nothing was pushed for CI to run them.
 * Expected behaviour: the gate plans a `jest` lane whenever the landing changes a JavaScript or
 * TypeScript file, and `scripts/land-jest.sh` runs the core suites those files reach and exits
 * non-zero when one fails. A landing that changes no such file plans no jest lane.
 */

import { spawnSync } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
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
  for (const script of ['land-gate.sh', 'land-jest.sh', 'bounded-step.sh']) {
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

describe('the landing gate runs the core suites a landing reaches', () => {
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

describe('the gate plans the jest lane from the paths a landing touches', () => {
  function lanes(root: string, base: string): string[] {
    const run = spawnSync('sh', ['scripts/land-gate.sh', '--list-lanes', base], {
      cwd: root,
      env: gitFreeEnv(),
      encoding: 'utf8',
      timeout: 60_000,
    });
    expect(run.status).toBe(0);
    return run.stdout.split('\n').filter(Boolean);
  }

  it('plans it for a changed TypeScript or JavaScript file', () => {
    const { root, base } = fixture();
    write(root, 'src/total.js', 'exports.total = (a, b) => b + a;\n');
    commit(root, 'Reorder total');

    expect(lanes(root, base)).toContain('jest');
  });

  it('plans none for a change to prose alone', () => {
    const { root, base } = fixture();
    write(root, 'notes.txt', 'text\n');
    commit(root, 'Add notes');

    expect(lanes(root, base)).not.toContain('jest');
  });
});
