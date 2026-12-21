/**
 * Scenario: two handsets are attached and the run is pinned to one of them
 * through `ANDROID_SERIAL`. The device lock is taken on that serial and every
 * `adb` call in the session reaches it, but Maestro is handed no device and
 * picks the first transport itself, which is the other phone.
 *
 * Expected behaviour: the wrapper resolves the serial the lock resolves and
 * passes it to Maestro as `--device`, ahead of the subcommand, and refuses
 * when several are attached and none is named.
 */

import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const SCRIPT = path.resolve(__dirname, '../../../scripts/with-maestro.sh');

const LOCKED = 'emulator-5554';
const OTHER = 'emulator-5556';

/**
 * `say` is what the fake Maestro prints before it runs the flow, and the flow
 * is a second's sleep and then a line in `ran.log`, so a run the wrapper kills
 * leaves no line there.
 */
function fakeBins(dir: string, attached: string[], say = '', exitCode = 0): void {
  const listing = ['List of devices attached', ...attached.map((s) => `${s}\tdevice`), ''].join(
    '\n'
  );
  fs.writeFileSync(
    path.join(dir, 'adb'),
    `#!/usr/bin/env bash\nif [ "$1" = "devices" ]; then\n  cat <<'EOF'\n${listing}EOF\n  exit 0\nfi\nexit 0\n`,
    { mode: 0o755 }
  );
  fs.writeFileSync(
    path.join(dir, 'maestro'),
    [
      '#!/usr/bin/env bash',
      `printf '%s\\n' "$*" >> "${dir}/calls.log"`,
      say ? `printf '%s\\n' '${say}'\nsleep 1` : '',
      `echo ran >> "${dir}/ran.log"`,
      `exit ${exitCode}`,
      '',
    ].join('\n'),
    { mode: 0o755 }
  );
}

function run(
  attached: string[],
  serial?: string,
  args: string[] = ['test', 'flow.yaml'],
  say = '',
  exitCode = 0,
  extraEnv: Record<string, string> = {}
) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'with-maestro-'));
  fakeBins(dir, attached, say, exitCode);
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PATH: `${dir}:${process.env.PATH}`,
    // The lock is the caller's here, as it is under `device-lock-shell.sh`,
    // so the wrapper runs its own body rather than re-execing.
    VELOQ_DEVICE_LOCK_HELD: '1',
    // The host's Maestro lock sits beside the device locks, so it is this test's own.
    VELOQ_DEVICE_LOCK_DIR: dir,
  };
  for (const name of [
    'VELOQ_MAESTRO_LOCK',
    'VELOQ_MAESTRO_LOCK_PATH',
    'VELOQ_MAESTRO_LOCK_HELD',
    'ANDROID_SERIAL',
    'VELOQ_DEVICE_SERIAL',
    'VELOQ_DEVICE_LOCK',
    'VELOQ_DEVICE_LOCK_PATH',
    'VELOQ_DEVICE_LOCK_AMBIGUOUS',
    'APP_ID',
  ]) {
    delete env[name];
  }
  Object.assign(env, extraEnv);
  if (serial) env.ANDROID_SERIAL = serial;

  let status = 0;
  let stdout = '';
  let stderr = '';
  try {
    stdout = execFileSync('bash', [SCRIPT, ...args], { cwd: dir, encoding: 'utf8', env });
  } catch (e) {
    const err = e as { status: number; stdout: string; stderr: string };
    status = err.status;
    stdout = err.stdout;
    stderr = err.stderr;
  }
  const log = path.join(dir, 'calls.log');
  return {
    status,
    stdout,
    stderr,
    ran: fs.existsSync(path.join(dir, 'ran.log')),
    calls: fs.existsSync(log)
      ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean)
      : [],
  };
}

describe('the Maestro wrapper and the handset it reaches', () => {
  it('pins the serial the run is locked to, ahead of the subcommand', () => {
    const result = run([OTHER, LOCKED], LOCKED);

    expect(result.status).toBe(0);
    expect(result.calls).toHaveLength(1);
    expect(result.calls[0]).toBe(`--device ${LOCKED} test -e APP_ID=com.veloq.app.dev flow.yaml`);
    expect(result.calls[0]).not.toContain(OTHER);
  });

  it('refuses rather than let Maestro choose between two', () => {
    const result = run([OTHER, LOCKED]);

    expect(result.status).not.toBe(0);
    expect(result.calls).toHaveLength(0);
    expect(result.stderr).toContain(OTHER);
    expect(result.stderr).toContain(LOCKED);
    expect(result.stderr).toContain('ANDROID_SERIAL');
  });
});

/**
 * Scenario: two handsets are attached and the run is pinned to one of them, but
 * Maestro resolves `--device` the way it resolves `ANDROID_SERIAL`, by
 * enumerating every transport, and reports `Running on` the other one.
 *
 * Expected behaviour: the wrapper reads the device Maestro says it is running
 * on, and when that is another attached handset it stops the run before the
 * flow does anything there and exits non-zero, naming both. A run on the
 * pinned handset passes its output and its exit code through unchanged.
 */
describe('the Maestro wrapper checks where the run landed', () => {
  it('stops a run Maestro put on another attached handset', () => {
    const result = run([OTHER, LOCKED], LOCKED, undefined, `Running on ${OTHER}`);

    expect(result.status).not.toBe(0);
    expect(result.ran).toBe(false);
    expect(result.stderr).toContain(OTHER);
    expect(result.stderr).toContain(LOCKED);
  });
});
