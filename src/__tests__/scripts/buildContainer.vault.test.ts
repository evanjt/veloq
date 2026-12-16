/**
 * Scenario: a build runs in a fresh container started from a warm image, so
 * the host keeps no target directory, no daemon and no memory it did not
 * agree to.
 *
 * Expected behaviour: the runner starts from the warm tag of the tree's native
 * fingerprint and from the toolchain layer when none exists, passes the
 * host's memory and CPU caps to the container, mounts nothing writable but
 * the worktree and the container is removed after the command. Inside the
 * container only the files the command names are copied back to the worktree.
 */
import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

import { gitFreeEnv } from '../__shared__/gitFixture';

const projectRoot = path.join(__dirname, '../../..');
const entry = path.join(projectRoot, 'scripts/lib/build-container-entry.sh');
const lib = require('../../../scripts/lib/build-container.js');

const FINGERPRINT = '0123456789abcdef01234567';

describe('choosing the image a build starts from', () => {
  const toolchain = 'registry.example/builds/toolchain:pins1';

  it('starts from the warm tag of the native fingerprint when the host holds it', () => {
    const chosen = lib.chooseImage({
      fingerprint: FINGERPRINT,
      localImages: [`veloq-build:warm-${FINGERPRINT}`, 'veloq-build:warm-ffffffffffffffffffffffff'],
      toolchain,
    });
    expect(chosen).toEqual({ image: `veloq-build:warm-${FINGERPRINT}`, layer: 'warm' });
  });

  it('starts from the newest warm image of another fingerprint before a cold toolchain layer', () => {
    const chosen = lib.chooseImage({
      fingerprint: FINGERPRINT,
      localImages: [
        'veloq-build:toolchain-pins1',
        'veloq-build:warm-eeeeeeeeeeeeeeeeeeeeeeee',
        'veloq-build:warm-ffffffffffffffffffffffff',
      ],
      toolchain,
      localToolchain: 'veloq-build:toolchain-pins1',
    });
    expect(chosen).toEqual({
      image: 'veloq-build:warm-eeeeeeeeeeeeeeeeeeeeeeee',
      layer: 'warm, another fingerprint',
    });
  });

  it('orders the host’s images newest first from the listing Docker prints', () => {
    const listing = [
      '2026-01-01 10:00:00 +0000 UTC|veloq-build:warm-aaaaaaaaaaaaaaaaaaaaaaaa',
      '2026-03-01 10:00:00 +0000 UTC|veloq-build:warm-cccccccccccccccccccccccc',
      '2026-02-01 10:00:00 +0000 UTC|veloq-build:toolchain-pins1',
      '',
    ].join('\n');
    expect(lib.newestFirst(listing)).toEqual([
      'veloq-build:warm-cccccccccccccccccccccccc',
      'veloq-build:toolchain-pins1',
      'veloq-build:warm-aaaaaaaaaaaaaaaaaaaaaaaa',
    ]);
  });

  it('prefers the toolchain layer the host built over the published one', () => {
    const chosen = lib.chooseImage({
      fingerprint: FINGERPRINT,
      localImages: ['veloq-build:toolchain-pins1'],
      toolchain,
      localToolchain: 'veloq-build:toolchain-pins1',
    });
    expect(chosen).toEqual({ image: 'veloq-build:toolchain-pins1', layer: 'toolchain' });
  });

  it('falls back to the toolchain layer when the host holds no image', () => {
    expect(lib.chooseImage({ fingerprint: FINGERPRINT, localImages: [], toolchain }).layer).toBe(
      'toolchain'
    );
  });

  it('refuses a fingerprint that is not a lowercase hex word', () => {
    expect(() => lib.warmTag('../latest')).toThrow(/fingerprint/);
    expect(() => lib.warmTag('')).toThrow(/fingerprint/);
  });
});

