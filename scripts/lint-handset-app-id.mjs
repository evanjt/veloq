#!/usr/bin/env node
// Handset scripts read the application id, they do not spell it.
//
// `scripts/lib/maestro-app-id.sh` resolves the id from `APP_ID` or the build
// variant. A script that writes `com.veloq.app.dev` into its own source drives
// or pulls from that package whatever variant is installed, so a run against
// another variant reads the wrong app. Comments may name the ids. The helper
// itself holds them, and the X// purpose, because it captures the data a released build wrote.

import { indexedSources, refuseEmptyListing } from './lib/indexedSources.mjs';
import { guardRoot } from './lib/guardArgs.mjs';

const root = guardRoot(import.meta.url);

const ALLOWED = new Set(['scripts/capture-v12-fixture.sh', 'scripts/upgrade-test.sh']);

const tracked = indexedSources(root, ['scripts']);
refuseEmptyListing(tracked, 'Handset app id guard');

const failures = [];
for (const [file, bytes] of tracked) {
  if (!/^scripts\/[^/]+\.sh$/.test(file) || ALLOWED.has(file)) continue;
  bytes
    .toString('utf8')
    .split('\n')
    .forEach((line, i) => {
      if (/^\s*#/.test(line)) return;
      if (/com\.veloq\.app\b/.test(line)) failures.push(`${file}:${i + 1}  ${line.trim()}`);
    });
}

if (failures.length > 0) {
  console.error(
    `A handset script spells the application id: ${failures.length}. Source scripts/lib/maestro-app-id.sh and call veloq_maestro_app_id.\n`
  );
  for (const f of failures) console.error(`  ${f}`);
  process.exit(1);
}

console.log('Handset app id guard: no script spells the application id.');
