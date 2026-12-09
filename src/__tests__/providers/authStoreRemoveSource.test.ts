/**
 * Scenario: a library holds an intervals.icu account signed in by key and a
 * Garmin key, and the athlete removes intervals.icu from it. Another library
 * holds only imported files, and the athlete removes that source too.
 *
 * Expected behaviour: the intervals.icu credential goes, the athlete id that
 * names the library stays, the engine marks the source removed, and the
 * session lives on as the Garmin session, opening as the kept library at the
 * next launch. A library with no source left is still the session.
 */

import * as SecureStore from 'expo-secure-store';
import { FfiSourceKind, FfiSourceScheme, settings, type FfiLibrarySourceEntry } from 'veloqrs';

import { useAuthStore } from '@/shared/app/AuthStore';
import { GARMIN_KEY_STORAGE_KEY } from '@/shared/app/credentialKeychain';
import { readFilesSession } from '@/shared/storage/filesSession';

jest.mock('@/features/recording/lib/holdRecordingOnSignOut', () => ({
  holdRecordingOnSignOut: jest.fn(async () => undefined),
}));
const mockSync = { setSyncCredentials: jest.fn(), clearSyncCredentials: jest.fn() };
jest.mock('veloqrs', () =>
  require('../__shared__/veloqrsStub').withOverrides({
    sync: {
      setSyncCredentials: (...args: unknown[]) => mockSync.setSyncCredentials(...args),
      clearSyncCredentials: () => mockSync.clearSyncCredentials(),
    },
  })
);

const mockGetItemAsync = SecureStore.getItemAsync as jest.MockedFunction<
  typeof SecureStore.getItemAsync
>;
const mockDeleteItemAsync = SecureStore.deleteItemAsync as jest.MockedFunction<
  typeof SecureStore.deleteItemAsync
>;

let library: FfiLibrarySourceEntry[] | undefined;

function source(kind: FfiSourceKind, scheme?: FfiSourceScheme): FfiLibrarySourceEntry {
  const entry: FfiLibrarySourceEntry = { kind, enabled: true, addedAt: 1_765_000_000 };
  return scheme === undefined ? entry : { ...entry, scheme };
}

function keychain(values: Record<string, string>) {
  mockGetItemAsync.mockImplementation(async (key: string) => values[key] ?? null);
}

function deletedKeys(): string[] {
  return [...new Set(mockDeleteItemAsync.mock.calls.map(([key]) => key))].sort();
}

beforeEach(() => {
  jest.clearAllMocks();
  keychain({});
  library = undefined;
  jest.mocked(settings.getLibrarySources).mockImplementation(() => library?.map((s) => ({ ...s })));
  jest.mocked(settings.removeLibrarySource).mockImplementation((kind) => {
    const held = library?.find((s) => s.kind === kind && s.enabled);
    if (held) held.enabled = false;
    return held !== undefined;
  });
  jest.mocked(settings.addLibrarySource).mockReturnValue(false);
});

it('keeps the Garmin session when intervals.icu is removed beside a Garmin key', async () => {
  library = [
    source(FfiSourceKind.Intervals, FfiSourceScheme.ApiKey),
    source(FfiSourceKind.Garmin, FfiSourceScheme.PersonalKey),
  ];
  keychain({ [GARMIN_KEY_STORAGE_KEY]: 'invented-garmin-key' });
  useAuthStore.setState({
    apiKey: 'invented-api-key',
    accessToken: null,
    athleteId: 'i4242',
    isLoading: false,
    isAuthenticated: true,
    isDemoMode: false,
    authMethod: 'apiKey',
  });

  await useAuthStore.getState().removeSource('intervals');

  expect(useAuthStore.getState()).toMatchObject({
    isAuthenticated: true,
    authMethod: 'garmin',
    athleteId: 'i4242',
    apiKey: null,
    accessToken: null,
  });
  expect(settings.removeLibrarySource).toHaveBeenCalledWith(FfiSourceKind.Intervals);
  expect(deletedKeys()).toEqual([
    'intervals_access_token',
    'intervals_api_key',
    'intervals_api_key_athlete_id',
  ]);
  expect(mockSync.clearSyncCredentials).toHaveBeenCalled();
  expect(mockSync.setSyncCredentials).not.toHaveBeenCalled();
  await expect(readFilesSession()).resolves.toBe(true);
});

it('keeps a library with no source left as the session', async () => {
  library = [source(FfiSourceKind.Files)];
  useAuthStore.setState({
    apiKey: null,
    accessToken: null,
    athleteId: null,
    isLoading: false,
    isAuthenticated: true,
    isDemoMode: false,
    authMethod: 'files',
  });

  await useAuthStore.getState().removeSource('files');

  expect(useAuthStore.getState()).toMatchObject({ isAuthenticated: true, authMethod: 'files' });
  expect(settings.removeLibrarySource).toHaveBeenCalledWith(FfiSourceKind.Files);
  expect(deletedKeys()).toEqual([]);
});

it('removes nothing while the library is closed', async () => {
  useAuthStore.setState({
    apiKey: 'invented-api-key',
    athleteId: 'i4242',
    isAuthenticated: true,
    authMethod: 'apiKey',
  });

  await expect(useAuthStore.getState().removeSource('intervals')).rejects.toThrow();

  expect(deletedKeys()).toEqual([]);
  expect(settings.removeLibrarySource).not.toHaveBeenCalled();
  expect(useAuthStore.getState()).toMatchObject({ authMethod: 'apiKey', isAuthenticated: true });
});

it('settles a kept library on its Garmin source once the engine is open', async () => {
  library = [source(FfiSourceKind.Garmin, FfiSourceScheme.PersonalKey)];
  keychain({ [GARMIN_KEY_STORAGE_KEY]: 'invented-garmin-key' });
  useAuthStore.setState({
    apiKey: null,
    accessToken: null,
    athleteId: 'i4242',
    isLoading: false,
    isAuthenticated: true,
    isDemoMode: false,
    authMethod: 'files',
  });

  await useAuthStore.getState().settleWithLibrary();

  expect(useAuthStore.getState()).toMatchObject({ isAuthenticated: true, authMethod: 'garmin' });
});
