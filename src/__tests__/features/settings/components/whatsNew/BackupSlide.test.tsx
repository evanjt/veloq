/**
 * Scenario: the tour is where automatic backup is asked for. The slide says
 * where a backup goes, on each platform, and offers Turn on and Never remind me
 * again.
 *
 * Expected behaviour: Turn on turns automatic backup on and writes the first
 * backup at once, as the switch in Settings does, rather than leaving it to the
 * schedule's next trigger. Never remind me again stores the answer and turns
 * nothing on, so the tour's leftover card does not offer backup again.
 */

import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { BackupSlide } from '@/features/settings/components/whatsNew/BackupSlide';
import { isAutoBackupEnabled } from '@/features/settings/lib/autobackup';
import { SETTING_AUTO_BACKUP_ENABLED } from '@/features/settings/lib/autobackup/backupLedger';
import { NO_TOUR_OFFER } from '@/features/settings/lib/tour/tourOffer';
import { useWhatsNewStore } from '@/features/settings/stores/WhatsNewStore';

let mockKeyUnsaved: boolean | null = true;
jest.mock('@/features/settings/hooks/useBackupKeyUnsaved', () => ({
  useBackupKeyUnsaved: () => mockKeyUnsaved,
}));

const mockSettings = new Map<string, string>();
const mockRunRecordBackup = jest.fn(async (_path: string) => {});

jest.mock('@/shared/native/engine', () => ({
  isEngineReady: () => true,
  getEngine: () => ({
    getSetting: (key: string) => mockSettings.get(key),
    setSetting: (key: string, value: string) => mockSettings.set(key, value),
    deleteSetting: (key: string) => mockSettings.delete(key),
    ...require('@/__tests__/__shared__/destinationLedger').destinationLedgerOver(mockSettings),
    engineInstall: () => 1,
    runRecordBackup: (path: string) => mockRunRecordBackup(path),
  }),
}));

// No destination beyond the device backup, which every run writes.
jest.mock('@/features/settings/lib/autobackup/backends/carriers', () => ({
  backupCarriers: [],
}));

jest.mock('expo-file-system/legacy', () => ({
  ...jest.requireActual('expo-file-system/legacy'),
  cacheDirectory: 'file:///cache/',
  documentDirectory: 'file:///docs/',
  getInfoAsync: jest.fn().mockResolvedValue({ exists: true, size: 4096 }),
  deleteAsync: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());
jest.mock('@/shared/storage', () => ({
  getSetting: jest.fn().mockResolvedValue(null),
  setSetting: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides({
    settings: require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    ).settings,
  })
);

const answer = () => useWhatsNewStore.getState().tourOffer.answers.backup;

async function press(testID: string): Promise<void> {
  await act(async () => {
    fireEvent.press(screen.getByTestId(testID));
  });
}

/** The first backup is written asynchronously, so "it started" is a wait. */
async function untilBackupWritten(): Promise<void> {
  for (let i = 0; i < 100 && mockRunRecordBackup.mock.calls.length === 0; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

beforeEach(() => {
  mockKeyUnsaved = true;
  mockSettings.clear();
  mockRunRecordBackup.mockClear();
  useWhatsNewStore.setState({ tourOffer: NO_TOUR_OFFER });
});

describe('Turn on', () => {
  it('turns automatic backup on and writes the first backup at once', async () => {
    await render(<BackupSlide />);
    await press('tour-backup-turn-on');
    await untilBackupWritten();

    expect(isAutoBackupEnabled()).toBe(true);
    expect(mockRunRecordBackup).toHaveBeenCalledTimes(1);
    expect(answer()).toBe('on');
    expect(screen.queryByTestId('tour-backup-turn-on')).toBeNull();
    expect(screen.queryByText('whatsNew.tutorial.backupOn')).toBeNull();
  });

  it('says backups are paused for the key, with a Save key button, while unsaved', async () => {
    await render(<BackupSlide />);
    await press('tour-backup-turn-on');

    expect(screen.getByText('backup.pausedForKey')).toBeTruthy();
    expect(screen.getByTestId('tour-backup-save-key')).toBeTruthy();
  });

  it('says backups are paused for the key when automatic backup was already on and the key is unsaved', async () => {
    mockSettings.set(SETTING_AUTO_BACKUP_ENABLED, '1');
    await render(<BackupSlide />);

    expect(screen.getByText('backup.pausedForKey')).toBeTruthy();
    expect(screen.getByTestId('tour-backup-save-key')).toBeTruthy();
  });

  it('says automatic backup is on, with no button, once the key is saved', async () => {
    mockKeyUnsaved = false;
    await render(<BackupSlide />);
    await press('tour-backup-turn-on');

    expect(screen.getByText('whatsNew.tutorial.backupOn')).toBeTruthy();
    expect(screen.queryByTestId('tour-backup-save-key')).toBeNull();
  });
});

describe('Never remind me again', () => {
  it('stores the answer, turns nothing on, and offers no buttons again', async () => {
    await render(<BackupSlide />);
    await press('tour-backup-never');

    expect(answer()).toBe('never');
    expect(isAutoBackupEnabled()).toBe(false);
    expect(mockRunRecordBackup).not.toHaveBeenCalled();
    expect(screen.queryByTestId('tour-backup-turn-on')).toBeNull();
    expect(screen.getByText('whatsNew.tutorial.backupLater')).toBeTruthy();
  });
});
