import { initialiseI18n } from '@/i18n';
import {
  backupMovingMs,
  batteryLineShows,
  getInterruptedOffer,
  interruptedRecordingMessage,
  promptInterruptedRecording,
  withdrawInterruptedOffer,
  type InterruptedOffer,
} from '@/features/recording/lib/interruptedRecording';
import { formatDateTime } from '@/shared/format/format';
import type { RecordingBackup } from '@/features/recording/types';
import { Alert } from 'react-native';
import { useRecordingStore } from '@/features/recording/stores/RecordingStore';
import { useAuthStore } from '@/shared/app/AuthStore';

jest.mock('@/features/recording/lib/recordingOwner', () =>
  require('@/__tests__/__shared__/recordingOwnerStandIn').recordingOwnerStandIn()
);

jest.mock('@/features/recording/lib/storage/recordingBackup', () => ({
  ...jest.requireActual('@/features/recording/lib/storage/recordingBackup'),
  loadRecordingBackup: () => mockLoadBackup(),
  clearRecordingBackup: () => mockClearBackup(),
}));
jest.mock('@/features/recording/lib/restoreRecordingBackup', () => ({
  ...jest.requireActual('@/features/recording/lib/restoreRecordingBackup'),
  resumeRecordingBackup: () => mockResume(),
}));
jest.mock('@/features/recording/lib/storage/recordingLibrary', () => ({
  ...jest.requireActual('@/features/recording/lib/storage/recordingLibrary'),
  holdsRecordedActivity: () => mockLibraryHolds(),
}));
jest.mock('@/features/recording/lib/recordingNotification', () => ({
  nameRecordingChannel: jest.fn(),
  clearInterruptedRecordingNotice: () => mockClearNotice(),
}));
jest.mock('@/shared/app/navigation', () => ({
  navigateTo: (...args: unknown[]) => mockNavigateTo(...args),
}));

const START = Date.UTC(2026, 8, 30, 6, 15, 0);

const MINUTE = 60_000;

function backup(overrides: Partial<RecordingBackup> = {}): RecordingBackup {
  return {
    activityType: 'Ride',
    mode: 'gps',
    status: 'recording',
    sessionId: START,
    startTime: START,
    stopTime: null,
    pausedDuration: 0,
    pauseIntervals: [],
    streams: {
      time: [],
      latlng: [],
      altitude: [],
      heartrate: [],
      power: [],
      cadence: [],
      speed: [],
      distance: [],
    },
    laps: [],
    pairedEventId: null,
    savedAt: START + 118 * MINUTE + 4_000,
    ...overrides,
  };
}

const mockLoadBackup = jest.fn();

const mockClearBackup = jest.fn();

const mockResume = jest.fn();

const mockNavigateTo = jest.fn();

const mockClearNotice = jest.fn();

const mockLibraryHolds = jest.fn(() => false);

const twoHourRide: RecordingBackup = {
  athleteId: 'i1',
  activityType: 'Ride',
  mode: 'gps',
  status: 'recording',
  sessionId: START,
  startTime: START,
  stopTime: null,
  pausedDuration: 0,
  pauseIntervals: [],
  streams: {
    time: [],
    latlng: [],
    altitude: [],
    heartrate: [],
    power: [],
    cadence: [],
    speed: [],
    distance: [],
  },
  laps: [],
  pairedEventId: null,
  savedAt: START + 2 * 3_600_000,
};

/** The card the Record screen draws, which the prompt must have offered. */
function offered(): InterruptedOffer {
  const offer = getInterruptedOffer();
  expect(offer).not.toBeNull();
  return offer as InterruptedOffer;
}

/**
 * Scenario: the phone died two hours into a ride and the app reopens on the
 * resume prompt, whose Discard deletes the ride.
 *
 * Expected behaviour: the prompt names the ride it would delete, by when it
 * started and how much moving time it holds, before the athlete chooses.
 */
