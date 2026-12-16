// What a build container is started from and with.
//
// A build runs in a fresh container from a warm image, with the worktree
// mounted as its source, so the host keeps no `target/` directory, no Gradle
// daemon and no memory a build did not agree to. This file decides the parts
// that can be wrong without Docker being involved: the image, the caps and the
// argument list. `scripts/in-build-container.sh` runs the result and
// `build-container-entry.sh` is what runs inside.
//
// Images, two layers:
//   toolchain  the compilers and SDKs, tagged by a hash of their pins
//   warm       the toolchain plus `node_modules`, a built Rust `target/` and
//              Gradle's caches from main, tagged by the native fingerprint
//              (`computeNativeFingerprint`) of the tree it was built from
// A tree whose fingerprint has no warm image starts from the newest warm image
// the host holds and rebuilds what its branch moved; only a host with none
// starts from the toolchain layer and builds everything, as a cold tree would.

const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const WARM_REPOSITORY = 'veloq-build';
const ENTRY = path.resolve(__dirname, 'build-container-entry.sh');
const ENTRY_IN_CONTAINER = '/entry.sh';
const SRC = '/src';
const WORK = '/work';
const CORPUS = '/corpus';
// Where a build host keeps its caps, one JSON file per host.
const SETTING = 'veloq/build-container.json';

class BuildContainerError extends Error {}

/** The local tag of the warm image built for a native fingerprint. */
function warmTag(fingerprint) {
  if (typeof fingerprint !== 'string' || !/^[0-9a-f]{8,64}$/.test(fingerprint)) {
    throw new BuildContainerError(`not a native fingerprint: ${JSON.stringify(fingerprint)}`);
  }
  return `${WARM_REPOSITORY}:warm-${fingerprint}`;
}

/**
 * The image a tree's build starts from. `localImages` are the `repository:tag`
 * names the host holds, newest first. The warm image of the tree's own
 * fingerprint comes first. Failing that, the newest warm image of another
 * fingerprint: the entry script brings its tree to the worktree's sources and
 * reinstalls a changed lockfile, so cargo and Gradle rebuild only what the
 * branch moved, where a toolchain layer builds everything. Only a host with no
 * warm image starts from the toolchain layer, the one this host built
 * (`localToolchain`) or else the published one (`toolchain`).
 */
function chooseImage({ fingerprint, localImages, toolchain, localToolchain = null }) {
  const warm = warmTag(fingerprint);
  if (localImages.includes(warm)) return { image: warm, layer: 'warm' };
  const nearby = localImages.find((image) => image.startsWith(`${WARM_REPOSITORY}:warm-`));
  if (nearby) return { image: nearby, layer: 'warm, another fingerprint' };
  if (localToolchain && localImages.includes(localToolchain)) {
    return { image: localToolchain, layer: 'toolchain' };
  }
  return { image: toolchain, layer: 'toolchain' };
}

// Warm images are about 41 GB each, so a host holds one unless told otherwise.
const DEFAULT_WARM_KEEP = 1;

/**
 * The warm tags to remove so the host holds `keep` of them. `images` are
 * `{ tag, createdAt }` for what the host holds; the one just built (`current`)
 * always stays and counts toward `keep`, and the rest of the room goes to the
 * newest. Toolchain layers are never listed.
 */
function warmTagsToRemove(images, current, keep = DEFAULT_WARM_KEEP) {
  if (!Number.isInteger(keep) || keep < 1) {
    throw new BuildContainerError(`keep takes a whole number of at least 1, not ${keep}`);
  }
  const prefix = `${WARM_REPOSITORY}:warm-`;
  return images
    .filter((image) => image.tag.startsWith(prefix) && image.tag !== current)
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0))
    .slice(keep - 1)
    .map((image) => image.tag);
}

/** The tags of `docker image ls` lines of `createdAt|tag`, newest first. */
function newestFirst(listing) {
  return listing
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const bar = line.indexOf('|');
      return { createdAt: line.slice(0, bar), tag: line.slice(bar + 1) };
    })
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0))
    .map((image) => image.tag);
}

/**
 * The tag of the toolchain layer: a hash of the files that pin it, so the
 * layer is rebuilt when a pin changes and by nothing else.
 */
function toolchainTag(root, pinFiles) {
  const hash = createHash('sha256');
  for (const file of [...pinFiles].sort()) {
    hash.update(`${file}\0`);
    hash.update(fs.readFileSync(path.join(root, file)));
    hash.update('\0');
  }
  return hash.digest('hex').slice(0, 16);
}

