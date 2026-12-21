/**
 * A dependency with an unreviewed install script must stop the guard before a
 * native build can consume its incomplete package tree. The guard judges the
 * lockfile against `allowScripts`, so it gives the same verdict in a tree with
 * its own install, in a tree whose `node_modules` links each entry into another
 * checkout, and in a tree with no install at all.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

import { runScript } from '../__shared__/scriptFixture';

const root = join(__dirname, '../../..');
const guard = join(root, 'scripts', 'check-install-scripts.mjs');

const registry = 'https://registry.npmjs.org';

interface LockEntry {
  version: string;
  resolved?: string;
  hasInstallScript?: boolean;
  optional?: boolean;
  dev?: boolean;
  os?: string[];
  cpu?: string[];
  inBundle?: boolean;
  link?: boolean;
}

function registryEntry(name: string, version: string, extra: Partial<LockEntry> = {}): LockEntry {
  const base = name.split('/').pop();
  return { version, resolved: `${registry}/${name}/-/${base}-${version}.tgz`, ...extra };
}

function writeProject(
  dir: string,
  packages: Record<string, LockEntry>,
  allowScripts?: Record<string, boolean>
) {
  mkdirSync(dir, { recursive: true });
  const dependencies = Object.fromEntries(
    Object.entries(packages).map(([key, entry]) => [
      key.replace(/^node_modules\//, ''),
      entry.version,
    ])
  );
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({ name: 'kiln-fixture', version: '1.0.0', dependencies, allowScripts })
  );
  writeFileSync(
    join(dir, 'package-lock.json'),
    JSON.stringify({
      name: 'kiln-fixture',
      version: '1.0.0',
      lockfileVersion: 3,
      requires: true,
      packages: { '': { name: 'kiln-fixture', version: '1.0.0', dependencies }, ...packages },
    })
  );
}

/** The guard as the commit hook runs it: through the runner, in the tree it judges. */
function runGuard(cwd: string) {
  const guards = join(cwd, 'guards.json');
  writeFileSync(
    guards,
    JSON.stringify([
      {
        name: 'check:install-scripts',
        kind: 'correctness',
        cmd: [process.execPath, guard],
        catches: 'an unreviewed dependency install script leaves binaries absent',
      },
    ])
  );
  return runScript(
    join(root, 'scripts', 'run-guards.mjs'),
    ['--set', 'commit', '--guards', guards],
    {
      cwd,
    }
  );
}

let fixture: string;

beforeEach(() => {
  fixture = mkdtempSync(join(tmpdir(), 'install-scripts-test-'));
});

afterEach(() => {
  rmSync(fixture, { recursive: true, force: true });
});

it('rejects a dependency install script missing from allowScripts', () => {
  writeProject(fixture, {
    'node_modules/glaze-native': registryEntry('glaze-native', '1.0.0', { hasInstallScript: true }),
  });

  const result = runGuard(fixture);

  expect(result.status).toBe(1);
  expect(result.stderr).toContain('glaze-native@1.0.0');
});
