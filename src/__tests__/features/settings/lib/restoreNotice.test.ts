/**
 * Scenario: a restore drops route names to a merged route, or history whose
 * section no longer exists, or comes from a file that left the export privacy
 * home out. Expected behaviour: the notice says how many beside the restored
 * line, and a restore that holds no home asks to set it again or disregard it.
 */

import type { TFunction } from 'i18next';
import { Alert } from 'react-native';
import { FfiBackupScope, FfiSourceKind } from 'veloqrs';

import { showRestoreNotice } from '@/features/settings/lib/backup/restoreNotice';
import { showNotice } from '@/shared/ui/Notice';
import { useAuthStore } from '@/shared/app/AuthStore';

const mockNavigate = jest.fn();
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  router: { navigate: (to: string) => mockNavigate(to) },
}));

jest.mock('@/shared/ui/Notice', () => ({
  ...jest.requireActual('@/shared/ui/Notice'),
  showNotice: jest.fn(() => 1),
}));

const t = ((key: string, values?: Record<string, unknown>) =>
  values ? `${key}:${JSON.stringify(values)}` : key) as unknown as TFunction;

function shown(): { message: string; action?: { label: string; onPress: () => void } } {
  const calls = (showNotice as jest.Mock).mock.calls;
  return calls[calls.length - 1][0];
}

function shownMessage(): string {
  return shown().message;
}

const mockDisregard = jest.fn();
let mockSources: unknown[] | undefined;
jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides({
    settings: {
      disregardExportHome: () => mockDisregard(),
      getLibrarySources: () => mockSources,
    },
  })
);

const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});

beforeEach(() => {
  alertSpy.mockClear();
  mockDisregard.mockClear();
  useAuthStore.setState({ authMethod: 'apiKey' });
  mockSources = undefined;
  (showNotice as jest.Mock).mockClear();
  mockNavigate.mockClear();
});

it('names the route names a restore dropped beside the restored line', () => {
  showRestoreNotice({ notRestored: 0, namesNotRestored: 19, exportHomeLeftOut: false }, t);
  expect(shownMessage().split('\n')).toEqual([
    'backup.recordRestored',
    'backup.namesNotRestored:{"count":19}',
  ]);
});

it('names the history a restore dropped beside the restored line', () => {
  showRestoreNotice({ notRestored: 26, namesNotRestored: 0, exportHomeLeftOut: false }, t);
  expect(shownMessage().split('\n')).toEqual([
    'backup.recordRestored',
    'backup.historyNotRestored:{"count":26}',
  ]);
});

it('names both drops when a restore made both', () => {
  showRestoreNotice({ notRestored: 1, namesNotRestored: 2, exportHomeLeftOut: false }, t);
  expect(shownMessage().split('\n')).toEqual([
    'backup.recordRestored',
    'backup.namesNotRestored:{"count":2}',
    'backup.historyNotRestored:{"count":1}',
  ]);
});

it('says how many items the file held that could not be read', () => {
  showRestoreNotice(
    { notRestored: 0, namesNotRestored: 0, exportHomeLeftOut: false, ridesRefused: 2 },
    t
  );
  expect(shownMessage().split('\n')).toEqual([
    'backup.recordRestored',
    'backup.itemsNotRead:{"count":2}',
  ]);
});

it('says that storing activities stopped when the record is in but its activities are not', () => {
  showRestoreNotice(
    { notRestored: 0, namesNotRestored: 0, exportHomeLeftOut: false, activitiesStopped: true },
    t
  );
  expect(shownMessage().split('\n')).toEqual(['backup.recordRestored', 'backup.activitiesStopped']);
});

it('names the rows a newer Veloq wrote that this restore skipped', () => {
  showRestoreNotice(
    { notRestored: 0, namesNotRestored: 0, unknownRows: 14, exportHomeLeftOut: false },
    t
  );
  expect(shownMessage().split('\n')).toEqual([
    'backup.recordRestored',
    'backup.unknownRowsNotRestored:{"count":14}',
  ]);
});

it('shows the restored line alone when nothing was dropped', () => {
  showRestoreNotice({ notRestored: 0, namesNotRestored: 0, exportHomeLeftOut: false }, t);
  expect(shownMessage()).toBe('backup.recordRestored');
  expect(shown().action).toBeUndefined();
});

it('asks to set the home again or disregard it when the restore holds none', () => {
  showRestoreNotice({ notRestored: 3, namesNotRestored: 0, exportHomeLeftOut: true }, t);
  expect(shownMessage().split('\n')).toEqual([
    'backup.recordRestored',
    'backup.historyNotRestored:{"count":3}',
  ]);
  const [, body, buttons] = alertSpy.mock.calls[0];
  expect(body).toBe('backup.exportHomeLeftOut');
  expect(buttons?.map((b) => b.text)).toEqual([
    'backup.disregardExportHome',
    'backup.setExportHome',
  ]);

  buttons?.[1].onPress?.();
  expect(mockNavigate).toHaveBeenCalledWith('/backup-settings');
  expect(mockDisregard).not.toHaveBeenCalled();
  buttons?.[0].onPress?.();
  expect(mockDisregard).toHaveBeenCalledTimes(1);
});

