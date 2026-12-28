import fsSuiteDeviceDeath from 'fs';
import pathSuiteDeviceDeath from 'path';
import { execFileSync, spawn } from 'child_process';
import os from 'os';

const SCRIPT = pathSuiteDeviceDeath.resolve(__dirname, '../../../.maestro/run-suite.sh');

type Case = { name: string; time: string; failure?: string };

function junit(cases: Case[]): string {
  const body = cases
    .map((c) =>
      c.failure
        ? `<testcase name="${c.name}" time="${c.time}"><failure>${c.failure}</failure></testcase>`
        : `<testcase name="${c.name}" time="${c.time}"/>`
    )
    .join('\n');
  const failures = cases.filter((c) => c.failure).length;
  return `<?xml version="1.0"?>\n<testsuites>\n<testsuite name="Test Suite" tests="${cases.length}" failures="${failures}">\n${body}\n</testsuite>\n</testsuites>\n`;
}

function fakeMaestro(
  dir: string,
  report: string,
  failAgain: Record<string, string>,
  killsDevice: string[],
  hangs: string[] = []
): string {
  const bin = pathSuiteDeviceDeath.join(dir, 'maestro');
  fsSuiteDeviceDeath.writeFileSync(
    bin,
    `#!/usr/bin/env bash
out=""
prev=""
for arg in "$@"; do
  if [ "$prev" = "--output" ]; then out="$arg"; fi
  prev="$arg"
done
echo "$*" >> "${dir}/calls.log"
# A --device flag shifts the positional arguments, so the target is found
# by scanning rather than by position.
target=""
for arg in "$@"; do
  case "$arg" in
    .maestro/|*.yaml) target="$arg" ;;
  esac
done
if [ "$target" = ".maestro/" ]; then
  cat "${dir}/suite-report.xml" > "$out"
  exit 1
fi
flow=$(basename "$target" .yaml)
# A flow that hangs leaves its pid where the test can find it and outlasts the test.
if grep -qxF "\${flow}" "${dir}/hangs"; then
  echo $$ > "${dir}/hanging"
  exec sleep 30
fi
if [ ! -f "${dir}/alive" ]; then
  printf '<testsuite><testcase name="%s" time="0.03"><failure>Unknown error</failure></testcase></testsuite>' "$flow" > "$out"
  exit 1
fi
# The flow runs and passes, and the device goes down behind it.
if grep -qxF "\${flow}" "${dir}/kills-device"; then rm -f "${dir}/alive"; fi
again=$(grep -F "\${flow}=" "${dir}/fail-again" | head -1 | cut -d= -f2-)
if [ -n "$again" ]; then
  printf '<testsuite><testcase name="%s" time="0.04"><failure>%s</failure></testcase></testsuite>' "$flow" "$again" > "$out"
  exit 1
fi
printf '<testsuite><testcase name="%s" time="70"/></testsuite>' "$flow" > "$out"
exit 0
`,
    { mode: 0o755 }
  );
  fsSuiteDeviceDeath.writeFileSync(pathSuiteDeviceDeath.join(dir, 'suite-report.xml'), report);
  fsSuiteDeviceDeath.writeFileSync(
    pathSuiteDeviceDeath.join(dir, 'fail-again'),
    Object.entries(failAgain)
      .map(([k, v]) => `${k}=${v}`)
      .join('\n') + '\n'
  );
  fsSuiteDeviceDeath.writeFileSync(
    pathSuiteDeviceDeath.join(dir, 'kills-device'),
    killsDevice.join('\n') + '\n'
  );
  fsSuiteDeviceDeath.writeFileSync(
    pathSuiteDeviceDeath.join(dir, 'hangs'),
    hangs.join('\n') + '\n'
  );
  fsSuiteDeviceDeath.writeFileSync(pathSuiteDeviceDeath.join(dir, 'alive'), '');
  return bin;
}

