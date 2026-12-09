/**
 * Scenario: an iPhone athlete whose automatic backups went to iCloud Drive
 * until the carrier was removed, and who has not been told.
 * Expected behaviour: the notice is due once, only to an athlete with auto-backup
 * on, the iCloud switch not turned off and an iCloud stamp from a past run; an
 * answer ends it, a wipe resets it, and opening the backup screen does not
 * erase the stamp it depends on.
 */

import {
  answerBackupMovedNotice,
  backupMovedNoticeDue,
  forgetBackupCarrier,
  hasEarlierIcloudBackups,
  pruneStaleDestinationStamps,
} from '@/features/settings/lib/autobackup';
import { launchSurfaces, type LaunchFacts } from '@/features/settings/lib/launchSurfaces';

const mockSettings = new Map<string, string>();

jest.mock('veloqrs', () =>
  require('../__shared__/veloqrsStub').withOverrides(
    require('../__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    )
  )
);
jest.mock('@/shared/native/engine', () => ({
  isEngineReady: () => true,
  getEngine: () => ({
    getSetting: (key: string) => mockSettings.get(key),
    deleteSetting: (key: string) => mockSettings.delete(key),
    setSetting: (key: string, value: string) => mockSettings.set(key, value),
  }),
}));

const ICLOUD_STAMP = JSON.stringify({
  icloud: { at: Date.parse('2026-11-20T06:30:00Z'), to: 'iCloud.com.veloq.app' },
});

beforeEach(() => {
  mockSettings.clear();
  mockSettings.set('__auto_backup_enabled', '1');
  mockSettings.set('__last_backup_by_destination', ICLOUD_STAMP);
});

describe('who is owed the notice', () => {
  it('is due on iOS with auto-backup on, the switch unset and an iCloud stamp', () => {
    expect(backupMovedNoticeDue('ios')).toBe(true);
  });

  it('is due when the switch was left explicitly on', () => {
    mockSettings.set('__backup_icloud_enabled', '1');
    expect(backupMovedNoticeDue('ios')).toBe(true);
  });

  it.each([
    ['the athlete turned iCloud Drive off', () => mockSettings.set('__backup_icloud_enabled', '0')],
    ['no run wrote to iCloud', () => mockSettings.delete('__last_backup_by_destination')],
    [
      'only other destinations hold a stamp',
      () =>
        mockSettings.set(
          '__last_backup_by_destination',
          JSON.stringify({ device: { at: 1, to: 'device' } })
        ),
    ],
    ['auto-backup is off', () => mockSettings.set('__auto_backup_enabled', '0')],
    ['the notice was answered', () => mockSettings.set('__backup_icloud_notice_answered', '1')],
  ])('is not due when %s', (_why, change) => {
    change();
    expect(backupMovedNoticeDue('ios')).toBe(false);
  });

  it('is never due on Android', () => {
    expect(backupMovedNoticeDue('android')).toBe(false);
  });

  it('ends once answered, and stays ended on a second read', () => {
    answerBackupMovedNotice();
    expect(backupMovedNoticeDue('ios')).toBe(false);
    expect(backupMovedNoticeDue('ios')).toBe(false);
  });

  it('is forgotten with the other backup settings, so a new athlete sees no card', () => {
    answerBackupMovedNotice();
    forgetBackupCarrier();
    expect(mockSettings.has('__backup_icloud_notice_answered')).toBe(false);
    expect(hasEarlierIcloudBackups()).toBe(false);
    expect(backupMovedNoticeDue('ios')).toBe(false);
  });
});

describe('the iCloud stamp', () => {
  it('survives the prune the backup screen runs when it opens', () => {
    pruneStaleDestinationStamps();
    expect(hasEarlierIcloudBackups()).toBe(true);
    expect(backupMovedNoticeDue('ios')).toBe(true);
  });
});

describe('the ask it takes in a session', () => {
  const facts: LaunchFacts = {
    taken: null,
    settingsLoaded: true,
    tourEligible: true,
    lastSeenVersion: '1.2.0',
    currentVersion: '1.2.0',
    missedSlideCount: 0,
    libraryRebuilt: false,
    restoreOffered: false,
    tourOpen: false,
    firstSyncSettled: false,
    useDays: 1,
    launches: 2,
    sessionAsk: null,
    eligibleAsks: ['backupMoved'],
  };

  it('asks during the quiet period, because it is about the athlete’s own data', () => {
    expect(launchSurfaces(facts).ask).toBe('backupMoved');
  });

  it('comes straight after the restore offer and before every other ask', () => {
    const all: LaunchFacts['eligibleAsks'] = [
      'support',
      'garmin',
      'notifications',
      'tourOffer',
      'seriesConsent',
      'sectionsChanged',
      'backupMoved',
    ];
    const later = { ...facts, firstSyncSettled: true, useDays: 3, eligibleAsks: all };
    expect(launchSurfaces(later).ask).toBe('backupMoved');
    expect(launchSurfaces({ ...later, restoreOffered: true }).ask).toBe('restore');
  });

  it('asks nothing once it is no longer eligible', () => {
    expect(
      launchSurfaces({ ...facts, sessionAsk: 'backupMoved', eligibleAsks: [] }).ask
    ).toBeNull();
  });
});
