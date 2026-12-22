const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { existsSync, lstatSync, readFileSync, readlinkSync } = require('node:fs');
const path = require('node:path');

// Hash tracked build inputs, including resources and lockfiles regardless of
// extension. Generated native/build directories must never enter the cache key.
const buildDirectories = new Set([
  'src',
  'app',
  'modules',
  'plugins',
  'widget',
  'push',
  'share',
  'assets',
  'patches',
  'ios',
  'android',
  'config',
  'scripts',
  '.github',
]);

// Tracked directories no build reads: hooks, end-to-end flows, the website, the
// measurement scripts and the OAuth proxy, which deploys on its own, the connect page's source, which
// the website deploy builds, the Python link client, which is published on its own, and the watch
// data field, which its own script builds for the watch store. `check-build-inputs.mjs` refuses a
// tracked top-level directory in neither list.
const excludedDirectories = new Set([
  '.husky',
  '.maestro',
  'measure',
  'oauth-proxy',
  'python',
  'site',
  'watch',
  'web',
]);

// Directories split by platform, whose other platform's half a profile skips.
const platformDirectories = ['widget', 'push', 'share'];

// Workflows that build a native app, or call a workflow that does and so set
// its inputs. Any other workflow runs tests, gates or publishing, and nothing
// it holds reaches a cached app. `scripts/ci-areas.mjs` classifies pull
// requests and names only the build workflows, not the two callers here,
// because a pull request's own checks are a different question from what a
// cached app was built from.
const nativeWorkflows = new Set([
  'build.yml',
  'build-android.yml',
  'build-ios.yml',
  'e2e-gate.yml',
  'e2e.yml',
]);

// Scripts that only read the tree and refuse a change, and the ratchet data
// they read, and the files that make the container a build runs in. An edit to
// one changes whether a build is refused or what the build is run inside, never
// what it packages. Anything else under `scripts/` stays hashed, so a new script
// is hashed until it is named here.
const gateScript =
  /^scripts\/(lint-[^/]*|run-guards\.mjs|in-build-container\.sh|build-warm-image\.sh|build-image\/.*|lib\/build-container(-entry)?\.(js|sh))$/;
const gateData =
  /^scripts\/(baselines\/[^/]+-baseline|[^/]+-allowlist|feature-lazy-requires)\.json$/;

// What a debug build's JavaScript half reads and its native half does not: the
// app's TypeScript and the root files only Metro and the type checker read. A
// debug app loads that half from Metro, so two trees that differ only here can
// share one native build. Under `src/` the config plugins, the translations
// the native strings are written from and the colours the native theme takes
// are read by generation and Gradle, so they stay native.
const nativeUnderSrc = /^src\/(plugins\/|i18n\/locales\/|theme\/appColours\.json$)/;
const javascriptRoot = /^(appEntry\.ts|babel\.config\.js|metro\.config\.js|tsconfig[^/]*\.json)$/;

/** Whether `file`, a repository path, is read only by the JavaScript half. */
function isJavaScriptOnly(file) {
  if (file.startsWith('src/')) return !nativeUnderSrc.test(file);
  return javascriptRoot.test(file);
}

// A package carries native code, or changes what native generation writes,
// when it has an Android project, an Expo module, a config plugin or a React
// Native configuration, or belongs to the toolchains that generate or compile
// the native project. A package not installed counts as native, so a tree
// with no installation never shares a build it cannot judge.
const nativeMarkers = [
  'android',
  'expo-module.config.json',
  'app.plugin.js',
  'react-native.config.js',
];
const nativeToolchain = /^(@expo\/|@react-native\/|expo$|react-native$|uniffi-)/;

function isNativePackage(cwd, installedAt, name) {
  if (nativeToolchain.test(name)) return true;
  const dir = path.join(cwd, installedAt);
  if (!existsSync(dir)) return true;
  return nativeMarkers.some((marker) => existsSync(path.join(dir, marker)));
}

