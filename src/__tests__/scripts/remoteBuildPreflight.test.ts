/**
 * Scenario: the remote build host keeps one cargo target cache per tree, each
 * 8 to 20 GB, and nothing removed them, so its root disk filled and every run
 * failed partway through a toolchain install or a package extract.
 *
 * Expected behaviour: before a run, below a free-space floor, the caches idle
 * longer than the age limit are pruned oldest first until free space reaches a
 * high-water mark, never one a running container holds and never the tree
 * being run. When pruning cannot lift free space over the floor the run is
 * refused, naming the largest idle caches, and no container starts. Each tree
 * is keyed on the machine it is sent from as well as its directory name, so
 * two machines with a tree of the same name never share a build directory.
 */

import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const { planPreflight } = require('../../../scripts/lib/remote-build-prune.js');

const GB = 1024 ** 3;
const HOUR = 3600;
const NOW = 1_800_000_000;
const LIMITS = {
  floor: 30 * GB,
  mark: 80 * GB,
  maxIdle: 24 * HOUR,
  now: NOW,
  self: 'orchard-slot2',
};

const slot = (name: string, sizeGb: number, idleHours: number, busy = false) => ({
  name,
  size: sizeGb * GB,
  lastWrite: NOW - idleHours * HOUR,
  busy,
});

describe('planPreflight', () => {
  it('prunes idle caches oldest first until the mark is reached, never a busy one', () => {
    const slots = [
      slot('orchard-slot5', 18, 30),
      slot('orchard-slot6', 20, 500, true),
      slot('orchard-slot7', 15, 90),
      slot('orchard-slot8', 12, 48),
      slot('orchard-slot9', 30, 26),
    ];
    const plan = planPreflight({ ...LIMITS, free: 10 * GB, slots });
    // 10 + 15 (90 h) + 12 (48 h) + 18 (30 h) = 55, + 30 (26 h) = 85 reaches 80.
    expect(plan.prune).toEqual([
      'orchard-slot7',
      'orchard-slot8',
      'orchard-slot5',
      'orchard-slot9',
    ]);
    expect(plan.refuse).toBeNull();
  });

  it('stops as soon as the mark is reached', () => {
    const slots = [slot('orchard-slot7', 52, 90), slot('orchard-slot8', 40, 48)];
    expect(planPreflight({ ...LIMITS, free: 29 * GB, slots }).prune).toEqual(['orchard-slot7']);
  });

  it('never selects a cache younger than the age limit or the tree being run', () => {
    const slots = [
      slot('orchard-slot2', 40, 300),
      slot('orchard-slot3', 40, 23),
      slot('orchard-slot4', 5, 25),
    ];
    const plan = planPreflight({ ...LIMITS, free: 20 * GB, slots });
    expect(plan.prune).toEqual(['orchard-slot4']);
    expect(plan.refuse).toMatch(/25\.0 GB free/);
    expect(plan.refuse).toMatch(/orchard-slot3 40\.0 GB idle 23 h/);
    expect(plan.refuse).not.toMatch(/orchard-slot[24] /);
  });

  it('refuses, naming the largest idle caches, when nothing is prunable below the floor', () => {
    const slots = [
      slot('orchard-slot3', 9, 2),
      slot('orchard-slot4', 19, 5),
      slot('orchard-slot5', 40, 1, true),
    ];
    const plan = planPreflight({ ...LIMITS, free: 2 * GB, slots });
    expect(plan.prune).toEqual([]);
    expect(plan.refuse).toMatch(/2\.0 GB free/);
    expect(plan.refuse).toMatch(/orchard-slot4 19\.0 GB idle 5 h/);
    expect(plan.refuse).toMatch(/orchard-slot3 9\.0 GB idle 2 h/);
    expect(plan.refuse!.indexOf('orchard-slot4')).toBeLessThan(
      plan.refuse!.indexOf('orchard-slot3')
    );
    expect(plan.refuse).not.toMatch(/orchard-slot5/);
  });

  it('prunes what it can and still refuses when that leaves free space under the floor', () => {
    const slots = [slot('orchard-slot3', 5, 50), slot('orchard-slot4', 19, 5)];
    const plan = planPreflight({ ...LIMITS, free: 2 * GB, slots });
    expect(plan.prune).toEqual(['orchard-slot3']);
    expect(plan.refuse).toMatch(/7\.0 GB free/);
    expect(plan.refuse).toMatch(/orchard-slot4/);
  });
});

/*
 * remote-lanes.sh: the landing gate and the canary run on the machine that lands, which also runs
 * the job slots. The script pushes the candidate commit and its engine submodule pin to a warm tree
 * on the named host, runs the gate there with the same environment and exits with the remote
 * status. When the host cannot be reached before the run starts, the gate runs locally and the log
 * says so.
 */
