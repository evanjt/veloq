/**
 * Scenario: the login screen on a cold start, where the engine never
 * initialised because there are no credentials, meets a demo library.
 *
 * Expected behaviour: `isDemoLibrary` still says the library is demo, from the
 * mirror the seed left, so a real sign-in clears it and Try Demo keeps it. An
 * open engine answers from its own marker.
 *
 * The engine mock models production: `getEngine` hands back a singleton
 * that exists from the first require and is never null once the native module
 * loads, and readiness is a separate flag. A mock that returns null for the
 * not-ready case tests a shape the app never has.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';

import {
  markDemoLibrary,
  forgetDemoLibraryMirror,
  readDemoLibraryMirror,
} from '@/shared/storage/libraryMirror';
import { isDemoLibrary } from '@/features/auth/lib/accountChange';

const mockEngine = {
  getSetting: jest.fn(),
  setSetting: jest.fn(),
};
let mockEngineReady = true;

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides(
    require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    )
  )
);
jest.mock('@/shared/native/engine', () => ({
  getEngine: () => mockEngine,
  isEngineReady: () => mockEngineReady,
}));

const marked = (key: string) => (key === '__demo_library' ? '1' : undefined);

describe('isDemoLibrary', () => {
  beforeEach(async () => {
    mockEngineReady = true;
    mockEngine.getSetting.mockReset().mockReturnValue(undefined);
    mockEngine.setSetting.mockReset();
    await AsyncStorage.clear();
  });

  it('marks the engine and the mirror where the fixtures are seeded', async () => {
    markDemoLibrary();
    await Promise.resolve();

    expect(mockEngine.setSetting).toHaveBeenCalledWith('__demo_library', '1');
    await expect(readDemoLibraryMirror()).resolves.toBe(true);
  });

  it('reads the marker from an open engine and mirrors it for a closed one', async () => {
    mockEngine.getSetting.mockImplementation(marked);
    await expect(isDemoLibrary()).resolves.toBe(true);

    mockEngineReady = false;
    mockEngine.getSetting.mockClear();
    await expect(isDemoLibrary()).resolves.toBe(true);
    expect(mockEngine.getSetting).not.toHaveBeenCalled();
  });

  it('answers the open engine over a stale mirror', async () => {
    await AsyncStorage.setItem('demo_library', '1');
    await expect(isDemoLibrary()).resolves.toBe(false);
  });

  it('answers false once a wipe has forgotten the mirror', async () => {
    mockEngine.getSetting.mockImplementation(marked);
    await isDemoLibrary();
    await forgetDemoLibraryMirror();
    mockEngineReady = false;
    await expect(isDemoLibrary()).resolves.toBe(false);
  });

  it('falls back to the mirror when the engine read throws', async () => {
    await AsyncStorage.setItem('demo_library', '1');
    mockEngine.getSetting.mockImplementation(() => {
      throw new Error('database is locked');
    });
    await expect(isDemoLibrary()).resolves.toBe(true);
  });
});
