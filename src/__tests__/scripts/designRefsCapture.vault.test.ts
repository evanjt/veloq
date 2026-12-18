/**
 * Scenario: the design reference capture used to be one Maestro run over every screen, so a hang
 * on one screen cost the whole run and named nothing.
 *
 * Expected behaviour: the capture script runs one screen per command, light then dark, and stops
 * at the first one that fails or hangs, naming it.
 *
 * Scenario: sessions sharing one emulator installed their own builds between each other's holds of
 * the device lock, so a run photographed another tree's app.
 *
 * Expected behaviour: a run installs and captures under one hold, refuses an installed build that
 * is not the one it was built for, and records that build beside its captures.
 *
 * Scenario: a Maestro swipe scrolled the feed by another distance each run, up to 40 px apart, so
 * a dark page could not match the board its light page was drawn to.
 *
 * Expected behaviour: the run serves a page scroll that every flow reaches at SCROLL_URL, and each
 * request turns the mouse wheel by the same notches at the same place.
 */
import { execFileSync, spawn, spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { build, checkout, write } from '../__shared__/apkFixture';
import { gitFreeEnv } from '../__shared__/gitFixture';

const record = require('../../../scripts/lib/build-record.js');
const { buildStamp } = require('../../../scripts/lib/build-stamp.js');

const REPO = path.resolve(__dirname, '../../..');
const SCRIPT = path.join(REPO, 'scripts/capture-design-refs-android.sh');

/** A stub flow runner that logs each flow and theme, and fails or hangs on the flow it is told to. */
function stubRunner(dir: string, mode: 'ok' | 'fail' | 'hang', badFlow: string) {
  const log = path.join(dir, 'runs.log');
  const runner = path.join(dir, 'maestro-stub.sh');
  fs.writeFileSync(
    runner,
    `#!/usr/bin/env sh
echo "$2 $4" >> "${log}"
case "$2" in
  *${badFlow}*)
    [ "${mode}" = hang ] && sleep 30
    [ "${mode}" = fail ] && exit 1 ;;
esac
exit 0
`,
    { mode: 0o755 }
  );
  return { runner, log };
}

/**
 * A fake device: `install` keeps the APK's configuration, and `unzip` reads it back, so the
 * installed stamp is whatever was installed last. Its environment locks a private file.
 */
function fakeDevice(dir: string, stamp?: string): NodeJS.ProcessEnv {
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin, { recursive: true });
  const installed = path.join(dir, 'app.config');
  if (stamp) fs.writeFileSync(installed, JSON.stringify({ extra: { buildCommit: stamp } }));
  fs.writeFileSync(
    path.join(bin, 'adb'),
    `#!/usr/bin/env sh
case "$*" in
  "install -r "*) unzip -p "$3" assets/app.config > "${installed}"; echo "$RUN_ID install" >> "${dir}/device.log" ;;
  "shell pm path "*) echo package:/data/app/base.apk ;;
  "shell wm size") echo "Physical size: 1080x2340" ;;
  "shell input mouse scroll "*) echo "$*" >> "${dir}/wheel.log" ;;
  "exec-out unzip "*) cat "${installed}" 2>/dev/null ;;
  "shell getprop ro.product.cpu.abilist") echo arm64-v8a ;;
esac
exit 0
`,
    { mode: 0o755 }
  );
  return {
    ...gitFreeEnv(),
    PATH: `${bin}:${process.env.PATH}`,
    ANDROID_SERIAL: 'emulator-5554',
    VELOQ_DEVICE_LOCK: path.join(dir, 'device.lock'),
    VELOQ_DEVICE_LOCK_HELD: '',
    VELOQ_DEVICE_LOCK_HANDSET: '0',
    RUN_ID: 'only',
  };
}

/** A checkout holding the capture script, two screens and a debug build of itself. */
function captureTree() {
  const root = checkout([
    'scripts/capture-design-refs-android.sh',
    'scripts/design-ref-scroll.js',
    'scripts/with-device-lock.sh',
    'scripts/device-lock-path.sh',
    'scripts/device-lock-handset.sh',
    'scripts/install-apk.sh',
    'scripts/build-record.js',
    'scripts/lib/app-identity.js',
    'scripts/lib/artifact-identity.js',
    'scripts/lib/build-record.js',
    'scripts/lib/build-record-ios.js',
    'scripts/lib/build-stamp.js',
    'scripts/lib/maestro-app-id.sh',
    'scripts/compute-source-hash.js',
    'scripts/lint-android-bundle.mjs',
    'scripts/lib/guardArgs.mjs',
    'modules/veloqrs/scripts/rust-inputs.js',
  ]);
  for (const script of ['capture-design-refs-android', 'with-device-lock', 'install-apk']) {
    fs.chmodSync(path.join(root, `scripts/${script}.sh`), 0o755);
  }
  fs.appendFileSync(path.join(root, '.gitignore'), 'screenshots/\n.maestro/\n');
  execFileSync('git', ['commit', '-qam', 'ignore'], { cwd: root, env: gitFreeEnv() });
  write(root, '.maestro/design-refs/setup.yaml', '');
  write(root, '.maestro/design-refs/navigation.yaml', '');
  write(root, '.maestro/design-refs/screens/harbour.yaml', '');
  record.writeRecord(root, build(root, { profile: 'release-dev' }), { variant: 'debug' });
  return root;
}

