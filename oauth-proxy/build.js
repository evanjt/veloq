'use strict';

// The build of the auth worker: one hash of the files it is deployed from. The
// deploy names it as the plain variable WORKER_BUILD, the worker answers it at
// /health, and the release run and the store check compare it with the tree they
// were started on. Nothing else computes it, so the three cannot disagree about
// what a build is.
//
// The hash covers what wrangler bundles and binds: the worker's sources, its
// lockfile and its wrangler config. A readme or a note under oauth-proxy/ moves
// nothing that runs, so it does not move the hash.

const { Buffer } = require('node:buffer');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const BUILD_VARIABLE = 'WORKER_BUILD';
const WORKER_DIRECTORY = 'oauth-proxy';
const HASH_LENGTH = 12;

// Waits before each retry of a request the zone's bot protection may refuse.
const RETRY_DELAYS_MS = [5000, 15000, 30000];

const HEALTH_ANSWER = /^OK(?: ([0-9a-f]{12}))?$/;

/** Whether a repository path is one the worker's build reads. */
function isWorkerSource(path) {
  return (
    path.startsWith(`${WORKER_DIRECTORY}/src/`) ||
    path === `${WORKER_DIRECTORY}/package-lock.json` ||
    path === `${WORKER_DIRECTORY}/wrangler.toml`
  );
}

/**
 * The covered files of the working tree at `root`, as `[path, bytes]` pairs.
 * Tracked and unignored untracked files both count, so an import the deploy
 * bundles but the index does not hold still moves the hash.
 */
function workerSourceFiles(root) {
  const listed = execFileSync(
    'git',
    [
      'ls-files',
      '-co',
      '--exclude-standard',
      '-z',
      '--',
      `${WORKER_DIRECTORY}/src`,
      `${WORKER_DIRECTORY}/package-lock.json`,
      `${WORKER_DIRECTORY}/wrangler.toml`,
    ],
    { cwd: root, encoding: 'utf8' }
  );
  return listed
    .split('\0')
    .filter((path) => path !== '' && isWorkerSource(path))
    .map((path) => [path, readFileSync(join(root, path))]);
}

/**
 * The build of `files`, the `[path, bytes]` pairs of the worker's inputs, in
 * any order. Strings are read as UTF-8.
 */
function workerBuildHash(files) {
  const covered = files
    .filter(([path]) => isWorkerSource(path))
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const hash = createHash('sha256');
  for (const [path, bytes] of covered) {
    const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes, 'utf8');
    hash.update(`${path}\n${buffer.length}\n`);
    hash.update(buffer);
  }
  return hash.digest('hex').slice(0, HASH_LENGTH);
}

/** The `wrangler` arguments that deploy the worker as build `build`. */
function deployArguments(build) {
  return ['deploy', '--var', `${BUILD_VARIABLE}:${build}`];
}

/**
 * Judges a health answer against the build the tree expects. A bare `OK` names
 * no build, so it cannot match: it is refused as unverified, not as a match.
 */
function compareWorkerBuild(body, expected) {
  const answer = String(body).trim();
  const match = HEALTH_ANSWER.exec(answer);
  if (!match) {
    return { ok: false, reason: 'health did not answer OK' };
  }
  if (match[1] === undefined) {
    return {
      ok: false,
      reason: `health names no build, so the live build is unknown (expected ${expected})`,
    };
  }
  if (match[1] !== expected) {
    return {
      ok: false,
      reason: `live build ${match[1]} differs from the tagged build ${expected}`,
    };
  }
  return { ok: true, reason: `live build ${expected} matches the tagged build` };
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Reads `url` until it answers with a health answer, and judges it against
 * `expected`. A refusal, a non-200 answer or a failed request is retried; when
 * every try fails the result is unknown, never a match.
 */
async function checkWorkerBuild({
  url,
  expected,
  fetch,
  sleep = delay,
  attempts = RETRY_DELAYS_MS.length + 1,
}) {
  let last = 'no answer';
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    if (attempt > 1) {
      await sleep(RETRY_DELAYS_MS[Math.min(attempt - 2, RETRY_DELAYS_MS.length - 1)]);
    }
    try {
      const response = await fetch(url);
      if (response.status !== 200) {
        last = `HTTP ${response.status}`;
        continue;
      }
      const body = (await response.text()).trim();
      if (HEALTH_ANSWER.test(body)) {
        return compareWorkerBuild(body, expected);
      }
      last = 'HTTP 200 without a health answer';
    } catch (error) {
      last = `request failed: ${error && error.name ? error.name : 'unknown error'}`;
    }
  }
  return {
    ok: false,
    reason: `unknown: ${url} did not answer after ${attempts} tries (${last})`,
  };
}

module.exports = {
  BUILD_VARIABLE,
  WORKER_DIRECTORY,
  checkWorkerBuild,
  compareWorkerBuild,
  deployArguments,
  isWorkerSource,
  workerBuildHash,
  workerSourceFiles,
};