it('says the last phone backed up more and opens Destinations', () => {
  showRestoreNotice(
    {
      notRestored: 0,
      namesNotRestored: 0,
      exportHomeLeftOut: false,
      widerScopes: [FfiBackupScope.Activity, FfiBackupScope.Wellness],
    },
    t
  );
  expect(shownMessage().split('\n')).toEqual(['backup.recordRestored', 'backup.widerScopesBoth']);
  shown().action?.onPress();
  expect(mockNavigate).toHaveBeenCalledWith('/backup-destinations');
  expect(shown().action?.label).toBe('backup.sectionDestinations');
});

it('names the one scope the last phone backed up when it is only one', () => {
  const report = { notRestored: 0, namesNotRestored: 0, exportHomeLeftOut: false };
  showRestoreNotice({ ...report, widerScopes: [FfiBackupScope.Wellness] }, t);
  expect(shownMessage().split('\n')).toEqual([
    'backup.recordRestored',
    'backup.widerScopesWellness',
  ]);
  showRestoreNotice({ ...report, widerScopes: [FfiBackupScope.Activity] }, t);
  expect(shownMessage().split('\n')).toEqual([
    'backup.recordRestored',
    'backup.widerScopesActivity',
  ]);
});

it('says nothing of scopes when the last phone backed up no more', () => {
  showRestoreNotice(
    { notRestored: 0, namesNotRestored: 0, exportHomeLeftOut: false, widerScopes: [] },
    t
  );
  expect(shownMessage()).toBe('backup.recordRestored');
  expect(shown().action).toBeUndefined();
});

it('asks nothing when the restore needs no home', () => {
  showRestoreNotice({ notRestored: 0, namesNotRestored: 0, exportHomeLeftOut: false }, t);
  expect(alertSpy).not.toHaveBeenCalled();
});

it('says a held backup waits for sign-in', () => {
  showRestoreNotice('held', t);
  expect(shownMessage()).toBe('backup.heldUntilSignIn');
});

it('says a Garmin-only library gets its rides back from Garmin, not intervals.icu', () => {
  useAuthStore.setState({ authMethod: 'garmin' });
  showRestoreNotice({ notRestored: 0, namesNotRestored: 0, exportHomeLeftOut: false }, t);
  expect(shownMessage()).toBe('backup.recordRestoredGarmin');
});

const connected = (kind: FfiSourceKind) => ({ kind, enabled: true });

it('promises no download to a library that holds no intervals.icu or Garmin source', () => {
  mockSources = [connected(FfiSourceKind.Files)];
  showRestoreNotice({ notRestored: 0, namesNotRestored: 0, exportHomeLeftOut: false }, t);
  expect(shownMessage()).toBe('backup.recordRestoredNoRides');
});

it('takes the intervals.icu line when the library holds both intervals.icu and Garmin', () => {
  mockSources = [connected(FfiSourceKind.Garmin), connected(FfiSourceKind.Intervals)];
  showRestoreNotice({ notRestored: 0, namesNotRestored: 0, exportHomeLeftOut: false }, t);
  expect(shownMessage()).toBe('backup.recordRestored');
});

it('ignores a removed intervals.icu source', () => {
  mockSources = [
    { kind: FfiSourceKind.Intervals, enabled: false },
    connected(FfiSourceKind.Garmin),
  ];
  showRestoreNotice({ notRestored: 0, namesNotRestored: 0, exportHomeLeftOut: false }, t);
  expect(shownMessage()).toBe('backup.recordRestoredGarmin');
});

it.each([
  ['adopted', 'backup.recoveryKeyStays'],
  ['older', 'backup.recoveryKeyNewOlder'],
  ['unlisted', 'backup.recoveryKeyNewUnlisted'],
  ['platform', 'backup.recoveryKeyNew'],
] as const)('says what became of the recovery key after a restore: %s', (recoveryKey, line) => {
  showRestoreNotice(
    { notRestored: 0, namesNotRestored: 0, exportHomeLeftOut: false, recoveryKey },
    t
  );
  expect(shownMessage().split('\n')).toEqual(['backup.recordRestored', line]);
});

it('says nothing of the recovery key when a saved key was left alone', () => {
  showRestoreNotice(
    { notRestored: 0, namesNotRestored: 0, exportHomeLeftOut: false, recoveryKey: 'unchanged' },
    t
  );
  expect(shownMessage()).toBe('backup.recordRestored');
});

it('says a database copy holds no activities, beside the restored line, when no intervals.icu source is connected', () => {
  mockSources = [connected(FfiSourceKind.Files)];
  showRestoreNotice(
    { notRestored: 0, namesNotRestored: 0, exportHomeLeftOut: false, databaseCopy: true },
    t
  );
  expect(shownMessage().split('\n')).toEqual([
    'backup.recordRestoredNoRides',
    'backup.databaseCopyNoActivities',
  ]);
});

it('names intervals.icu as the source of a database copy activities when it is connected', () => {
  showRestoreNotice(
    { notRestored: 0, namesNotRestored: 0, exportHomeLeftOut: false, databaseCopy: true },
    t
  );
  expect(shownMessage().split('\n')).toEqual([
    'backup.recordRestored',
    'backup.databaseCopyActivities',
  ]);
});

it('says nothing of activities for a restore that is not a database copy', () => {
  mockSources = [connected(FfiSourceKind.Files)];
  showRestoreNotice(
    { notRestored: 0, namesNotRestored: 0, exportHomeLeftOut: false, databaseCopy: false },
    t
  );
  expect(shownMessage()).toBe('backup.recordRestoredNoRides');
});