const MEMORY = /^[1-9][0-9]*[bkmg]$/i;
const CPUS = /^(?:[1-9][0-9]*|[0-9]+\.[0-9]*[1-9])$/;

/**
 * The memory and CPU caps for a build. A host's setting is a JSON file with
 * `memory` (Docker's form, `12g`) and `cpus`; `VELOQ_BUILD_MEMORY` and
 * `VELOQ_BUILD_CPUS` replace either. A host with neither is refused: a build
 * nothing bounds is what the container replaces.
 */
function readLimits(env, settingText) {
  let setting = {};
  if (settingText) {
    try {
      setting = JSON.parse(settingText);
    } catch {
      throw new BuildContainerError(`the host's build container setting is not JSON`);
    }
  }
  const memory = env.VELOQ_BUILD_MEMORY ?? setting.memory;
  const cpus = env.VELOQ_BUILD_CPUS ?? setting.cpus;
  if (memory === undefined || !MEMORY.test(String(memory))) {
    throw new BuildContainerError(
      `memory is unset or not a Docker size such as 12g: set it in ${SETTING} or VELOQ_BUILD_MEMORY`
    );
  }
  if (cpus === undefined || !CPUS.test(String(cpus))) {
    throw new BuildContainerError(
      `cpus is unset or not a positive number: set it in ${SETTING} or VELOQ_BUILD_CPUS`
    );
  }
  return { memory: String(memory), cpus: String(cpus) };
}

/**
 * The cores a build is pinned to: a block the size of its CPU cap, rounded up,
 * the `running`-th such block on a host of `hostCpus` cores, wrapping round.
 * A CPU quota alone leaves every core visible, and the tools that size their
 * parallelism by counting cores (the ninja Gradle runs for each native
 * library, `nproc`) then start one compiler per host core inside a cap meant
 * for a few: on a 32-core host a 16 GB build was killed for memory with 38
 * compilers running. Builds started side by side take the next block, so
 * they do not share cores while the host has room.
 */
function cpusetFor(cpus, hostCpus, running) {
  const size = Math.min(Math.ceil(Number(cpus)), hostCpus);
  const blocks = Math.floor(hostCpus / size);
  const start = (running % blocks) * size;
  return `${start}-${start + size - 1}`;
}

function settingPath(env) {
  if (env.VELOQ_BUILD_CONTAINER_SETTING) return env.VELOQ_BUILD_CONTAINER_SETTING;
  const home = env.XDG_CONFIG_HOME || path.join(env.HOME || '', '.config');
  return path.join(home, SETTING);
}

function insideWorktree(output) {
  if (typeof output !== 'string' || output === '' || path.isAbsolute(output)) return false;
  const normal = path.normalize(output);
  return normal !== '..' && !normal.startsWith(`..${path.sep}`) && !output.includes('\n');
}

const MEMORY_UNIT = { b: 1, k: 1024, m: 1024 ** 2, g: 1024 ** 3 };
// A rustc or clang++ at peak holds about this much, so the cap bounds how many run at once.
const COMPILER_BYTES = 3 * 1024 ** 3;
// Gradle's daemon (4 GB heap, 512 MB metaspace, native memory), the Kotlin daemon and the
// page cache sit in the same cap as the compilers; a daemon was killed at 2.6 GB resident
// with a 6 GB reserve while the host's other builds held its memory.
const JVM_RESERVE_BYTES = 8 * 1024 ** 3;

/**
 * How many compilers one capped container runs at once: its CPU cap, less when
 * the memory cap holds fewer. Cargo and CMake default to every core they see,
 * and a native build over a 12g cap was killed for memory in its engine compile.
 * The Gradle JVMs hold part of the cap while the compilers run, and a cap that
 * counted only the compilers killed the daemon, the largest process, during
 * `buildRustLibrary`.
 */
function compilerWidth(limits) {
  const match = /^([0-9]+)([bkmg])$/i.exec(limits.memory);
  const bytes = Number(match[1]) * MEMORY_UNIT[match[2].toLowerCase()];
  return Math.max(
    1,
    Math.min(
      Math.ceil(Number(limits.cpus)),
      Math.floor((bytes - JVM_RESERVE_BYTES) / COMPILER_BYTES)
    )
  );
}

/**
 * The arguments of `docker` for one build command. The container is removed
 * when the command ends, holds the memory and CPU caps with no swap beyond
 * them, and has one writable mount, the worktree, which the entry script
 * copies the named outputs into. The git directory is read-only so a build
 * can read the commit it is made from, and a corpus is a runtime mount.
 *
 * `owner` is the host user's `uid:gid`. The build runs as the image's own
 * user, root, because the tools that warmed the image (Gradle's build cache,
 * cargo's build scripts, the native project generator) write files with modes
 * of their own that no other user may change; the entry script hands what it
 * copies back to `owner`, so nothing it leaves on the host is root's.
 *
 * `passEnv` names the variables taken from `env`; nothing else of the host's
 * environment is passed.
 */
