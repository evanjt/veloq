import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { gitFreeEnv, runGit } from '../__shared__/gitFixture';

const ROOT = resolve(__dirname, '../../..');

const roots: string[] = [];

function write(root: string, path: string, text: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
}

function fixture(): string {
  const root = mkdtempSync(join(tmpdir(), 'land-gate-lanes-'));
  roots.push(root);
  mkdirSync(join(root, 'scripts/lib'), { recursive: true });
  for (const script of [
    'land-gate.sh',
    'bounded-step.sh',
    'gate-tracematch.sh',
    'gate-lane-env.sh',
    'gate-oom.sh',
    'gate-lane-time.sh',
    'typecheck.sh',
    'generate-typed-routes.cjs',
    'ci-required.mjs',
    'ci-areas.mjs',
    'judge-against-main.mjs',
    'lib/judge-against-main.js',
    'lib/generated-files.txt',
  ]) {
    cpSync(join(ROOT, 'scripts', script), join(root, 'scripts', script));
  }
  write(root, 'README.txt', 'one\n');
  runGit(['init', '-q', '-b', 'main'], root);
  runGit(['add', '-A'], root);
  runGit(['commit', '-q', '-m', 'Base'], root);
  runGit(['checkout', '-q', '-b', 'job'], root);
  return root;
}

function run(root: string, args: string[], env: Record<string, string> = {}) {
  return spawnSync('sh', ['scripts/land-gate.sh', ...args], {
    cwd: root,
    env: { ...gitFreeEnv(), ...env },
    encoding: 'utf8',
    timeout: 60_000,
  });
}

function lanes(root: string, args: string[], env: Record<string, string> = {}): string[] {
  const result = run(root, ['--list-lanes', ...args], env);
  expect(result.stderr).toBe('');
  expect(result.status).toBe(0);
  return result.stdout.split('\n').filter(Boolean);
}

