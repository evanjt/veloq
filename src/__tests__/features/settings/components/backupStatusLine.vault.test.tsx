/**
 * Scenario: the backup screen and the settings row read one engine read for
 * the backup's state.
 *
 * Expected behaviour: the line names the stamp's date, the destinations, that
 * the library is encrypted and the rides the destination holds; rides still
 * going show only while a run is in progress.
 */

import React from 'react';
import { render } from '@testing-library/react-native';

import {
  BackupStatusLine,
  type BackupStatus,
} from '@/features/settings/components/BackupStatusLine';

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({
    t: (key: string, params?: object) => (params ? `${key}:${JSON.stringify(params)}` : key),
  }),
}));
jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));

const AT = Date.UTC(2026, 10, 14, 12, 0, 0);

const status = (over: Partial<BackupStatus> = {}): BackupStatus => ({
  lastBackupAt: AT,
  destinations: [
    { id: 'folder', lastAt: AT, ridesBackedUp: 0 },
    { id: 'webdav', lastAt: AT, ridesBackedUp: 0 },
  ],
  sealed: true,
  ridesTotal: 3,
  ridesBackedUp: 2,
  monthsPending: 1,
  ...over,
});

function neverBackedUp(): BackupStatus {
  const { lastBackupAt: _none, ...rest } = status();
  return rest;
}

function line(data: BackupStatus | undefined, running = false): string | null {
  const view = render(<BackupStatusLine status={data} running={running} testID="line" />);
  const node = view.queryByTestId('line');
  return node ? String(node.props.children) : null;
}

describe('BackupStatusLine', () => {
  it('names the date, the destinations, encryption and the rides held', () => {
    const text = line(status());
    expect(text).toContain('backup.statusBackedUp');
    expect(text).toContain('backup.statusEncrypted');
    expect(text).toContain('backup.statusRides:{"count":2}');
    expect(text).toContain('"destinations":"backupDestinations.folder, backupDestinations.webdav"');
  });

  it('shows rides uploading only while a run is in progress', () => {
    expect(line(status(), true)).toContain('backup.statusUploading:{"done":2,"total":3}');
    expect(line(status(), false)).not.toContain('backup.statusUploading');
    expect(line(status({ monthsPending: 0 }), true)).not.toContain('backup.statusUploading');
  });

  it('leaves out encryption and rides the library does not have', () => {
    const text = line(status({ sealed: false, ridesBackedUp: 0 }));
    expect(text).not.toContain('backup.statusEncrypted');
    expect(text).not.toContain('backup.statusRides:{"count":2}');
  });

  it('says the last backup alone when no destination has a stamp', () => {
    expect(line(status({ destinations: [] }))).toContain('backup.lastBackup:');
  });

  it('says there is none before the first backup, and nothing before the read', () => {
    expect(line(neverBackedUp())).toBe('backup.lastBackupNever');
    expect(line(undefined)).toBeNull();
  });
});
