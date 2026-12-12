import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { COUNTRY_SOURCE_LICENCE } from '../../shared/format/countrySource.generated';

const root = resolve(__dirname, '../../..');

const BINARY_MANIFESTS = [
  'modules/veloqrs/rust/veloq-cli/Cargo.toml',
  'modules/veloqrs/rust/veloq-unseal/Cargo.toml',
  'modules/veloqrs/rust/veloq-python/Cargo.toml',
  'modules/veloqrs/rust/veloq-link/Cargo.toml',
  'modules/veloqrs/rust/veloq-import/Cargo.toml',
  'modules/veloqrs/rust/veloq-link-client/Cargo.toml',
];

// The first-party crates the engine and the binaries reach by path. Their own dependencies ship
// too, so the check reads their manifests.
const PATH_MANIFESTS = [
  'modules/veloqrs/rust/tracematch/Cargo.toml',
  'modules/veloqrs/rust/veloq-link/Cargo.toml',
  'modules/veloqrs/rust/veloq-import/Cargo.toml',
];

const CHECKED_FILES = [
  'package.json',
  'src/features/settings/lib/licences.ts',
  'THIRD_PARTY_LICENSES.md',
  'modules/veloqrs/rust/veloqrs/Cargo.toml',
  'src/shared/format/countrySource.generated.ts',
  ...BINARY_MANIFESTS,
  ...PATH_MANIFESTS,
];

