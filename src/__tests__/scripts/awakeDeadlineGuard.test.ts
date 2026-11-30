/**
 * Scenario: a foreground wait whose deadline is `Date.now() + BUDGET_MS` expires over an iOS
 * suspension, because the wall clock keeps running while no timer fires.
 *
 * Expected behaviour: the guard fails such a deadline, passes the same line carrying a
 * `// wall-clock: <reason>` marker, fails a marker with no reason, and leaves the awake owners
 * and the tests alone.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SCRIPT = join(__dirname, '../../../scripts/lint-awake-deadlines.mjs');
const FILE = 'src/features/orchards/lib/waitForHarvest.ts';
const roots: string[] = [];

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function runGuard(files: Record<string, string>): { status: number | null; output: string } {
  const root = mkdtempSync(join(tmpdir(), 'awake-deadlines-'));
  roots.push(root);
  for (const [path, contents] of Object.entries({ 'src/index.ts': 'export {};\n', ...files })) {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), contents);
  }
  const run = spawnSync('node', [SCRIPT, '--root', root], { encoding: 'utf8' });
  return { status: run.status, output: `${run.stdout}${run.stderr}` };
}

describe('awake deadline guard', () => {
  it('fails a deadline read off the wall clock', () => {
    const run = runGuard({ [FILE]: 'const deadline = Date.now() + BUDGET_MS;\n' });
    expect(run.status).toBe(1);
    expect(run.output).toContain(`${FILE}:1`);
  });

  it('passes a deadline on the awake clock', () => {
    const run = runGuard({ [FILE]: 'const deadline = awake() + BUDGET_MS;\n' });
    expect(run.status).toBe(0);
  });

  it('passes a marked wall-clock bound and fails a marker with no reason', () => {
    const marked = 'const expiresAt = Date.now() + TTL_MS; // wall-clock: a cache age\n';
    expect(runGuard({ [FILE]: marked }).status).toBe(0);
    expect(runGuard({ [FILE]: marked.replace('a cache age', '') }).status).toBe(1);
  });

  it('leaves the tests alone', () => {
    const run = runGuard({
      'src/__tests__/lib/harvest.test.ts': 'const deadline = Date.now() + BUDGET_MS;\n',
    });
    expect(run.status).toBe(0);
  });
});