/** A flow runner that logs which run drove the device, after `body`. */
function flowRunner(dir: string, body = 'sleep 0.3') {
  const runner = path.join(dir, 'maestro-stub.sh');
  fs.writeFileSync(
    runner,
    `#!/usr/bin/env sh\n${body}\necho "$RUN_ID flow" >> "${dir}/device.log"\n`,
    { mode: 0o755 }
  );
  return runner;
}

function deviceLog(dir: string): string[] {
  const log = path.join(dir, 'device.log');
  return fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : [];
}

function capture(root: string, env: NodeJS.ProcessEnv, args: string[] = []) {
  const script = path.join(root, 'scripts/capture-design-refs-android.sh');
  return spawnSync('sh', [script, '--theme', 'light', ...args], {
    encoding: 'utf8',
    env: { ...gitFreeEnv(), ...env },
  });
}

const manifestOf = (root: string) => path.join(root, 'screenshots/design-refs/light/manifest.json');

function run(mode: 'ok' | 'fail' | 'hang', badFlow: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-design-refs-'));
  const { runner, log } = stubRunner(dir, mode, badFlow);
  const result = spawnSync('sh', [SCRIPT], {
    cwd: REPO,
    encoding: 'utf8',
    env: {
      ...gitFreeEnv(),
      ...fakeDevice(dir, buildStamp(REPO)),
      DESIGN_REFS_MAESTRO: runner,
      DESIGN_REFS_TIMEOUT: '1',
    },
  });
  const runs = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : [];
  return { code: result.status, err: result.stderr, runs };
}

