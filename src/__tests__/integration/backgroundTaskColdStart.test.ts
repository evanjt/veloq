/**
 * Scenario: a silent push wakes the background task on a cold start, so no
 * React tree has mounted and the auth store holds nothing.
 *
 * Expected behaviour: the task reads the credential from SecureStore and
 * fetches the activity, rather than bailing before it touches the engine.
 */

import * as SecureStore from 'expo-secure-store';
import * as TaskManager from 'expo-task-manager';
import AsyncStorage from '@react-native-async-storage/async-storage';

import { useAuthStore } from '@/shared/app/AuthStore';
import { awaitActivityBody } from '@/features/insights/lib/awaitActivityBody';
import { refreshPushTokenRegistration } from '@/features/settings/lib/notifications/pushTokenRegistration';
import { presentActivityNotification } from '@/features/settings/lib/notifications/notificationService';

jest.mock('@/features/insights/lib/taskRunLog', () => ({
  appendTaskRun: jest.fn(async () => undefined),
}));
jest.mock('@/shared/native/engine', () => ({
  isEngineReady: () => true,
  getEngine: jest.fn(() => ({
    setSyncCredentials: jest.fn(),
    clearSyncCredentials: jest.fn(),
  })),
}));
jest.mock('@/shared/native/appGroup', () => ({
  ...jest.requireActual('@/shared/native/appGroup'),
  beginBackgroundTask: jest.fn(() => 1),
  endBackgroundTask: jest.fn(),
  resumeEngineForWake: jest.fn(() => true),
  prepareEngineForSuspension: jest.fn(async () => true),
  releaseEngineWake: jest.fn(async () => true),
}));
jest.mock('expo-task-manager', () => ({
  ...jest.requireActual('expo-task-manager'),
  defineTask: jest.fn(),
  isTaskRegisteredAsync: jest.fn(async () => false),
  unregisterTaskAsync: jest.fn(async () => undefined),
}));
jest.mock('@/features/insights/lib/awaitActivityBody', () => ({
  awaitActivityBody: jest.fn(async () => null),
}));
jest.mock('@/features/settings/lib/notifications/pushTokenRegistration', () => ({
  ...jest.requireActual('@/features/settings/lib/notifications/pushTokenRegistration'),
  refreshPushTokenRegistration: jest.fn(async () => undefined),
}));
jest.mock('@/features/settings/lib/notifications/notificationService', () => ({
  presentActivityNotification: jest.fn(async () => undefined),
}));

const mockGetItemAsync = SecureStore.getItemAsync as jest.MockedFunction<
  typeof SecureStore.getItemAsync
>;
const mockAwaitActivityBody = awaitActivityBody as jest.MockedFunction<typeof awaitActivityBody>;

const ATHLETE_ID_STORAGE_KEY = 'intervals_athlete_id';
const ACCESS_TOKEN_STORAGE_KEY = 'intervals_access_token';

type TaskBody = (arg: { data: unknown; error: unknown }) => Promise<void>;

