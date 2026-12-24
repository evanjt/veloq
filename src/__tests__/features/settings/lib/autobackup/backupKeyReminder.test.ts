/**
 * Scenario: automatic backup is on and a run has waited on the recovery key.
 * Expected behaviour: one repeating local notification, every 48 hours, holds
 * the athlete to saving it, and it is gone as soon as the pause ends.
 */
import * as Notifications from 'expo-notifications';
import {
  BACKUP_KEY_REMINDER_ID,
  BACKUP_KEY_REMINDER_SECONDS,
  backupKeyReminderDue,
  reconcileBackupKeyReminder,
  startBackupKeyReminder,
} from '@/features/settings/lib/autobackup/backupKeyReminder';
import { writeWaitingOnKey } from '@/features/settings/lib/autobackup/backupLedger';
import { useEngineStatus } from '@/shared/native/engineStatus';
import { setAutoBackupEnabled } from '@/features/settings/lib/autobackup/autoBackup';

const mockStore = new Map<string, string>();
let mockEngineReady = true;

jest.mock('@/shared/native/engine', () => ({
  isEngineReady: () => mockEngineReady,
}));

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides({
    settings: {
      getSetting: (key: string) => (mockEngineReady ? mockStore.get(key) : undefined),
      setSetting: (key: string, value: string) => void mockStore.set(key, value),
      deleteSetting: (key: string) => void mockStore.delete(key),
    },
  })
);

jest.mock('expo-notifications', () => ({
  ...jest.requireActual('expo-notifications'),
  SchedulableTriggerInputTypes: { TIME_INTERVAL: 'timeInterval' },
  AndroidImportance: { DEFAULT: 3 },
  scheduleNotificationAsync: jest.fn().mockResolvedValue('id'),
  cancelScheduledNotificationAsync: jest.fn().mockResolvedValue(undefined),
  dismissNotificationAsync: jest.fn().mockResolvedValue(undefined),
  getAllScheduledNotificationsAsync: jest.fn().mockResolvedValue([]),
  setNotificationChannelAsync: jest.fn().mockResolvedValue(undefined),
  getPermissionsAsync: jest.fn(),
  requestPermissionsAsync: jest.fn(),
}));

const mocked = Notifications as jest.Mocked<typeof Notifications>;

function permission(status: 'granted' | 'denied' | 'undetermined') {
  mocked.getPermissionsAsync.mockResolvedValue({
    status,
    granted: status === 'granted',
    canAskAgain: status !== 'denied',
    expires: 'never',
  } as never);
}

/** The schedule the fake holds: what was scheduled, less what was cancelled. */
function holdSchedule() {
  const held = new Set<string>();
  mocked.scheduleNotificationAsync.mockImplementation((async (request: { identifier: string }) => {
    held.add(request.identifier);
    return request.identifier;
  }) as never);
  mocked.cancelScheduledNotificationAsync.mockImplementation((async (id: string) => {
    held.delete(id);
  }) as never);
  mocked.getAllScheduledNotificationsAsync.mockImplementation((async () =>
    [...held].map((identifier) => ({ identifier }))) as never);
}

beforeEach(() => {
  jest.clearAllMocks();
  mockStore.clear();
  mockEngineReady = true;
  permission('granted');
  holdSchedule();
});

describe('backupKeyReminderDue', () => {
  it('is due only when paused and notifications are granted', () => {
    expect(backupKeyReminderDue({ paused: true, permission: 'granted' })).toBe(true);
    expect(backupKeyReminderDue({ paused: true, permission: 'askable' })).toBe(false);
    expect(backupKeyReminderDue({ paused: true, permission: 'blocked' })).toBe(false);
    expect(backupKeyReminderDue({ paused: false, permission: 'granted' })).toBe(false);
  });
});

