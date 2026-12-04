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
// A tree whose fingerprint has no warm image starts from the toolchain layer
// and builds what it needs, as a cold tree would.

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
 * names the host holds. A warm image is used only for the fingerprint it was
 * built for, because another fingerprint's `target/` and Gradle caches belong
 * to other inputs; anything else starts from the toolchain layer, the one this
 * host built (`localToolchain`) or else the published one (`toolchain`).
 */
function chooseImage({ fingerprint, localImages, toolchain, localToolchain = null }) {
  const warm = warmTag(fingerprint);
  if (localImages.includes(warm)) return { image: warm, layer: 'warm' };
  if (localToolchain && localImages.includes(localToolchain)) {
    return { image: localToolchain, layer: 'toolchain' };
  }
  return { image: toolchain, layer: 'toolchain' };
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

/**
 * The arguments of `docker` for one build command. The container is removed
 * when the command ends, holds the memory and CPU caps with no swap beyond
 * them, and has one writable mount, the worktree, which the entry script
 * copies the named outputs into. The git directory is read-only so a build
 * can read the commit it is made from, and a corpus is a runtime mount.
 *
 * `user` is `uid:gid`: the container writes the worktree as the host's user, so
 * what it copies back is not root's. The images are writable by any user.
 *
 * `passEnv` names the variables taken from `env`; nothing else of the host's
 * environment is passed.
 */
function dockerArgs({
  image,
  worktree,
  limits,
  user = null,
  outputs = [],
  command,
  gitCommon = null,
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
  if (user) args.push('--user', user);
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
  if (env.TRACEMATCH_CORPUS) {
    args.push('-v', `${env.TRACEMATCH_CORPUS}:${CORPUS}:ro`, '-e', `TRACEMATCH_CORPUS=${CORPUS}`);
  }
  args.push('-e', `VELOQ_BUILD_OUTPUTS=${outputs.join('\n')}`);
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
    '',
    "Runs COMMAND in a fresh container from the warm image of this tree's native fingerprint,",
    'or from the toolchain layer when the host holds none, and copies each --out PATH',
    '(relative to the worktree) back before the container is removed.',
    `The caps come from ${SETTING} under the config home, or VELOQ_BUILD_MEMORY and VELOQ_BUILD_CPUS.`,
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

/** Runs the command in a build container and returns its exit status. */
function main(argv = process.argv.slice(2), env = process.env) {
  const { spawnSync, execFileSync } = require('node:child_process');
  const root = path.resolve(__dirname, '..', '..');
  const { outputs, passEnv, command } = parseArguments(argv);
  let settingText = null;
  try {
    settingText = fs.readFileSync(settingPath(env), 'utf8');
  } catch {
    // Absent: the environment may still carry both caps.
  }
  const limits = readLimits(env, settingText);
  const fingerprint = execFileSync(
    process.execPath,
    [path.join(root, 'scripts', 'native-build-cache.js'), 'fingerprint'],
    { cwd: root, encoding: 'utf8', env }
  ).trim();
  const held = spawnSync(
    'docker',
    ['image', 'ls', '--format', '{{.Repository}}:{{.Tag}}', WARM_REPOSITORY],
    { encoding: 'utf8' }
  );
  if (held.status !== 0) throw new BuildContainerError(`docker image ls failed: ${held.stderr}`);
  const localImages = held.stdout.split('\n').filter(Boolean);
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
  const args = dockerArgs({
    image: chosen.image,
    worktree: root,
    limits,
    user: `${process.getuid()}:${process.getgid()}`,
    outputs,
    command,
    gitCommon,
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
  chooseImage,
  dockerArgs,
  readLimits,
  settingPath,
  parseArguments,
  toolchainTag,
  warmTag,
};
