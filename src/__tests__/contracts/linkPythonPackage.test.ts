/**
 * Scenario: the Python package ships its own copy of the published method table, and
 * the page's protocol range lives in `web/connect/link.ts`.
 *
 * Expected behaviour: the copy is byte-identical to the page's table, so a method
 * added to the link reaches the package, and the package's own tests pass.
 */

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(__dirname, '../../..');
const PACKAGE = join(ROOT, 'python/veloq');

describe('veloq Python package', () => {
  it('carries the published method table unchanged', () => {
    const published = readFileSync(join(ROOT, 'web/connect/methods.json'), 'utf8');
    const copy = readFileSync(join(PACKAGE, 'src/veloq/methods.json'), 'utf8');
    // Refreshed with the other link files: node scripts/regenerate-link-files.mjs
    expect(copy).toBe(published);
  });

  it('lists each method\'s parameters, so the package\'s help reads them from its own table', () => {
    const table = JSON.parse(readFileSync(join(PACKAGE, 'src/veloq/methods.json'), 'utf8')) as {
      methods: {
        name: string;
        fields?: { name: string; depth: number; unit: string | null; required: boolean }[];
      }[];
    };
    const named = (name: string) => table.methods.find((m) => m.name === name)?.fields;
    expect(table.methods.every((m) => Array.isArray(m.fields))).toBe(true);
    const places = named('nearby.places')!;
    expect(places.filter((f) => f.required).map((f) => f.name)).toEqual(
      expect.arrayContaining(['latitude', 'longitude', 'sport'])
    );
    const away = named('routes.screen')!.find((f) => f.name === 'maxAwayM');
    expect([away?.unit, away?.depth]).toEqual(['metre', 1]);
    expect(named('link.hello')!.length).toBeGreaterThan(0);
  });

  it('speaks the protocol range the page speaks', () => {
    const link = readFileSync(join(ROOT, 'web/connect/link.ts'), 'utf8');
    const table = JSON.parse(readFileSync(join(PACKAGE, 'src/veloq/methods.json'), 'utf8'));
    expect(table.protocol).toBe(Number(/PAGE_PROTOCOL = (\d+)/.exec(link)?.[1]));
    expect(table.minProtocol).toBe(Number(/PAGE_MIN_PROTOCOL = (\d+)/.exec(link)?.[1]));
  });

  const probe = spawnSync('python3', ['-I', '-m', 'pytest', '--version']);
  const pytestIt = probe.status === 0 ? it : it.skip;

  pytestIt(
    'passes its own tests',
    () => {
      const run = spawnSync('python3', ['-I', '-m', 'pytest', '-q', '-p', 'no:cacheprovider'], {
        cwd: PACKAGE,
        encoding: 'utf8',
      });
      const output = run.stdout + run.stderr;
      expect(output).toMatch(/\d+ passed/);
      // The status alone hides which test failed, so the output rides on the failure.
      expect(run.status === 0 ? 0 : `${run.status}\n${output}`).toBe(0);
    },
    120_000
  );
});