it('rejects a new direct dependency without a shipped licence entry', () => {
  const fixture = mkdtempSync(join(tmpdir(), 'license-coverage-'));
  try {
    for (const file of CHECKED_FILES) {
      mkdirSync(join(fixture, file, '..'), { recursive: true });
      copyFileSync(join(root, file), join(fixture, file));
    }
    symlinkSync(join(root, 'node_modules'), join(fixture, 'node_modules'));
    const app = JSON.parse(readFileSync(join(fixture, 'package.json'), 'utf8'));
    app.dependencies['missing-licence-package'] = '1.0.0';
    writeFileSync(join(fixture, 'package.json'), JSON.stringify(app));
    const run = spawnSync('node', ['scripts/check-licence-coverage.mjs', fixture], {
      cwd: root,
      encoding: 'utf8',
    });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('missing-licence-package: screen licence or repository');
    expect(run.stderr).toContain('missing-licence-package: notice');
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
});

function fixtureWithBinaryDependency(manifestEdit: (cargo: string) => string) {
  const fixture = mkdtempSync(join(tmpdir(), 'license-coverage-binary-'));
  for (const file of CHECKED_FILES) {
    mkdirSync(join(fixture, file, '..'), { recursive: true });
    copyFileSync(join(root, file), join(fixture, file));
  }
  symlinkSync(join(root, 'node_modules'), join(fixture, 'node_modules'));
  const cli = join(fixture, 'modules/veloqrs/rust/veloq-cli/Cargo.toml');
  writeFileSync(cli, manifestEdit(readFileSync(cli, 'utf8')));
  return fixture;
}

describe('a released binary and the Python wheel', () => {
  it('rejects a direct dependency of veloq-cli with no row in the binaries section', () => {
    const fixture = fixtureWithBinaryDependency((cargo) =>
      cargo.replace('[dependencies]', '[dependencies]\nmissing-binary-crate = "1.0.0"')
    );
    try {
      const run = spawnSync('node', ['scripts/check-licence-coverage.mjs', fixture], {
        cwd: root,
        encoding: 'utf8',
      });
      expect(run.status).toBe(1);
      expect(run.stderr).toContain('missing-binary-crate: released binaries notice');
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
  });

  it('does not accept a binary dependency that only the app register names', () => {
    const fixture = fixtureWithBinaryDependency((cargo) =>
      cargo.replace('[dependencies]', '[dependencies]\nuniffi = "0.30"')
    );
    try {
      const run = spawnSync('node', ['scripts/check-licence-coverage.mjs', fixture], {
        cwd: root,
        encoding: 'utf8',
      });
      expect(run.status).toBe(1);
      expect(run.stderr).toContain('uniffi: released binaries notice');
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
  });
});

function fixtureWithManifestEdit(manifest: string, manifestEdit: (cargo: string) => string) {
  const fixture = mkdtempSync(join(tmpdir(), 'license-coverage-path-'));
  for (const file of CHECKED_FILES) {
    mkdirSync(join(fixture, file, '..'), { recursive: true });
    copyFileSync(join(root, file), join(fixture, file));
  }
  symlinkSync(join(root, 'node_modules'), join(fixture, 'node_modules'));
  writeFileSync(
    join(fixture, manifest),
    manifestEdit(readFileSync(join(fixture, manifest), 'utf8'))
  );
  return fixture;
}

describe('a crate a path dependency brings in', () => {
  const TRACEMATCH = 'modules/veloqrs/rust/tracematch/Cargo.toml';
  const VELOQRS = 'modules/veloqrs/rust/veloqrs/Cargo.toml';

  it('rejects a dependency of tracematch with no notice row', () => {
    const fixture = fixtureWithManifestEdit(TRACEMATCH, (cargo) =>
      cargo.replace('[dependencies]', '[dependencies]\nmissing-path-crate = "1.0.0"')
    );
    try {
      const run = spawnSync('node', ['scripts/check-licence-coverage.mjs', fixture], {
        cwd: root,
        encoding: 'utf8',
      });
      expect(run.status).toBe(1);
      expect(run.stderr).toContain('missing-path-crate: screen licence or repository');
      expect(run.stderr).toContain('missing-path-crate: notice');
      expect(run.stderr).toContain('missing-path-crate: released binaries notice');
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
  });

  it('rejects a dependency of veloq-import, which ships in the app, with no notice row', () => {
    const IMPORT = 'modules/veloqrs/rust/veloq-import/Cargo.toml';
    const fixture = fixtureWithManifestEdit(IMPORT, (cargo) =>
      cargo.replace('[dependencies]', '[dependencies]\nmissing-import-crate = "1.0.0"')
    );
    try {
      const run = spawnSync('node', ['scripts/check-license-coverage.mjs', fixture], {
        cwd: root,
        encoding: 'utf8',
      });
      expect(run.status).toBe(1);
      expect(run.stderr).toContain('missing-import-crate: notice');
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
  });

  it('still requires quick-xml once veloqrs lists it only as a dev-dependency', () => {
    const fixture = fixtureWithManifestEdit(VELOQRS, (cargo) =>
      cargo
        .replace('quick-xml = "0.42"\n', '')
        .replace('[dev-dependencies]', '[dev-dependencies]\nquick-xml = "0.42"')
    );
    const notice = join(fixture, 'THIRD_PARTY_LICENSES.md');
    writeFileSync(
      notice,
      readFileSync(notice, 'utf8')
        .split('\n')
        .filter((line) => !line.startsWith('| quick-xml |'))
        .join('\n')
    );
    try {
      const run = spawnSync('node', ['scripts/check-license-coverage.mjs', fixture], {
        cwd: root,
        encoding: 'utf8',
      });
      expect(run.status).toBe(1);
      expect(run.stderr).toContain('quick-xml: notice');
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
  });

  it('rejects an optional dependency a consumer feature switches on in a path crate', () => {
    const fixture = fixtureWithManifestEdit(VELOQRS, (cargo) =>
      cargo.replace(
        'tracematch = { path = "../tracematch" }',
        'tracematch = { path = "../tracematch", features = ["synthetic"] }'
      )
    );
    try {
      const run = spawnSync('node', ['scripts/check-licence-coverage.mjs', fixture], {
        cwd: root,
        encoding: 'utf8',
      });
      expect(run.status).toBe(1);
      expect(run.stderr).toContain('rand: notice');
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
  });

  it('does not require a notice row for an optional dependency the default features leave off', () => {
    const fixture = fixtureWithManifestEdit(TRACEMATCH, (cargo) =>
      cargo.replace(
        '[dependencies]',
        '[dependencies]\noptional-path-crate = { version = "1.0.0", optional = true }'
      )
    );
    try {
      const run = spawnSync('node', ['scripts/check-licence-coverage.mjs', fixture], {
        cwd: root,
        encoding: 'utf8',
      });
      expect(run.status).toBe(0);
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
  });
});

describe('a data file the engine embeds', () => {
  const SOURCE = 'https://ftp.apnic.net/stats/apnic/delegated-apnic-extended-latest';

  function fixtureWith(
    edit: (screen: string, notice: string) => { screen: string; notice: string },
    editSnapshot: (snapshot: string) => string = (snapshot) => snapshot
  ) {
    const fixture = mkdtempSync(join(tmpdir(), 'license-coverage-data-'));
    for (const file of CHECKED_FILES) {
      mkdirSync(join(fixture, file, '..'), { recursive: true });
      copyFileSync(join(root, file), join(fixture, file));
    }
    const snapshot = 'modules/veloqrs/rust/veloqrs/data/country/SNAPSHOT';
    mkdirSync(join(fixture, snapshot, '..'), { recursive: true });
    copyFileSync(join(root, snapshot), join(fixture, snapshot));
    symlinkSync(join(root, 'node_modules'), join(fixture, 'node_modules'));
    const edited = edit(
      readFileSync(join(fixture, 'src/features/settings/lib/licences.ts'), 'utf8'),
      readFileSync(join(fixture, 'THIRD_PARTY_LICENSES.md'), 'utf8')
    );
    writeFileSync(join(fixture, 'src/features/settings/lib/licences.ts'), edited.screen);
    writeFileSync(join(fixture, 'THIRD_PARTY_LICENSES.md'), edited.notice);
    writeFileSync(
      join(fixture, snapshot),
      editSnapshot(readFileSync(join(fixture, snapshot), 'utf8'))
    );
    return fixture;
  }

  it('refuses a snapshot whose source has no entry on the licences screen', () => {
    const fixture = fixtureWith((screen, notice) => ({
      screen: screen.split(SOURCE).join('https://example.invalid/not-the-source'),
      notice,
    }));
    try {
      const run = spawnSync('node', ['scripts/check-licence-coverage.mjs', fixture], {
        cwd: root,
        encoding: 'utf8',
      });
      expect(run.status).toBe(1);
      expect(run.stderr).toContain('no licences screen entry for its source');
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
  });

  it('refuses a snapshot whose source the notice does not name', () => {
    const fixture = fixtureWith((screen, notice) => ({
      screen,
      notice: notice.split(SOURCE).join('https://example.invalid/not-the-source'),
    }));
    try {
      const run = spawnSync('node', ['scripts/check-licence-coverage.mjs', fixture], {
        cwd: root,
        encoding: 'utf8',
      });
      expect(run.status).toBe(1);
      expect(run.stderr).toContain(`notice lacks ${SOURCE}`);
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
  });

  it('refuses a snapshot whose licence line differs from the one the screen shows', () => {
    const fixture = fixtureWith(
      (screen, notice) => ({ screen, notice }),
      (snapshot) => snapshot.replace(/^licence .*$/m, 'licence Free for anyone to use')
    );
    try {
      const run = spawnSync('node', ['scripts/check-licence-coverage.mjs', fixture], {
        cwd: root,
        encoding: 'utf8',
      });
      expect(run.status).toBe(1);
      expect(run.stderr).toContain('licence line');
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
  });

  it('refuses a notice that does not state the licence line', () => {
    const fixture = fixtureWith((screen, notice) => ({
      screen,
      notice: notice.split(COUNTRY_SOURCE_LICENCE).join('Available on request'),
    }));
    try {
      const run = spawnSync('node', ['scripts/check-licence-coverage.mjs', fixture], {
        cwd: root,
        encoding: 'utf8',
      });
      expect(run.status).toBe(1);
      expect(run.stderr).toContain('notice lacks the licence line');
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
  });

  it('accepts the tree as it ships', () => {
    const fixture = fixtureWith((screen, notice) => ({ screen, notice }));
    try {
      const run = spawnSync('node', ['scripts/check-licence-coverage.mjs', fixture], {
        cwd: root,
        encoding: 'utf8',
      });
      expect(run.status).toBe(0);
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
  });
});
