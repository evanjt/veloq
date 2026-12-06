/**
 * Scenario: a device job whose native half no build on the host has made builds
 * it. On a host set up for build containers that build runs in a capped
 * container, so the job's Rust target, Gradle daemon and memory stay off the
 * host, and only the APK and its record come back for the install, which stays
 * on the host beside adb.
 */
import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const projectRoot = path.join(__dirname, '../../..');

function stub(file: string, body: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
}

function fixture({ containers }: { containers: boolean }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-debug-cached-'));
  const log = path.join(root, 'calls.log');
  const scripts = path.join(root, 'scripts');
  fs.mkdirSync(scripts);
  fs.copyFileSync(
    path.join(projectRoot, 'scripts/android-debug-cached.sh'),
    path.join(scripts, 'android-debug-cached.sh')
  );
  fs.chmodSync(path.join(scripts, 'android-debug-cached.sh'), 0o755);
  stub(path.join(scripts, 'android-device-abi.sh'), 'echo x86_64');
  stub(path.join(scripts, 'install-apk.sh'), `echo "install $*" >> "${log}"`);
  stub(
    path.join(scripts, 'in-build-container.sh'),
    `if [ "$1" = --check ]; then exit ${containers ? 0 : 1}; fi
echo "container ABI=$VELOQ_BUILD_ABI $*" >> "${log}"`
  );
  fs.writeFileSync(
    path.join(scripts, 'native-build-cache.js'),
    `require('fs').appendFileSync(${JSON.stringify(log)}, 'cache ' + process.argv[2] + '\\n');
process.exit(process.argv[2] === 'fetch' ? 1 : 0);\n`
  );
  const bin = path.join(root, 'bin');
  stub(path.join(bin, 'npm'), `echo "host npm $*" >> "${log}"`);
  return { root, log, bin };
}

function run(f: ReturnType<typeof fixture>) {
  const result = spawnSync(path.join(f.root, 'scripts/android-debug-cached.sh'), [], {
    encoding: 'utf8',
    env: { NODE_ENV: 'test', PATH: `${f.bin}:${process.env.PATH}`, HOME: f.root },
  });
  const calls = fs.existsSync(f.log) ? fs.readFileSync(f.log, 'utf8').trim().split('\n') : [];
  fs.rmSync(f.root, { recursive: true, force: true });
  return { status: result.status, stderr: result.stderr, calls };
}

describe('a device build the host has not stored', () => {
  it('builds in a container on a host set up for them and installs from the host', () => {
    const { status, calls } = run(fixture({ containers: true }));
    expect(status).toBe(0);
    expect(calls).toEqual([
      'cache fetch',
      'container ABI=x86_64 --out android/app/build/outputs/apk/debug --pass APP_VARIANT ' +
        '--pass VELOQRS_RUST_PROFILE --pass VELOQRS_CARGO_FEATURES --pass VELOQ_BUILD_ABI ' +
        '-- npm run android:debug',
      'cache store',
      'install debug',
    ]);
  });

  it('builds on the host where no container is set up, and says so', () => {
    const { status, stderr, calls } = run(fixture({ containers: false }));
    expect(status).toBe(0);
    expect(calls).toEqual([
      'cache fetch',
      'host npm run android:debug',
      'cache store',
      'install debug',
    ]);
    expect(stderr).toMatch(/no build container/);
  });
});
