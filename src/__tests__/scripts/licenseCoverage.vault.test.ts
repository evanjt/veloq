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

it('rejects a new direct dependency without a shipped licence entry', () => {
  const fixture = mkdtempSync(join(tmpdir(), 'license-coverage-'));
  try {
    const files = [
      'package.json',
      'src/app/licenses.tsx',
      'THIRD_PARTY_LICENSES.md',
      'modules/veloqrs/rust/veloqrs/Cargo.toml',
      'src/shared/format/countrySource.generated.ts',
    ];
    for (const file of files) {
      mkdirSync(join(fixture, file, '..'), { recursive: true });
      copyFileSync(join(root, file), join(fixture, file));
    }
    symlinkSync(join(root, 'node_modules'), join(fixture, 'node_modules'));
    const app = JSON.parse(readFileSync(join(fixture, 'package.json'), 'utf8'));
    app.dependencies['missing-licence-package'] = '1.0.0';
    writeFileSync(join(fixture, 'package.json'), JSON.stringify(app));
    const run = spawnSync('node', ['scripts/check-license-coverage.mjs', fixture], {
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

describe('a data file the engine embeds', () => {
  const SOURCE = 'https://ftp.apnic.net/stats/apnic/delegated-apnic-extended-latest';

  function fixtureWith(
    edit: (screen: string, notice: string) => { screen: string; notice: string },
    editSnapshot: (snapshot: string) => string = (snapshot) => snapshot
  ) {
    const fixture = mkdtempSync(join(tmpdir(), 'license-coverage-data-'));
    const files = [
      'package.json',
      'src/app/licenses.tsx',
      'THIRD_PARTY_LICENSES.md',
      'modules/veloqrs/rust/veloqrs/Cargo.toml',
      'src/shared/format/countrySource.generated.ts',
    ];
    for (const file of files) {
      mkdirSync(join(fixture, file, '..'), { recursive: true });
      copyFileSync(join(root, file), join(fixture, file));
    }
    const snapshot = 'modules/veloqrs/rust/veloqrs/data/country/SNAPSHOT';
    mkdirSync(join(fixture, snapshot, '..'), { recursive: true });
    copyFileSync(join(root, snapshot), join(fixture, snapshot));
    symlinkSync(join(root, 'node_modules'), join(fixture, 'node_modules'));
    const edited = edit(
      readFileSync(join(fixture, 'src/app/licenses.tsx'), 'utf8'),
      readFileSync(join(fixture, 'THIRD_PARTY_LICENSES.md'), 'utf8')
    );
    writeFileSync(join(fixture, 'src/app/licenses.tsx'), edited.screen);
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
      const run = spawnSync('node', ['scripts/check-license-coverage.mjs', fixture], {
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
      const run = spawnSync('node', ['scripts/check-license-coverage.mjs', fixture], {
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
      const run = spawnSync('node', ['scripts/check-license-coverage.mjs', fixture], {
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
      const run = spawnSync('node', ['scripts/check-license-coverage.mjs', fixture], {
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
      const run = spawnSync('node', ['scripts/check-license-coverage.mjs', fixture], {
        cwd: root,
        encoding: 'utf8',
      });
      expect(run.status).toBe(0);
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
  });
});
