#!/usr/bin/env node
'use strict';

// The auth worker's build, from the repository root.
//
//   node scripts/auth-worker-build.js hash           print the build of the tree
//   node scripts/auth-worker-build.js deploy         deploy the worker as that build
//   node scripts/auth-worker-build.js check [URL]    compare the live build with the tree
//
// `check` defaults to the health route of auth.veloq.fit. The release run and the
// store drift check run it on the tagged tree, so a worker deployed by hand from
// another tree is refused rather than taken for the release.

const { spawnSync } = require('node:child_process');
const { resolve } = require('node:path');

const {
  BUILD_VARIABLE,
  WORKER_DIRECTORY,
  checkWorkerBuild,
  deployArguments,
  workerBuildHash,
  workerSourceFiles,
} = require('../oauth-proxy/build.js');

const ROOT = resolve(__dirname, '..');
const DEFAULT_HEALTH_URL = 'https://auth.veloq.fit/health';

// A generic client name: the zone's bot protection judges the request, and the
// repository's name stays out of it.
const USER_AGENT = 'veloq-release-check';

function buildOfTree() {
  return workerBuildHash(workerSourceFiles(ROOT));
}

function deploy() {
  const build = buildOfTree();
  console.log(`Deploying the auth worker as build ${build} (${BUILD_VARIABLE})`);
  const result = spawnSync('npx', ['wrangler', ...deployArguments(build)], {
    cwd: resolve(ROOT, WORKER_DIRECTORY),
    stdio: 'inherit',
  });
  if (result.status !== 0) {
    console.error(`The deploy of build ${build} did not finish, so the live build is unchanged.`);
  }
  return result.status ?? 1;
}

async function check(url) {
  const expected = buildOfTree();
  const result = await checkWorkerBuild({
    url,
    expected,
    fetch: (target) => fetch(target, { headers: { 'User-Agent': USER_AGENT }, cache: 'no-store' }),
  });
  console.log(`${result.ok ? 'PASS' : 'FAIL'} ${url}: ${result.reason}`);
  return result.ok ? 0 : 1;
}

async function main(argv) {
  const [command, ...rest] = argv;
  switch (command) {
    case 'hash':
      console.log(buildOfTree());
      return 0;
    case 'deploy':
      return deploy();
    case 'check':
      return check(rest[0] ?? DEFAULT_HEALTH_URL);
    default:
      console.error('usage: auth-worker-build.js hash | deploy | check [URL]');
      return 2;
  }
}

main(process.argv.slice(2)).then(
  (status) => {
    process.exitCode = status;
  },
  (error) => {
    console.error(error && error.message ? error.message : error);
    process.exitCode = 1;
  }
);
