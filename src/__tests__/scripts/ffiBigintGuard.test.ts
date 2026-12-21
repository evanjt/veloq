/**
 * Scenario: a record the engine hands back is persisted whole, through
 * `JSON.stringify`, and a field lifted as `bigint` makes it throw `Do not know
 * how to serialize a BigInt`. `tsc` cannot see it, so the first caller to
 * persist one fails in release on every launch. A parameter or a return lifted
 * as `bigint` puts the same value on the other side of a hand conversion at
 * every call site, so one fact crosses two ways.
 *
 * Expected behaviour: the guard fails a generated record field, parameter or
 * return lifted as `bigint`, and leaves an `f64` and the callback vtable's
 * handle alone.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runScript } from '../__shared__/scriptFixture';

const SCRIPT = join(__dirname, '../../../scripts/lint-ffi-bigint.mjs');
const roots: string[] = [];

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function runGuard(generated: string): { status: number; output: string } {
  const root = mkdtempSync(join(tmpdir(), 'ffi-bigint-'));
  roots.push(root);
  mkdirSync(join(root, 'modules/veloqrs/src/generated'), { recursive: true });
  writeFileSync(join(root, 'modules/veloqrs/src/generated/veloqrs.ts'), generated);
  return runScript(SCRIPT, ['--root', root]);
}

it('fails a record field lifted as bigint', () => {
  const { status, output } = runGuard(
    ['export type PeriodStats = {', '  totalDuration: /*i64*/ bigint;', '};'].join('\n')
  );

  expect(status).toBe(1);
  expect(output).toContain('veloqrs.ts:2  totalDuration: /*i64*/ bigint');
});

it('fails an optional one too', () => {
  expect(runGuard('export type R = {\n  createdAt?: /*u64*/ bigint;\n};\n').status).toBe(1);
});

it.each([
  ['an array', '  versions: Array<bigint>;'],
  ['a map', '  counts: Map<string, bigint>;'],
  ['a union with undefined', '  at: /*i64*/ bigint | undefined;'],
  ['an optional array', '  versions?: Array</*i64*/ bigint>;'],
])('fails %s of bigint', (_shape, field) => {
  expect(runGuard(`export type R = {\n${field}\n};\n`).status).toBe(1);
});