describe('interruptedRecordingMessage', () => {
  beforeAll(async () => {
    await initialiseI18n('en-GB');
  });

  describe('the moving time a backup holds', () => {
    it('runs from the start to the last save for a live ride', () => {
      expect(backupMovingMs(backup())).toBe(118 * MINUTE + 4_000);
    });

    it('leaves out the time spent paused', () => {
      expect(backupMovingMs(backup({ status: 'paused', pausedDuration: 10 * MINUTE }))).toBe(
        108 * MINUTE + 4_000
      );
    });

    it('ends a stopped ride at its stop, not at the last save', () => {
      const stopped = backup({ status: 'stopped', stopTime: START + 90 * MINUTE });
      expect(backupMovingMs(stopped)).toBe(90 * MINUTE);
    });

    it('is zero when the ride was saved at its first instant', () => {
      expect(backupMovingMs(backup({ savedAt: START }))).toBe(0);
    });
  });

  describe('the resume prompt', () => {
    it('names when the interrupted ride started', () => {
      const startTime = formatDateTime(new Date(START).toISOString());
      expect(interruptedRecordingMessage(backup())).toContain(startTime);
    });

    it('names how much moving time Discard would delete', () => {
      expect(interruptedRecordingMessage(backup())).toContain('1:58:04');
    });
  });
});

/**
 * Scenario: the athlete opens Start activity. A visit that raised a system
 * permission dialog stays quiet about the battery, and the next visit shows it.
 *
 * Expected behaviour: the line is drawn on a visit that raised no dialog, and
 * on one holding an interrupted ride. Exempt or dismissed, it is never drawn.
 */
describe('batteryLineShows', () => {
  const visit = (overrides: Partial<Parameters<typeof batteryLineShows>[0]> = {}) => ({
    exempt: false,
    dismissed: false,
    interrupted: false,
    dialogRaised: false,
    ...overrides,
  });

  vaultIt.each([
    ['a quiet visit', visit(), true],
    ['a visit that raised a dialog', visit({ dialogRaised: true }), false],
    ['an interrupted ride on a quiet visit', visit({ interrupted: true }), true],
    ['an interrupted ride after a dialog', visit({ interrupted: true, dialogRaised: true }), true],
    ['an exempt app', visit({ exempt: true }), false],
    ['an exempt app with an interrupted ride', visit({ exempt: true, interrupted: true }), false],
    ['a dismissed line', visit({ dismissed: true }), false],
    [
      'a dismissed line with an interrupted ride',
      visit({ dismissed: true, interrupted: true }),
      false,
    ],
  ])('%s', (_name, input, shows) => {
    expect(batteryLineShows(input)).toBe(shows);
  });
});

/**
 * Scenario: the record screen opens after an app kill left a ride in the
 * crash backup.
 *
 * Expected behaviour: the ride is offered back as a card on the screen, never a
 * dialog. The card names the ride from the backup it loaded, Discard deletes
 * that backup and Resume restores it. Later leaves the backup and its notice for
 * the next visit. A file that cannot be read offers nothing and is left where it
 * is, and a session already in memory is never offered its own backup.
 */
