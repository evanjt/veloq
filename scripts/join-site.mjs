#!/usr/bin/env node
// Two steps of the website's publish, both reading and copying files only.
//
//   node scripts/join-site.mjs manifest <connect-dir> <manifest.json>
//     after the connect build: writes the hash of each of its files.
//   node scripts/join-site.mjs join <docs-dir> <connect-dir> <manifest.json> <out-dir>
//     in the publishing job: refuses a pair that crosses the line between the docs and the
//     connect page, and writes the site to <out-dir>.
//
// It imports nothing outside Node and scripts/lib/sitePublish.mjs, so the job that publishes
// installs no package.

import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { hashTree, joinSite } from './lib/sitePublish.mjs';

const [verb, ...args] = process.argv.slice(2);
try {
  if (verb === 'manifest' && args.length === 2) {
    writeFileSync(resolve(args[1]), `${JSON.stringify(hashTree(resolve(args[0])), null, 2)}\n`);
  } else if (verb === 'join' && args.length === 4) {
    const [docsDir, connectDir, manifest, out] = args.map((arg) => resolve(arg));
    joinSite({ docsDir, connectDir, manifest: JSON.parse(readFileSync(manifest, 'utf8')), out });
    console.log(`site: joined into ${out}`);
  } else {
    throw new Error(
      'usage: join-site.mjs manifest <dir> <file> | join <docs> <connect> <file> <out>'
    );
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
