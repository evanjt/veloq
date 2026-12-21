/**
 * Scenario: an engine client read catches the `VeloqError` and answers `[]`,
 * `{}`, `''`, `0`, `null` or `undefined`, so its caller reads a failure as
 * nothing there: a 0 B store, an empty list, nothing left to fetch.
 *
 * Expected behaviour: the guard fails each of those answers in a `catch` and in
 * a promise's `.catch`, in the client and in every delegate, and passes a
 * rethrow, a write's `false`, a nested function's own return and a site whose
 * marker gives a reason.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runScript } from '../__shared__/scriptFixture';

const SCRIPT = join(__dirname, '../../../scripts/lint-engine-read-empty.mjs');
const CLIENT = 'modules/veloqrs/src/EngineClient.ts';
const HOOK = 'src/features/orchards/hooks/usePears.ts';
const DELEGATE = 'modules/veloqrs/src/delegates/sections/orchards.ts';
const roots: string[] = [];

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function runGuard(
  files: Record<string, string>,
  baseline: Record<string, number> = {}
): { status: number; output: string } {
  const root = mkdtempSync(join(tmpdir(), 'engine-read-empty-'));
  roots.push(root);
  for (const [path, contents] of Object.entries({ [CLIENT]: 'export {};\n', ...files })) {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), contents);
  }
  const baselineFile = join(root, 'baseline.json');
  writeFileSync(baselineFile, JSON.stringify(baseline));
  return runScript(SCRIPT, ['--root', root, '--baseline', baselineFile]);
}

const readWith = (answer: string) =>
  [
    'export function countPears(host: Host): number {',
    '  try {',
    '    return host.engine.orchards().countPears();',
    '  } catch (e) {',
    "    console.error('countPears failed', e);",
    `    return ${answer};`,
    '  }',
    '}',
  ].join('\n');

it.each(['[]', '{}', "''", '""', '0', 'null', 'undefined', '[] as string[]'])(
  'fails a delegate catch answering %s',
  (answer) => {
    const { status, output } = runGuard({ [DELEGATE]: readWith(answer) });

    expect(status).toBe(1);
    expect(output).toContain(`orchards.ts:6`);
  }
);

it('fails the same catch in the client itself', () => {
  const client = [
    'export class EngineClient {',
    '  listPlots(): string[] {',
    '    try {',
    '      return this.engine.listPlots();',
    '    } catch {',
    '      return [];',
    '    }',
    '  }',
    '}',
  ].join('\n');

  const { status, output } = runGuard({ [CLIENT]: client });

  expect(status).toBe(1);
  expect(output).toContain('EngineClient.ts:6');
});

describe('a query hook that drops its error', () => {
  const hookWith = (body: string) =>
    [
      "import { useQuery } from '@tanstack/react-query';",
      'export function usePears() {',
      '  const query = useQuery({ queryKey: [1], queryFn: () => readPears() });',
      body,
      '}',
    ].join('\n');

  it('fails a hook returning data ?? [] without the error', () => {
    const { status, output } = runGuard({
      [HOOK]: hookWith('  return query.data ?? [];'),
    });
    expect(status).toBe(1);
    expect(output).toContain('usePears.ts');
  });
});

describe('a catch that returns a module-level constant', () => {
  const hook = (decl: string, marker = '') =>
    [
      decl,
      'export function usePearRows(host: Host) {',
      '  try {',
      '    return host.engine.orchards().pearRows();',
      `  } catch {${marker}`,
      '    return NO_ROWS;',
      '  }',
      '}',
    ].join('\n');

  it.each([
    'const NO_ROWS: Row[] = [];',
    "const NO_ROWS = 'hidden' as const;",
    'const NO_ROWS = { count: 0 };',
  ])('fails when the constant is %s', (decl) => {
    const { status, output } = runGuard({ [HOOK]: hook(decl) });

    expect(status).toBe(1);
    expect(output).toContain('usePears.ts:6');
  });

  it('passes with an empty-on-error reason', () => {
    const source = hook('const NO_ROWS: Row[] = [];', ' // empty-on-error: the grid is optional');

    expect(runGuard({ [HOOK]: source }).status).toBe(0);
  });

  it('leaves an identifier that is not a module-level constant alone', () => {
    const source = [
      'export function usePearRows(host: Host, fallback: Row[]) {',
      '  try {',
      '    return host.engine.orchards().pearRows();',
      '  } catch {',
      '    return fallback;',
      '  }',
      '}',
    ].join('\n');

    expect(runGuard({ [HOOK]: source }).status).toBe(0);
  });
});
