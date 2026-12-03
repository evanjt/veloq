// The host's store of debug builds, keyed by their native fingerprint.
//
// A device job used to build its own debug APK: an installation of its own,
// a generated project, the engine for the handset's ABI and a Gradle build
// with a 4 GB heap, leaving about 1.6 GB under `android/app/build`. Most such
// jobs change only TypeScript, so the native half each built was the one the
// job before it built, and four at once pushed a 31 GB host into swap.
//
// So a debug build is stored under its native fingerprint
// (`computeNativeFingerprint`), and a tree with the same fingerprint takes the
// stored APK instead of building. Its embedded bundle is another tree's: a
// debug app loads the JavaScript Metro serves when Metro answers, so the tree
// serves its own (`scripts/serve-tree-js.sh`) and the screen under test is its
// code. The installer judges such a build by its fingerprint (`--native`).
//
// The store keeps the newest few builds, newest by last use, so it never grows
// past what one host needs. An entry is written beside the store and renamed
// into it, so a reader never sees half of one.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { computeNativeFingerprint } = require('../compute-source-hash.js');
const { BuildRecordError, nativeSelection, recordPath } = require('./build-record.js');

const KEEP = 3;
const APK = 'app-debug.apk';
// Under the Rust build directory, which git ignores and no build reads as input.
const FETCHED = 'modules/veloqrs/build/stored-apk';

/** The store's directory: the environment's, or one per user under the cache home. */
function storeDir(env = process.env) {
  if (env.VELOQ_NATIVE_BUILD_STORE) return env.VELOQ_NATIVE_BUILD_STORE;
  const home = env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache');
  return path.join(home, 'veloq', 'native-builds');
}

/** How many builds the store keeps, at least one. */
function keepCount(env = process.env) {
  const n = Number.parseInt(env.VELOQ_NATIVE_BUILD_KEEP ?? '', 10);
  return Number.isFinite(n) && n > 0 ? n : KEEP;
}

function readRecord(apk) {
  try {
    return JSON.parse(fs.readFileSync(recordPath(apk), 'utf8'));
  } catch {
    return null;
  }
}

/** The stored entries, newest use first, each with its record. */
function entries(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((name) => !name.startsWith('.'))
    .map((name) => {
      const full = path.join(dir, name);
      const apk = path.join(full, APK);
      return { name, full, apk, record: readRecord(apk), time: fs.statSync(full).mtimeMs };
    })
    .sort((a, b) => b.time - a.time);
}

/** Remove all but the `keep` newest entries. */
function prune(dir, keep) {
  for (const entry of entries(dir).slice(keep)) {
    fs.rmSync(entry.full, { recursive: true, force: true });
  }
}

function touch(full) {
  const now = new Date();
  fs.utimesSync(full, now, now);
}

/**
 * Store the debug build at `apk`, made in `root`, under its native fingerprint.
 * The tree must still be the one the record names, so a build is never stored
 * under a fingerprint it was not made from. Returns the entry's directory.
 */
function storeBuild(root, apk, { dir = storeDir(), keep = keepCount() } = {}) {
  const record = readRecord(apk);
  if (!record) throw new BuildRecordError(`no build record beside ${apk}`);
  if (record.variant !== 'debug') {
    throw new BuildRecordError(`only a debug build is stored, this one is ${record.variant}`);
  }
  const fingerprint = record.native?.fingerprint;
  if (!fingerprint) throw new BuildRecordError('the build record carries no native fingerprint');
  const tree = computeNativeFingerprint(root, nativeSelection(record));
  if (tree !== fingerprint) {
    throw new BuildRecordError(
      `the build's native fingerprint is ${fingerprint}, the tree's is now ${tree}: rebuild before storing`
    );
  }
  const targets = [...(record.rust?.targets ?? [])].sort();
  const name = `${fingerprint}-${targets.join('_') || 'none'}`;
  const target = path.join(dir, name);
  fs.mkdirSync(dir, { recursive: true });
  if (fs.existsSync(path.join(target, APK))) {
    touch(target);
  } else {
    const staging = fs.mkdtempSync(path.join(dir, '.staging-'));
    try {
      fs.copyFileSync(apk, path.join(staging, APK));
      fs.copyFileSync(recordPath(apk), recordPath(path.join(staging, APK)));
      fs.renameSync(staging, target);
    } catch (error) {
      fs.rmSync(staging, { recursive: true, force: true });
      // Another job stored the same build first, which is as good.
      if (!fs.existsSync(path.join(target, APK))) throw error;
    }
  }
  prune(dir, keep);
  return target;
}

/**
 * The stored entry for `root` under `selection`, carrying `abi` when one is
 * named, or null.
 */
function findBuild(root, selection, { dir = storeDir(), abi = null } = {}) {
  const fingerprint = computeNativeFingerprint(root, selection);
  return (
    entries(dir).find(
      (entry) =>
        entry.record?.native?.fingerprint === fingerprint &&
        (!abi || (entry.record.rust?.targets ?? []).includes(abi))
    ) ?? null
  );
}

/**
 * Copy the stored build for `root` into the tree and return the APK's path, or
 * null when the store holds none. The copy is the tree's own, so pruning the
 * store never takes an APK out from under an install.
 */
function fetchBuild(root, selection, { dir = storeDir(), abi = null } = {}) {
  const entry = findBuild(root, selection, { dir, abi });
  if (!entry) return null;
  touch(entry.full);
  const into = path.join(root, FETCHED, APK);
  fs.mkdirSync(path.dirname(into), { recursive: true });
  fs.copyFileSync(entry.apk, into);
  fs.copyFileSync(recordPath(entry.apk), recordPath(into));
  return into;
}

module.exports = { FETCHED, fetchBuild, findBuild, keepCount, prune, storeBuild, storeDir };
