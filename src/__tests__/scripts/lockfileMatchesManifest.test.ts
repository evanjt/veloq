/**
 * A direct dependency pinned in package.json that the lockfile does not record
 * makes `npm ci` refuse the install, so every fresh tree fails before any gate
 * runs. `npm ci` judges the lockfile's root entry against the manifest, so this
 * reads the same two records: each direct dependency's spec in package.json must
 * be the spec the lockfile's root entry records, and the lockfile must hold a
 * package at that path.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

const root = join(__dirname, '../../..');
const read = (file: string): unknown => JSON.parse(readFileSync(join(root, file), 'utf8'));

type DepTable = Record<string, string> | undefined;
const DEP_KEYS = ['dependencies', 'devDependencies', 'optionalDependencies'] as const;

const manifest = read('package.json') as Partial<Record<(typeof DEP_KEYS)[number], DepTable>>;
const lock = read('package-lock.json') as {
  packages: Record<string, Partial<Record<(typeof DEP_KEYS)[number], DepTable>>>;
};

function mismatches(): string[] {
  const rootEntry = lock.packages[''];
  const out: string[] = [];
  for (const kind of DEP_KEYS) {
    for (const [name, spec] of Object.entries(manifest[kind] ?? {})) {
      const recorded = rootEntry[kind]?.[name];
      if (recorded !== spec) {
        out.push(`${name}: package.json ${spec}, lockfile root ${recorded ?? 'has none'}`);
      } else if (!lock.packages[`node_modules/${name}`]) {
        out.push(`${name}: lockfile has no node_modules/${name} entry`);
      }
    }
  }
  return out;
}

it('records every direct dependency of package.json in the lockfile at the same spec', () => {
  expect(mismatches()).toEqual([]);
});
