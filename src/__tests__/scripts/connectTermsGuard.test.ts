/**
 * Scenario: Connect strings drifted from the phone's words, calling an activity a ride and a
 * count passes, attempts or visits.
 *
 * Expected behaviour: a retired term in an English `connectPage` string is refused with its key.
 * A sport's own name and a clean string are accepted.
 */

import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { gitFreeEnv, initFixtureRepo } from '../__shared__/gitFixture';

const SCRIPT = join(__dirname, '../../../scripts/lint-source-rules.mjs');
const roots: string[] = [];

function run(connectPage: object): { status: number; output: string } {
  const root = mkdtempSync(join(tmpdir(), 'connect-terms-'));
  roots.push(root);
  mkdirSync(join(root, 'src/i18n/locales'), { recursive: true });
  writeFileSync(join(root, 'src/i18n/locales/en-GB.json'), JSON.stringify({ connectPage }));
  initFixtureRepo(root);
  try {
    const output = execFileSync('node', [SCRIPT, '--rule', 'connect-terms', '--root', root], {
      encoding: 'utf8',
      env: gitFreeEnv(),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { status: 0, output };
  } catch (error) {
    const e = error as { status: number; stdout?: string; stderr?: string };
    return { status: e.status, output: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
}

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

it.each([
  ['export.since', 'Rides since'],
  ['routes.count', '12 passes'],
  ['routes.title', 'Attempts'],
  ['settings.min', 'Minimum visits'],
])('refuses %s reading "%s"', (path, text) => {
  const [group, key] = path.split('.') as [string, string];
  const { status, output } = run({ [group]: { [key]: text } });
  expect(status).toBe(1);
  expect(output).toContain(`connectPage.${path}`);
});

it('accepts a sport name and the glossary words', () => {
  const { status } = run({
    families: { ride: 'Ride' },
    routes: { count: '{{attempts}} activities', traversals: 'Traversals' },
  });
  expect(status).toBe(0);
});