describe('capping the warm images a host holds', () => {
  const images = [
    { tag: 'veloq-build:warm-aaaaaaaa', createdAt: '2026-12-01 10:00:00' },
    { tag: 'veloq-build:warm-bbbbbbbb', createdAt: '2026-12-03 10:00:00' },
    { tag: 'veloq-build:warm-cccccccc', createdAt: '2026-12-02 10:00:00' },
    { tag: 'veloq-build:toolchain-pins1', createdAt: '2026-11-01 10:00:00' },
  ];

  it('holds one warm image by default, the one just built, and removes the others', () => {
    expect(lib.DEFAULT_WARM_KEEP).toBe(1);
    expect(lib.warmTagsToRemove(images, 'veloq-build:warm-aaaaaaaa')).toEqual([
      'veloq-build:warm-bbbbbbbb',
      'veloq-build:warm-cccccccc',
    ]);
  });

  it('keeps the newest N warm images and the one just built', () => {
    expect(lib.warmTagsToRemove(images, 'veloq-build:warm-aaaaaaaa', 2)).toEqual([
      'veloq-build:warm-cccccccc',
    ]);
  });

  it('never removes a toolchain layer', () => {
    expect(lib.warmTagsToRemove(images, 'veloq-build:warm-bbbbbbbb', 1)).not.toContain(
      'veloq-build:toolchain-pins1'
    );
  });

  it('refuses a keep count that is not a whole number of at least one', () => {
    expect(() => lib.warmTagsToRemove(images, 'veloq-build:warm-aaaaaaaa', 0)).toThrow(/keep/);
    expect(() => lib.warmTagsToRemove(images, 'veloq-build:warm-aaaaaaaa', 1.5)).toThrow(/keep/);
  });
});

describe('the caps a host sets', () => {
  it('reads memory and CPUs from the host setting', () => {
    expect(lib.readLimits({}, JSON.stringify({ memory: '12g', cpus: 6 }))).toEqual({
      memory: '12g',
      cpus: '6',
    });
  });

  it('lets the environment replace the setting', () => {
    const limits = lib.readLimits(
      { VELOQ_BUILD_MEMORY: '8g', VELOQ_BUILD_CPUS: '4' },
      JSON.stringify({ memory: '12g', cpus: 6 })
    );
    expect(limits).toEqual({ memory: '8g', cpus: '4' });
  });

  it('refuses to run uncapped when the host sets nothing', () => {
    expect(() => lib.readLimits({}, null)).toThrow(/memory/);
    expect(() => lib.readLimits({}, JSON.stringify({ memory: '12g' }))).toThrow(/cpus/);
  });

  it('refuses a cap Docker would read as something else', () => {
    expect(() => lib.readLimits({}, JSON.stringify({ memory: '12 gb', cpus: 4 }))).toThrow(
      /memory/
    );
    expect(() => lib.readLimits({}, JSON.stringify({ memory: '12g', cpus: '0' }))).toThrow(/cpus/);
    expect(() => lib.readLimits({}, '{not json')).toThrow(/setting/);
  });
});

describe('the cores a build is given', () => {
  it('gives the first build the first block of cores the size of its cap', () => {
    expect(lib.cpusetFor('8', 32, 0)).toBe('0-7');
  });

  it('gives a build started beside others the next block, so they do not share', () => {
    expect(lib.cpusetFor('8', 32, 1)).toBe('8-15');
    expect(lib.cpusetFor('8', 32, 3)).toBe('24-31');
  });

  it('wraps round when more builds run than the host has blocks', () => {
    expect(lib.cpusetFor('8', 32, 4)).toBe('0-7');
    expect(lib.cpusetFor('12', 32, 2)).toBe('0-11');
  });

  it('rounds a fractional cap up to whole cores', () => {
    expect(lib.cpusetFor('2.5', 32, 0)).toBe('0-2');
  });

  it('gives every core when the cap is the host or more', () => {
    expect(lib.cpusetFor('48', 32, 1)).toBe('0-31');
  });
});

describe('whether a host is set up for build containers', () => {
  const nowhere = { VELOQ_BUILD_CONTAINER_SETTING: '/nonexistent/build-container.json' };

  it('is not when the host sets no caps, and Docker is not asked', () => {
    const docker = jest.fn(() => true);
    expect(lib.setUp(nowhere, docker)).toBe(false);
    expect(docker).not.toHaveBeenCalled();
  });

  it('is when the caps are set and Docker answers', () => {
    const env = { ...nowhere, VELOQ_BUILD_MEMORY: '12g', VELOQ_BUILD_CPUS: '6' };
    expect(lib.setUp(env, () => true)).toBe(true);
  });

  it('is not when Docker does not answer', () => {
    const env = { ...nowhere, VELOQ_BUILD_MEMORY: '12g', VELOQ_BUILD_CPUS: '6' };
    expect(lib.setUp(env, () => false)).toBe(false);
  });
});