function run(
  cases: Case[],
  failAgain: Record<string, string> = {},
  killsDevice: string[] = [],
  device?: string
) {
  const dir = fsSuiteDeviceDeath.mkdtempSync(pathSuiteDeviceDeath.join(os.tmpdir(), 'run-suite-'));
  const bin = fakeMaestro(dir, junit(cases), failAgain, killsDevice);
  // The script writes `retry-reports/` beside the working directory, so it runs
  // in the temp directory with the real flow files linked in rather than
  // littering the checkout.
  const cwd = dir;
  fsSuiteDeviceDeath.symlinkSync(
    pathSuiteDeviceDeath.resolve(__dirname, '../../../.maestro'),
    pathSuiteDeviceDeath.join(dir, '.maestro')
  );
  let status = 0;
  let stdout = '';
  try {
    stdout = execFileSync(
      'bash',
      [
        SCRIPT,
        pathSuiteDeviceDeath.join(dir, 'out.xml'),
        pathSuiteDeviceDeath.join(dir, 'debug'),
        '--include-tags=pack-map',
      ],
      {
        cwd,
        encoding: 'utf8',
        env: {
          ...process.env,
          CI: 'true',
          MAESTRO_BIN: bin,
          // A restart revives the device, which is what makes a second one useful.
          MAESTRO_RESTART_CMD: `echo restarted >> ${dir}/restarts.log; touch ${dir}/alive`,
          MAESTRO_HEALTH_CMD: `test -f ${dir}/alive`,
          // The serial is invented, so no PIN goes to whatever adb finds under it.
          MAESTRO_NO_PIN: '1',
          ...(device ? { MAESTRO_DEVICE: device } : {}),
        },
      }
    );
  } catch (e) {
    const err = e as { status: number; stdout: string };
    status = err.status;
    stdout = err.stdout;
  }
  const read = (f: string) =>
    fsSuiteDeviceDeath.existsSync(pathSuiteDeviceDeath.join(dir, f))
      ? fsSuiteDeviceDeath.readFileSync(pathSuiteDeviceDeath.join(dir, f), 'utf8')
      : '';
  return {
    status,
    stdout,
    report: read('out.xml'),
    calls: read('calls.log').trim().split('\n').filter(Boolean),
    restarts: read('restarts.log').trim().split('\n').filter(Boolean).length,
  };
}

function verdicts(report: string) {
  const suite = report.match(/<testsuite\b[^>]*>/)?.[0] ?? '';
  const cases = [...report.matchAll(/<testcase\b[^>]*?(?:\/>|>[\s\S]*?<\/testcase>)/g)].map(
    ([element]) => ({
      name: element.match(/\sname="([^"]*)"/)?.[1],
      failed: element.includes('<failure'),
    })
  );
  return {
    tests: Number(suite.match(/\stests="(\d+)"/)?.[1]),
    failures: Number(suite.match(/\sfailures="(\d+)"/)?.[1]),
    cases,
  };
}

const DIED =
  'maestro.android.DeviceServerDiedException: Device server died during viewHierarchy on emulator-5554';

