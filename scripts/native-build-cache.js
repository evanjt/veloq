#!/usr/bin/env node
// The host's store of debug builds, by native fingerprint (`scripts/lib/native-build-cache.js`).
//
//   node scripts/native-build-cache.js fingerprint
//       prints this tree's native fingerprint for the selection below
//   node scripts/native-build-cache.js fetch
//       copies the stored build for this tree into it and prints the APK's
//       path, or exits 3 when the store holds none
//   node scripts/native-build-cache.js store [--apk PATH]
//       stores the debug build this tree just made
//
// The selection is the one `npm run android:debug` builds: APP_VARIANT (dev by
// default), VELOQRS_RUST_PROFILE (release-dev by default), VELOQRS_CARGO_FEATURES,
// and VELOQ_BUILD_ABI for the ABI a fetched build must carry. The store is
// VELOQ_NATIVE_BUILD_STORE, or `veloq/native-builds` under the cache home, and
// keeps VELOQ_NATIVE_BUILD_KEEP builds, three by default.

const path = require('node:path');

const { IdentityError, selected } = require('./lib/app-identity.js');
const { BuildRecordError } = require('./lib/build-record.js');
const { computeNativeFingerprint } = require('./compute-source-hash.js');
const cache = require('./lib/native-build-cache.js');

const ROOT = path.resolve(__dirname, '..');
const DEBUG_APK = path.join(ROOT, 'android/app/build/outputs/apk/debug/app-debug.apk');
const MISS = 3;

function selection(env) {
  let applicationId;
  try {
    applicationId = selected({ ...env, APP_VARIANT: env.APP_VARIANT || 'dev' }).appId;
  } catch (error) {
    if (error instanceof IdentityError) throw new BuildRecordError(error.message);
    throw error;
  }
  return {
    applicationId,
    profile: env.VELOQRS_RUST_PROFILE || 'release-dev',
    features: String(env.VELOQRS_CARGO_FEATURES ?? '')
      .split(/[\s,]+/)
      .filter(Boolean),
  };
}

function main(argv = process.argv.slice(2), env = process.env) {
  const [command, ...rest] = argv;
  const options = { dir: cache.storeDir(env), keep: cache.keepCount(env) };
  if (command === 'fingerprint') {
    console.log(computeNativeFingerprint(ROOT, selection(env)));
    return 0;
  }
  if (command === 'fetch') {
    const apk = cache.fetchBuild(ROOT, selection(env), {
      dir: options.dir,
      abi: env.VELOQ_BUILD_ABI || null,
    });
    if (!apk) {
      console.error(`native-build-cache: no stored build for this tree in ${options.dir}`);
      return MISS;
    }
    console.log(apk);
    return 0;
  }
  if (command === 'store') {
    let apk = DEBUG_APK;
    if (rest[0] === '--apk' && rest[1]) apk = path.resolve(rest[1]);
    else if (rest.length) throw new BuildRecordError(`unknown argument ${rest[0]}`);
    const entry = cache.storeBuild(ROOT, apk, options);
    console.error(`native-build-cache: stored ${path.basename(entry)} in ${options.dir}`);
    return 0;
  }
  throw new BuildRecordError('usage: native-build-cache.js fingerprint|fetch|store [--apk PATH]');
}

if (require.main === module) {
  try {
    process.exit(main());
  } catch (error) {
    console.error(
      `native-build-cache: ${error instanceof BuildRecordError ? error.message : error.stack}`
    );
    process.exit(error instanceof BuildRecordError ? 1 : 2);
  }
}

module.exports = { main, selection };