describe('the container the runner starts', () => {
  const base = {
    image: `veloq-build:warm-${FINGERPRINT}`,
    worktree: '/work/tree',
    limits: { memory: '12g', cpus: '6' },
    outputs: ['android/app/build/outputs/apk/debug/app-debug.apk'],
    command: ['npm', 'run', 'android:debug'],
    gitCommon: '/work/main/.git',
    env: {},
  };

  it('is removed after the command and capped in memory with no swap and in CPUs', () => {
    const args: string[] = lib.dockerArgs(base);
    expect(args.slice(0, 2)).toEqual(['run', '--rm']);
    expect(args).toEqual(expect.arrayContaining(['--memory', '12g', '--memory-swap', '12g']));
    expect(args).toEqual(expect.arrayContaining(['--cpus', '6']));
    const tail = [base.image, 'sh', '/entry.sh', '--', ...base.command];
    expect(args.slice(-tail.length)).toEqual(tail);
  });

  it('shows the build only as many cores as its cap, so tools that count cores size to it', () => {
    const args: string[] = lib.dockerArgs({ ...base, cpuset: '6-11' });
    expect(args).toEqual(expect.arrayContaining(['--cpuset-cpus', '6-11']));
  });

  it('sizes compiler parallelism to the memory cap, so a native build is not killed for memory', () => {
    const args: string[] = lib.dockerArgs(base);
    expect(args).toEqual(expect.arrayContaining(['-e', 'CARGO_BUILD_JOBS=1']));
    expect(args).toEqual(expect.arrayContaining(['-e', 'CMAKE_BUILD_PARALLEL_LEVEL=1']));
    expect(args).toEqual(expect.arrayContaining(['-e', 'VELOQ_BUILD_NINJA_JOBS=1']));
  });

  it('leaves room in the memory cap for the Gradle JVMs, which the kernel kills first', () => {
    const tight: string[] = lib.dockerArgs({ ...base, limits: { memory: '9g', cpus: '8' } });
    expect(tight).toContain('CARGO_BUILD_JOBS=1');
    const roomy: string[] = lib.dockerArgs({ ...base, limits: { memory: '24g', cpus: '8' } });
    expect(roomy).toContain('CARGO_BUILD_JOBS=5');
  });

  it('keeps the compilers and the JVMs inside a 16g cap while two emulators hold the host', () => {
    const width = (memory: string) =>
      Number(
        lib
          .dockerArgs({ ...base, limits: { memory, cpus: '8' } })
          .find((a: string) => a.startsWith('CARGO_BUILD_JOBS='))
          .split('=')[1]
      );
    const gib = 1024 ** 3;
    // Cargo and CMake each run that many compilers at about 3 GB while the Gradle
    // daemon (4 GB heap, metaspace) and the Kotlin daemon hold the rest of the cap.
    expect(width('16g') * 3 * gib + 8 * gib).toBeLessThanOrEqual(16 * gib);
  });

  it('never runs more compilers than its CPU cap, and at least one', () => {
    const few: string[] = lib.dockerArgs({ ...base, limits: { memory: '64g', cpus: '2' } });
    expect(few).toContain('CARGO_BUILD_JOBS=2');
    const small: string[] = lib.dockerArgs({ ...base, limits: { memory: '2g', cpus: '8' } });
    expect(small).toContain('CARGO_BUILD_JOBS=1');
  });

  it('keeps a width the caller passes', () => {
    const args: string[] = lib.dockerArgs({
      ...base,
      env: { CARGO_BUILD_JOBS: '3', CMAKE_BUILD_PARALLEL_LEVEL: '4' },
      passEnv: ['CARGO_BUILD_JOBS', 'CMAKE_BUILD_PARALLEL_LEVEL'],
    });
    expect(args.filter((a) => a.startsWith('CARGO_BUILD_JOBS='))).toEqual(['CARGO_BUILD_JOBS=3']);
    expect(args).toContain('VELOQ_BUILD_NINJA_JOBS=4');
  });

  it('mounts the worktree for the copy back and the git directory read-only', () => {
    const args: string[] = lib.dockerArgs(base);
    const mounts = args.filter((_, i) => args[i - 1] === '-v');
    expect(mounts).toContain('/work/tree:/src');
    expect(mounts).toContain('/work/main/.git:/work/main/.git:ro');
    expect(mounts).toContain(`${entry}:/entry.sh:ro`);
    expect(mounts.filter((m) => !m.endsWith(':ro'))).toEqual(['/work/tree:/src']);
  });

  it('builds as the image’s owner and hands what it copies back to the host user', () => {
    const args: string[] = lib.dockerArgs({ ...base, owner: '1000:1000' });
    expect(args).not.toContain('--user');
    expect(args).toEqual(expect.arrayContaining(['-e', 'VELOQ_BUILD_OWNER=1000:1000']));
    expect(args).toContain('GIT_CONFIG_VALUE_0=*');
  });

  it('refuses an owner that is not a uid and gid', () => {
    expect(() => lib.dockerArgs({ ...base, owner: 'build' })).toThrow(/owner/);
  });

  it('names the outputs to copy back and nothing else', () => {
    const args: string[] = lib.dockerArgs(base);
    expect(args).toContain(`VELOQ_BUILD_OUTPUTS=${base.outputs[0]}`);
  });

  it('names the git directory of the worktree for the build to read', () => {
    const args: string[] = lib.dockerArgs({ ...base, gitDir: '/work/main/.git/worktrees/tree' });
    expect(args).toEqual(
      expect.arrayContaining(['-e', 'VELOQ_BUILD_GITDIR=/work/main/.git/worktrees/tree'])
    );
  });

  it('mounts a corpus read-only at run time and bakes none in', () => {
    const args: string[] = lib.dockerArgs({
      ...base,
      env: { TRACEMATCH_CORPUS: '/data/corpus' },
    });
    expect(args).toContain('/data/corpus:/corpus:ro');
    expect(args).toContain('TRACEMATCH_CORPUS=/corpus');
  });

  it('passes no host environment but the names it is told to', () => {
    const args: string[] = lib.dockerArgs({
      ...base,
      env: { APP_VARIANT: 'dev', GOOGLE_SECRET: 'x' },
      passEnv: ['APP_VARIANT'],
    });
    expect(args).toContain('APP_VARIANT=dev');
    expect(args.join(' ')).not.toContain('GOOGLE_SECRET');
  });

  it('refuses an output that leaves the worktree', () => {
    expect(() => lib.dockerArgs({ ...base, outputs: ['../escape'] })).toThrow(/output/);
    expect(() => lib.dockerArgs({ ...base, outputs: ['/etc/passwd'] })).toThrow(/output/);
  });

  it('refuses a command it was not given', () => {
    expect(() => lib.dockerArgs({ ...base, command: [] })).toThrow(/command/);
  });
});

