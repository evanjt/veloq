// Scenario: the release build is run in stages with a packet capture, and the names it asked for
// are compared with a list per stage.
// Expected behaviour: an unlisted name fails and is named, a listed name passes, and a lookup in a
// stage that lists nothing fails.
import { execFileSync, spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { gitFreeEnv } from '../__shared__/gitFixture';

const MODULE = path.resolve(__dirname, '../../../scripts/lib/egress.mjs');

function run<T>(call: string, ...args: unknown[]): T {
  const program = `import * as m from ${JSON.stringify(MODULE)};
console.log(JSON.stringify(m.${call}(...${JSON.stringify(args)})));`;
  return JSON.parse(
    execFileSync('node', ['--input-type=module', '-e', program], {
      encoding: 'utf8',
      env: gitFreeEnv(),
    })
  );
}

const namesFromTcpdump = (text: string) => run<string[]>('namesFromTcpdump', text);
const compareEgress = (observed: object, allowed: object) =>
  run<{ stage: string; name: string }[]>('compareEgress', observed, allowed);

const missingEgress = (observed: object, allowed: object) =>
  run<{ stage: string; reason: string }[]>('missingEgress', observed, allowed);

const baseline = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, '../../../scripts/baselines/egress-hosts.json'), 'utf8')
);

const capture = [
  '10:00:01.000 IP 192.0.2.15.5353 > 192.0.2.3.53: 1+ A? exp.host. (26)',
  '10:00:01.001 IP 192.0.2.15.5354 > 192.0.2.3.53: 2+ AAAA? Auth.Veloq.fit. (30)',
  '10:00:01.002 IP 192.0.2.3.53 > 192.0.2.15.5353: 1 1/0/0 A 1.2.3.4 (42)',
  '10:00:01.003 IP 192.0.2.15.5355 > 192.0.2.3.53: 3+ A? exp.host. (26)',
].join('\n');

describe('namesFromTcpdump', () => {
  it('lists each asked name once, lower-cased, without the trailing dot', () => {
    expect(namesFromTcpdump(capture)).toEqual(['auth.veloq.fit', 'exp.host']);
  });
});

describe('compareEgress', () => {
  const allowed = {
    shared: ['*.google.com'],
    stages: { first: [], demo: ['auth.veloq.fit'] },
  };

  it('passes names the stage and the shared list allow', () => {
    expect(
      compareEgress({ first: ['time.google.com'], demo: ['auth.veloq.fit'] }, allowed)
    ).toEqual([]);
  });

  it('names an unlisted host and the stage it appeared in', () => {
    expect(compareEgress({ first: ['exp.host'], demo: [] }, allowed)).toEqual([
      { stage: 'first', name: 'exp.host' },
    ]);
  });

  it('does not let one stage borrow the names of another', () => {
    expect(compareEgress({ first: ['auth.veloq.fit'] }, allowed)).toEqual([
      { stage: 'first', name: 'auth.veloq.fit' },
    ]);
  });

  it('does not match a suffix wildcard against its bare parent or a lookalike', () => {
    const found = compareEgress({ first: ['google.com', 'evilgoogle.com'] }, allowed);
    expect(found.map((f) => f.name)).toEqual(['google.com', 'evilgoogle.com']);
  });
});

describe('the committed baseline', () => {
  it('reports a Google host it does not list by name, in the scanner stage', () => {
    const found = compareEgress({ scanner: ['firebaselogging.googleapis.com'] }, baseline);
    expect(found).toEqual([{ stage: 'scanner', name: 'firebaselogging.googleapis.com' }]);
  });

  it('lists no wildcard among the names every stage may ask for', () => {
    expect(baseline.shared.filter((p: string) => p.startsWith('*'))).toEqual([]);
  });
});

describe('missingEgress', () => {
  it('fails when the map stage saw none of its own hosts', () => {
    const missing = missingEgress({ 'first-launch': ['time.android.com'], map: [] }, baseline);
    expect(missing.map((m) => m.stage)).toEqual(['map']);
  });

  it('fails when the whole capture holds no lookup', () => {
    const missing = missingEgress({ 'first-launch': [], map: [], scanner: [] }, baseline);
    expect(missing.map((m) => m.stage)).toEqual(['*', 'map']);
  });

  it('passes when the map stage saw one of its hosts', () => {
    expect(missingEgress({ map: ['tiles.maptiler.com'] }, baseline)).toEqual([]);
  });
});

describe('nightly-egress lane', () => {
  const SCRIPT = path.resolve(__dirname, '../../../scripts/nightly-egress.sh');

  // A host whose shared emulator already runs another image: the stub boot refuses unless asked
  // for a dedicated emulator, and the stub npm ends the run right after the boot.
  function lane(alreadyRunning: boolean) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'egress-lane-'));
    const bin = path.join(dir, 'bin');
    fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
    fs.mkdirSync(bin);
    fs.copyFileSync(SCRIPT, path.join(dir, 'scripts/nightly-egress.sh'));
    const stub = (file: string, body: string) =>
      fs.writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    stub(
      path.join(dir, 'scripts/boot-emulator.sh'),
      [
        '[ "${VELOQ_EMULATOR_DEDICATED:-}" = 1 ] || { echo "this host runs one emulator at a time" >&2; exit 3; }',
        'echo packets > "$3"',
        'echo emulator-5562',
      ].join('\n')
    );
    stub(path.join(dir, 'scripts/with-device-lock.sh'), 'VELOQ_DEVICE_LOCK_HELD=1 exec "$@"');
    stub(path.join(bin, 'tcpdump'), 'exit 0');
    stub(path.join(bin, 'npm'), 'exit 7');
    stub(
      path.join(bin, 'adb'),
      [
        `if [ "$1" = devices ]; then echo "List of devices attached"; ${
          alreadyRunning ? 'printf "emulator-5562\\tdevice\\n"' : 'true'
        }; exit 0; fi`,
        `echo "$*" >> "${dir}/adb.log"`,
      ].join('\n')
    );
    const run = spawnSync('sh', [path.join(dir, 'scripts/nightly-egress.sh')], {
      cwd: dir,
      encoding: 'utf8',
      env: { ...gitFreeEnv(), PATH: `${bin}:${process.env.PATH}` },
    });
    const log = fs.existsSync(path.join(dir, 'adb.log'))
      ? fs.readFileSync(path.join(dir, 'adb.log'), 'utf8')
      : '';
    fs.rmSync(dir, { recursive: true, force: true });
    return { status: run.status, log };
  }

  it('boots its own emulator when the shared one runs another image, and stops it on exit', () => {
    const run = lane(false);
    expect(run.status).toBe(7);
    expect(run.log).toContain('-s emulator-5562 emu kill');
  });

  it('leaves an emulator it found already running to its owner', () => {
    const run = lane(true);
    expect(run.status).toBe(7);
    expect(run.log).not.toContain('emu kill');
  });
});
