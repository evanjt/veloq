#!/usr/bin/env node
// Every copy of the release version must agree with the app's. The engine
// stamps its exports with its crate version, so the crate and its lock entry
// are copies too, and the store builds take their version name from app.json.
// Both stores refuse a build number they have already seen, so the iOS build
// number and the Android version code move together. The first-party client
// crates inherit the workspace's version or hardcode their own, and each one
// is checked, so a client that reports a stale version to the phone is refused.
import { resolve } from 'node:path';

import { trackedText } from './lib/indexedSources.mjs';

const root = resolve(process.argv[2] ?? '.');
const version = (file) => JSON.parse(trackedText(root, file)).version;
const WORKSPACE = 'modules/veloqrs/rust';
// tracematch is a separate repository with its own version. veloqrs is checked
// from its own manifest above, so neither is read again as a client crate.
const OUTSIDE_THE_CLIENTS = ['tracematch', 'veloqrs'];
const INHERITS = /^version\s*(?:\.\s*workspace\s*=\s*true|=\s*\{\s*workspace\s*=\s*true\s*\})/m;

/** The `version` line of the package block naming `name`, or undefined. */
function cargoVersion(text, name) {
  if (text === undefined) return undefined;
  for (const block of text.split(/^\[\[?package\]\]?\s*$/m).slice(1)) {
    const body = block.split(/^\[/m)[0];
    const declared = body.match(/^name\s*=\s*"([^"]*)"/m)?.[1];
    if (declared !== undefined && declared !== name) continue;
    const found = body.match(/^version\s*=\s*"([^"]*)"/m)?.[1];
    if (found) return found;
  }
  return undefined;
}

/** The body of the `[header]` table, up to the next table, or undefined. */
function tableBody(text, header) {
  if (text === undefined) return undefined;
  const at = text.match(new RegExp(`^\\[${header.replace(/\./g, '\\.')}\\]\\s*$`, 'm'));
  return at ? text.slice(at.index + at[0].length).split(/^\[/m)[0] : undefined;
}

/** The `[workspace.package]` version of the workspace root, or undefined. */
function workspaceVersion(text) {
  return tableBody(text, 'workspace.package')?.match(/^version\s*=\s*"([^"]*)"/m)?.[1] || undefined;
}

/** The `[package]` version of a manifest, the workspace's when it inherits, or undefined. */
function manifestVersion(text, workspace) {
  const body = tableBody(text, 'package');
  if (body === undefined) return undefined;
  if (INHERITS.test(body)) return workspace;
  return body.match(/^version\s*=\s*"([^"]*)"/m)?.[1] || undefined;
}

/** The member directories the workspace root lists. */
function workspaceMembers(text) {
  const list = text?.match(/members\s*=\s*\[([^\]]*)\]/)?.[1] ?? '';
  return list
    .split(',')
    .map((member) => member.trim().replace(/^"|"$/g, '').trim())
    .filter(Boolean);
}

const app = version('package.json');
const module = version('modules/veloqrs/package.json');
const lock = JSON.parse(trackedText(root, 'package-lock.json'));
const lockedModule = lock.packages?.['modules/veloqrs']?.version;
const workspaceText = trackedText(root, `${WORKSPACE}/Cargo.toml`);
const workspace = workspaceVersion(workspaceText);
const crate = manifestVersion(trackedText(root, `${WORKSPACE}/veloqrs/Cargo.toml`), workspace);
const lockedCrate = cargoVersion(trackedText(root, `${WORKSPACE}/Cargo.lock`), 'veloqrs');
if ([module, lockedModule, crate, lockedCrate].some((v) => v !== app)) {
  console.error(
    `check-module-version: veloqrs version ${module}, lock version ${lockedModule}, ` +
      `crate version ${crate}, crate lock version ${lockedCrate}, app version ${app} differ`
  );
  process.exit(1);
}

const clients = workspaceMembers(workspaceText)
  .filter((member) => !OUTSIDE_THE_CLIENTS.includes(member))
  .map((member) => {
    const text = trackedText(root, `${WORKSPACE}/${member}/Cargo.toml`);
    const label = tableBody(text, 'package')?.match(/^name\s*=\s*"([^"]*)"/m)?.[1] ?? member;
    return { label, version: manifestVersion(text, workspace) };
  });
const stale = [{ label: 'workspace', version: workspace }, ...clients].filter(
  (copy) => copy.version !== app
);
if (stale.length > 0) {
  console.error(
    `check-module-version: ${stale.map((copy) => `${copy.label} version ${copy.version}`).join(', ')}, ` +
      `app version ${app} differ`
  );
  process.exit(1);
}

const expo = JSON.parse(trackedText(root, 'app.json')).expo;
const buildNumber = expo?.ios?.buildNumber;
const versionCode = expo?.android?.versionCode;
if (expo?.version !== app) {
  console.error(
    `check-module-version: app.json version ${expo?.version}, app version ${app} differ`
  );
  process.exit(1);
}
if (!Number.isInteger(versionCode) || buildNumber !== String(versionCode)) {
  console.error(
    `check-module-version: iOS build number ${buildNumber}, ` +
      `Android version code ${versionCode} differ`
  );
  process.exit(1);
}
console.log(`check-module-version: ${app} (${versionCode})`);
