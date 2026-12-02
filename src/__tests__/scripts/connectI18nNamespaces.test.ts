/**
 * Scenario: the connect page ships one locale chunk per language, and the chunk carries only the
 * namespaces listed in `web/connect/namespaces.json`. A page that translates a key under a
 * namespace the list leaves out gets the key itself back, which reads as a raw identifier on a
 * label or a toast.
 * Expected behaviour: the guard reads every translation key in `web/connect/` (a `t()` call's
 * literal or template key, and a key string held in a value that a `t()` call later reads), and
 * fails when a key's namespace is not listed, when a template key's prefix matches no key in the
 * reference locale, or when a key read by `t()` does not resolve in the reference locale. Text
 * that only looks like a key, a file name for instance, is left alone.
 */

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import { gitFreeEnv } from '../__shared__/gitFixture';

const ROOT = resolve(__dirname, '../../..');
const GUARD = join(ROOT, 'scripts/lint-connect-i18n-namespaces.mjs');

const roots: string[] = [];

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

// Invented namespaces, so the fixtures name nothing the app ships.
const REFERENCE = {
  quarryTiles: { slate: 'Slate', flint: 'Flint' },
  ferryLog: {
    berth: 'Berth',
    crossing: { outbound: 'Outbound' },
    amount_one: '{{count}} crossing',
    amount_other: '{{count}} crossings',
  },
  kilnNotes: { cooled: 'Cooled' },
};

const LISTED = ['connectPage', 'ferryLog'];

function write(root: string, path: string, text: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
}

/** A scratch root with the chunk's namespace list, the reference locale and one page file. */
function fixture(page: string, listed: string[] = LISTED): string {
  const root = mkdtempSync(join(tmpdir(), 'connect-i18n-ns-'));
  roots.push(root);
  write(root, 'web/connect/namespaces.json', JSON.stringify(listed));
  write(root, 'src/i18n/locales/en-GB.json', JSON.stringify(REFERENCE));
  write(root, 'web/connect/pages/Page.tsx', page);
  return root;
}

function judge(root: string): { status: number; output: string } {
  const run = spawnSync('node', [GUARD, '--root', root], {
    env: gitFreeEnv(),
    encoding: 'utf8',
  });
  return { status: run.status ?? -1, output: `${run.stdout}${run.stderr}` };
}

describe('the connect locale chunk carries every namespace its pages translate', () => {
  it('fails a t() key whose namespace the chunk does not carry, and names each such namespace', () => {
    const root = fixture(
      [
        "export const slate = (t: (k: string) => string) => t('quarryTiles.slate');",
        "export const cooled = (t: (k: string) => string) => t('kilnNotes.cooled');",
      ].join('\n')
    );

    const run = judge(root);

    expect(run.status).not.toBe(0);
    expect(run.output).toContain('web/connect/pages/Page.tsx:1');
    expect(run.output).toContain('quarryTiles.slate');
    expect(run.output).toContain('kilnNotes.cooled');
    expect(run.output).toMatch(/quarryTiles[\s\S]*kilnNotes/);
  });

  it('fails a template key whose namespace the chunk does not carry', () => {
    const root = fixture('export const label = (t, id: string) => t(`quarryTiles.${id}`);\n');

    const run = judge(root);

    expect(run.status).not.toBe(0);
    expect(run.output).toContain('quarryTiles.');
  });

  it('fails a key held in a value that a t() call reads later, not only a literal inside t()', () => {
    const root = fixture("export const errors = { bad: 'quarryTiles.flint' };\n");

    const run = judge(root);

    expect(run.status).not.toBe(0);
    expect(run.output).toContain('quarryTiles.flint');
  });

  it('fails a t() key the reference locale does not hold, even under a listed namespace', () => {
    const root = fixture(
      "export const missing = (t: (k: string) => string) => t('ferryLog.missing');\n"
    );

    const run = judge(root);

    expect(run.status).not.toBe(0);
    expect(run.output).toContain('ferryLog.missing');
  });

  it('fails a template key whose prefix matches no key in the reference locale', () => {
    const root = fixture('export const label = (t, id: string) => t(`ferryLog.nothing.${id}`);\n');

    const run = judge(root);

    expect(run.status).not.toBe(0);
    expect(run.output).toContain('ferryLog.nothing.');
  });

  it('passes keys under a listed namespace, including a plural and a template key', () => {
    const root = fixture(
      [
        "export const a = (t: (k: string, o?: object) => string) => t('ferryLog.berth');",
        "export const b = (t: (k: string) => string) => t('ferryLog.crossing.outbound');",
        "export const c = (t: (k: string, o?: object) => string, n: number) => t('ferryLog.amount', { count: n });",
        'export const d = (t: (k: string) => string, id: string) => t(`ferryLog.crossing.${id}`);',
      ].join('\n')
    );

    const run = judge(root);

    expect(run.status).toBe(0);
  });

  it('leaves text that only looks like a key alone', () => {
    const root = fixture(
      [
        "import data from './quarryTiles.json';",
        "export const note = 'Read quarryTiles.slate for the story.';",
        "export const file = 'kilnNotes.json';",
      ].join('\n')
    );

    const run = judge(root);

    expect(run.status).toBe(0);
  });
});