describe('interruptedRecordingPrompt', () => {
  beforeAll(async () => {
    await initialiseI18n('en-GB');
  });

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    useRecordingStore.getState().reset();
    withdrawInterruptedOffer();
    useAuthStore.setState({ athleteId: 'i1', isAuthenticated: true });
    mockLoadBackup.mockResolvedValue(twoHourRide);
    mockLibraryHolds.mockReturnValue(false);
  });

  describe('the resume prompt on the record screen', () => {
    it('does not disclose a backup while signed out or to another athlete', async () => {
      useAuthStore.setState({ athleteId: null, isAuthenticated: false });
      await promptInterruptedRecording();
      expect(getInterruptedOffer()).toBeNull();
      useAuthStore.setState({ athleteId: 'i2', isAuthenticated: true });
      await promptInterruptedRecording();
      expect(getInterruptedOffer()).toBeNull();
    });

    it('does not show a backup if the account changes while it loads', async () => {
      let finish!: (backup: RecordingBackup) => void;
      mockLoadBackup.mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        })
      );
      const prompt = promptInterruptedRecording();
      useAuthStore.setState({ athleteId: 'i2', isAuthenticated: true });
      finish(twoHourRide);
      await prompt;
      expect(getInterruptedOffer()).toBeNull();
    });

    it('does not show a stale backup after a new ride starts while it loads', async () => {
      let finish!: (backup: RecordingBackup) => void;
      mockLoadBackup.mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        })
      );
      const prompt = promptInterruptedRecording();
      useRecordingStore.getState().startRecording('Ride', 'gps');
      finish(twoHourRide);
      await prompt;
      expect(getInterruptedOffer()).toBeNull();
    });

    it('raises no dialog: the ride is offered as a card', async () => {
      await promptInterruptedRecording();

      expect(Alert.alert).not.toHaveBeenCalled();
      expect(getInterruptedOffer()).not.toBeNull();
    });

    it('does not discard or resume after the account changes with the card shown', async () => {
      await promptInterruptedRecording();
      const offer = offered();
      useAuthStore.setState({ athleteId: 'i2', isAuthenticated: true });
      offer.discard();
      await offer.resume();
      expect(mockClearBackup).not.toHaveBeenCalled();
      expect(mockResume).not.toHaveBeenCalled();
    });

    it('does not discard a new ride started while the card is shown', async () => {
      await promptInterruptedRecording();
      const offer = offered();
      useRecordingStore.getState().startRecording('Ride', 'gps');
      offer.discard();
      expect(mockClearBackup).not.toHaveBeenCalled();
    });
    it('names the ride it loaded', async () => {
      await promptInterruptedRecording();

      expect(offered().message).toContain('2:00:00');
    });

    it('deletes the backup on Discard, and takes the card down', async () => {
      await promptInterruptedRecording();

      offered().discard();

      expect(mockClearBackup).toHaveBeenCalledTimes(1);
      expect(getInterruptedOffer()).toBeNull();
    });

    it('takes down the stopped-recording notice with the ride on Discard', async () => {
      await promptInterruptedRecording();

      offered().discard();

      expect(mockClearNotice).toHaveBeenCalledTimes(1);
    });

    it('takes down the notice of a ride the library already saved', async () => {
      mockLoadBackup.mockResolvedValue({ ...twoHourRide, status: 'stopped' });
      mockLibraryHolds.mockReturnValue(true);

      await promptInterruptedRecording();

      expect(getInterruptedOffer()).toBeNull();
      expect(mockClearNotice).toHaveBeenCalledTimes(1);
    });

    it('leaves the notice up while the card is only shown', async () => {
      await promptInterruptedRecording();

      expect(mockClearNotice).not.toHaveBeenCalled();
    });

    it('restores the ride on Resume and opens where it left off', async () => {
      mockResume.mockResolvedValue('/recording/Ride');
      await promptInterruptedRecording();

      await offered().resume();

      expect(mockClearBackup).not.toHaveBeenCalled();
      expect(mockNavigateTo).toHaveBeenCalledWith('/recording/Ride');
    });

    it('keeps the backup and its notice on Later, and offers the ride again next time', async () => {
      await promptInterruptedRecording();

      offered().later();

      expect(getInterruptedOffer()).toBeNull();
      expect(mockClearBackup).not.toHaveBeenCalled();
      expect(mockClearNotice).not.toHaveBeenCalled();
      expect(mockResume).not.toHaveBeenCalled();

      await promptInterruptedRecording();

      expect(offered().message).toContain('2:00:00');
    });

    it('offers nothing for a backup it cannot read, and leaves the file alone', async () => {
      mockLoadBackup.mockResolvedValue(null);

      await promptInterruptedRecording();

      expect(getInterruptedOffer()).toBeNull();
      expect(mockClearBackup).not.toHaveBeenCalled();
    });

    it('offers nothing while a session is in memory, which owns the backup', async () => {
      useRecordingStore.getState().startRecording('Ride', 'gps');

      await promptInterruptedRecording();

      expect(mockLoadBackup).not.toHaveBeenCalled();
      expect(getInterruptedOffer()).toBeNull();
    });
  });
});