describe('the work inside the container', () => {
  let src: string;
  let work: string;

  function write(root: string, file: string, text: string, mtime?: number) {
    const full = path.join(root, file);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, text);
    if (mtime !== undefined) fs.utimesSync(full, mtime, mtime);
  }

  function run(command: string, outputs: string[] = []) {
    return spawnSync('sh', [entry, '--', 'sh', '-c', command], {
      cwd: work,
      encoding: 'utf8',
      env: {
        ...gitFreeEnv(),
        NODE_ENV: 'test',
        PATH: process.env.PATH,
        VELOQ_BUILD_SRC: src,
        VELOQ_BUILD_WORK: work,
        VELOQ_BUILD_OUTPUTS: outputs.join('\n'),
      },
    });
  }

  beforeEach(() => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-build-container-'));
    src = path.join(dir, 'src');
    work = path.join(dir, 'work');
    fs.mkdirSync(src);
    fs.mkdirSync(work);
    spawnSync('git', ['init', '-q', src], { env: gitFreeEnv() });
  });

  afterEach(() => {
    fs.rmSync(path.dirname(src), { recursive: true, force: true });
  });

  it('syncs only the files that differ, so unchanged sources keep the warm tree’s times', () => {
    write(work, 'lib/same.rs', 'one', 1_000_000);
    write(work, 'lib/changed.rs', 'old', 1_000_000);
    write(src, 'lib/same.rs', 'one', 2_000_000);
    write(src, 'lib/changed.rs', 'new', 2_000_000);
    write(src, 'lib/added.rs', 'fresh');
    expect(run('true').status).toBe(0);
    expect(fs.statSync(path.join(work, 'lib/same.rs')).mtimeMs).toBe(1_000_000_000);
    expect(fs.readFileSync(path.join(work, 'lib/changed.rs'), 'utf8')).toBe('new');
    expect(fs.readFileSync(path.join(work, 'lib/added.rs'), 'utf8')).toBe('fresh');
  });

  it('removes a source the branch deleted and keeps what the warm tree built', () => {
    write(work, 'lib/gone.rs', 'x');
    write(work, 'target/debug/keep.rlib', 'built');
    write(work, 'node_modules/pkg/index.js', 'dep');
    write(src, 'lib/kept.rs', 'y');
    expect(run('true').status).toBe(0);
    expect(fs.existsSync(path.join(work, 'lib/gone.rs'))).toBe(false);
    expect(fs.existsSync(path.join(work, 'target/debug/keep.rlib'))).toBe(true);
    expect(fs.existsSync(path.join(work, 'node_modules/pkg/index.js'))).toBe(true);
  });

  it('does not carry the host’s build output or dependencies into the container', () => {
    write(src, 'target/debug/host.rlib', 'host');
    write(src, 'node_modules/pkg/index.js', 'host');
    write(src, 'lib/a.rs', 'a');
    expect(run('true').status).toBe(0);
    expect(fs.existsSync(path.join(work, 'target/debug/host.rlib'))).toBe(false);
    expect(fs.existsSync(path.join(work, 'node_modules/pkg/index.js'))).toBe(false);
  });

  it('copies back the named outputs and leaves nothing else on the host', () => {
    write(src, 'lib/a.rs', 'a');
    const result = run(
      'mkdir -p out target && echo apk > out/app.apk && echo junk > target/junk && echo scratch > scratch.txt',
      ['out/app.apk']
    );
    expect(result.status).toBe(0);
    expect(fs.readFileSync(path.join(src, 'out/app.apk'), 'utf8')).toBe('apk\n');
    const left = fs
      .readdirSync(src, { recursive: true })
      .map(String)
      .filter((p) => !p.startsWith('.git') && fs.statSync(path.join(src, p)).isFile())
      .sort();
    expect(left).toEqual(['lib/a.rs', 'out/app.apk']);
  });

  it('hands the copied outputs to the owner it is told', () => {
    const owner = `${process.getuid!()}:${process.getgid!()}`;
    const result = spawnSync(
      'sh',
      [entry, '--', 'sh', '-c', 'mkdir -p out && echo apk > out/app.apk'],
      {
        cwd: work,
        encoding: 'utf8',
        env: {
          ...gitFreeEnv(),
          NODE_ENV: 'test',
          PATH: process.env.PATH,
          VELOQ_BUILD_SRC: src,
          VELOQ_BUILD_WORK: work,
          VELOQ_BUILD_OUTPUTS: 'out/app.apk',
          VELOQ_BUILD_OWNER: owner,
        },
      }
    );
    expect(result.status).toBe(0);
    const stat = fs.statSync(path.join(src, 'out/app.apk'));
    expect(`${stat.uid}:${stat.gid}`).toBe(owner);
    expect(fs.statSync(path.join(src, 'out')).uid).toBe(process.getuid!());
  });

  it('copies results back when the command fails, and keeps its exit status', () => {
    const result = run('mkdir -p results && echo red > results/junit.xml; exit 7', [
      'results/junit.xml',
    ]);
    expect(result.status).toBe(7);
    expect(fs.readFileSync(path.join(src, 'results/junit.xml'), 'utf8')).toBe('red\n');
  });

  it('copies a directory of outputs whole', () => {
    const result = run('mkdir -p results/a && echo 1 > results/a/x && echo 2 > results/y', [
      'results',
    ]);
    expect(result.status).toBe(0);
    expect(fs.readFileSync(path.join(src, 'results/a/x'), 'utf8')).toBe('1\n');
    expect(fs.readFileSync(path.join(src, 'results/y'), 'utf8')).toBe('2\n');
  });

  it('is quiet about an output the command did not make and still succeeds', () => {
    expect(run('true', ['out/missing.apk']).status).toBe(0);
    expect(fs.existsSync(path.join(src, 'out/missing.apk'))).toBe(false);
  });

  it('reads the ignore rules as git does, so a file a later rule re-includes is brought in', () => {
    write(src, '.gitignore', '*.png\n!keep/*.png\n');
    write(src, 'keep/icon.png', 'icon');
    write(src, 'other.png', 'scratch');
    expect(run('true').status).toBe(0);
    expect(fs.readFileSync(path.join(work, 'keep/icon.png'), 'utf8')).toBe('icon');
    expect(fs.existsSync(path.join(work, 'other.png'))).toBe(false);
  });

  it('removes a re-included file the branch deleted and keeps what the warm tree ignores', () => {
    write(work, 'keep/old.png', 'old');
    write(work, 'built/out.png', 'built');
    write(src, '.gitignore', '*.png\n!keep/*.png\n');
    write(src, 'keep/icon.png', 'icon');
    expect(run('true').status).toBe(0);
    expect(fs.existsSync(path.join(work, 'keep/old.png'))).toBe(false);
    expect(fs.readFileSync(path.join(work, 'built/out.png'), 'utf8')).toBe('built');
  });

  it('refuses a worktree that is not a git checkout, whose ignore rules it cannot read', () => {
    fs.rmSync(path.join(src, '.git'), { recursive: true, force: true });
    write(src, 'lib/a.rs', 'a');
    const result = run('touch ran');
    expect(result.status).not.toBe(0);
    expect(fs.existsSync(path.join(work, 'ran'))).toBe(false);
    expect(result.stderr).toMatch(/not a git checkout/);
  });

  it('lets the command read the commit of a checkout whose git directory is its own', () => {
    write(src, 'lib/a.rs', 'a');
    const gitdir = path.join(src, '.git');
    const result = spawnSync('sh', [entry, '--', 'git', 'rev-parse', '--absolute-git-dir'], {
      cwd: work,
      encoding: 'utf8',
      env: {
        ...gitFreeEnv(),
        NODE_ENV: 'test',
        PATH: process.env.PATH,
        VELOQ_BUILD_SRC: src,
        VELOQ_BUILD_WORK: work,
        VELOQ_BUILD_OUTPUTS: '',
        VELOQ_BUILD_GITDIR: gitdir,
      },
    });
    expect(result.status).toBe(0);
    expect(fs.realpathSync(result.stdout.trim())).toBe(fs.realpathSync(gitdir));
  });

  it('brings the per-developer services file the Android project reads, and no other ignored file', () => {
    write(src, '.gitignore', 'google-services.json\n.env\n');
    write(src, 'google-services.json', '{"project_info":{}}');
    write(src, '.env', 'KEY=secret');
    expect(run('true').status).toBe(0);
    expect(fs.readFileSync(path.join(work, 'google-services.json'), 'utf8')).toBe(
      '{"project_info":{}}'
    );
    expect(fs.existsSync(path.join(work, '.env'))).toBe(false);
  });

  describe('the installed dependencies', () => {
    let bin: string;
    let log: string;

    function runWithNpm(command: string) {
      return spawnSync('sh', [entry, '--', 'sh', '-c', command], {
        cwd: work,
        encoding: 'utf8',
        env: {
          ...gitFreeEnv(),
          NODE_ENV: 'test',
          PATH: `${bin}:${process.env.PATH}`,
          VELOQ_BUILD_SRC: src,
          VELOQ_BUILD_WORK: work,
          VELOQ_BUILD_OUTPUTS: '',
          NPM_LOG: log,
        },
      });
    }

    beforeEach(() => {
      bin = path.join(path.dirname(src), 'bin');
      log = path.join(path.dirname(src), 'npm.log');
      write(bin, 'npm', '#!/bin/sh\necho "$*" >> "$NPM_LOG"\nmkdir -p node_modules\n');
      fs.chmodSync(path.join(bin, 'npm'), 0o755);
    });

    function npmCalls() {
      return fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : [];
    }

    it('leaves the warm installation alone when the lockfile is the one it was built from', () => {
      write(work, 'package-lock.json', 'lock-a');
      write(work, 'node_modules/pkg/index.js', 'dep');
      write(src, 'package-lock.json', 'lock-a');
      expect(runWithNpm('true').status).toBe(0);
      expect(npmCalls()).toEqual([]);
    });

    it('reinstalls before the command when the branch changed the lockfile', () => {
      write(work, 'package-lock.json', 'lock-a');
      write(work, 'node_modules/pkg/index.js', 'dep');
      write(src, 'package-lock.json', 'lock-b');
      const result = runWithNpm('test -f "$NPM_LOG" && grep -q "^ci " "$NPM_LOG"');
      expect(result.status).toBe(0);
      expect(npmCalls()).toEqual(['ci --no-audit --no-fund --ignore-scripts', 'run postinstall']);
    });

    it('installs on a layer that holds no dependencies at all', () => {
      write(src, 'package-lock.json', 'lock-a');
      expect(runWithNpm('true').status).toBe(0);
      expect(npmCalls()).toEqual(['ci --no-audit --no-fund --ignore-scripts', 'run postinstall']);
    });

    it('stops with the install’s failure rather than building on a broken installation', () => {
      write(bin, 'npm', '#!/bin/sh\necho "$*" >> "$NPM_LOG"\nexit 9\n');
      write(src, 'package-lock.json', 'lock-a');
      const result = runWithNpm('touch ran');
      expect(result.status).not.toBe(0);
      expect(fs.existsSync(path.join(work, 'ran'))).toBe(false);
      expect(result.stderr).toMatch(/could not install/);
    });
  });

  describe('the native compile the Android build starts itself', () => {
    // A stand-in ninja that logs when it starts and ends, and its arguments.
    function installSdkNinja(body = '') {
      const sdk = path.join(path.dirname(work), 'sdk');
      const ninja = path.join(sdk, 'cmake/1.0.0/bin/ninja');
      const log = path.join(path.dirname(work), 'ninja.log');
      write(
        sdk,
        'cmake/1.0.0/bin/ninja',
        `#!/bin/sh\necho "start $*" >> '${log}'\n${body}\necho end >> '${log}'\n`
      );
      fs.chmodSync(ninja, 0o755);
      return { sdk, ninja, log };
    }

    function runBuild(sdk: string, command: string) {
      return spawnSync('sh', [entry, '--', 'sh', '-c', command], {
        cwd: work,
        encoding: 'utf8',
        timeout: 20000,
        env: {
          ...gitFreeEnv(),
          NODE_ENV: 'test',
          PATH: process.env.PATH,
          VELOQ_BUILD_SRC: src,
          VELOQ_BUILD_WORK: work,
          ANDROID_HOME: sdk,
          VELOQ_BUILD_NINJA_JOBS: '2',
        },
      });
    }

    const lines = (log: string) => fs.readFileSync(log, 'utf8').trim().split('\n');

    it('runs the SDK’s ninja at the container’s width, one invocation at a time', () => {
      const { sdk, ninja, log } = installSdkNinja('sleep 0.3');
      const result = runBuild(sdk, `'${ninja}' -C a & '${ninja}' -C b & wait`);
      expect(result.status).toBe(0);
      const seen = lines(log);
      expect(seen.map((line) => line.split(' ')[0])).toEqual(['start', 'end', 'start', 'end']);
      expect(seen[0]).toMatch(/^start -j 2 -C [ab]$/);
    });

    it('lets a ninja started by a ninja run, rather than waiting on its parent', () => {
      const { sdk, ninja, log } = installSdkNinja(
        'case "$*" in *outer*) "$(dirname "$0")/ninja.inner" ;; esac'
      );
      write(path.dirname(ninja), 'ninja.inner', `#!/bin/sh\nexec '${ninja}' inner\n`);
      fs.chmodSync(`${ninja}.inner`, 0o755);
      const result = runBuild(sdk, `'${ninja}' outer`);
      expect(result.status).toBe(0);
      expect(lines(log).filter((line) => line.startsWith('start'))).toHaveLength(2);
    });
  });

  describe('a kill by the memory cap', () => {
    function runWithCgroup(events: string | null, status = 137) {
      const cgroup = path.join(path.dirname(work), 'cgroup');
      fs.mkdirSync(cgroup);
      if (events !== null) write(cgroup, 'memory.events', events);
      write(cgroup, 'memory.max', '17179869184\n');
      return spawnSync('sh', [entry, '--', 'sh', '-c', `exit ${status}`], {
        cwd: work,
        encoding: 'utf8',
        env: {
          ...gitFreeEnv(),
          NODE_ENV: 'test',
          PATH: process.env.PATH,
          VELOQ_BUILD_SRC: src,
          VELOQ_BUILD_WORK: work,
          VELOQ_BUILD_CGROUP: cgroup,
        },
      });
    }

    it('is reported with the cap when the cgroup killed a process', () => {
      const result = runWithCgroup('low 0\nhigh 0\nmax 4\noom 2\noom_kill 2\n');
      expect(result.status).toBe(137);
      expect(result.stderr).toMatch(/memory cap of 16g killed 2 processes/);
    });

    it('says nothing when the cgroup killed none', () => {
      const result = runWithCgroup('oom 0\noom_kill 0\n', 1);
      expect(result.status).toBe(1);
      expect(result.stderr).not.toMatch(/memory cap/);
    });

    it('says nothing when the host has no cgroup file', () => {
      const result = runWithCgroup(null, 1);
      expect(result.stderr).not.toMatch(/memory cap/);
    });
  });

  it('refuses to run without the directories it syncs between', () => {
    const result = spawnSync('sh', [entry, '--', 'true'], {
      encoding: 'utf8',
      env: { ...gitFreeEnv(), NODE_ENV: 'test', PATH: process.env.PATH },
    });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/VELOQ_BUILD_SRC/);
  });
});

