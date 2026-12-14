/**
 * Scenario: a Rust source file grows past the production-line ceiling, or a file
 * already over it grows further.
 *
 * Expected behaviour: the guard fails the new file and the grown file, ignores
 * test modules and `#[cfg(test)]` items, and fails a file that has shrunk until
 * its baseline is lowered.
 */

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const GUARD = join(__dirname, '../../../scripts/lint-rust-file-size.mjs');
const SRC = 'modules/veloqrs/rust/veloqrs/src';
const CEILING = '10';

const roots: string[] = [];
afterAll(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })));

const lines = (n: number): string => 'fn f() {}\n'.repeat(n);

const guard = (root: string, baselineFile: string, write = false) => {
  const args = [GUARD, '--root', root, '--baseline', baselineFile, '--ceiling', CEILING];
  return spawnSync('node', write ? [...args, '--write'] : args, { encoding: 'utf8' });
};

const run = (files: Record<string, string>, baseline: Record<string, number>, write = false) => {
  const root = mkdtempSync(join(tmpdir(), 'rust-size-'));
  roots.push(root);
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, SRC, rel)), { recursive: true });
    writeFileSync(join(root, SRC, rel), body);
  }
  const baselineFile = join(root, 'baseline.json');
  writeFileSync(baselineFile, JSON.stringify(baseline));
  return { result: guard(root, baselineFile, write), root, baselineFile };
};

describe('Rust file size guard', () => {
  it('fails a file past the ceiling that the baseline never listed', () => {
    const { result } = run({ 'a.rs': lines(11) }, {});
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('a.rs');
  });

  it('passes a file at the ceiling', () => {
    expect(run({ 'a.rs': lines(10) }, {}).result.status).toBe(0);
  });

  it('fails a baselined file that has grown', () => {
    const { result } = run({ 'a.rs': lines(21) }, { [`${SRC}/a.rs`]: 20 });
    expect(result.status).toBe(1);
  });

  it('fails a baselined file that has shrunk, so the baseline is lowered', () => {
    const { result } = run({ 'a.rs': lines(15) }, { [`${SRC}/a.rs`]: 20 });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('--write');
  });

  it('leaves out test modules and #[cfg(test)] items', () => {
    const cfgTest = '#[cfg(test)]\nmod t {\n' + lines(30) + '}\n' + lines(5);
    const { result } = run(
      { 'a.rs': cfgTest, 'tests/b.rs': lines(30), 'c/tests.rs': lines(30) },
      {}
    );
    expect(result.status).toBe(0);
  });

  it('writes only files over the ceiling into the baseline', () => {
    const { result, root, baselineFile } = run({ 'a.rs': lines(12), 'b.rs': lines(3) }, {}, true);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('12 across 1 files');
    // A listed file that is not over the ceiling, or a count that differs, fails the next run.
    expect(guard(root, baselineFile).status).toBe(0);
  });
});