describe('reconcileBackupKeyReminder', () => {
  it('schedules one repeating notice every 48 hours under a fixed identifier when the pause begins', async () => {
    setAutoBackupEnabled(true);
    writeWaitingOnKey(true);
    await reconcileBackupKeyReminder();

    expect(mocked.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
    const request = mocked.scheduleNotificationAsync.mock.calls[0][0] as {
      identifier: string;
      content: { data: Record<string, unknown> };
      trigger: { seconds: number; repeats: boolean };
    };
    expect(request.identifier).toBe(BACKUP_KEY_REMINDER_ID);
    expect(request.trigger.seconds).toBe(BACKUP_KEY_REMINDER_SECONDS);
    expect(BACKUP_KEY_REMINDER_SECONDS).toBe(48 * 60 * 60);
    expect(request.trigger.repeats).toBe(true);
    expect(mocked.requestPermissionsAsync).not.toHaveBeenCalled();
  });

  it('schedules nothing further on a second reconcile while paused', async () => {
    setAutoBackupEnabled(true);
    writeWaitingOnKey(true);
    await reconcileBackupKeyReminder();
    await reconcileBackupKeyReminder();

    expect(mocked.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
  });

  it('cancels the notice when the key is saved and the flag clears', async () => {
    setAutoBackupEnabled(true);
    writeWaitingOnKey(true);
    await reconcileBackupKeyReminder();
    writeWaitingOnKey(false);
    await reconcileBackupKeyReminder();

    expect(mocked.cancelScheduledNotificationAsync).toHaveBeenCalledWith(BACKUP_KEY_REMINDER_ID);
    expect(mocked.dismissNotificationAsync).toHaveBeenCalledWith(BACKUP_KEY_REMINDER_ID);
  });

  it('cancels the notice when automatic backup is switched off while paused', async () => {
    setAutoBackupEnabled(true);
    writeWaitingOnKey(true);
    await reconcileBackupKeyReminder();
    setAutoBackupEnabled(false);
    await reconcileBackupKeyReminder();

    expect(mocked.cancelScheduledNotificationAsync).toHaveBeenCalledWith(BACKUP_KEY_REMINDER_ID);
  });

  it('schedules nothing and never asks when permission is not granted', async () => {
    permission('undetermined');
    setAutoBackupEnabled(true);
    writeWaitingOnKey(true);
    await reconcileBackupKeyReminder();

    expect(mocked.scheduleNotificationAsync).not.toHaveBeenCalled();
    expect(mocked.requestPermissionsAsync).not.toHaveBeenCalled();
  });
});

describe('startBackupKeyReminder', () => {
  it('reconciles at launch and again whenever the pause may have changed', async () => {
    setAutoBackupEnabled(true);
    writeWaitingOnKey(true);
    const stop = startBackupKeyReminder();
    await new Promise((resolve) => setImmediate(resolve));
    expect(mocked.scheduleNotificationAsync).toHaveBeenCalledTimes(1);

    setAutoBackupEnabled(false);
    await new Promise((resolve) => setImmediate(resolve));
    expect(mocked.cancelScheduledNotificationAsync).toHaveBeenCalledWith(BACKUP_KEY_REMINDER_ID);
    stop();
  });

  it('leaves a held reminder alone while the engine is closed, and keeps it once it opens', async () => {
    setAutoBackupEnabled(true);
    writeWaitingOnKey(true);
    await reconcileBackupKeyReminder();
    expect(mocked.scheduleNotificationAsync).toHaveBeenCalledTimes(1);

    mockEngineReady = false;
    const stop = startBackupKeyReminder();
    await new Promise((resolve) => setImmediate(resolve));
    expect(mocked.cancelScheduledNotificationAsync).not.toHaveBeenCalled();
    expect(mocked.dismissNotificationAsync).not.toHaveBeenCalled();

    mockEngineReady = true;
    useEngineStatus.getState().markEngineReady();
    await new Promise((resolve) => setImmediate(resolve));
    expect(mocked.cancelScheduledNotificationAsync).not.toHaveBeenCalled();
    expect(mocked.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
    stop();
  });

  it('cancels once the engine opens and the pause is found to be over', async () => {
    mockEngineReady = false;
    mocked.getAllScheduledNotificationsAsync.mockResolvedValue([
      { identifier: BACKUP_KEY_REMINDER_ID },
    ] as never);
    const stop = startBackupKeyReminder();
    await new Promise((resolve) => setImmediate(resolve));
    expect(mocked.cancelScheduledNotificationAsync).not.toHaveBeenCalled();

    mockEngineReady = true;
    useEngineStatus.getState().markEngineReady();
    await new Promise((resolve) => setImmediate(resolve));
    expect(mocked.cancelScheduledNotificationAsync).toHaveBeenCalledWith(BACKUP_KEY_REMINDER_ID);
    stop();
  });
});
