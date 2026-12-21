/**
 * Scenario: the detector ordering guard stats its roots without checking they
 * exist, so in a worktree where the tracematch submodule is not populated it
 * throws an uncaught ENOENT. `npm run audit` chains its checks with `&&`, so
 * the seven after this one never ran.
 *
 * Expected behaviour: an absent submodule is reported and passes, an absent
 * one is not confused with a clean check, and a populated one that returns a
 * hash container still fails.
 */

import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runScript } from '../__shared__/scriptFixture';

const REPO = join(__dirname, '../../..');
const SCRIPT = join(REPO, 'scripts/lint-detector-ordering.mjs');
const SECTIONS = 'modules/veloqrs/rust/tracematch/src/sections';

function runGuard(cwd: string): { status: number; output: string } {
  return runScript(SCRIPT, [], { cwd });
}

const roots: string[] = [];

function fixture(files: Record<string, string> = {}): string {
  const root = mkdtempSync(join(tmpdir(), 'detector-ordering-'));
  roots.push(root);
  for (const [path, contents] of Object.entries(files)) {
    const full = join(root, path);
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, contents);
  }
  return root;
}

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

it('passes when the submodule is not checked out, so the checks after it still run', () => {
  const { status } = runGuard(fixture());

  expect(status).toBe(0);
});

it('still fails a populated submodule that returns a hash container', () => {
  const root = fixture({
    [`${SECTIONS}/identity.rs`]: 'pub fn carriers(&self) -> HashMap<String, usize> { todo!() }\n',
  });

  const { status, output } = runGuard(root);

  expect(status).toBe(1);
  expect(output).toContain(`${SECTIONS}/identity.rs:1`);
});
