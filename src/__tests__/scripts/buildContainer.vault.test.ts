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

  it('falls back to the toolchain layer when only other fingerprints are held', () => {
    const chosen = lib.chooseImage({
      fingerprint: FINGERPRINT,
      localImages: ['veloq-build:warm-ffffffffffffffffffffffff'],
      toolchain,
    });
    expect(chosen).toEqual({ image: toolchain, layer: 'toolchain' });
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

  it('mounts the worktree for the copy back and the git directory read-only', () => {
    const args: string[] = lib.dockerArgs(base);
    const mounts = args.filter((_, i) => args[i - 1] === '-v');
    expect(mounts).toContain('/work/tree:/src');
    expect(mounts).toContain('/work/main/.git:/work/main/.git:ro');
    expect(mounts).toContain(`${entry}:/entry.sh:ro`);
    expect(mounts.filter((m) => !m.endsWith(':ro'))).toEqual(['/work/tree:/src']);
  });

  it('runs as the host user, so what it copies back is not root’s', () => {
    const args: string[] = lib.dockerArgs({ ...base, user: '1000:1000' });
    expect(args).toEqual(expect.arrayContaining(['--user', '1000:1000']));
    expect(args).toContain('GIT_CONFIG_VALUE_0=*');
  });

  it('names the outputs to copy back and nothing else', () => {
    const args: string[] = lib.dockerArgs(base);
    expect(args).toContain(`VELOQ_BUILD_OUTPUTS=${base.outputs[0]}`);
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
      .filter((p) => fs.statSync(path.join(src, p)).isFile())
      .sort();
    expect(left).toEqual(['lib/a.rs', 'out/app.apk']);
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

  it('refuses to run without the directories it syncs between', () => {
    const result = spawnSync('sh', [entry, '--', 'true'], {
      encoding: 'utf8',
      env: { NODE_ENV: 'test', PATH: process.env.PATH },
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
