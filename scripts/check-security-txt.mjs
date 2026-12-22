#!/usr/bin/env node
// Reads the published security contact file and fails when it names no contact, or its Expires
// date has passed or is within a month. The site is rebuilt only when its files change, so the
// date stays where the last build put it; this is how a lapsed date is noticed.
//
//   node scripts/check-security-txt.mjs [url]     default https://veloq.fit/.well-known/security.txt

import { checkSecurityTxt } from './lib/securityTxt.mjs';

const url = process.argv[2] ?? 'https://veloq.fit/.well-known/security.txt';

const response = await fetch(url);
if (!response.ok) {
  console.error(`security.txt: ${url} answered ${response.status}`);
  process.exit(1);
}
const result = checkSecurityTxt(await response.text(), new Date());
if (!result.ok) {
  console.error(`security.txt: ${url} ${result.reason}`);
  process.exit(1);
}
console.log(`security.txt: ${url} is current`);
