/**
 * Scenario: every Health Connect permission the release manifest declares has
 * console text in the declaration file, and the file names no other permission.
 * Expected behaviour: the two sets are equal, and each entry has a body.
 */

import fs from 'fs';
import path from 'path';

const healthPlugin = require('@/../src/plugins/with-android-health-connect.js');

const DECLARATION_FILE = path.resolve(
  __dirname,
  '../../config/fastlane/health-connect-declaration.txt'
);

const PERMISSION_PREFIX = 'android.permission.health.';

function declaredInFile(text: string): Map<string, string> {
  const sections = new Map<string, string>();
  let current: string | null = null;
  for (const line of text.split('\n')) {
    const heading = /^##\s+(\S+)\s*$/.exec(line);
    if (heading) {
      current = heading[1];
      sections.set(current, '');
      continue;
    }
    if (current !== null) {
      sections.set(current, `${sections.get(current)}${line}\n`);
    }
  }
  return new Map([...sections].filter(([name]) => name.startsWith(PERMISSION_PREFIX)));
}

function manifestWith(permissions: string[]) {
  return {
    manifest: {
      'uses-permission': permissions.map((name) => ({ $: { 'android:name': name } })),
    },
  };
}

function permissionNames(manifest: { manifest: Record<string, unknown> }): string[] {
  const entries = (manifest.manifest['uses-permission'] ?? []) as {
    $: { 'android:name': string };
  }[];
  return entries.map((entry) => entry.$['android:name']);
}

describe('Health Connect permission declaration', () => {
  const text = fs.readFileSync(DECLARATION_FILE, 'utf8');
  const sections = declaredInFile(text);
  const declared: string[] = healthPlugin.HEALTH_CONNECT_PERMISSIONS;

  it('gives console text for every permission the plugin declares', () => {
    expect([...sections.keys()].sort()).toEqual([...declared].sort());
  });

  it('gives each permission a non-empty body', () => {
    for (const [name, body] of sections) {
      expect({ name, empty: body.trim() === '' }).toEqual({ name, empty: false });
    }
  });

  it('adds every declared permission to a manifest that has none', () => {
    const manifest = manifestWith([]);
    const configured = healthPlugin.configureManifest(manifest);
    expect([...permissionNames(configured)].sort()).toEqual([...declared].sort());
  });

  it('keeps existing permissions and does not duplicate on a second run', () => {
    const existing = 'android.permission.INTERNET';
    const once = healthPlugin.configureManifest(manifestWith([existing]));
    const twice = healthPlugin.configureManifest(once);
    const names = permissionNames(twice);
    expect(names).toContain(existing);
    expect(names.length).toBe(declared.length + 1);
    expect(new Set(names).size).toBe(names.length);
  });
});
