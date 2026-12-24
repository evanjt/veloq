#!/usr/bin/env node
// Reads the live Connect page back and compares it with the manifest its build wrote.
// It only reads. A difference, a missing file or an unlisted file fails the run.
//
// Usage: node scripts/check-live-connect.mjs <manifest.json> [origin]

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { compareLivePage, localReferences } from './lib/connectRelease.mjs';

const [manifestPath, origin = 'https://veloq.fit'] = process.argv.slice(2);
if (!manifestPath) {
  console.error('usage: check-live-connect.mjs <manifest.json> [origin]');
  process.exit(2);
}
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
const ATTEMPTS = 3;

async function fetchBytes(path) {
  let last = 'no attempt';
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    try {
      const response = await fetch(`${origin}/connect/${path}`, { cache: 'no-store' });
      if (response.status === 404) return null;
      if (response.ok) return Buffer.from(await response.arrayBuffer());
      last = `status ${response.status}`;
    } catch (error) {
      last = error instanceof Error ? error.message : String(error);
    }
    await new Promise((resolve) => setTimeout(resolve, attempt * 5000));
  }
  throw new Error(`${path} could not be read after ${ATTEMPTS} tries: ${last}`);
}

const problems = await compareLivePage({
  manifest,
  fetchBytes,
  sha256: (bytes) => createHash('sha256').update(bytes).digest('hex'),
  referencedPaths: (page, bytes) => localReferences(bytes.toString('utf8'), page),
});
if (problems.length > 0) {
  for (const line of problems) console.error(`::error::${line}`);
  process.exit(1);
}
console.log(`the live connect page matches its build (${Object.keys(manifest).length} files)`);