function dockerArgs({
  image,
  worktree,
  limits,
  owner = null,
  cpuset = null,
  outputs = [],
  command,
  gitCommon = null,
  gitDir = null,
  env = {},
  passEnv = [],
  entry = ENTRY,
}) {
  if (!Array.isArray(command) || command.length === 0) {
    throw new BuildContainerError('no command to run');
  }
  for (const output of outputs) {
    if (!insideWorktree(output)) {
      throw new BuildContainerError(`output ${JSON.stringify(output)} is not inside the worktree`);
    }
  }
  const args = [
    'run',
    '--rm',
    '--memory',
    limits.memory,
    '--memory-swap',
    limits.memory,
    '--cpus',
    limits.cpus,
    '-v',
    `${worktree}:${SRC}`,
    '-v',
    `${entry}:${ENTRY_IN_CONTAINER}:ro`,
    '-e',
    `VELOQ_BUILD_SRC=${SRC}`,
    '-e',
    `VELOQ_BUILD_WORK=${WORK}`,
  ];
  if (cpuset) args.push('--cpuset-cpus', cpuset);
  if (owner !== null) {
    if (!/^[0-9]+:[0-9]+$/.test(owner)) {
      throw new BuildContainerError(`owner ${JSON.stringify(owner)} is not a uid:gid`);
    }
    args.push('-e', `VELOQ_BUILD_OWNER=${owner}`);
  }
  if (gitCommon) {
    // The mounted git directory is not the container user's, which git refuses to read otherwise.
    args.push(
      '-v',
      `${gitCommon}:${gitCommon}:ro`,
      '-e',
      'GIT_CONFIG_COUNT=1',
      '-e',
      'GIT_CONFIG_KEY_0=safe.directory',
      '-e',
      'GIT_CONFIG_VALUE_0=*'
    );
  }
  if (gitDir) args.push('-e', `VELOQ_BUILD_GITDIR=${gitDir}`);
  if (env.TRACEMATCH_CORPUS) {
    args.push('-v', `${env.TRACEMATCH_CORPUS}:${CORPUS}:ro`, '-e', `TRACEMATCH_CORPUS=${CORPUS}`);
  }
  args.push('-e', `VELOQ_BUILD_OUTPUTS=${outputs.join('\n')}`);
  const width = String(compilerWidth(limits));
  for (const name of ['CARGO_BUILD_JOBS', 'CMAKE_BUILD_PARALLEL_LEVEL']) {
    if (!passEnv.includes(name) || env[name] === undefined) args.push('-e', `${name}=${width}`);
  }
  // The Android build starts ninja itself, which reads neither variable: the entry
  // script bounds it by this one.
  const ninjaJobs = passEnv.includes('CMAKE_BUILD_PARALLEL_LEVEL')
    ? (env.CMAKE_BUILD_PARALLEL_LEVEL ?? width)
    : width;
  args.push('-e', `VELOQ_BUILD_NINJA_JOBS=${ninjaJobs}`);
  for (const name of passEnv) {
    if (env[name] !== undefined) args.push('-e', `${name}=${env[name]}`);
  }
  args.push(image, 'sh', ENTRY_IN_CONTAINER, '--', ...command);
  return args;
}

const TOOLCHAIN_PINS = [
  'rust-toolchain.toml',
  '.nvmrc',
  'scripts/build-image/toolchain.Dockerfile',
];
const REGISTRY = 'ghcr.io/evanjt/veloq';

function usage() {
  return [
    'usage: scripts/in-build-container.sh [--out PATH]... [--pass NAME]... -- COMMAND [ARG]...',
    '       scripts/in-build-container.sh --check',
    '',
    "Runs COMMAND in a fresh container from the warm image of this tree's native fingerprint,",
    'or from the toolchain layer when the host holds none, and copies each --out PATH',
    '(relative to the worktree) back before the container is removed.',
    `The caps come from ${SETTING} under the config home, or VELOQ_BUILD_MEMORY and VELOQ_BUILD_CPUS.`,
    '--check exits 0 when this host sets the caps and Docker answers, and 1 otherwise.',
  ].join('\n');
}