/**
 * The part of the lockfile a native build reads: every installed package that
 * is native, at its version and integrity. The root entry repeats
 * `package.json`, which is read on its own.
 */
function nativeLockContent(cwd, bytes) {
  let lock;
  try {
    lock = JSON.parse(bytes.toString('utf8'));
  } catch {
    return bytes;
  }
  const kept = [];
  for (const key of Object.keys(lock.packages ?? {}).sort()) {
    if (key === '') continue;
    const name = key.slice(key.lastIndexOf('node_modules/') + 'node_modules/'.length);
    if (!isNativePackage(cwd, key, name)) continue;
    const { version, resolved, integrity, link } = lock.packages[key];
    kept.push([key, version ?? null, resolved ?? null, integrity ?? null, link ?? null]);
  }
  return Buffer.from(JSON.stringify(kept));
}

/** `package.json` with the dependencies that carry no native code taken out. */
function nativeManifestContent(cwd, bytes) {
  let manifest;
  try {
    manifest = JSON.parse(bytes.toString('utf8'));
  } catch {
    return bytes;
  }
  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies']) {
    if (!manifest[field]) continue;
    manifest[field] = Object.fromEntries(
      Object.entries(manifest[field]).filter(([name]) =>
        isNativePackage(cwd, path.join('node_modules', name), name)
      )
    );
  }
  return Buffer.from(JSON.stringify(manifest));
}

/**
 * `process.env` without the pointers git exports to everything a hook runs.
 * They beat `cwd`, so without this the hash would be of whatever tree the hook
 * belongs to rather than of `cwd`.
 */
function gitFreeEnv() {
  const env = { ...process.env };
  for (const key of [
    'GIT_DIR',
    'GIT_INDEX_FILE',
    'GIT_WORK_TREE',
    'GIT_OBJECT_DIRECTORY',
    'GIT_COMMON_DIR',
    'GIT_ALTERNATE_OBJECT_DIRECTORIES',
    'GIT_PREFIX',
    'GIT_CEILING_DIRECTORIES',
  ]) {
    delete env[key];
  }
  return env;
}

/** Whether `file`, a repository path, is an input of a `profile` build. */
function isBuildInput(file, profile) {
  // Include root configuration files as well as all supported source trees.
  if (file.includes('/') && !buildDirectories.has(file.split('/')[0])) return false;
  if (/\.md$/i.test(file) || file.startsWith('src/__tests__/')) return false;
  if (/\.(test|spec)\.[cm]?[jt]sx?$/.test(file)) return false;
  if (gateScript.test(file) || gateData.test(file)) return false;
  const workflow = /^\.github\/workflows\/([^/]+)$/.exec(file);
  if (workflow && !nativeWorkflows.has(workflow[1])) return false;
  if (profile !== 'all') {
    const other = profile === 'ios' ? 'android' : 'ios';
    if (platformDirectories.some((dir) => file.startsWith(`${dir}/${other}/`))) return false;
  }
  return true;
}

function git(args, cwd) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: gitFreeEnv(),
    maxBuffer: 1 << 28,
  });
}

function nulList(text) {
  return text.split('\0').filter(Boolean);
}

/** What a working-tree file holds: a link's target, a file's bytes, or nothing. */
function workingContent(full) {
  let stat;
  try {
    stat = lstatSync(full);
  } catch {
    return Buffer.from('\0deleted');
  }
  // A link is its target, as git records it, and may name a directory.
  if (stat.isSymbolicLink()) return Buffer.from(`\0link\0${readlinkSync(full)}`);
  return readFileSync(full);
}

/**
 * A submodule at its recorded commit with nothing edited is that commit, so a
 * clean checkout hashes as CI's does. Otherwise it is the commit it is on and
 * every file its working tree holds, tracked or not, ignored ones aside.
 */
