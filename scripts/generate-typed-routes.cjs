#!/usr/bin/env node
// Writes `.expo/types/router.d.ts`, the declaration `tsc` reads to check every route literal
// against the files under `src/app`. Expo writes it only when its dev server starts, and git
// ignores it, so every type check runs this first. The file is replaced only when its content
// changes, so an unchanged route tree leaves the incremental build's inputs alone.
//
// Usage: node scripts/generate-typed-routes.cjs [tree-root]
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(process.argv[2] || path.join(__dirname, '..'));
const target = path.join(root, '.expo/types/router.d.ts');

function fail(message) {
  console.error(`generate-typed-routes: ${message}`);
  process.exit(1);
}

const appRoot = path.join(root, 'src/app');
if (!fs.existsSync(appRoot)) fail(`${appRoot} does not exist`);
process.env.EXPO_ROUTER_APP_ROOT = appRoot;

let regenerateDeclarations;
try {
  const resolved = require.resolve('@expo/router-server/build/typed-routes', { paths: [root] });
  ({ regenerateDeclarations } = require(resolved));
} catch (error) {
  fail(`cannot load @expo/router-server from ${root}: ${error.message}`);
}

// The generator writes `router.d.ts` into the directory it is given, after a debounce.
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'typed-routes-'));
regenerateDeclarations(scratch);

const written = path.join(scratch, 'router.d.ts');
const deadline = Date.now() + 30_000;
const timer = setInterval(() => {
  if (fs.existsSync(written)) {
    clearInterval(timer);
    const next = fs.readFileSync(written);
    fs.rmSync(scratch, { recursive: true, force: true });
    const current = fs.existsSync(target) ? fs.readFileSync(target) : null;
    if (current === null || !current.equals(next)) {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, next);
    }
  } else if (Date.now() > deadline) {
    clearInterval(timer);
    fs.rmSync(scratch, { recursive: true, force: true });
    fail('the generator wrote no declaration');
  }
}, 50);
