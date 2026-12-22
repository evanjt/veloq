/**
 * Scenario: the engine lockfile names two archive decoders that `[patch.crates-io]` replaces
 * with path copies. A path package carries no `source` line, and cargo-audit matches an
 * advisory only against registry packages, so a scan of the lockfile as written reports nothing
 * for a vendored crate at a version with a known advisory, and the weekly scan stays green.
 * Expected behaviour: the scan copy gives each path-patched package the registry source line
 * directly after its version, leaves every other package and line as it was, and returns the
 * lockfile unchanged when there is no patch table, or the source line is already there.
 */

import { scanLockfile } from '../../../scripts/lib/scan-lockfile';

const REGISTRY = 'registry+https://github.com/rust-lang/crates.io-index';

const MANIFEST = [
  '[package]',
  'name = "engine"',
  'version = "0.1.0"',
  '',
  '[dependencies]',
  'vendored-codec = "0.20"',
  'local-helper = { path = "helper" }',
  '',
  '[patch.crates-io]',
  'vendored-codec = { path = "vendor/vendored-codec" }',
  '',
  '[profile.dev.package.tracematch]',
  'opt-level = 3',
  '',
].join('\n');

const LOCK = [
  'version = 4',
  '',
  '[[package]]',
  'name = "engine"',
  'version = "0.1.0"',
  'dependencies = [',
  ' "local-helper",',
  ' "vendored-codec",',
  ']',
  '',
  '[[package]]',
  'name = "local-helper"',
  'version = "0.1.0"',
  '',
  '[[package]]',
  'name = "vendored-codec"',
  'version = "0.20.0"',
  'dependencies = [',
  ' "sha2",',
  ']',
  '',
  '[[package]]',
  'name = "vendored-codec-tables"',
  'version = "0.2.0"',
  '',
  '[[package]]',
  'name = "sha2"',
  'version = "0.10.8"',
  `source = "${REGISTRY}"`,
  'checksum = "0000000000000000000000000000000000000000000000000000000000000000"',
  '',
].join('\n');

describe('scanLockfile', () => {
  it('gives a path-patched package the registry source line after its version', () => {
    const scanned = scanLockfile(LOCK, MANIFEST);

    expect(scanned).toBe(
      LOCK.replace('version = "0.20.0"\n', `version = "0.20.0"\nsource = "${REGISTRY}"\n`)
    );
  });

  it('leaves workspace path packages and packages that share a name prefix as they are', () => {
    const scanned = scanLockfile(LOCK, MANIFEST);

    expect(scanned).toContain('name = "local-helper"\nversion = "0.1.0"\n\n');
    expect(scanned).toContain('name = "vendored-codec-tables"\nversion = "0.2.0"\n\n');
  });

  it('does not treat a path dependency outside the patch table as patched', () => {
    const manifest = MANIFEST.replace(
      'local-helper = { path = "helper" }',
      'local-helper = { path = "helper" }\nvendored-codec-tables = { path = "vendor/tables" }'
    );

    const scanned = scanLockfile(LOCK, manifest);

    expect(scanned).toContain('name = "vendored-codec-tables"\nversion = "0.2.0"\n\n');
  });

  it('returns the lockfile unchanged when no crate is patched', () => {
    const manifest = '[package]\nname = "engine"\nversion = "0.1.0"\n';

    expect(scanLockfile(LOCK, manifest)).toBe(LOCK);
  });

  it('is idempotent: a patched package that already carries its source is not changed again', () => {
    const once = scanLockfile(LOCK, MANIFEST);

    expect(scanLockfile(once, MANIFEST)).toBe(once);
  });
});
