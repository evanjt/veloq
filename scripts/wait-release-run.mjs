#!/usr/bin/env node
// Waits for the Release workflow run of a tag to conclude success, so a registry publish that
// cannot be taken back follows the app release's own checks (signing, store builds) rather than
// racing them. Exits non-zero when that run fails, never appears or is still going at the limit.
//
// Usage: GITHUB_REPOSITORY=owner/name node scripts/wait-release-run.mjs <tag> <sha>
// It reads GH_TOKEN, which needs `actions: read`.
import { execFileSync } from 'node:child_process';

const APPEAR_WAIT_S = 600;
const MAX_WAIT_S = 7200;
const POLL_S = 30;

const [tag, sha] = process.argv.slice(2);
const repo = process.env.GITHUB_REPOSITORY;
if (!tag || !sha || !repo) {
  console.error(
    'usage: GITHUB_REPOSITORY=owner/name node scripts/wait-release-run.mjs <tag> <sha>'
  );
  process.exit(2);
}

function releaseRun() {
  const json = execFileSync(
    'gh',
    [
      'api',
      `repos/${repo}/actions/workflows/release.yml/runs?head_sha=${sha}&event=push&branch=${tag}&per_page=100`,
    ],
    { encoding: 'utf8' }
  );
  const runs = (JSON.parse(json).workflow_runs ?? []).filter((run) => run.head_branch === tag);
  return runs.sort((a, b) => (a.created_at < b.created_at ? 1 : -1))[0];
}

for (let waited = 0; ; waited += POLL_S) {
  const run = releaseRun();
  if (!run && waited >= APPEAR_WAIT_S) {
    console.error(`::error::No Release run for tag ${tag} at ${sha} after ${APPEAR_WAIT_S}s.`);
    process.exit(1);
  }
  if (run?.status === 'completed') {
    if (run.conclusion === 'success') {
      console.log(`Release run ${run.id} for tag ${tag} succeeded.`);
      process.exit(0);
    }
    console.error(`::error::Release run ${run.id} for tag ${tag} ended ${run.conclusion}.`);
    process.exit(1);
  }
  if (waited >= MAX_WAIT_S) {
    console.error(`::error::Release run for tag ${tag} is still going after ${MAX_WAIT_S}s.`);
    process.exit(1);
  }
  await new Promise((r) => setTimeout(r, POLL_S * 1000));
}
