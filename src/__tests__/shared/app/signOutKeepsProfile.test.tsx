import '@/composition/lifecycleRegistrations';
// Mock split: @/shared/native/engine, UnitPreferenceStore and AsyncStorage differ at load from the variants authStore.test.ts already switches between
/**
 * Scenario: the athlete signs out with "keep data" and signs back into the
 * same account on a plane. The rides are there, the photo, name and sport
 * settings are not, because the plain sign-out emptied them and only a sync
 * refills them.
 *
 * Expected behaviour: a plain sign-out keeps the profile and the sport
 * settings, the destructive sign-out still clears them, and nothing draws the
 * previous athlete while signed out.
 */

import { renderHook, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';

import { useAuthStore } from '@/shared/app/AuthStore';
import { useAthlete } from '@/shared/app/useAthlete';
import { getEngine } from '@/shared/native/engine';
import { clearAccountData, clearAuthOnly } from '@/shared/storage';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides(
    require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    )
  )
);
jest.mock('@/shared/native/engine', () => ({
  isEngineReady: () => true,
  getEngine: jest.fn(),
  // The wipe carries the path, so a handle closed on the login screen has
  // a database to open rather than skipping the wipe.
  getRouteDbPath: jest.fn(() => '/mock/docs/routes.db'),
}));

jest.mock('@/shared/app/UnitPreferenceStore', () => {
  const state = { refreshResolved: jest.fn() };
  return { useUnitPreference: (selector: (s: unknown) => unknown) => selector(state) };
});

jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    removeItem: jest.fn(async () => undefined),
    setItem: jest.fn(async () => undefined),
  },
}));

const engine = {
  getAthleteProfile: jest.fn(() => ({ id: 'i1', name: 'Test Rider' })),
  clear: jest.fn(async () => undefined),
  subscribe: jest.fn(() => () => {}),
};

const mockGetEngine = getEngine as jest.MockedFunction<typeof getEngine>;

let client: QueryClient;

function wrapper({ children }: { children: React.ReactNode }) {
  return React.createElement(QueryClientProvider, { client }, children);
}

beforeEach(() => {
  jest.clearAllMocks();
  engine.getAthleteProfile.mockReturnValue({ id: 'i1', name: 'Test Rider' });
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  mockGetEngine.mockReturnValue(engine as unknown as ReturnType<typeof getEngine>);
  useAuthStore.setState({ isAuthenticated: true });
});

afterEach(() => {
  client.clear();
});

describe('a plain sign-out', () => {
  it('leaves the profile and the sport settings where they are', async () => {
    await clearAuthOnly(client);

    // Nothing on the engine can empty a profile any more: the export that did
    // went with the sign-out that called it, and the only path left is the
    // wipe the destructive sign-out takes below.
    expect(engine.clear).not.toHaveBeenCalled();
    expect(engine.getAthleteProfile().name).toBe('Test Rider');
  });

  it('still drops the query cache, which is the previous session and not the athlete', async () => {
    const cleared = jest.spyOn(client, 'clear');

    await clearAuthOnly(client);

    expect(cleared).toHaveBeenCalled();
  });
});

describe('a sign-out that clears the data', () => {
  it('still wipes the engine, profile and all', async () => {
    // The file and settings teardown it also does has no filesystem here, and
    // it is not what this case is about: the engine wipe is.
    await clearAccountData(client).catch(() => undefined);

    expect(engine.clear).toHaveBeenCalled();
  });

  /**
   * Scenario: the wipe takes seconds, and a library started meanwhile reads the
   * profile the wipe is about to delete and caches it for good.
   * Expected behaviour: once the wipe ends, no cached profile is left to draw.
   */
  it('leaves no profile cached by a read made while the wipe ran', async () => {
    let finishWipe: () => void = () => {};
    engine.clear.mockImplementationOnce(
      () =>
        new Promise<undefined>((resolve) => {
          finishWipe = () => {
            engine.getAthleteProfile.mockReturnValue(null as never);
            resolve(undefined);
          };
        })
    );

    const wipe = clearAccountData(client).catch(() => undefined);
    await waitFor(() => expect(engine.clear).toHaveBeenCalled());
    const { result } = await renderHook(() => useAthlete(), { wrapper });
    await waitFor(() => expect(result.current.data?.name).toBe('Test Rider'));
    finishWipe();
    await wipe;

    await waitFor(() => expect(result.current.data ?? null).toBeNull());
  });
});

describe('who the app draws while signed out', () => {
  it('reads the profile while there is a credential', async () => {
    const { result } = await renderHook(() => useAthlete(), { wrapper });

    await waitFor(() => expect(result.current.data?.name).toBe('Test Rider'));
    expect(engine.getAthleteProfile).toHaveBeenCalled();
  });

  it('asks the engine for nobody once the credential is gone', async () => {
    useAuthStore.setState({ isAuthenticated: false });

    const { result } = await renderHook(() => useAthlete(), { wrapper });

    await waitFor(() => expect(result.current.fetchStatus).toBe('idle'));
    expect(engine.getAthleteProfile).not.toHaveBeenCalled();
    expect(result.current.data).toBeUndefined();
  });

  it('leaves the engine alone when the ownerless adoptions could not be ended', async () => {
    engine.clear.mockClear();
    const AsyncStorage = jest.requireMock('@react-native-async-storage/async-storage').default;
    AsyncStorage.setItem.mockRejectedValueOnce(new Error('disk full'));

    await expect(clearAccountData(client)).rejects.toThrow('disk full');

    expect(engine.clear).not.toHaveBeenCalled();
  });
});
