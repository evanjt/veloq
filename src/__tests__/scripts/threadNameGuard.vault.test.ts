/**
 * Scenario: a thread name longer than the kernel's 15-byte `comm` limit passed to a spawn helper
 * panics in a debug build and is truncated in a release build, where it can collide with another
 * thread's name.
 *
 * Expected behaviour: the guard fails a literal name over 15 bytes, including one on the line
 * after the call, and passes names of 15 bytes or fewer and test code.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { runScript } from '../__shared__/scriptFixture';

const SCRIPT = join(__dirname, '../../../scripts/lint-bare-thread-spawn.mjs');
const FILE = 'modules/veloqrs/rust/veloqrs/src/net/sample_pass.rs';
const roots: string[] = [];

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function runGuard(files: Record<string, string>): { status: number | null; output: string } {
  const root = mkdtempSync(join(tmpdir(), 'thread-names-'));
  roots.push(root);
  for (const [path, contents] of Object.entries(files)) {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), contents);
  }
  return runScript(SCRIPT, ['--root', root]);
}

describe('thread name guard', () => {
  it('fails a name over fifteen bytes', () => {
    const run = runGuard({
      [FILE]:
        'fn go() {\n    crate::threads::spawn_background("veloq-sample-pass-x", move || {});\n}\n',
    });
    expect(run.status).toBe(1);
    expect(run.output).toContain(`${FILE}:2`);
  });

  it('fails a long name on the line after the call', () => {
    const run = runGuard({
      [FILE]:
        'fn go() {\n    crate::threads::try_spawn_named(\n        "veloq-sample-pass-x",\n        f,\n    );\n}\n',
    });
    expect(run.status).toBe(1);
    expect(run.output).toContain(`${FILE}:3`);
  });

  it('passes a name of exactly fifteen bytes', () => {
    const run = runGuard({
      [FILE]: 'fn go() {\n    crate::threads::spawn_named("veloq-fifteen-x", move || {});\n}\n',
    });
    expect(run.status).toBe(0);
  });

  it('leaves a name in test code alone', () => {
    const run = runGuard({
      [FILE]:
        '#[cfg(test)]\nmod tests {\n    fn t() {\n        spawn_named("veloq-a-very-long-test-name", f);\n    }\n}\n',
    });
    expect(run.status).toBe(0);
  });
});
