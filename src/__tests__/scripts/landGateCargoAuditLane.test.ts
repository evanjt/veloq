/**
 * Scenario: the whole-suite gate ran from a PATH that held the distribution's cargo and not
 * `~/.cargo/bin`, so `command -v cargo-audit` found nothing and the lane refused on every head,
 * although the binary was installed where cargo looks for it.
 * Expected behaviour: the cargo-audit lane finds the binary in the cargo home's `bin` directory
 * when PATH does not hold it, runs the audit in the engine crate, and refuses with the same message
 * only when the binary is in neither place.
 */

import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const ROOT = resolve(__dirname, '../../..');
const roots: string[] = [];

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function executable(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  chmodSync(path, 0o755);
}

/**
 * A repository root holding the lane script and the engine crate directory it runs in, with a PATH
 * directory of its own. `cargo` stands in for cargo's `audit` subcommand: it runs the `cargo-audit`
 * found on PATH, as cargo does.
 */
function fixture(): { root: string; stubs: string } {
  const root = mkdtempSync(join(tmpdir(), 'gate-cargo-audit-'));
  roots.push(root);
  mkdirSync(join(root, 'scripts'));
  cpSync(join(ROOT, 'scripts/gate-cargo-audit.sh'), join(root, 'scripts/gate-cargo-audit.sh'));
  mkdirSync(join(root, 'modules/veloqrs/rust'), { recursive: true });
  const stubs = join(root, 'stub-path');
  executable(
    join(stubs, 'cargo'),
    '#!/bin/sh\n[ "$1" = audit ] || exit 2\nshift\nexec cargo-audit "$@"\n'
  );
  return { root, stubs };
}

/** A `cargo-audit` that records the directory it ran in and its arguments in RAN_FILE. */
function installAudit(dir: string): void {
  executable(
    join(dir, 'cargo-audit'),
    '#!/bin/sh\nprintf \'%s|%s\\n\' "$(pwd -P)" "$*" >"$RAN_FILE"\n'
  );
}

function runLane(
  root: string,
  stubs: string,
  env: Record<string, string>
): { status: number | null; stderr: string } {
  const childEnv: NodeJS.ProcessEnv = {
    NODE_ENV: 'test',
    PATH: `${stubs}:/usr/bin:/bin`,
    HOME: join(root, 'home'),
    ...env,
  };
  const run = spawnSync(
    '/bin/sh',
    ['scripts/gate-cargo-audit.sh', 'cargo', 'audit', '--deny', 'warnings'],
    {
      cwd: root,
      env: childEnv,
      encoding: 'utf8',
      timeout: 60_000,
    }
  );
  return { status: run.status, stderr: run.stderr };
}

describe('the cargo-audit lane finds the binary where cargo finds it', () => {
  it('runs the audit from the cargo home bin when PATH does not hold the binary', () => {
    const { root, stubs } = fixture();
    const cargoHome = join(root, 'cargo-home');
    installAudit(join(cargoHome, 'bin'));
    const ran = join(root, 'ran.txt');

    const run = runLane(root, stubs, { CARGO_HOME: cargoHome, RAN_FILE: ran });

    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
    expect(readFileSync(ran, 'utf8').trim()).toBe(
      `${realpathSync(join(root, 'modules/veloqrs/rust'))}|--deny warnings`
    );
  });

  it('falls back to ~/.cargo/bin when CARGO_HOME is unset', () => {
    const { root, stubs } = fixture();
    installAudit(join(root, 'home/.cargo/bin'));
    const ran = join(root, 'ran.txt');

    const run = runLane(root, stubs, { RAN_FILE: ran });

    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
    expect(readFileSync(ran, 'utf8').trim()).toMatch(/\|--deny warnings$/);
  });

  it('runs the binary already on PATH when the cargo home holds none', () => {
    const { root, stubs } = fixture();
    installAudit(stubs);
    const ran = join(root, 'ran.txt');

    const run = runLane(root, stubs, { CARGO_HOME: join(root, 'empty-home'), RAN_FILE: ran });

    expect(run.status).toBe(0);
    expect(readFileSync(ran, 'utf8').trim()).toMatch(/\|--deny warnings$/);
  });

  it('refuses with the same message when the binary is in neither place', () => {
    const { root, stubs } = fixture();

    const run = runLane(root, stubs, { CARGO_HOME: join(root, 'empty-home') });

    expect(run.status).not.toBe(0);
    expect(run.stderr).toMatch(/cargo-audit is not installed/);
  });
});
