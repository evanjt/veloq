/**
 * Scenario: an iOS extension's Swift source calls a required reason API, such as UserDefaults,
 * and its tracked folder carries no privacy manifest naming that API.
 *
 * Expected behaviour: the guard refuses the folder, naming the API category. A folder whose
 * manifest lists the category passes, as does a folder that calls no such API.
 */

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SCRIPT = join(__dirname, '../../../scripts/lint-ios-privacy-manifests.mjs');
const roots: string[] = [];
afterAll(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })));

const manifest = (categories: string[]) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict>` +
  `<key>NSPrivacyAccessedAPITypes</key><array>${categories
    .map(
      (c) =>
        `<dict><key>NSPrivacyAccessedAPIType</key><string>${c}</string>` +
        `<key>NSPrivacyAccessedAPITypeReasons</key><array><string>CA92.1</string></array></dict>`
    )
    .join('')}</array></dict></plist>\n`;

function run(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'ios-privacy-'));
  roots.push(root);
  for (const [rel, body] of Object.entries(files)) {
    const full = join(root, rel);
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, body);
  }
  return spawnSync('node', [SCRIPT, '--root', root], { encoding: 'utf8' });
}

const SWIFT_USING_DEFAULTS = 'let d = UserDefaults(suiteName: "group.example.fixture")\n';
const CATEGORY = 'NSPrivacyAccessedAPICategoryUserDefaults';

it('refuses an extension that calls UserDefaults and has no manifest', () => {
  const r = run({ 'fixtureshare/ios/Controller.swift': SWIFT_USING_DEFAULTS });
  expect(r.status).toBe(1);
  expect(r.stderr).toContain('fixtureshare/ios');
  expect(r.stderr).toContain(CATEGORY);
});

it('refuses a manifest that lists another category', () => {
  const r = run({
    'fixtureshare/ios/Controller.swift': SWIFT_USING_DEFAULTS,
    'fixtureshare/ios/PrivacyInfo.xcprivacy': manifest([
      'NSPrivacyAccessedAPICategoryFileTimestamp',
    ]),
  });
  expect(r.status).toBe(1);
  expect(r.stderr).toContain(CATEGORY);
});

it('accepts a manifest that lists the category', () => {
  const r = run({
    'fixtureshare/ios/Controller.swift': SWIFT_USING_DEFAULTS,
    'fixtureshare/ios/PrivacyInfo.xcprivacy': manifest([CATEGORY]),
  });
  expect(r.status).toBe(0);
});

it('accepts a folder whose Swift calls no required reason API', () => {
  const r = run({ 'fixtureshare/ios/Controller.swift': 'let x = 1\n' });
  expect(r.status).toBe(0);
});