const SCRIPT = path.resolve(__dirname, '../../../scripts/remote-lanes.sh');
const COMMIT = '1111111111111111111111111111111111111111';
const PIN = '2222222222222222222222222222222222222222';

let dir: string;

function stub(name: string, body: string) {
  const file = path.join(dir, 'bin', name);
  fs.writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
}

function run(env: Record<string, string>, args: string[] = []) {
  const result = spawnSync('sh', [SCRIPT, ...args], {
    encoding: 'utf8',
    env: {
      NODE_ENV: 'test',
      PATH: `${path.join(dir, 'bin')}:/usr/bin:/bin`,
      HOME: dir,
      VELOQ_LANES_GATE: path.join(dir, 'gate.sh'),
      ...env,
    },
  });
  const log = spawnSync('cat', [path.join(dir, 'calls.log')], { encoding: 'utf8' }).stdout;
  const calls = log.split('\n').filter(Boolean);
  return { ...result, calls };
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'remote-lanes-'));
  fs.mkdirSync(path.join(dir, 'bin'));
  fs.writeFileSync(path.join(dir, 'gate.sh'), '#!/bin/sh\necho "local gate $*"\nexit 7\n', {
    mode: 0o755,
  });
  stub(
    'git',
    `echo "git $*" >> "${dir}/calls.log"
case "$*" in
  *"rev-parse FETCH_HEAD"*) echo "\${REMOTE_HEAD:-${COMMIT}}" ;;
  *merge-base*) exit "\${NOT_DESCENDANT:-0}" ;;
  *rev-parse*) echo ${COMMIT} ;;
  *ls-tree*) printf '160000 commit ${PIN}\\tmodules/veloqrs/rust/tracematch\\n' ;;
esac
exit 0`
  );
});

afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('remote-lanes.sh', () => {
  it.each([0, 1, 5])('pushes the commit and its pin, runs the gate there, exits %i', (status) => {
    stub(
      'ssh',
      `echo "ssh $*" >> "${dir}/calls.log"\ncase "$*" in *land-gate*) exit ${status} ;; esac\nexit 0`
    );
    const r = run(
      { VELOQ_LANES_HOST: 'build-host', VELOQ_LAND_BASE: 'abc', VELOQ_STEP_TIMEOUT: '1800' },
      ['--canary']
    );
    expect(r.status).toBe(status);
    expect(r.calls.some((c) => c.startsWith('git push') && c.includes(COMMIT))).toBe(true);
    expect(r.calls.some((c) => c.startsWith('git') && c.includes('push') && c.includes(PIN))).toBe(
      true
    );
    const gateCall = r.calls.find((c) => c.startsWith('ssh') && c.includes('land-gate'));
    expect(gateCall).toContain('build-host');
    expect(gateCall).toContain('--canary');
    expect(gateCall).toContain("VELOQ_LAND_BASE='abc'");
    expect(gateCall).toContain("VELOQ_STEP_TIMEOUT='1800'");
    expect(r.stdout).not.toContain('local gate');
  });

  it('forwards the fast gate setting to the host gate', () => {
    stub('ssh', `echo "ssh $*" >> "${dir}/calls.log"\nexit 0`);
    const r = run({ VELOQ_LANES_HOST: 'build-host', VELOQ_GATE_LANES: 'fast' });
    expect(r.status).toBe(0);
    const gateCall = r.calls.find((c) => c.startsWith('ssh') && c.includes('land-gate'));
    expect(gateCall).toContain("VELOQ_GATE_LANES='fast'");
  });

  it('does not set the fast gate setting on the host when the caller does not', () => {
    stub('ssh', `echo "ssh $*" >> "${dir}/calls.log"\nexit 0`);
    const r = run({ VELOQ_LANES_HOST: 'build-host' });
    expect(r.status).toBe(0);
    const gateCall = r.calls.find((c) => c.startsWith('ssh') && c.includes('land-gate'));
    expect(gateCall).not.toContain('VELOQ_GATE_LANES');
  });

  describe('commits the gate makes on the host', () => {
    const GATE_COMMIT = '3333333333333333333333333333333333333333';
    const passingGate = () => stub('ssh', `echo "ssh $*" >> "${dir}/calls.log"\nexit 0`);

    it('fast-forwards the local worktree to a commit the gate added', () => {
      passingGate();
      const r = run({ VELOQ_LANES_HOST: 'build-host', REMOTE_HEAD: GATE_COMMIT });
      expect(r.status).toBe(0);
      expect(r.calls).toContain(`git merge -q --ff-only ${GATE_COMMIT}`);
    });

    it('leaves the worktree at the candidate when the host HEAD did not move', () => {
      passingGate();
      const r = run({ VELOQ_LANES_HOST: 'build-host' });
      expect(r.status).toBe(0);
      expect(r.calls.some((c) => c.startsWith('git merge -q'))).toBe(false);
    });

    it('fails when the host HEAD does not descend from the candidate', () => {
      passingGate();
      const r = run({
        VELOQ_LANES_HOST: 'build-host',
        REMOTE_HEAD: GATE_COMMIT,
        NOT_DESCENDANT: '1',
      });
      expect(r.status).not.toBe(0);
      expect(r.stderr).toMatch(/does not descend/);
      expect(r.calls.some((c) => c.startsWith('git merge -q'))).toBe(false);
    });

    it('brings nothing back when the gate fails', () => {
      stub(
        'ssh',
        `echo "ssh $*" >> "${dir}/calls.log"\ncase "$*" in *land-gate*) exit 5 ;; esac\nexit 0`
      );
      const r = run({ VELOQ_LANES_HOST: 'build-host', REMOTE_HEAD: GATE_COMMIT });
      expect(r.status).toBe(5);
      expect(r.calls.some((c) => c.startsWith('git fetch'))).toBe(false);
    });
  });

  it('runs the gate locally and says so when the host cannot be reached', () => {
    stub('ssh', `echo "ssh $*" >> "${dir}/calls.log"\nexit 255`);
    const r = run({ VELOQ_LANES_HOST: 'build-host' }, ['--canary']);
    expect(r.stdout).toContain('local gate --canary');
    expect(r.stderr + r.stdout).toMatch(/build-host unreachable.*running locally/);
    expect(r.status).toBe(7);
  });

  it('runs locally when no host is named', () => {
    stub('ssh', 'exit 99');
    const r = run({});
    expect(r.stdout).toContain('local gate');
    expect(r.calls.filter((c) => c.startsWith('ssh'))).toEqual([]);
    expect(r.status).toBe(7);
  });

  describe('the oauth-proxy install on the host', () => {
    let lanes: string;
    let lock: string;
    let proxyModules: string;

    // The remote command runs in a local shell, so the install it makes is observed directly.
    function runOnHost() {
      stub('ssh', `echo "ssh $*" >> "${dir}/calls.log"\nfor last; do :; done\nsh -c "$last"`);
      return run({ VELOQ_LANES_HOST: 'build-host', VELOQ_LANES_DIR: lanes });
    }

    beforeEach(() => {
      lanes = path.join(dir, 'lanes');
      proxyModules = path.join(lanes, 'oauth-proxy', 'node_modules');
      lock = path.join(lanes, 'oauth-proxy', 'package-lock.json');
      fs.mkdirSync(path.join(lanes, 'node_modules'), { recursive: true });
      fs.mkdirSync(path.join(lanes, 'scripts'));
      fs.writeFileSync(path.join(lanes, 'scripts', 'land-gate.sh'), '#!/bin/sh\nexit 0\n', {
        mode: 0o755,
      });
      fs.mkdirSync(path.join(lanes, 'oauth-proxy'));
      fs.writeFileSync(lock, '{"lockfileVersion":3,"packages":{}}\n');
      stub(
        'npm',
        `echo "npm $* in $(basename "$(pwd)")" >> "${dir}/calls.log"\nmkdir -p node_modules`
      );
    });

    it('installs the proxy packages when its node_modules is absent', () => {
      const r = runOnHost();
      expect(r.status).toBe(0);
      expect(r.calls).toContain('npm ci --no-audit --no-fund in oauth-proxy');
      expect(fs.existsSync(path.join(proxyModules, '.veloq-lock'))).toBe(true);
    });

    it('skips the install when its node_modules was made from the current lockfile', () => {
      fs.mkdirSync(proxyModules, { recursive: true });
      fs.copyFileSync(lock, path.join(proxyModules, '.veloq-lock'));
      const r = runOnHost();
      expect(r.status).toBe(0);
      expect(r.calls.some((c) => c.startsWith('npm'))).toBe(false);
    });

    it('installs again when the lockfile changed since its node_modules was made', () => {
      fs.mkdirSync(proxyModules, { recursive: true });
      fs.writeFileSync(path.join(proxyModules, '.veloq-lock'), '{"packages":{}}\n');
      const r = runOnHost();
      expect(r.status).toBe(0);
      expect(r.calls).toContain('npm ci --no-audit --no-fund in oauth-proxy');
    });
  });
});