describe('the image definitions', () => {
  const read = (file: string) => fs.readFileSync(path.join(projectRoot, file), 'utf8');
  const toolchain = read('scripts/build-image/toolchain.Dockerfile');
  const arg = (name: string) => new RegExp(`^ARG ${name}=(\\S+)`, 'm').exec(toolchain)?.[1];

  it('installs the NDK, build tools and platform the pinned React Native builds with', () => {
    const catalog = read('node_modules/react-native/gradle/libs.versions.toml');
    const pin = (name: string) => new RegExp(`^${name} = "([^"]+)"`, 'm').exec(catalog)?.[1];
    expect(arg('ANDROID_NDK')).toBe(pin('ndkVersion'));
    expect(arg('ANDROID_BUILD_TOOLS')).toBe(pin('buildTools'));
    expect(arg('ANDROID_PLATFORM')).toBe(`android-${pin('compileSdk')}.0`);
  });

  it('installs the cargo-ndk release the CI setup action pins', () => {
    const action = read('.github/actions/setup-rust-android/action.yml');
    expect(arg('CARGO_NDK_VERSION')).toBe(/cargo-ndk --locked --version (\S+)/.exec(action)?.[1]);
  });

  it('is tagged by files that exist', () => {
    for (const file of lib.TOOLCHAIN_PINS) {
      expect(fs.existsSync(path.join(projectRoot, file))).toBe(true);
    }
    expect(lib.toolchainTag(projectRoot, lib.TOOLCHAIN_PINS)).toMatch(/^[0-9a-f]{16}$/);
  });

  it('keeps keys, environment files and local paths out of the build context', () => {
    const ignore = read('scripts/build-image/warm.Dockerfile.dockerignore').split('\n');
    for (const pattern of ['.git', '**/.git', '.env', '*.key', '*.p8', 'google-services.json']) {
      expect(ignore).toContain(pattern);
    }
  });
});