describe('the design reference capture script', () => {
  it('runs one screen per command, light before dark', () => {
    const { code, runs } = run('ok', 'no-such-flow');
    const screens = runs.filter((r) => r.includes('/screens/'));
    const lightLast = runs.findLastIndex((r) => r.endsWith('THEME=light'));
    const darkFirst = runs.findIndex((r) => r.endsWith('THEME=dark'));

    expect(code).toBe(0);
    expect(screens.length).toBeGreaterThan(20);
    expect(lightLast).toBeLessThan(darkFirst);
  });

  it('stops at the first screen that fails, naming it', () => {
    const { code, err, runs } = run('fail', 'tabs-fitness-week');

    expect(code).toBe(1);
    expect(err).toContain('tabs-fitness-week failed or hung in light');
    expect(runs.some((r) => r.includes('THEME=dark') && !r.includes('setup'))).toBe(false);
    expect(runs[runs.length - 1]).toContain('tabs-fitness-week');
  });

  it('stops at the first screen that hangs, naming it', () => {
    const { code, err } = run('hang', 'account');

    expect(code).toBe(1);
    expect(err).toContain('account failed or hung in light');
  });

  it('every flow it runs exists', () => {
    const listed = execFileSync(
      'sed',
      ['-n', 's|^- runFlow: \\(.*\\)$|\\1|p', 'design-refs/theme-pass.yaml'],
      {
        cwd: path.join(REPO, '.maestro'),
        encoding: 'utf8',
        env: gitFreeEnv(),
      }
    )
      .trim()
      .split('\n');

    for (const flow of listed) {
      expect(fs.existsSync(path.join(REPO, '.maestro/design-refs', flow))).toBe(true);
    }
  });

  it('makes a second run wait for the first install and capture to finish', async () => {
    const root = captureTree();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-design-refs-'));
    const env = { ...fakeDevice(dir), DESIGN_REFS_MAESTRO: flowRunner(dir) };
    const script = path.join(root, 'scripts/capture-design-refs-android.sh');
    const start = (id: string) =>
      new Promise<number | null>((resolve) => {
        spawn('sh', [script, '--theme', 'light', '--install', 'debug'], {
          env: { ...gitFreeEnv(), ...env, RUN_ID: id },
          stdio: 'ignore',
        }).on('close', resolve);
      });

    const codes = await Promise.all([start('one'), start('two')]);
    const log = deviceLog(dir);
    const [first, second] = log[0].startsWith('one') ? ['one', 'two'] : ['two', 'one'];

    expect(codes).toEqual([0, 0]);
    expect(log).toEqual(
      [first, second].flatMap((id) => [`${id} install`, `${id} flow`, `${id} flow`])
    );
  }, 60000);

  /** A flow runner that posts to the scroll server each flow was given, on the paths in `posts`. */
  function scrollingRunner(dir: string, posts: string[]) {
    const runner = path.join(dir, 'maestro-stub.sh');
    const requests = posts
      .map(
        (p) =>
          `node -e "fetch(process.argv[1] + '${p}', { method: 'POST' }).then((r) => process.exit(r.status === 200 ? 0 : 1))" "$url" || exit 1`
      )
      .join('\n');
    fs.writeFileSync(
      runner,
      `#!/usr/bin/env sh
url=""
for arg in "$@"; do
  case "$arg" in SCROLL_URL=*) url="\${arg#SCROLL_URL=}" ;; esac
done
echo "$url" >> "${dir}/urls.log"
case "$2" in *tabs-feed*)
${requests}
;; esac
exit 0
`,
      { mode: 0o755 }
    );
    return runner;
  }

  it('scrolls every page by one wheel distance, at the same place', () => {
    const root = captureTree();
    write(root, '.maestro/design-refs/screens/tabs-feed.yaml', '');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-design-refs-'));
    const env = {
      ...fakeDevice(dir, buildStamp(root)),
      DESIGN_REFS_MAESTRO: scrollingRunner(dir, ['/page', '/page', '/top']),
    };

    const result = capture(root, env, ['--only', 'tabs-feed']);

    expect(result.status).toBe(0);
    expect(fs.readFileSync(path.join(dir, 'wheel.log'), 'utf8').trim().split('\n')).toEqual([
      'shell input mouse scroll 540 1638 --axis VSCROLL,-6.8',
      'shell input mouse scroll 540 1638 --axis VSCROLL,-6.8',
      'shell input mouse scroll 540 1638 --axis VSCROLL,60',
    ]);
  });

  it('gives the setup flow and every screen the scroll address, and stops serving after the run', () => {
    const root = captureTree();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-design-refs-'));
    const env = {
      ...fakeDevice(dir, buildStamp(root)),
      DESIGN_REFS_MAESTRO: scrollingRunner(dir, []),
    };

    const result = capture(root, env);

    const urls = fs.readFileSync(path.join(dir, 'urls.log'), 'utf8').trim().split('\n');
    expect(result.status).toBe(0);
    expect(urls.length).toBeGreaterThan(1);
    expect(urls.every((u) => /^http:\/\/127\.0\.0\.1:\d+$/.test(u) && u === urls[0])).toBe(true);
    const after = spawnSync(
      process.execPath,
      [
        '-e',
        'fetch(process.argv[1], { method: "POST" }).then(() => process.exit(0), () => process.exit(7))',
        `${urls[0]}/page`,
      ],
      { env: gitFreeEnv() }
    );
    expect(after.status).toBe(7);
  });

  it('records the installed build beside the captures', () => {
    const root = captureTree();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-design-refs-'));
    const env = { ...fakeDevice(dir), DESIGN_REFS_MAESTRO: flowRunner(dir, ':') };

    const result = capture(root, env, ['--install', 'debug']);

    expect(result.status).toBe(0);
    expect(JSON.parse(fs.readFileSync(manifestOf(root), 'utf8'))).toEqual({
      appId: 'com.veloq.app.dev',
      serial: 'emulator-5554',
      buildStamp: buildStamp(root),
    });
  });

  it.each([
    ['another build', 'abc1234'],
    ['no app', undefined],
  ])('drives nothing when the device holds %s', (_, stamp) => {
    const root = captureTree();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-design-refs-'));
    const env = { ...fakeDevice(dir, stamp), DESIGN_REFS_MAESTRO: flowRunner(dir, ':') };

    const result = capture(root, env);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`is not the build of this run (${buildStamp(root)})`);
    expect(deviceLog(dir)).toEqual([]);
    expect(fs.existsSync(manifestOf(root))).toBe(false);
  });

  it('refuses the captures when the build is replaced during the run', () => {
    const root = captureTree();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-design-refs-'));
    const replace = `echo '{"extra":{"buildCommit":"abc1234"}}' > "${dir}/app.config"`;
    const env = {
      ...fakeDevice(dir, buildStamp(root)),
      DESIGN_REFS_MAESTRO: flowRunner(dir, replace),
    };

    const result = capture(root, env);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('abc1234');
    expect(fs.existsSync(manifestOf(root))).toBe(false);
  });
});
