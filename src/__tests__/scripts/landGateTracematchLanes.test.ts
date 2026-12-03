/**
 * Scenario: a landing moved the tracematch pointer and passed the gate with the public-corpus
 * golden and the synthetic suite never run, so a detector change landed with the committed golden red.
 * Expected behaviour: `scripts/land-gate.sh --list-lanes BASE` names the tracematch test lane and the
 * commands CI runs for it when the landing touches the tracematch tree, and omits it otherwise.
 */

import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import { gitFreeEnv, runGit } from '../__shared__/gitFixture';

const ROOT = resolve(__dirname, '../../..');
const roots: string[] = [];

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

const DETECTOR_FILE = 'modules/veloqrs/rust/tracematch/src/lib.rs';

function write(root: string, path: string, text: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
}

function fixture(): { root: string; base: string } {
  const root = mkdtempSync(join(tmpdir(), 'land-gate-tracematch-'));
  roots.push(root);
  mkdirSync(join(root, 'scripts'));
  cpSync(join(ROOT, 'scripts/land-gate.sh'), join(root, 'scripts/land-gate.sh'));
  cpSync(join(ROOT, 'scripts/bounded-step.sh'), join(root, 'scripts/bounded-step.sh'));
  write(root, DETECTOR_FILE, 'pub const FLOOR: u32 = 1;\n');
  write(root, 'src/feature.ts', 'export const feature = 1;\n');
  runGit(['init', '-q', '-b', 'main'], root);
  runGit(['add', '-A'], root);
  runGit(['commit', '-q', '-m', 'Base'], root);
  const base = runGit(['rev-parse', 'HEAD'], root).trim();
  runGit(['checkout', '-q', '-b', 'landing'], root);
  return { root, base };
}

function plannedLanes(root: string, base: string): string[] {
  const run = spawnSync('sh', ['scripts/land-gate.sh', '--list-lanes', base], {
    cwd: root,
    env: gitFreeEnv(),
    encoding: 'utf8',
    timeout: 60_000,
  });
  expect(run.status).toBe(0);
  return run.stdout.split('\n').filter(Boolean);
}

describe('the landing gate runs tracematch tests when the detector changes', () => {
  it('plans the synthetic suite and the public-corpus golden when the tracematch tree changes', () => {
    const { root, base } = fixture();
    write(root, DETECTOR_FILE, 'pub const FLOOR: u32 = 2;\n');

    const lanes = plannedLanes(root, base);

    expect(lanes).toContain('tracematch-tests');
    expect(lanes).toContain('tracematch-tests: cargo test --features synthetic');
    expect(lanes).toContain(
      'tracematch-tests: cargo test --release --features public-corpus --test geolife_bitwise'
    );
  });

  it('plans no tracematch test lane when only the app changes', () => {
    const { root, base } = fixture();
    write(root, 'src/feature.ts', 'export const feature = 2;\n');

    const lanes = plannedLanes(root, base);

    expect(lanes.filter((lane) => lane.startsWith('tracematch-tests'))).toEqual([]);
  });
});
