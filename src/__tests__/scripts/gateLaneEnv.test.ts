/**
 * Scenario: the gate's test lanes inherited the machine's global git config, which CI does not
 * have, and ran Jest and cargo at a width the free memory could not hold, so the OOM killer ended
 * them and the build was blamed.
 * Expected behaviour: a lane started through `scripts/gate-lane-env.sh` sees an empty global git
 * config and workers capped from the free memory. A lane log that shows a memory kill is reported
 * by `scripts/gate-oom.sh`, and an ordinary failure is not.
 */

import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { gitFreeEnv } from '../__shared__/gitFixture';

const ROOT = resolve(__dirname, '../../..');

function lane(freeMb: string, extra: Record<string, string> = {}) {
  const inherited: NodeJS.ProcessEnv = { ...process.env };
  delete inherited.JEST_WORKERS;
  delete inherited.CARGO_BUILD_JOBS;
  delete inherited.GUARD_WORKERS;
  const printed = 'echo "$GIT_CONFIG_GLOBAL $JEST_WORKERS $CARGO_BUILD_JOBS $GUARD_WORKERS"';
  return spawnSync('sh', [join(ROOT, 'scripts/gate-lane-env.sh'), 'sh', '-c', printed], {
    env: { ...gitFreeEnv(inherited), VELOQ_FREE_MB: freeMb, ...extra },
    encoding: 'utf8',
  });
}

describe('gate lane environment', () => {
  it('runs a lane with no global git config', () => {
    const [config] = lane('64000').stdout.trim().split(' ');
    expect(config).toBe('/dev/null');
  });

  it('caps cargo jobs from the free memory, and Jest workers at twelve', () => {
    const [, jest, cargo] = lane('64000').stdout.trim().split(' ');
    expect([jest, cargo]).toEqual(['12', '8']);
    const [, scarceJest, scarceCargo] = lane('2500').stdout.trim().split(' ');
    expect([scarceJest, scarceCargo]).toEqual(['2', '2']);
    const [, floorJest, floorCargo] = lane('100').stdout.trim().split(' ');
    expect([floorJest, floorCargo]).toEqual(['1', '1']);
  });

  it('sizes Jest workers at 1,150 MB free each, up to twelve', () => {
    const [, bigJest] = lane('20000').stdout.trim().split(' ');
    expect(bigJest).toBe('12');
    const [, midJest] = lane('4700').stdout.trim().split(' ');
    expect(midJest).toBe('4');
    const [, smallJest] = lane('2000').stdout.trim().split(' ');
    expect(smallJest).toBe('1');
  });

  it('runs eight guards at once, and keeps a guard width the caller set', () => {
    const [, , , guards] = lane('64000').stdout.trim().split(' ');
    expect(guards).toBe('8');
    const [, , , kept] = lane('64000', { GUARD_WORKERS: '3' }).stdout.trim().split(' ');
    expect(kept).toBe('3');
  });

  it('keeps a width the caller already set', () => {
    const [, jest] = lane('64000', { JEST_WORKERS: '2' }).stdout.trim().split(' ');
    expect(jest).toBe('2');
  });
});

describe('gate-oom.sh', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gate-oom-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  function oom(log: string, status: number): number | null {
    const path = join(dir, 'lane.log');
    writeFileSync(path, log);
    return spawnSync('sh', [join(ROOT, 'scripts/gate-oom.sh'), path, String(status)], {
      env: gitFreeEnv(),
    }).status;
  }

  it('reports a SIGKILL exit and a killed worker as memory', () => {
    expect(oom('', 137)).toBe(0);
    expect(
      oom('Jest worker encountered 4 child process exceptions\nsignal: 9 (SIGKILL)\n', 1)
    ).toBe(0);
    expect(oom('error: could not compile `x`\nrustc-LLVM ERROR: out of memory\n', 101)).toBe(0);
  });

  it('does not report an ordinary failing test', () => {
    expect(oom('FAIL src/a.test.ts\n  ● it works\n', 1)).toBe(1);
  });
});
