#!/usr/bin/env node
// Checks the merged release AndroidManifest.xml against the accepted components in
// config/egress-hosts.json. A service, receiver, provider, meta-data key or permission a
// dependency adds to the release build is how a library registers a background service or a
// vendor connection without app.json naming it. A name outside the list fails, and so does a
// listed name the manifest no longer carries, so the list stays what the build holds.
//
// The manifest exists only after a Gradle build, so this runs in the Android build job:
//   node scripts/check-release-manifest.mjs android/app/build/intermediates/merged_manifests/release/processReleaseManifest/AndroidManifest.xml
//   --accepted FILE   read `androidComponents` from FILE instead of config/egress-hosts.json
//
// The application id differs by variant, so a name carrying it is read as `${applicationId}`.

import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const TAGS = ['service', 'receiver', 'provider', 'meta-data', 'uses-permission', 'permission'];
const APP_IDS = ['com.veloq.app.dev', 'com.veloq.app'];

export function manifestNames(xml) {
  const names = new Set();
  for (const tag of TAGS) {
    for (const match of xml.matchAll(new RegExp(`<${tag}\\b[^>]*?android:name="([^"]+)"`, 'g'))) {
      names.add(normalise(match[1]));
    }
  }
  return names;
}

export function normalise(name) {
  for (const id of APP_IDS) {
    if (name === id || name.startsWith(`${id}.`))
      return `\${applicationId}${name.slice(id.length)}`;
  }
  return name;
}

export function problems(xml, accepted) {
  const present = manifestNames(xml);
  const listed = new Set(accepted);
  return [
    ...[...present]
      .filter((name) => !listed.has(name))
      .sort()
      .map((name) => `${name}  is in the release manifest and not in androidComponents`),
    ...[...listed]
      .filter((name) => !present.has(name))
      .sort()
      .map((name) => `${name}  is in androidComponents and not in the release manifest`),
  ];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const at = args.indexOf('--accepted');
  const acceptedFile =
    at >= 0
      ? args[at + 1]
      : join(dirname(fileURLToPath(import.meta.url)), '..', 'config', 'egress-hosts.json');
  const manifest = args.find((arg, i) => !arg.startsWith('--') && i !== at + 1);
  if (!manifest) {
    console.error('usage: check-release-manifest.mjs MANIFEST [--accepted FILE]');
    process.exit(2);
  }
  const accepted = JSON.parse(readFileSync(acceptedFile, 'utf8')).androidComponents ?? [];
  const found = problems(readFileSync(manifest, 'utf8'), accepted);
  if (found.length > 0) {
    console.error(
      `check-release-manifest: ${found.length} to fix. Review each new name for what it contacts, then add it to androidComponents in config/egress-hosts.json:\n${found.map((f) => `  ${f}`).join('\n')}`
    );
    process.exit(1);
  }
}
