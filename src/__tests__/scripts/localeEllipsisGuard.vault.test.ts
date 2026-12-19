/**
 * Scenario: locale copy wrote the ellipsis both as three full stops and as the
 * one character, and a line that added its own dots to a string already ending
 * in them printed six.
 *
 * Expected behaviour: the guard fails on three full stops in any locale value,
 * nested or not, and names the file and the key. The single character passes,
 * and so do three full stops outside the locale bundles.
 */

import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { initFixtureRepo } from '../__shared__/gitFixture';
import { runScript } from '../__shared__/scriptFixture';

const SCRIPT = join(__dirname, '../../../scripts/lint-locale-ellipsis.mjs');
const GENERIC_RIDE_SCRIPT = join(__dirname, '../../../scripts/lint-generic-ride.mjs');

function runGuard(root: string): { status: number; output: string } {
  return runScript(SCRIPT, ['--root', root]);
}

const roots: string[] = [];

function fixture(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'locale-ellipsis-'));
  roots.push(root);
  for (const [path, contents] of Object.entries(files)) {
    const full = join(root, path);
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, contents);
  }
  initFixtureRepo(root);
  return root;
}

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

it('fails on three full stops in a nested locale value and names the key', () => {
  const root = fixture({
    'src/i18n/locales/xx.json': JSON.stringify({
      kiln: { firing: 'Firing the glaze…', cooling: { slow: 'Cooling the kiln...' } },
    }),
  });

  const { status, output } = runGuard(root);

  expect(status).toBe(1);
  expect(output).toContain('src/i18n/locales/xx.json');
  expect(output).toContain('kiln.cooling.slow');
  expect(output).not.toContain('kiln.firing');
});

it('fails on three full stops before a placeholder', () => {
  const root = fixture({
    'src/i18n/locales/yy.json': JSON.stringify({ kiln: { heat: 'Heating... {{degrees}}' } }),
  });

  expect(runGuard(root).status).toBe(1);
});

it('passes the single character and three full stops outside the locales', () => {
  const root = fixture({
    'src/i18n/locales/xx.json': JSON.stringify({ kiln: { firing: 'Firing the glaze…' } }),
    'src/kiln/notes.ts': 'const spread = [...glazes];\n',
  });

  const { status } = runGuard(root);

  expect(status).toBe(0);
});

/**
 * Scenario: English copy called every activity a ride, though most of a library is runs, swims
 * and walks.
 *
 * Expected behaviour: the generic-ride guard fails on "ride" or "rides" as a noun in an English
 * locale value, a docs page or a store release note, and names the file and the key or line.
 * Sport names, the verb, code spans and non-English locales pass.
 */
function runGenericRideGuard(root: string): { status: number; output: string } {
  return runScript(GENERIC_RIDE_SCRIPT, ['--root', root]);
}

it('fails on a generic ride in an English locale value and names the key', () => {
  const root = fixture({
    'src/i18n/locales/en-GB.json': JSON.stringify({
      kiln: { firing: 'Part of this ride could not be read', fine: 'Part of this activity' },
      count_other: '{{count}} rides',
    }),
  });

  const { status, output } = runGenericRideGuard(root);

  expect(status).toBe(1);
  expect(output).toContain('src/i18n/locales/en-GB.json');
  expect(output).toContain('kiln.firing');
  expect(output).toContain('count_other');
  expect(output).not.toContain('kiln.fine');
});

it('fails on a ride in an en-AU or en-US override', () => {
  for (const locale of ['en-AU', 'en-US']) {
    const root = fixture({
      [`src/i18n/locales/${locale}.json`]: JSON.stringify({ a: { b: 'No rides yet' } }),
    });
    expect(runGenericRideGuard(root).status).toBe(1);
  }
});

it('passes sport names, other locales and the verb', () => {
  const root = fixture({
    'src/i18n/locales/en-GB.json': JSON.stringify({
      types: { Ride: 'Ride', GravelRide: 'Gravel Ride', EMountainBikeRide: 'E-Mountain Bike Ride' },
    }),
    'src/i18n/locales/fr.json': JSON.stringify({ a: 'Ma ride' }),
    'site/src/content/docs/a.md':
      'Veloq finds the roads you ride again, and `ride_identity` stays.\n',
  });

  expect(runGenericRideGuard(root).status).toBe(0);
});

it('fails on a ride noun in a docs page and in a release note', () => {
  const docs = fixture({ 'site/src/content/docs/a.md': 'One line.\n\nA ride joins the route.\n' });
  const docsRun = runGenericRideGuard(docs);
  expect(docsRun.status).toBe(1);
  expect(docsRun.output).toContain('site/src/content/docs/a.md:3');

  const notes = fixture({
    'config/fastlane/metadata/ios/en-GB/release_notes.txt': 'Your rides are safe.\n',
  });
  expect(runGenericRideGuard(notes).status).toBe(1);

  const android = fixture({
    'config/fastlane/metadata/android/en-US/changelogs/9.txt': 'Rides interrupted by a crash.\n',
  });
  expect(runGenericRideGuard(android).status).toBe(1);
});
