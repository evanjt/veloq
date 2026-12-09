/**
 * Scenario: a library with its own id and no athlete id is on the device, as a
 * library filled from files leaves it, and a source signs in over it.
 *
 * Expected behaviour: any source adopts it with nothing asked, and only a
 * library already named for another athlete, or Try Demo over a full one,
 * asks before a wipe. The id is read from the engine while it is open and
 * from the device mirror while it is closed, as the login screen finds it.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';

import { accountChangeAction, getLibraryId } from '@/features/auth/lib/accountChange';
import { garminAthleteId } from '@/shared/app/storedSession';
import { forgetLibraryIdMirror, readLibraryIdMirror } from '@/shared/storage/cachedAthleteId';

const mockEngine = {
  getAthleteProfile: jest.fn(),
  getSetting: jest.fn(),
};
let mockEngineReady = true;

jest.mock('veloqrs', () =>
  require('../../__shared__/veloqrsStub').withOverrides(
    require('../../__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    )
  )
);
jest.mock('@/shared/native/engine', () => ({
  getEngine: () => mockEngine,
  isEngineReady: () => mockEngineReady,
}));

const LIBRARY = '0f6c2e1a-5b7d-4c3e-9a8b-1d2e3f405162';

describe('a library with its own id and no athlete id', () => {
  it('is adopted by an intervals.icu athlete signing in', () => {
    expect(accountChangeAction(null, 'i-b', 40, LIBRARY)).toBe('adopt');
  });

  it('is adopted by a Garmin account signing in', () => {
    expect(accountChangeAction(null, garminAthleteId('8841'), 40, LIBRARY)).toBe('adopt');
  });

  it('is adopted when it is empty too', () => {
    expect(accountChangeAction(null, 'i-b', 0, LIBRARY)).toBe('adopt');
  });

  it('still asks before Try Demo replaces a full one', () => {
    expect(accountChangeAction(null, 'demo', 40, LIBRARY)).toBe('confirm-then-wipe');
  });
});

describe('a library already named for an athlete', () => {
  it('asks before another intervals.icu athlete replaces it, library id or not', () => {
    expect(accountChangeAction('i-a', 'i-b', 40, LIBRARY)).toBe('confirm-then-wipe');
  });

  it('keeps the same athlete', () => {
    expect(accountChangeAction('i-b', 'i-b', 40, LIBRARY)).toBe('keep');
  });

  it('is adopted from a Garmin account as before', () => {
    expect(accountChangeAction(garminAthleteId('8841'), 'i-b', 40, LIBRARY)).toBe('adopt');
  });
});

describe('getLibraryId', () => {
  beforeEach(async () => {
    mockEngineReady = true;
    mockEngine.getSetting.mockReset().mockReturnValue(undefined);
    await AsyncStorage.clear();
  });

  it('reads the id the engine minted and mirrors it for a closed engine', async () => {
    mockEngine.getSetting.mockImplementation((key: string) =>
      key === '__library_id' ? LIBRARY : undefined
    );
    await expect(getLibraryId()).resolves.toBe(LIBRARY);
    await expect(readLibraryIdMirror()).resolves.toBe(LIBRARY);
  });

  it('reads the mirror while the engine is closed, and never the engine', async () => {
    mockEngine.getSetting.mockImplementation((key: string) =>
      key === '__library_id' ? LIBRARY : undefined
    );
    await getLibraryId();
    mockEngineReady = false;
    mockEngine.getSetting.mockClear();
    await expect(getLibraryId()).resolves.toBe(LIBRARY);
    expect(mockEngine.getSetting).not.toHaveBeenCalled();
  });

  it('answers null for a closed engine with no mirror', async () => {
    mockEngineReady = false;
    await expect(getLibraryId()).resolves.toBeNull();
  });

  it('answers null once a wipe has forgotten the mirror', async () => {
    mockEngine.getSetting.mockReturnValue(LIBRARY);
    await getLibraryId();
    await forgetLibraryIdMirror();
    mockEngineReady = false;
    await expect(getLibraryId()).resolves.toBeNull();
  });

  it('falls back to the mirror when the engine read throws', async () => {
    mockEngine.getSetting.mockReturnValue(LIBRARY);
    await getLibraryId();
    mockEngine.getSetting.mockImplementation(() => {
      throw new Error('database is locked');
    });
    await expect(getLibraryId()).resolves.toBe(LIBRARY);
  });
});