function parseArguments(argv) {
  const outputs = [];
  const passEnv = [];
  let i = 0;
  for (; i < argv.length && argv[i] !== '--'; i++) {
    if (argv[i] === '--out' && argv[i + 1]) outputs.push(argv[++i]);
    else if (argv[i] === '--pass' && argv[i + 1]) passEnv.push(argv[++i]);
    else throw new BuildContainerError(`unknown argument ${argv[i]}\n${usage()}`);
  }
  return { outputs, passEnv, command: argv.slice(i + 1) };
}

function readSetting(env) {
  try {
    return fs.readFileSync(settingPath(env), 'utf8');
  } catch {
    // Absent: the environment may still carry both caps.
    return null;
  }
}

/**
 * Whether this host is set up for build containers: it sets the caps and
 * Docker answers. A host that sets no caps has not chosen containers, and a
 * caller then builds as it did before them.
 */
function setUp(
  env,
  docker = () =>
    require('node:child_process').spawnSync('docker', ['info'], { stdio: 'ignore' }).status === 0
) {
  try {
    readLimits(env, readSetting(env));
  } catch (error) {
    if (error instanceof BuildContainerError) return false;
    throw error;
  }
  return docker();
}

/** Runs the command in a build container and returns its exit status. */
function main(argv = process.argv.slice(2), env = process.env) {
  if (argv.length === 1 && argv[0] === '--check') return setUp(env) ? 0 : 1;
  const { spawnSync, execFileSync } = require('node:child_process');
  const root = path.resolve(__dirname, '..', '..');
  const { outputs, passEnv, command } = parseArguments(argv);
  const limits = readLimits(env, readSetting(env));
  const fingerprint = execFileSync(
    process.execPath,
    [path.join(root, 'scripts', 'native-build-cache.js'), 'fingerprint'],
    { cwd: root, encoding: 'utf8', env }
  ).trim();
  const held = spawnSync(
    'docker',
    ['image', 'ls', '--format', '{{.CreatedAt}}|{{.Repository}}:{{.Tag}}', WARM_REPOSITORY],
    { encoding: 'utf8' }
  );
  if (held.status !== 0) throw new BuildContainerError(`docker image ls failed: ${held.stderr}`);
  const localImages = newestFirst(held.stdout);
  const registry = env.VELOQ_BUILD_REGISTRY || REGISTRY;
  const pins = toolchainTag(root, TOOLCHAIN_PINS);
  const toolchain = `${registry}/build-toolchain:${pins}`;
  const chosen = chooseImage({
    fingerprint,
    localImages,
    toolchain,
    localToolchain: `${WARM_REPOSITORY}:toolchain-${pins}`,
  });
  console.error(`build container: ${chosen.layer} layer, ${chosen.image}`);
  if (chosen.layer === 'toolchain') {
    const present = spawnSync('docker', ['image', 'inspect', chosen.image], { stdio: 'ignore' });
    if (present.status !== 0) {
      const pulled = spawnSync('docker', ['pull', chosen.image], { stdio: 'inherit' });
      if (pulled.status !== 0) throw new BuildContainerError(`could not pull ${chosen.image}`);
    }
  }
  const gitCommon = execFileSync(
    'git',
    ['rev-parse', '--path-format=absolute', '--git-common-dir'],
    {
      cwd: root,
      encoding: 'utf8',
    }
  ).trim();
  const gitDir = execFileSync('git', ['rev-parse', '--absolute-git-dir'], {
    cwd: root,
    encoding: 'utf8',
  }).trim();
  const others = spawnSync('docker', ['ps', '--format', '{{.Image}}'], { encoding: 'utf8' });
  const running = (others.stdout || '')
    .split('\n')
    .filter((image) => image.startsWith(`${WARM_REPOSITORY}:`) || image.includes('/build-')).length;
  const args = dockerArgs({
    image: chosen.image,
    worktree: root,
    limits,
    cpuset: cpusetFor(limits.cpus, require('node:os').cpus().length, running),
    owner: `${process.getuid()}:${process.getgid()}`,
    outputs,
    command,
    gitCommon,
    gitDir,
    env,
    passEnv,
  });
  return spawnSync('docker', args, { stdio: 'inherit' }).status ?? 1;
}

if (require.main === module) {
  try {
    process.exitCode = main();
  } catch (error) {
    if (!(error instanceof BuildContainerError)) throw error;
    console.error(`build container: ${error.message}`);
    process.exitCode = 2;
  }
}

module.exports = {
  TOOLCHAIN_PINS,
  BuildContainerError,
  SETTING,
  DEFAULT_WARM_KEEP,
  warmTagsToRemove,
  chooseImage,
  cpusetFor,
  newestFirst,
  dockerArgs,
  readLimits,
  settingPath,
  parseArguments,
  setUp,
  toolchainTag,
  warmTag,
};
