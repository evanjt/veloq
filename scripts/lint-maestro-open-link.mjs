#!/usr/bin/env node
// Every deep link a Maestro flow follows goes through helpers/open-link.yaml.
//
// iOS raises its "Open in <app>?" sheet some time after the link is followed,
// and on a fresh hosted simulator that is later than a one-shot conditional tap
// waits. The conditional is then false, nothing taps the sheet afterwards, and
// the screen under it is asserted behind the sheet. The helper polls for the
// target screen and taps the sheet whenever it is up, so the sheet has one
// owner and a bare `openLink:` is the three-step shape that loses the race.

import { resolve } from 'node:path';

import { indexedSources, refuseEmptyListing } from './lib/indexedSources.mjs';

const HELPER = '.maestro/helpers/open-link.yaml';
const BARE = /^\s*(?:-\s+)?openLink\s*:/;
// The sheet can leave between the visibility check and the tap, and a tap that
// must find it then fails the flow on a screen that needed nothing.
const SHEET_TAP = /^\s*(?:-\s+)?tapOn\s*:\s*["']?Open["']?\s*$/;

const argv = process.argv.slice(2);
const rootFlag = argv.indexOf('--root');
const root = rootFlag === -1 ? process.cwd() : resolve(argv[rootFlag + 1]);

const flows = indexedSources(root, ['.maestro/*.yaml']);
refuseEmptyListing(flows, 'lint-maestro-open-link');

const failures = [];
const sheetTaps = [];
for (const [file, bytes] of flows) {
  if (file === HELPER) continue;
  bytes
    .toString('utf8')
    .split('\n')
    .forEach((line, index) => {
      if (BARE.test(line)) failures.push(`${file}:${index + 1}: ${line.trim()}`);
      if (SHEET_TAP.test(line)) sheetTaps.push(`${file}:${index + 1}: ${line.trim()}`);
    });
}

if (sheetTaps.length > 0) {
  console.error(
    `lint-maestro-open-link: ${sheetTaps.length} tap of the open sheet that is not optional:`
  );
  for (const tap of sheetTaps) console.error(`  ${tap}`);
  console.error('Write it as `tapOn: {text: "Open", optional: true}`.');
}

if (failures.length > 0 || sheetTaps.length > 0) {
  if (failures.length === 0) process.exit(1);
  console.error(`lint-maestro-open-link: ${failures.length} bare openLink outside ${HELPER}:`);
  for (const failure of failures) console.error(`  ${failure}`);
  console.error(
    "Use `runFlow: file: helpers/open-link.yaml` with env LINK and TARGET, the id of the link's screen."
  );
  process.exit(1);
}