describe('background insight task, cold start', () => {
  let runTask: TaskBody;

  beforeAll(() => {
    const defineTask = TaskManager.defineTask as jest.MockedFunction<typeof TaskManager.defineTask>;
    require('@/features/insights/backgroundInsightTask');
    const call = defineTask.mock.calls.find((c) => c[0] === 'veloq-background-insight');
    runTask = call![1] as unknown as TaskBody;
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    useAuthStore.setState({
      apiKey: null,
      accessToken: null,
      athleteId: null,
      isLoading: true,
      isAuthenticated: false,
      isDemoMode: false,
      hideDemoBanner: false,
      authMethod: null,
      sessionExpired: null,
    });
    mockGetItemAsync.mockImplementation(async (key) => {
      if (key === ACCESS_TOKEN_STORAGE_KEY) return 'token-abc';
      if (key === ATHLETE_ID_STORAGE_KEY) return '12345';
      return null;
    });
    await AsyncStorage.setItem('veloq-notification-preferences', JSON.stringify({ enabled: true }));
  });

  it('fetches the activity instead of bailing on an unhydrated credential', async () => {
    await runTask({
      data: {
        data: { event_type: 'ACTIVITY_UPLOADED', activity_id: 'i1234', athlete_id: '12345' },
      },
      error: null,
    });

    expect(useAuthStore.getState().athleteId).toBe('12345');
    expect(mockAwaitActivityBody).toHaveBeenCalled();
  });

  it('keeps the server token registration fresh while notifications are on', async () => {
    mockGetItemAsync.mockImplementation(async (key) => {
      if (key === ACCESS_TOKEN_STORAGE_KEY) return 'token-abc';
      if (key === ATHLETE_ID_STORAGE_KEY) return '12345';
      if (key === 'intervals_auth_method') return 'oauth';
      return null;
    });
    await runTask({
      data: {
        data: { event_type: 'ACTIVITY_UPLOADED', activity_id: 'i1234', athlete_id: '12345' },
      },
      error: null,
    });

    expect(refreshPushTokenRegistration).toHaveBeenCalledWith('12345');
  });

  it('does not re-register the push token after the athlete opted out', async () => {
    mockGetItemAsync.mockImplementation(async (key) => {
      if (key === ACCESS_TOKEN_STORAGE_KEY) return 'token-abc';
      if (key === ATHLETE_ID_STORAGE_KEY) return '12345';
      if (key === 'intervals_auth_method') return 'oauth';
      return null;
    });
    await AsyncStorage.setItem(
      'veloq-notification-preferences',
      JSON.stringify({ enabled: false, pendingUnregister: true })
    );
    await runTask({
      data: {
        data: { event_type: 'ACTIVITY_UPLOADED', activity_id: 'i1234', athlete_id: '12345' },
      },
      error: null,
    });

    expect(refreshPushTokenRegistration).not.toHaveBeenCalled();
  });

  it('does not fetch an activity addressed to a different athlete', async () => {
    await runTask({
      data: {
        data: {
          event_type: 'ACTIVITY_UPLOADED',
          activity_id: 'i1234',
          athlete_id: 'another-athlete',
        },
      },
      error: null,
    });

    expect(useAuthStore.getState().athleteId).toBe('12345');
    expect(mockAwaitActivityBody).not.toHaveBeenCalled();
    expect(presentActivityNotification).not.toHaveBeenCalled();
  });

  it('does not fetch after the signed-in athlete changes during the push task', async () => {
    const auth = require('@/shared/app/AuthStore') as typeof import('@/shared/app/AuthStore');
    const credentials = jest.spyOn(auth, 'getStoredCredentials');
    credentials
      .mockReturnValueOnce({
        athleteId: '12345',
        accessToken: 'token-abc',
        apiKey: null,
        authMethod: 'oauth',
      })
      .mockReturnValue({
        athleteId: '67890',
        accessToken: 'token-def',
        apiKey: null,
        authMethod: 'oauth',
      });

    try {
      await runTask({
        data: {
          data: { event_type: 'ACTIVITY_UPLOADED', activity_id: 'i1234', athlete_id: '12345' },
        },
        error: null,
      });

      expect(mockAwaitActivityBody).not.toHaveBeenCalled();
      expect(presentActivityNotification).not.toHaveBeenCalled();
    } finally {
      credentials.mockRestore();
    }
  });

  it('does not ready the activity after the signed-in athlete changes', async () => {
    const auth = require('@/shared/app/AuthStore') as typeof import('@/shared/app/AuthStore');
    const credentials = jest.spyOn(auth, 'getStoredCredentials');
    credentials
      .mockReturnValueOnce({
        athleteId: '12345',
        accessToken: 'token-abc',
        apiKey: null,
        authMethod: 'oauth',
      })
      .mockReturnValueOnce({
        athleteId: '12345',
        accessToken: 'token-abc',
        apiKey: null,
        authMethod: 'oauth',
      })
      .mockReturnValue({
        athleteId: '67890',
        accessToken: 'token-def',
        apiKey: null,
        authMethod: 'oauth',
      });
    mockAwaitActivityBody.mockResolvedValue({
      id: 'i1234',
      name: 'Morning Ride',
      sportType: 'Ride',
    } as never);
    const { sync } = require('veloqrs') as typeof import('veloqrs');

    try {
      await runTask({
        data: {
          data: { event_type: 'ACTIVITY_UPLOADED', activity_id: 'i1234', athlete_id: '12345' },
        },
        error: null,
      });

      expect(mockAwaitActivityBody).toHaveBeenCalled();
      expect(sync.readyActivityBodies).not.toHaveBeenCalled();
      expect(presentActivityNotification).not.toHaveBeenCalled();
    } finally {
      credentials.mockRestore();
    }
  });

  it('does not fetch an activity with no athlete identity', async () => {
    await runTask({
      data: { data: { event_type: 'ACTIVITY_UPLOADED', activity_id: 'i1234' } },
      error: null,
    });

    expect(mockAwaitActivityBody).not.toHaveBeenCalled();
    expect(presentActivityNotification).not.toHaveBeenCalled();
  });

  it('still bails when SecureStore holds no credential', async () => {
    mockGetItemAsync.mockResolvedValue(null);

    await runTask({
      data: {
        data: { event_type: 'ACTIVITY_UPLOADED', activity_id: 'i1234', athlete_id: '12345' },
      },
      error: null,
    });

    expect(mockAwaitActivityBody).not.toHaveBeenCalled();
  });
});