function submoduleContent(dir, recorded) {
  if (!existsSync(path.join(dir, '.git'))) return recorded;
  let head;
  try {
    head = git(['rev-parse', 'HEAD'], dir).trim();
  } catch {
    head = 'unborn';
  }
  const status = git(['status', '--porcelain', '--untracked-files=all'], dir);
  if (head === recorded && status === '') return recorded;
  const hash = createHash('sha256').update(`submodule\0${head}\0`);
  const files = nulList(git(['ls-files', '-z', '--cached', '--others', '--exclude-standard'], dir));
  for (const file of [...new Set(files)].sort()) {
    hash.update(`${file}\0`);
    hash.update(
      createHash('sha256')
        .update(workingContent(path.join(dir, file)))
        .digest()
    );
  }
  return hash.digest('hex');
}

/**
 * The hash of a tree's build inputs. By default it is what CI keys caches on:
 * the files git tracks, at their working-tree content, and each submodule at
 * its recorded commit. `local` makes it the identity of what a build in this
 * tree compiles: untracked source under a build directory counts, ignored
 * build products and scratch files at the root do not, and a submodule with
 * edits is read from its working tree.
 */
function computeSourceHash(
  cwd = process.cwd(),
  profile = 'android',
  { local = false, native = false } = {}
) {
  if (!['android', 'ios', 'all'].includes(profile)) {
    throw new Error(`Unknown source profile: ${profile}`);
  }
  const entries = nulList(git(['ls-files', '--stage', '-z'], cwd)).map((entry) => {
    const [metadata, ...parts] = entry.split('\t');
    const [mode, object, stage] = metadata.split(' ');
    return { file: parts.join('\t'), mode, object, stage };
  });
  if (local) {
    const tracked = new Set(entries.map((e) => e.file));
    for (const file of nulList(git(['ls-files', '-z', '--others', '--exclude-standard'], cwd))) {
      if (file.includes('/') && !tracked.has(file))
        entries.push({ file, mode: 'untracked', stage: '0' });
    }
  }
  entries.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
  const hash = createHash('sha256').update(
    native ? `native-inputs-v1:${profile}\0` : `build-inputs-v2:${profile}\0`
  );
  for (const { file, mode, object, stage } of entries) {
    if (!isBuildInput(file, profile)) continue;
    if (native && isJavaScriptOnly(file)) continue;
    if (stage !== '0') throw new Error(`Unmerged build input: ${file}`);
    hash.update(`${mode}\0${file}\0`);
    const full = path.join(cwd, file);
    let content;
    if (mode === '160000') content = local ? submoduleContent(full, object) : object;
    // Git lists an untracked nested repository as one directory entry.
    else if (file.endsWith('/')) content = Buffer.from(submoduleContent(full, ''));
    else if (local || mode === '120000') content = workingContent(full);
    else content = readFileSync(full);
    if (native && file === 'package-lock.json') content = nativeLockContent(cwd, content);
    if (native && file === 'package.json') content = nativeManifestContent(cwd, content);
    hash.update(createHash('sha256').update(content).digest());
  }
  return hash.digest('hex').slice(0, 12);
}

/**
 * What a debug build's native half is made from: the tree's native inputs as
 * the working tree holds them (`native` above), and the identity and Rust
 * selection the build was asked for. Two trees with one fingerprint package
 * the same native half, whatever their TypeScript. The ABIs are left out: a
 * stored build says which it carries, and the installer checks the handset's.
 */
function computeNativeFingerprint(cwd, { applicationId, profile, features = [] }) {
  const inputs = computeSourceHash(cwd, 'android', { local: true, native: true });
  const selection = JSON.stringify([applicationId, profile, [...new Set(features)].sort()]);
  return createHash('sha256')
    .update(`native-build-v1\0${inputs}\0${selection}`)
    .digest('hex')
    .slice(0, 24);
}

module.exports = {
  buildDirectories,
  computeNativeFingerprint,
  computeSourceHash,
  excludedDirectories,
  isBuildInput,
  isJavaScriptOnly,
};
if (require.main === module) console.log(computeSourceHash(process.cwd(), process.argv[2]));
