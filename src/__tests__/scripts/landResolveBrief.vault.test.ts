/**
 * Scenario: a landing's merge conflicts, so `scripts/land-resolve.sh` hands a brief to the
 * resolver model. The land gate type-checks and tests the merged batch afterwards, so a resolver
 * that also runs those checks pays for each conflict twice.
 * Expected behaviour: the brief names the conflicted file and sends the resolver no type-check,
 * build or test command.
 */

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import { gitFreeEnv, runGit } from '../__shared__/gitFixture';

const ROOT = resolve(__dirname, '../../..');
const roots: string[] = [];

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function write(root: string, path: string, text: string, mode = 0o644): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text, { mode });
}

/**
 * A repository holding the real resolver, a provisioning stub that succeeds, and a `claude` stub
 * that records the brief it was given (its second argument, after `-p`) and exits 0.
 */
function fixture(): { root: string; briefFile: string } {
  const root = mkdtempSync(join(tmpdir(), 'land-resolve-brief-'));
  roots.push(root);
  const briefFile = join(root, 'brief.txt');
  write(
    root,
    'scripts/land-resolve.sh',
    readFileSync(join(ROOT, 'scripts/land-resolve.sh'), 'utf8'),
    0o755
  );
  write(
    root,
    'scripts/bounded-step.sh',
    readFileSync(join(ROOT, 'scripts/bounded-step.sh'), 'utf8'),
    0o755
  );
  write(root, 'scripts/provision-job-tree.sh', '#!/bin/sh\nexit 0\n', 0o755);
  write(root, 'bin/claude', `#!/bin/sh\nprintf '%s' "$2" > ${briefFile}\nexit 0\n`, 0o755);
  write(root, 'src/feature.ts', 'export const feature = 1;\n');
  runGit(['init', '-q', '-b', 'main'], root);
  runGit(['add', '-A'], root);
  runGit(['commit', '-q', '-m', 'Base'], root);
  runGit(['checkout', '-q', '-b', 'job'], root);
  return { root, briefFile };
}

/** The landing variables, named as the resolver reads them. */
function landEnv(values: Record<string, string>): Record<string, string> {
  const script = readFileSync(join(ROOT, 'scripts/land-resolve.sh'), 'utf8');
  const prefix = /\$([A-Z]+_LAND_)FILES\b/.exec(script)?.[1];
  if (!prefix) throw new Error('land-resolve.sh reads no landing variables');
  return Object.fromEntries(Object.entries(values).map(([key, value]) => [prefix + key, value]));
}

function resolveWithStub(root: string): { status: number | null; output: string } {
  const run = spawnSync('sh', ['scripts/land-resolve.sh'], {
    cwd: root,
    env: {
      ...gitFreeEnv(),
      PATH: `${join(root, 'bin')}:${process.env.PATH ?? ''}`,
      VELOQ_PROVISION_TIMEOUT: '2',
      ...landEnv({ ITEM: 'B0', BRANCH: 'job', FILES: 'src/feature.ts', BASE: 'main' }),
    },
    encoding: 'utf8',
    timeout: 30_000,
  });
  return { status: run.status, output: `${run.stdout}${run.stderr}` };
}

describe('land resolver brief', () => {
  it('names the conflicted file and sends no type-check, build or test command', () => {
    const { root, briefFile } = fixture();
    const { status, output } = resolveWithStub(root);
    expect(output).not.toContain('timed out');
    expect(status).toBe(0);
    const brief = readFileSync(briefFile, 'utf8');
    expect(brief).toContain('src/feature.ts');
    expect(brief).not.toMatch(/\b(tsc|cargo|jest|npx|npm)\b/);
    expect(brief).not.toMatch(/\btest/i);
  });
});
