/**
 * Scenario: the account wipe runs after a sign-out, or from a login screen
 * whose engine is closed by design.
 *
 * Expected behaviour: a closed handle gets the database path so it opens the
 * real file and wipes it, a failure is carried rather than swallowed, and the
 * sections-changed dismissal is forgotten in the store and in storage.
 */

import { clearAccountData } from '@/shared/storage';
import { getEngine, getRouteDbPath } from '@/shared/native/engine';

import { getSetting, setSetting } from '@/shared/storage/settingsStorage';
import { useWhatsNewStore } from '@/features/settings/stores/WhatsNewStore';

const SECTIONS_CHANGED_KEY = 'veloq-sections-changed-dismissed';
const mockSettings = new Map<string, string>();

jest.mock('@/shared/storage/settingsStorage', () => ({
  getSetting: jest.fn(async (key: string) => mockSettings.get(key) ?? null),
  setSetting: jest.fn(async (key: string, value: string) => {
    mockSettings.set(key, value);
  }),
  removeSetting: jest.fn(async (key: string) => {
    mockSettings.delete(key);
  }),
}));

jest.mock('expo-file-system/legacy', () => ({
  ...jest.requireActual('expo-file-system/legacy'),
  documentDirectory: '/mock/docs/',
  getInfoAsync: jest.fn(async () => ({ exists: false, isDirectory: false })),
  makeDirectoryAsync: jest.fn(async () => {}),
  writeAsStringAsync: jest.fn(async () => {}),
  readAsStringAsync: jest.fn(async () => {
    throw new Error('File not found');
  }),
  deleteAsync: jest.fn(async () => {}),
  readDirectoryAsync: jest.fn(async () => []),
}));

jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    removeItem: jest.fn(async () => {}),
    getItem: jest.fn(async () => null),
    setItem: jest.fn(async () => {}),
  },
}));

const mockEngine = {
  clear: jest.fn(async () => {}),
  getSetting: jest.fn(() => null),
  setSetting: jest.fn(),
  deleteSetting: jest.fn(),
};

jest.mock('@/shared/native/engine', () => ({
  getEngine: jest.fn(() => mockEngine),
  isEngineReady: jest.fn(() => false),
  getRouteDbPath: jest.fn(() => '/mock/docs/routes.db'),
}));

jest.mock('@/features/settings/lib/pushTokenRegistration', () => ({
  registerPushToken: jest.fn(async () => true),
  unregisterPushToken: jest.fn(async () => true),
}));

beforeEach(() => {
  mockSettings.clear();
  jest.clearAllMocks();
  (getEngine as jest.Mock).mockReturnValue(mockEngine);
  useWhatsNewStore.setState({ sectionsChangedDismissed: [] });
});

describe('an account wipe from a screen whose engine is closed', () => {
  it('hands the wipe the database path, so a closed handle has one to open', async () => {
    await clearAccountData({ clear: () => {} });

    expect(mockEngine.clear).toHaveBeenCalledWith('/mock/docs/routes.db');
  });

  it('carries the failure rather than reporting a wipe that did not run', async () => {
    mockEngine.clear.mockRejectedValueOnce(new Error('database is locked'));

    await expect(clearAccountData({ clear: () => {} })).rejects.toThrow('database is locked');
  });

  it('asks for the wipe with nothing to open rather than skipping it', async () => {
    (getRouteDbPath as jest.Mock).mockReturnValueOnce(null);

    await clearAccountData({ clear: () => {} });

    expect(getEngine()).toBe(mockEngine);
    expect(mockEngine.clear).toHaveBeenCalledWith(undefined);
  });
});

describe('an account wipe and the sections-changed card', () => {
  beforeEach(() => {
    (getEngine as jest.Mock).mockReturnValue(null);
  });

  it('forgets a dismissal the previous athlete made, in the store and in storage', async () => {
    await useWhatsNewStore.getState().dismissSectionsChanged('owed');
    expect(useWhatsNewStore.getState().sectionsChangedDismissed).toEqual(['owed']);
    expect(await getSetting(SECTIONS_CHANGED_KEY)).not.toBeNull();

    await clearAccountData({ clear: () => {} });

    expect(useWhatsNewStore.getState().sectionsChangedDismissed).toEqual([]);
    expect(await getSetting(SECTIONS_CHANGED_KEY)).toBeNull();
  });

  it('lets the card return after the wipe for a dismissal made before it', async () => {
    await setSetting(SECTIONS_CHANGED_KEY, JSON.stringify(['owed', 'final']));
    await useWhatsNewStore.getState().initialise();
    expect(useWhatsNewStore.getState().sectionsChangedDismissed).toEqual(['owed', 'final']);

    await clearAccountData({ clear: () => {} });
    await useWhatsNewStore.getState().initialise();

    expect(useWhatsNewStore.getState().sectionsChangedDismissed).toEqual([]);
  });
});
