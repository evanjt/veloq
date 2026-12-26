/**
 * Scenario: a `t()` call names the placeholders its en-GB string holds. A call that leaves one out
 * shows its braces on screen, and a plural whose call omits `count` shows the key. Both happened on
 * shipped screens after a copy sweep renamed a placeholder and left its callers behind.
 * Expected behaviour: the guard reads each `t()` call with a literal key that en-GB resolves and an
 * object literal, and fails when the call omits a placeholder the string holds or, for a plural,
 * `count`. It passes extra options the string does not read, a call that spreads its options, a
 * built key and a test file, whose mocked translator may take any parameters.
 */

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import { gitFreeEnv } from '../__shared__/gitFixture';

const ROOT = resolve(__dirname, '../../..');
const GUARD = join(ROOT, 'scripts/lint-i18n-call-params.mjs');

const roots: string[] = [];

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

// Invented keys, so the fixtures name nothing the app ships.
const REFERENCE = {
  quarryTiles: { slate: 'Slate', flint: 'Flint' },
  ferryLog: {
    crossings_one: '{{count}} crossing',
    crossings_other: '{{count}} crossings',
    shipped: 'Shipped {{rides}} of {{of}}',
  },
  kilnNotes: { cooled: 'Cooled to {{degrees}}' },
};

function write(root: string, path: string, text: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
}

/** A scratch root with the reference locale and the given source files. */
function fixture(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'i18n-call-params-'));
  roots.push(root);
  write(root, 'src/i18n/locales/en-GB.json', JSON.stringify(REFERENCE));
  for (const [path, text] of Object.entries(files)) write(root, path, text);
  return root;
}

function judge(root: string): { status: number; output: string } {
  const run = spawnSync('node', [GUARD, '--root', root], {
    env: gitFreeEnv(),
    encoding: 'utf8',
  });
  return { status: run.status ?? -1, output: `${run.stdout}${run.stderr}` };
}

const CALLS_THAT_PASS = [
  "export const slate = (t: T) => t('quarryTiles.slate');",
  "export const cooled = (t: T) => t('kilnNotes.cooled', { degrees: 40 });",
  "export const crossings = (t: T) => t('ferryLog.crossings', { count: 2 });",
  "export const shipped = (t: T) => t('ferryLog.shipped', { rides: 3, of: 9 });",
  "export const extra = (t: T) => t('kilnNotes.cooled', { degrees: 40, unused: 1 });",
  "export const options = (t: T) => t('kilnNotes.cooled', { degrees: 40, defaultValue: 'x' });",
  "export const spread = (t: T, o: object) => t('kilnNotes.cooled', { ...o });",
  'export const built = (t: T, k: string) => t(`kilnNotes.${k}`, { temperature: 40 });',
  'export const dynamic = (t: T, k: string) => t(k, { temperature: 40 });',
].join('\n');

describe('a t() call names the placeholders its en-GB string holds', () => {
  it('fails a call that leaves out a placeholder, and names the line and the placeholder', () => {
    const root = fixture({
      'src/features/Bad.tsx': [
        "export const a = (t: T) => t('kilnNotes.cooled', { temperature: 40 });",
        "export const b = (t: T) => t('ferryLog.shipped', { rides: 3 });",
      ].join('\n'),
    });

    const run = judge(root);

    expect(run.status).not.toBe(0);
    expect(run.output).toContain('src/features/Bad.tsx:1');
    expect(run.output).toContain('kilnNotes.cooled does not pass degrees');
    expect(run.output).toContain('src/features/Bad.tsx:2');
    expect(run.output).toContain('ferryLog.shipped does not pass of');
  });

  it('fails a plural whose call omits count, even when it passes another option', () => {
    const root = fixture({
      'src/features/Plural.tsx':
        "export const n = (t: T) => t('ferryLog.crossings', { activities: 2 });",
    });

    const run = judge(root);

    expect(run.status).not.toBe(0);
    expect(run.output).toContain('src/features/Plural.tsx:1');
    expect(run.output).toContain('ferryLog.crossings does not pass count');
  });

  it('fails a call that names a placeholder the string holds under another name', () => {
    const root = fixture({
      'web/connect/pages/Renamed.tsx':
        "export const r = (t: T) => t('kilnNotes.cooled', { count: 4 });",
    });

    const run = judge(root);

    expect(run.status).not.toBe(0);
    expect(run.output).toContain('web/connect/pages/Renamed.tsx:1');
    expect(run.output).toContain('kilnNotes.cooled does not pass degrees');
  });

  it('passes every call that names its placeholders, and skips built and spread keys', () => {
    const root = fixture({ 'src/features/Good.tsx': CALLS_THAT_PASS });

    const run = judge(root);

    expect(run.status).toBe(0);
    expect(run.output).toContain('every t() call passes');
  });

  it('does not judge a test file, whose mocked translator takes any parameters', () => {
    const root = fixture({
      'src/features/Good.tsx': CALLS_THAT_PASS,
      'src/__tests__/features/Mocked.test.tsx':
        "export const m = (t: T) => t('kilnNotes.cooled', { temperature: 40 });",
    });

    const run = judge(root);

    expect(run.status).toBe(0);
  });
});