describe('suiteDeviceDeath', () => {
  /**
   * Scenario: the Maestro device server dies mid-suite under software GL. The
   * flow it dies on fails, and every flow queued behind it reports `Unknown
   * error` in milliseconds. The retry pass reruns them on the same poisoned
   * emulator, so the gate reports a dozen map bugs that never happened.
   *
   * Expected behaviour: `run-suite.sh` tells a dead device from a failed step.
   * It restarts the device once, reruns only the flows that died, and lets a
   * flow that failed on a step fail the gate the way it always did.
   */

  /**
   * A stand-in for the maestro binary. The suite pass writes `report` and fails.
   * Each single-flow rerun writes a passing report unless its name is in
   * `failAgain`, and every invocation appends its arguments to a log.
   */

  /** The `tests` and `failures` a report's suite declares, and each case's verdict. */

  describe('a suite that lost the device', () => {
    it('restarts once and reruns the flows that died', () => {
      const result = run([
        { name: 'map-visual-validation', time: '43.2', failure: DIED },
        { name: 'map-activity-popup', time: '0.039', failure: 'Unknown error' },
        { name: 'map-style-switching', time: '1.4', failure: 'Unknown error' },
      ]);

      expect(result.restarts).toBe(1);
      expect(result.calls.filter((c) => c.includes('map-visual-validation.yaml'))).toHaveLength(1);
      expect(result.calls.filter((c) => c.includes('map-style-switching.yaml'))).toHaveLength(1);
      expect(result.status).toBe(0);
    });

    it('does not restart when every failure is a real assertion', () => {
      const result = run(
        [
          {
            name: 'map-style-switching',
            time: '38.1',
            failure: 'Assertion is false: id: map-view',
          },
        ],
        { 'map-style-switching': 'Assertion is false: id: map-view' }
      );

      expect(result.restarts).toBe(0);
      expect(result.status).toBe(1);
    });

    it('still fails when a flow dies again after the restart', () => {
      const result = run([{ name: 'map-visual-validation', time: '43.2', failure: DIED }], {
        'map-visual-validation': DIED,
      });

      expect(result.restarts).toBe(1);
      expect(result.status).toBe(1);
    });

    /**
     * Scenario: the death lands on the suite's first call rather than mid-run,
     * which is the 2026-08-23 sweep: the opening `deviceInfo` died and all 103
     * flows reported in 27 seconds between them.
     *
     * Expected behaviour: the same one restart, and the retry pass then holds
     * every flow rather than a handful.
     */
    it('recovers a death that landed before the first flow finished', () => {
      const result = run([
        { name: 'map-visual-validation', time: '0.021', failure: DIED },
        { name: 'map-style-switching', time: '0.014', failure: 'Unknown error' },
        { name: 'regional-map-toggles', time: '0.019', failure: 'Unknown error' },
      ]);

      expect(result.restarts).toBe(1);
      expect(result.calls.filter((c) => c.includes('.yaml')).length).toBe(3);
      expect(result.status).toBe(0);
    });

    it('keeps a slow Unknown error as a real failure, it is not the device', () => {
      const result = run(
        [{ name: 'map-style-switching', time: '61.0', failure: 'Unknown error' }],
        {
          'map-style-switching': 'Unknown error',
        }
      );

      expect(result.restarts).toBe(0);
      expect(result.status).toBe(1);
    });
  });

  /**
   * Scenario: the device dies again *inside* the retry pass, which is what run
   * 34360266980 did. `auth-demo-mode` was retried and passed, the device
   * went with it, and the four flows behind it were retried against nothing.
   *
   * Expected behaviour: the pass checks the device before each flow rather than
   * trusting the one restart it did at the start. A flow that never saw a live
   * device has not been tested, so failing the gate on it reports a bug that was
   * never observed.
   */

  describe('a device that dies inside the retry pass', () => {
    it('restarts before the flow behind it, and that flow passes', () => {
      const result = run(
        [
          { name: 'auth-demo-mode', time: '3.8', failure: 'Unknown error' },
          { name: 'settings-support-iap', time: '0.035', failure: 'Unknown error' },
        ],
        {},
        ['auth-demo-mode']
      );

      expect(result.calls.filter((c) => c.includes('settings-support-iap.yaml'))).toHaveLength(1);
      expect(result.restarts).toBe(2);
      expect(result.status).toBe(0);
    });
  });

  /**
   * Scenario: the suite is run on a workstation with more than one device
   * attached. `maestro test .maestro/` is given no device, so Maestro picks one
   * itself and shards the flows across everything it can see.
   *
   * Expected behaviour: naming a device pins every invocation to it, the suite
   * pass and each retry alike. An unpinned local run can put flows such as
   * `section-history` and `settings-support-iap` on a phone that was not the
   * intended target, which the suite's own log records as
   * `[shard 1] Selected device <serial>`. CI attaches one device so it
   * never saw this, and the gate is not where the cost lands.
   */

  describe('a suite told which device to use', () => {
    it('pins the suite pass and every retry to it', () => {
      const result = run(
        [{ name: 'smoke', time: '0.03', failure: 'Unknown error' }],
        {},
        [],
        'emulator-5554'
      );

      expect(result.calls).not.toHaveLength(0);
      for (const call of result.calls) {
        expect(call).toContain('--device emulator-5554');
      }
    });
  });

  /**
   * Scenario: the suite is pinned to one device and loses it, so the built-in
   * `restart_device` runs rather than an overriding `MAESTRO_RESTART_CMD`.
   *
   * Expected behaviour: it restarts that device and nothing else. `adb
   * kill-server` is server-wide and takes every other attached device's
   * connection with it, which on a workstation means dropping a phone somebody
   * is using. A named device is reachable with `-s`, so the blunt instrument is
   * only for the gate's single-device runner.
   */

  describe('restarting a named device', () => {
    function runWithFakeAdb(device?: string) {
      const dir = fsSuiteDeviceDeath.mkdtempSync(
        pathSuiteDeviceDeath.join(os.tmpdir(), 'run-suite-adb-')
      );
      const bin = fakeMaestro(dir, junit([{ name: 'smoke', time: '0.03', failure: DIED }]), {}, []);
      const adb = pathSuiteDeviceDeath.join(dir, 'adb');
      fsSuiteDeviceDeath.writeFileSync(
        adb,
        `#!/usr/bin/env bash\necho "$*" >> "${dir}/adb.log"\necho 1\n`
      );
      fsSuiteDeviceDeath.chmodSync(adb, 0o755);
      fsSuiteDeviceDeath.symlinkSync(
        pathSuiteDeviceDeath.resolve(__dirname, '../../../.maestro'),
        pathSuiteDeviceDeath.join(dir, '.maestro')
      );
      try {
        execFileSync(
          'bash',
          [
            SCRIPT,
            pathSuiteDeviceDeath.join(dir, 'out.xml'),
            pathSuiteDeviceDeath.join(dir, 'debug'),
          ],
          {
            cwd: dir,
            encoding: 'utf8',
            env: {
              ...process.env,
              CI: 'true',
              PATH: `${dir}:${process.env.PATH}`,
              MAESTRO_BIN: bin,
              ...(device ? { MAESTRO_DEVICE: device } : {}),
            },
          }
        );
      } catch {
        // The suite fails by design; the adb log is what is under test.
      }
      const log = pathSuiteDeviceDeath.join(dir, 'adb.log');
      return fsSuiteDeviceDeath.existsSync(log)
        ? fsSuiteDeviceDeath.readFileSync(log, 'utf8').trim().split('\n')
        : [];
    }

    it('never kills the shared server, and scopes every call to that device', () => {
      const calls = runWithFakeAdb('emulator-5554');

      expect(calls).not.toHaveLength(0);
      expect(calls.some((c) => c.includes('kill-server'))).toBe(false);
      for (const call of calls) {
        expect(call).toContain('-s emulator-5554');
      }
    });
  });

  /**
   * Scenario: a scheduled run in which the device server dies after seven flows.
   * `run-suite.sh` restarts the device and every retried flow passes, so the job
   * is green, and the summary and the junit check still read the first pass and
   * report 78 failures.
   *
   * Expected behaviour: the named report ends up holding each retried flow's
   * retry result in place of its first one, with the counts recomputed, so
   * whatever reads it reads what the gate decided.
   */

  describe('the report a recovered suite leaves', () => {
    it('holds the retry results, not the first pass', () => {
      const result = run([
        { name: 'smoke', time: '61.0' },
        { name: 'map-visual-validation', time: '43.2', failure: DIED },
        { name: 'map-style-switching', time: '0.039', failure: 'Unknown error' },
      ]);

      expect(result.status).toBe(0);
      const report = verdicts(result.report);
      expect(report.tests).toBe(3);
      expect(report.failures).toBe(0);
      expect(report.cases).toEqual([
        { name: 'smoke', failed: false },
        { name: 'map-visual-validation', failed: false },
        { name: 'map-style-switching', failed: false },
      ]);
    });

    it('keeps a flow that failed its retry as failed, with the retry failure', () => {
      const result = run(
        [
          { name: 'map-visual-validation', time: '43.2', failure: DIED },
          {
            name: 'map-style-switching',
            time: '38.1',
            failure: 'Assertion is false: id: map-view',
          },
        ],
        { 'map-style-switching': 'Assertion is false: id: map-style-picker' }
      );

      expect(result.status).toBe(1);
      const report = verdicts(result.report);
      expect(report.tests).toBe(2);
      expect(report.failures).toBe(1);
      expect(result.report).toContain('map-style-picker');
      expect(result.report).not.toContain('id: map-view');
    });

    it('leaves the first pass where no retry report was written', () => {
      const result = run([{ name: 'no-such-flow', time: '12.0', failure: 'Assertion is false' }]);

      expect(result.status).toBe(1);
      const report = verdicts(result.report);
      expect(report.failures).toBe(1);
      expect(report.cases).toEqual([{ name: 'no-such-flow', failed: true }]);
    });
  });

  /**
   * Scenario: someone runs the suite by hand on a workstation while another
   * session holds a handset's device lock.
   *
   * Expected behaviour: off CI the suite re-execs under the device lock and
   * drives the serial the lock was taken on, and a lost device is never restarted
   * with the server-wide `adb kill-server`. On CI, with its single emulator, it
   * takes no lock.
   */

  describe('the device lock', () => {
    function runByHand(env: Record<string, string>) {
      const dir = fsSuiteDeviceDeath.mkdtempSync(
        pathSuiteDeviceDeath.join(os.tmpdir(), 'run-suite-lock-')
      );
      const bin = pathSuiteDeviceDeath.join(dir, 'maestro');
      fsSuiteDeviceDeath.writeFileSync(
        bin,
        `#!/usr/bin/env bash\necho "held=\${VELOQ_DEVICE_LOCK_HELD:-} $*" >> "${dir}/calls.log"\nexit 0\n`,
        { mode: 0o755 }
      );
      fsSuiteDeviceDeath.symlinkSync(
        pathSuiteDeviceDeath.resolve(__dirname, '../../../.maestro'),
        pathSuiteDeviceDeath.join(dir, '.maestro')
      );
      const base: NodeJS.ProcessEnv = {
        ...process.env,
        MAESTRO_BIN: bin,
        MAESTRO_NO_PIN: '1',
        ...env,
      };
      delete base.VELOQ_DEVICE_LOCK_HELD;
      if (!env.CI) delete base.CI;
      execFileSync(
        'bash',
        [
          SCRIPT,
          pathSuiteDeviceDeath.join(dir, 'out.xml'),
          pathSuiteDeviceDeath.join(dir, 'debug'),
        ],
        {
          cwd: dir,
          env: base,
        }
      );
      return fsSuiteDeviceDeath
        .readFileSync(pathSuiteDeviceDeath.join(dir, 'calls.log'), 'utf8')
        .trim()
        .split('\n');
    }

    it('runs under the lock and pins the locked serial off CI', () => {
      const lockDir = fsSuiteDeviceDeath.mkdtempSync(
        pathSuiteDeviceDeath.join(os.tmpdir(), 'run-suite-lockfile-')
      );
      const calls = runByHand({
        ANDROID_SERIAL: 'emulator-5554',
        VELOQ_DEVICE_LOCK: pathSuiteDeviceDeath.join(lockDir, 'device.lock'),
      });

      expect(calls[0]).toContain('held=1');
      expect(calls[0]).toContain('--device emulator-5554');
    });

    /**
     * Scenario: another session's Maestro run holds the host, and this suite is
     * started by hand. Maestro forwards one fixed host port, so a second run on
     * the host fails to launch the app.
     *
     * Expected behaviour: the suite queues on the host's Maestro lock and starts
     * Maestro once it is released.
     */
    it('waits for the host Maestro lock before it starts Maestro', async () => {
      const dir = fsSuiteDeviceDeath.mkdtempSync(
        pathSuiteDeviceDeath.join(os.tmpdir(), 'run-suite-host-')
      );
      const bin = pathSuiteDeviceDeath.join(dir, 'maestro');
      fsSuiteDeviceDeath.writeFileSync(
        bin,
        `#!/usr/bin/env bash\necho "$*" >> "${dir}/calls.log"\nexit 0\n`,
        {
          mode: 0o755,
        }
      );
      fsSuiteDeviceDeath.symlinkSync(
        pathSuiteDeviceDeath.resolve(__dirname, '../../../.maestro'),
        pathSuiteDeviceDeath.join(dir, '.maestro')
      );
      const hostLock = pathSuiteDeviceDeath.join(dir, 'maestro.lock');
      const holder = spawn('flock', [hostLock, 'sleep', '30'], { stdio: 'ignore', detached: true });
      const deadline = Date.now() + 10000;
      // The holder owns the lock once it has created the file.
      while (!fsSuiteDeviceDeath.existsSync(hostLock)) {
        if (Date.now() > deadline) throw new Error('the lock holder never started');
        await new Promise((resolve) => setTimeout(resolve, 50));
      }

      const env: NodeJS.ProcessEnv = {
        ...process.env,
        MAESTRO_BIN: bin,
        MAESTRO_NO_PIN: '1',
        ANDROID_SERIAL: 'emulator-5554',
        VELOQ_DEVICE_LOCK: pathSuiteDeviceDeath.join(dir, 'device.lock'),
        VELOQ_MAESTRO_LOCK: hostLock,
      };
      delete env.CI;
      delete env.VELOQ_DEVICE_LOCK_HELD;
      delete env.VELOQ_MAESTRO_LOCK_HELD;
      const child = spawn(
        'bash',
        [
          SCRIPT,
          pathSuiteDeviceDeath.join(dir, 'out.xml'),
          pathSuiteDeviceDeath.join(dir, 'debug'),
        ],
        { cwd: dir, stdio: 'ignore', env }
      );
      const exited = new Promise<number | null>((resolve) => child.on('exit', (c) => resolve(c)));

      await new Promise((resolve) => setTimeout(resolve, 1500));
      const startedWhileHeld = fsSuiteDeviceDeath.existsSync(
        pathSuiteDeviceDeath.join(dir, 'calls.log')
      );

      // The lock is held by flock's child, so the whole group goes.
      process.kill(-holder.pid!, 'SIGKILL');
      const code = await exited;

      expect(startedWhileHeld).toBe(false);
      expect(code).toBe(0);
      expect(
        fsSuiteDeviceDeath.readFileSync(pathSuiteDeviceDeath.join(dir, 'calls.log'), 'utf8')
      ).toContain('test');
    }, 30000);
  });

  /**
   * Scenario: a shard reaches its step timeout during the retry pass, so the
   * runner terminates `run-suite.sh` partway through. Folding the retries into
   * the report only at the end of the pass left the uploaded report holding the
   * first pass, so retries that had already passed still read as failures.
   *
   * Expected behaviour: each retry is folded into the report as it finishes, so
   * a suite terminated mid-pass leaves a report holding every retry it finished,
   * and the first-pass result for the flow it was cut off in.
   */

  describe('a suite terminated during the retry pass', () => {
    it('leaves a report holding the retries it finished', async () => {
      const dir = fsSuiteDeviceDeath.mkdtempSync(
        pathSuiteDeviceDeath.join(os.tmpdir(), 'run-suite-term-')
      );
      const bin = fakeMaestro(
        dir,
        junit([
          { name: 'smoke', time: '61.0', failure: 'Assertion is false: id: home' },
          {
            name: 'map-style-switching',
            time: '38.1',
            failure: 'Assertion is false: id: map-view',
          },
        ]),
        {},
        [],
        ['map-style-switching']
      );
      fsSuiteDeviceDeath.symlinkSync(
        pathSuiteDeviceDeath.resolve(__dirname, '../../../.maestro'),
        pathSuiteDeviceDeath.join(dir, '.maestro')
      );
      const child = spawn(
        'bash',
        [
          SCRIPT,
          pathSuiteDeviceDeath.join(dir, 'out.xml'),
          pathSuiteDeviceDeath.join(dir, 'debug'),
          '--include-tags=pack-map',
        ],
        {
          cwd: dir,
          stdio: 'ignore',
          env: {
            ...process.env,
            CI: 'true',
            MAESTRO_BIN: bin,
            MAESTRO_HEALTH_CMD: 'true',
          },
        }
      );
      const exited = new Promise<void>((resolve) => child.on('exit', () => resolve()));

      const hanging = pathSuiteDeviceDeath.join(dir, 'hanging');
      const deadline = Date.now() + 15000;
      while (
        !fsSuiteDeviceDeath.existsSync(hanging) ||
        !fsSuiteDeviceDeath.readFileSync(hanging, 'utf8').trim()
      ) {
        if (Date.now() > deadline) throw new Error('the second retry never started');
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      child.kill('SIGTERM');
      await exited;
      try {
        process.kill(Number(fsSuiteDeviceDeath.readFileSync(hanging, 'utf8').trim()), 'SIGKILL');
      } catch {
        // The script took its retry down with it.
      }

      const report = verdicts(
        fsSuiteDeviceDeath.readFileSync(pathSuiteDeviceDeath.join(dir, 'out.xml'), 'utf8')
      );
      expect(report.cases).toEqual([
        { name: 'smoke', failed: false },
        { name: 'map-style-switching', failed: true },
      ]);
      expect(report.tests).toBe(2);
      expect(report.failures).toBe(1);
    }, 30000);
  });
});
