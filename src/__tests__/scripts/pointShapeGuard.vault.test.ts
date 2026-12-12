/**
 * Expected behaviour: the one guard fails a track point declared outside
 * `coords.ts` in either shape: a local `LatLng`, `GpxPoint` or `RawGpsPoint`
 * declaration, or a bare `{ lat: number; lng: number }` inline or as an
 * interface. It leaves records with other fields, tests and the declaring
 * file alone.
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { gitFreeEnv, initFixtureRepo } from '../__shared__/gitFixture';

const SCRIPT = join(__dirname, '../../../scripts/lint-point-shapes.mjs');

const roots: string[] = [];

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function fixture(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'point-shape-'));
  roots.push(root);
  for (const [path, contents] of Object.entries(files)) {
    const full = join(root, path);
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, contents);
  }
  initFixtureRepo(root);
  return root;
}

function runGuard(root: string): { status: number; output: string } {
  try {
    const output = execFileSync('node', [SCRIPT, '--root', root], {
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

const CLEAN = {
  'modules/veloqrs/src/coords.ts': 'export interface LatLngShort { lat: number; lng: number }\n',
};

it('fails an inline point shape', () => {
  const root = fixture({
    ...CLEAN,
    'src/a.ts': 'export const f = (p: { lat: number; lng: number }[]) => p;\n',
  });
  const { status, output } = runGuard(root);
  expect(status).toBe(1);
  expect(output).toContain('src/a.ts:1');
});

it('fails a multi-line interface and the reversed field order', () => {
  const root = fixture({
    ...CLEAN,
    'src/b.ts': 'export interface Centre {\n  lat: number;\n  lng: number;\n}\n',
    'src/c.ts': 'type P = { lng: number, lat: number };\n',
  });
  const { status, output } = runGuard(root);
  expect(status).toBe(1);
  expect(output).toContain('src/b.ts:1');
  expect(output).toContain('src/c.ts:1');
});

it('fails a local LatLng, GpxPoint or RawGpsPoint declaration', () => {
  const root = fixture({
    ...CLEAN,
    'src/f.ts': 'export interface LatLng { latitude: number; longitude: number }\n',
    'src/g.ts': 'type GpxPoint = { lat: number };\n',
  });
  const { status, output } = runGuard(root);
  expect(status).toBe(1);
  expect(output).toContain('src/f.ts:1');
  expect(output).toContain('src/g.ts:1');
});

it('passes an import of LatLng, which uses the type rather than declaring it', () => {
  const root = fixture({
    ...CLEAN,
    'src/h.ts': "import {\n  type LatLng,\n  type LatLngShort,\n} from '@/shared/geo/polyline';\n",
  });
  expect(runGuard(root).status).toBe(0);
});

it('passes records with other fields, tests and the declaring file', () => {
  const root = fixture({
    ...CLEAN,
    'src/d.ts': 'export interface C { lat: number; lng: number; name: string }\n',
    'src/__tests__/e.ts': 'const p: { lat: number; lng: number } = { lat: 1, lng: 2 };\n',
  });
  expect(runGuard(root).status).toBe(0);
});

it('passes the LatLng declaration in the declaring file', () => {
  const root = fixture({
    'modules/veloqrs/src/coords.ts':
      'export interface LatLng { latitude: number; longitude: number }\n',
  });
  expect(runGuard(root).status).toBe(0);
});
