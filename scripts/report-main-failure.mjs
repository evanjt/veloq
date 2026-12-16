#!/usr/bin/env node
// Prints the report of a push to main that failed CI, for whatever polls main
// to file. Reads the Test and Build runs the push of <sha> started, and for
// each one that concluded otherwise than success, the jobs of it that failed.
// The decision is in lib/main-gates.js.
//
// Usage: GITHUB_REPOSITORY=owner/name node scripts/report-main-failure.mjs <sha>
// Prints a JSON {title, body} and exits 1 when a gate failed, prints nothing
// and exits 0 when none did. A gate still running is not a failure. It reads
// GH_TOKEN, which needs `actions: read`.

import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const { GATES, failedJobNames, mainFailureReport } = createRequire(import.meta.url)(
  './lib/main-gates.js'
);

const sha = process.argv[2];
const repo = process.env.GITHUB_REPOSITORY;
if (!sha || !repo) {
  console.error('usage: GITHUB_REPOSITORY=owner/name node scripts/report-main-failure.mjs <sha>');
  process.exit(2);
}

function api(path) {
  return JSON.parse(execFileSync('gh', ['api', path], { encoding: 'utf8' }));
}

const failures = [];
for (const gate of GATES) {
  const { workflow_runs: runs = [] } = api(
    `repos/${repo}/actions/workflows/${gate}/runs?head_sha=${sha}&event=push&branch=main&per_page=100`
  );
  const newest = runs.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0];
  if (newest === undefined || newest.status !== 'completed' || newest.conclusion === 'success') {
    continue;
  }
  const { jobs = [] } = api(`repos/${repo}/actions/runs/${newest.id}/jobs?per_page=100`);
  failures.push({ gate, url: newest.html_url, jobs: failedJobNames(jobs) });
}

const report = mainFailureReport(sha, failures);
if (report !== null) {
  console.log(JSON.stringify(report));
  process.exit(1);
}