describe('landGateLanes', () => {
  /**
   * Scenario: the land gate planned guards, Jest, lib tests and a job mode that the lander's landing
   * gate never runs, so tickets against them changed nothing that ran.
   * Expected behaviour: the gate plans `types`, `guards`, and `rust-check` when a path under the engine, the
   * lockfile or `.cargo` changes. `--canary` plans the whole-suite lanes. A failing lane is printed
   * as `--- gate: <lane> failed`.
   */

  afterAll(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  });

  describe('the landing gate plans the type check, and cargo check on a Rust path', () => {
    it('plans types, guards and one Jest lane for a TypeScript path', () => {
      const planned = lanes(fixture(), [], { VELOQ_LAND_PATHS: 'src/a.ts' });
      expect(planned).toEqual(
        expect.arrayContaining(['types', 'guards', 'jest-Pacific/Kiritimati'])
      );
      expect(planned).not.toContain('rust-check');
    });

    it.each(['modules/veloqrs/rust/veloqrs/src/lib.rs', 'Cargo.lock', '.cargo/config.toml'])(
      'adds rust-check for %s',
      (path) => {
        expect(lanes(fixture(), [], { VELOQ_LAND_PATHS: `src/a.ts ${path}` })).toContain(
          'rust-check'
        );
      }
    );

    it('reads the paths one per line, as the lander gives them', () => {
      const paths = 'src/a.ts\nmodules/veloqrs/rust/veloqrs/src/lib.rs\n';
      expect(lanes(fixture(), [], { VELOQ_LAND_PATHS: paths })).toEqual(
        expect.arrayContaining(['types', 'rust-check'])
      );
    });

    it('plans from the diff against the landing base when no paths are given', () => {
      const root = fixture();
      const base = runGit(['rev-parse', 'HEAD'], root).trim();
      write(root, 'modules/veloqrs/rust/veloqrs/src/lib.rs', 'pub fn one() {}\n');
      runGit(['add', '-A'], root);
      runGit(['commit', '-q', '-m', 'Change the engine'], root);

      const planned = lanes(root, [], { VELOQ_LAND_BASE: base });
      expect(planned).toContain('rust-check');
      expect(planned.some((lane) => lane.startsWith('jest-'))).toBe(false);
    });

    it('plans no Jest or lib-test lane for a path no app suite reads, and has no guard listing', () => {
      const root = fixture();
      const planned = lanes(root, [], { VELOQ_LAND_PATHS: 'scripts/b.mjs README.txt' });
      expect(planned.some((lane) => lane.startsWith('jest-') || lane === 'rust-check')).toBe(false);
      expect(run(root, ['--list-guards']).status).not.toBe(0);
    });
  });

  describe('the canary plans the whole-suite lanes, one Jest lane per CI zone', () => {
    it('lists every lane whatever the paths are, with no lane in the host zone', () => {
      const planned = lanes(fixture(), ['--canary']);
      expect(planned).toEqual(
        expect.arrayContaining([
          'jest-Pacific/Kiritimati',
          'jest-America/Los_Angeles',
          'rust-tests',
        ])
      );
    });

    it('takes its zones from the list in scripts/ci-required.mjs', () => {
      const root = fixture();
      const path = join(root, 'scripts/ci-required.mjs');
      writeFileSync(
        path,
        readFileSync(path, 'utf8').replace(
          "export const ZONES = ['Pacific/Kiritimati', 'America/Los_Angeles'];",
          "export const ZONES = ['Asia/Kolkata'];"
        )
      );

      const jest = lanes(root, ['--canary']).filter((lane) => lane.startsWith('jest-'));
      expect(jest).toEqual(['jest-Asia/Kolkata']);
    });

    it('runs the tooling project in the first zone only, each zone once', () => {
      const root = fixture();
      write(root, 'scripts/provision-job-tree.sh', '#!/bin/sh\nexit 0\n');
      write(root, 'scripts/land-jest.sh', '#!/bin/sh\necho "$TZ $*" >>"$JEST_CALLS"\n');
      write(root, 'node_modules/.bin/tsc', '#!/bin/sh\nexit 0\n');
      for (const path of [
        'scripts/provision-job-tree.sh',
        'scripts/land-jest.sh',
        'node_modules/.bin/tsc',
      ]) {
        chmodSync(join(root, path), 0o755);
      }
      const calls = join(root, 'jest-calls.txt');

      run(root, ['--canary'], { JEST_CALLS: calls });

      const recorded = readFileSync(calls, 'utf8').split('\n').filter(Boolean).sort();
      expect(recorded).toEqual([
        'America/Los_Angeles --no-tooling --local-time',
        'Pacific/Kiritimati --tooling --all',
      ]);
    });
  });

  describe('the link files are regenerated only when a generator input changed', () => {
    const steps = (paths: string): string[] => {
      const result = run(fixture(), ['--list-steps'], { VELOQ_LAND_PATHS: paths });
      expect(result.status).toBe(0);
      return result.stdout.split('\n').filter(Boolean);
    };

    it('plans no regeneration for a TypeScript file under the engine module', () => {
      expect(steps('modules/veloqrs/src/index.ts')).not.toContain('regenerate-link-files');
    });

    it.each([
      'modules/veloqrs/rust/veloqrs/src/lib.rs',
      'modules/veloqrs/rust/veloqrs/Cargo.toml',
      'Cargo.lock',
      'web/connect/methods.json',
      'scripts/regenerate-link-files.mjs',
      'scripts/generate-link-schema.mjs',
    ])('plans the regeneration for %s', (path) => {
      expect(steps(`src/a.ts ${path}`)).toContain('regenerate-link-files');
    });
  });

  describe('the Jest lanes are bounded by the suite they run', () => {
    const bounds = (args: string[], env: Record<string, string> = {}): string[] => {
      const result = run(fixture(), ['--list-bounds', ...args], env);
      expect(result.status).toBe(0);
      return result.stdout.split('\n').filter((entry) => entry.startsWith('jest-'));
    };

    it('gives the canary, which runs every core suite, an hour', () => {
      expect(bounds(['--canary'])).toEqual([
        'jest-Pacific/Kiritimati 3600',
        'jest-America/Los_Angeles 3600',
      ]);
    });

    it('lets a Jest bound override the default, and the step bound override both', () => {
      expect(bounds(['--canary'], { VELOQ_JEST_TIMEOUT: '7200' })[0]).toBe(
        'jest-Pacific/Kiritimati 7200'
      );
      expect(bounds(['--canary'], { VELOQ_STEP_TIMEOUT: '5', VELOQ_JEST_TIMEOUT: '7200' })[0]).toBe(
        'jest-Pacific/Kiritimati 5'
      );
    });
  });

  describe('a failing lane is named', () => {
    it('prints the lane and the tail of its log, and exits non-zero', () => {
      const root = fixture();
      write(root, 'scripts/provision-job-tree.sh', '#!/bin/sh\nexit 0\n');
      write(root, 'scripts/format-landing.sh', '#!/bin/sh\nexit 0\n');
      write(root, 'scripts/generate-typed-routes.cjs', '');
      write(root, 'scripts/land-jest.sh', '#!/bin/sh\nsleep 5\n');
      write(root, 'scripts/run-guards.mjs', 'process.exit(0);\n');
      write(root, 'node_modules/.bin/tsc', '#!/bin/sh\necho "src/a.ts: error TS2322"\nexit 2\n');
      for (const path of [
        'scripts/land-jest.sh',
        'scripts/provision-job-tree.sh',
        'scripts/format-landing.sh',
        'node_modules/.bin/tsc',
      ]) {
        chmodSync(join(root, path), 0o755);
      }

      const result = run(root, [], { VELOQ_LAND_PATHS: 'src/a.ts' });

      expect(result.status).toBe(1);
      expect(result.stdout).toContain('--- gate: types failed');
      expect(result.stdout).toContain('error TS2322');
    });
  });
});
