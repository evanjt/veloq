/**
 * Scenario: a test replaces a hook that has a typed factory.
 * Expected behaviour: a mock whose file does not import the factory is refused and names it;
 * one that imports it passes.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { gitFreeEnv, initFixtureRepo } from '../__shared__/gitFixture';

const guard = join(__dirname, '../../..', 'scripts', 'check-typed-mocks.mjs');

const literal = `
jest.mock('@/features/settings/hooks/exportIndex', () => ({
  useExportRecordBackup: () => ({ exportRecordBackup: jest.fn(), exporting: false }),
}));
`;

const built = `
import { exportRecordBackupResult as mockResult } from '../../__shared__/exportRecordBackupResult';
jest.mock('@/features/settings/hooks/exportIndex', () => ({
  useExportRecordBackup: () => mockResult(),
}));
`;

const otherHook = `
jest.mock('@/features/settings/hooks/exportIndex', () => ({
  useImportDatabaseBackup: () => ({ importing: false }),
}));
`;

const detailLiteral = `
jest.mock('@/features/activity/hooks/useActivityDetailData', () => ({
  useActivityDetailData: () => ({ data: { lostTrack: false } }),
}));
`;

function runGuard(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'typed-mocks-'));
  try {
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      writeFileSync(join(root, file), text);
    }
    initFixtureRepo(root);
    return spawnSync('node', [guard, '--root', root], {
      cwd: root,
      env: gitFreeEnv(),
      encoding: 'utf8',
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const FILE = 'src/__tests__/components/settings/example.test.tsx';

const engineLiteral = `
jest.mock('@/shared/native/engine', () => ({
  getEngine: () => ({
    activities: { getActivityDetailData: jest.fn(() => ({ lostTrack: false })) },
  }),
}));
`;

describe('typed mock guard', () => {
  it('refuses a literal mock of the export hook and names the factory', () => {
    const run = runGuard({ [FILE]: literal });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain(
      `${FILE}  mocks useExportRecordBackup without exportRecordBackupResult`
    );
  });

  it('passes the same mock built with the factory', () => {
    expect(runGuard({ [FILE]: built }).status).toBe(0);
  });

  it('passes a mock of the module that does not touch the typed hook', () => {
    expect(runGuard({ [FILE]: otherHook }).status).toBe(0);
  });

  it('refuses a literal mock of the activity detail hook', () => {
    const run = runGuard({ [FILE]: detailLiteral });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('activityDetailBundle');
  });

  it('passes the engine mock built with the activity detail factory', () => {
    const built = `
import { ffiActivityDetailData } from '../../__shared__/ffiActivityDetailData';
jest.mock('@/shared/native/engine', () => ({
  getEngine: () => ({
    activities: { getActivityDetailData: jest.fn(() => ffiActivityDetailData({ lostTrack: false })) },
  }),
}));
`;
    expect(runGuard({ [FILE]: built }).status).toBe(0);
  });

  it('refuses a literal engine mock of the activity detail read and names the factory', () => {
    const run = runGuard({ [FILE]: engineLiteral });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain(
      `${FILE}  mocks getActivityDetailData without ffiActivityDetailData`
    );
  });
});
