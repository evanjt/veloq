/**
 * Scenario: a script an operator waits for a lock to run spawns a command that cannot start.
 * Expected behaviour: the guard passes a script whose every spawn checks `.error` and names the
 * command, and refuses one with an unchecked spawn or one that never prints the error message.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ROOT = resolve(__dirname, '../../..');
const GUARD = join(ROOT, 'scripts/check-spawn-errors.mjs');

const CHECKED = `
const r = spawnSync('npx', ['x']);
if (r.error) {
  console.error(\`could not run \${'npx'}: \${r.error.message}\`);
}
`;
const UNCHECKED = `
const a = spawnSync('npx', ['x']);
const b = spawnSync('npx', ['y']);
if (a.error) {
  console.error(\`could not run \${'npx'}: \${a.error.message}\`);
}
`;

function guard(bundle: string) {
  const root = mkdtempSync(join(tmpdir(), 'spawn-errors-'));
  try {
    mkdirSync(join(root, 'scripts'));
    writeFileSync(join(root, 'scripts/bundle-android.mjs'), bundle);
    writeFileSync(join(root, 'scripts/cold-start-scaling-harness.mjs'), CHECKED);
    return spawnSync('node', [GUARD, '--root', root], { encoding: 'utf8' });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe('check-spawn-errors', () => {
  it('passes when every spawn checks error and names its command', () => {
    expect(guard(CHECKED).status).toBe(0);
  });

  it('refuses a spawn whose error is never checked', () => {
    const result = guard(UNCHECKED);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('bundle-android.mjs has 2 spawnSync calls and 1 checks');
  });

  it('refuses a script that checks error without printing the message', () => {
    const result = guard("const r = spawnSync('npx');\nif (r.error) {\n  process.exit(1);\n}\n");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('does not name the command');
  });
});
