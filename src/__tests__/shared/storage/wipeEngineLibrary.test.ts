// Mock split: expo-file-system/legacy, @/shared/native/engine and veloqrs differ at load from the file-store mocks gpsStorage.test.ts already switches between
/**
 * Scenario: Try Demo on a cleared install. The engine is closed and there is no
 * database file yet, so opening it for the wipe fails.
 *
 * Expected behaviour: with no database there is no library to wipe, so the
 * wipe resolves and demo entry goes on. A database that exists and cannot be
 * wiped still rejects, so a library is never reported gone while it is there.
 */

import * as FileSystem from 'expo-file-system/legacy';

import { wipeEngineLibrary } from '@/shared/storage/libraryWipe';

jest.mock('expo-file-system/legacy', () => ({
  ...jest.requireActual('expo-file-system/legacy'),
  documentDirectory: 'file:///docs/',
  cacheDirectory: 'file:///cache/',
  getInfoAsync: jest.fn(),
}));

jest.mock('@/shared/native/engine', () => ({
  getEngine: jest.fn(() => null),
  getRouteDbPath: jest.fn(() => '/docs/routes.db'),
}));

const getInfo = FileSystem.getInfoAsync as jest.Mock;

function engine(opts: { ready: boolean; clear?: jest.Mock }) {
  return {
    ready: opts.ready,
    clear: opts.clear ?? jest.fn(async () => undefined),
  };
}

describe('wipeEngineLibrary', () => {
  beforeEach(() => getInfo.mockReset());

  it('resolves without opening anything when the engine is closed and no database exists', async () => {
    getInfo.mockResolvedValue({ exists: false });
    const clear = jest.fn(async () => {
      throw new Error('Engine wipe could not open /docs/routes.db');
    });

    await expect(
      wipeEngineLibrary(engine({ ready: false, clear }), '/docs/routes.db')
    ).resolves.toBe(undefined);
    expect(clear).not.toHaveBeenCalled();
  });

  it('still wipes a closed engine when the database file exists', async () => {
    getInfo.mockResolvedValue({ exists: true });
    const clear = jest.fn(async () => undefined);

    await wipeEngineLibrary(engine({ ready: false, clear }), '/docs/routes.db');

    expect(clear).toHaveBeenCalledWith('/docs/routes.db');
  });

  it('rejects when the wipe of an existing database fails', async () => {
    getInfo.mockResolvedValue({ exists: true });
    const clear = jest.fn(async () => {
      throw new Error('disk I/O error');
    });

    await expect(
      wipeEngineLibrary(engine({ ready: false, clear }), '/docs/routes.db')
    ).rejects.toThrow('disk I/O error');
  });

  it('wipes an open engine without looking for the file', async () => {
    const clear = jest.fn(async () => undefined);

    await wipeEngineLibrary(engine({ ready: true, clear }), '/docs/routes.db');

    expect(clear).toHaveBeenCalledWith('/docs/routes.db');
    expect(getInfo).not.toHaveBeenCalled();
  });
});
