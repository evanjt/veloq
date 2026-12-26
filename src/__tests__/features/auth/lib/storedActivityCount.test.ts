import {
  resolveStoredActivityCount,
  demoEntryAction,
} from '@/features/auth/lib/storedActivityCount';
import { Alert } from 'react-native';
import {
  rememberStoredActivityCount,
  readStoredActivityCountMirror,
  forgetStoredActivityCount,
  rememberLibraryId,
  rememberDemoLibrary,
} from '@/shared/storage';
import { resolveLoginLibrary } from '@/features/auth/lib/loginLibrary';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => ({
      isEngineReady: () => mockEngineState.ready,
      getEngine: () => ({
        // The GPS-backed set is smaller than the library whenever an activity has
        // metrics and no track.
        getActivityCount: () => 0,
        getStats: () => ({ activityCount: 0, libraryCount: mockEngineState.count }),
      }),
    }),
    () => ({
      isEngineReady: () => mockEngineStateDemoEntryAction.ready,
      getEngine: () => ({
        getActivityCount: () => 0,
        getStats: () => ({
          activityCount: 0,
          libraryCount: mockEngineStateDemoEntryAction.count,
          holdsAthleteData: mockEngineStateDemoEntryAction.holds,
        }),
        getAthleteProfile: () => null,
        getSetting: () => mockEngineStateDemoEntryAction.setting,
      }),
      getRouteDbPath: () => '/docs/routes.db',
    }),
  ])
);

jest.mock('@react-native-async-storage/async-storage', () => ({
  setItem: jest.fn(async (k: string, v: string) => {
    mockStore.set(k, v);
  }),
  getItem: jest.fn(async (k: string) => mockStore.get(k) ?? null),
  removeItem: jest.fn(async (k: string) => {
    mockStore.delete(k);
  }),
}));

const mockEngineState = { ready: false, count: 0 };

const mockStore = new Map<string, string>();

const mockDisk = { exists: false, opens: true, count: 0, demo: false };

jest.mock('expo-file-system/legacy', () => ({
  ...jest.requireActual('expo-file-system/legacy'),
  getInfoAsync: jest.fn(async () => ({ exists: mockDisk.exists })),
  documentDirectory: 'file:///docs/',
}));

jest.mock('@/features/auth/lib/accountChange', () => ({
  ...jest.requireActual('@/features/auth/lib/accountChange'),
  settleBeforeNamingLibrary: jest.fn(async () => undefined),
}));

jest.mock('@/shared/storage/routeDbLocation', () => ({
  openLibraryAsync: jest.fn(async () => {
    if (!mockDisk.opens) return false;
    mockEngineStateDemoEntryAction.ready = true;
    mockEngineStateDemoEntryAction.count = mockDisk.count;
    return true;
  }),
}));

const mockEngineStateDemoEntryAction = { ready: false, count: 0, setting: '', holds: false };

afterAll(settleVariants);

describe('storedActivityCount', () => {
  beforeAll(() => {
    useVariant('@/shared/native/engine', 0);
  });

  /**
   * Scenario: a backup restored from the login screen leaves a full library and
   * the engine closed, and `getActivityCount()` on a closed engine answers 0.
   * `accountChangeAction` was then told there was nothing to lose, so Try Demo
   * seeded the demo fixtures into the restored library without asking and the
   * next sign-in wiped it without asking.
   *
   * Expected behaviour: the count a destructive path reads is the library's, not
   * the handle's. An open engine answers it, and a closed one is answered from
   * the mirror the restore leaves behind.
   */

  describe('the count a destructive path reads', () => {
    beforeEach(() => {
      mockStore.clear();
      mockEngineState.ready = false;
      mockEngineState.count = 0;
    });

    it('comes from the engine when it is open', async () => {
      mockEngineState.ready = true;
      mockEngineState.count = 412;

      expect(await resolveStoredActivityCount()).toBe(412);
    });

    it('comes from the mirror when the engine is closed', async () => {
      await rememberStoredActivityCount(240);

      expect(await resolveStoredActivityCount()).toBe(240);
    });

    it('is zero on a device that has never held a library', async () => {
      expect(await resolveStoredActivityCount()).toBe(0);
    });

    it('prefers the open engine over a stale mirror', async () => {
      await rememberStoredActivityCount(240);
      mockEngineState.ready = true;
      mockEngineState.count = 0;

      expect(await resolveStoredActivityCount()).toBe(0);
    });

    it('is forgotten with the rest of the account data', async () => {
      await rememberStoredActivityCount(240);
      await forgetStoredActivityCount();

      expect(await readStoredActivityCountMirror()).toBe(0);
    });
  });
});

describe('demoEntryAction', () => {
  beforeAll(() => {
    useVariant('@/shared/native/engine', 1);
  });

  /**
   * Scenario: a backup restored from the login screen leaves a full library that
   * no credential names, and the engine closed. `getActivityCount()` on a closed
   * handle answers 0, the same as an empty device, so Try Demo decided there was
   * nothing to lose: it seeded the demo fixtures into the restored library
   * without asking, and the sign-in after that wiped it without asking either.
   *
   * Expected behaviour: Try Demo over a library it cannot name asks first, and
   * over a device that holds nothing it still does not.
   */

  describe('Try Demo', () => {
    beforeEach(() => {
      mockStore.clear();
      mockEngineStateDemoEntryAction.ready = false;
      mockEngineStateDemoEntryAction.count = 0;
      mockEngineStateDemoEntryAction.setting = '';
      mockEngineStateDemoEntryAction.holds = false;
    });

    it('asks before seeding over a library restored while the engine was closed', async () => {
      await rememberStoredActivityCount(240);

      expect(await demoEntryAction()).toBe('confirm-then-wipe');
    });

    it('asks over a library with a plan or saved workout and no activity, engine closed', async () => {
      await rememberStoredActivityCount(0, true);

      expect(await demoEntryAction()).toBe('confirm-then-wipe');
    });

    it('asks over a library with a plan or saved workout and no activity, engine open', async () => {
      mockEngineStateDemoEntryAction.ready = true;
      mockEngineStateDemoEntryAction.holds = true;

      expect(await demoEntryAction()).toBe('confirm-then-wipe');
    });

    it('does not ask on a device that holds nothing', async () => {
      expect(await demoEntryAction()).toBe('keep');
    });

    it('still asks when the engine is open and holds the library itself', async () => {
      mockEngineStateDemoEntryAction.ready = true;
      mockEngineStateDemoEntryAction.count = 412;

      expect(await demoEntryAction()).toBe('confirm-then-wipe');
    });

    it('does not ask when the engine is open and empty, whatever a stale mirror says', async () => {
      await rememberStoredActivityCount(240);
      mockEngineStateDemoEntryAction.ready = true;
      mockEngineStateDemoEntryAction.count = 0;

      expect(await demoEntryAction()).toBe('keep');
    });
  });

  /**
   * Scenario: the device holds no athlete id, only the library's own id, its
   * count and, for demo fixtures, the demo marker. intervals.icu was removed
   * from a real library, or the app was closed in demo mode, and the engine is
   * closed at the login screen.
   *
   * Expected behaviour: Try Demo over the real library asks before clearing
   * it, and over the demo library asks nothing. A real sign-in over the demo
   * library clears it without asking.
   */
  describe('the demo marker', () => {
    beforeEach(() => {
      mockStore.clear();
      mockEngineStateDemoEntryAction.ready = false;
      mockEngineStateDemoEntryAction.count = 0;
      mockEngineStateDemoEntryAction.setting = '';
      jest.restoreAllMocks();
    });

    it('asks before Try Demo clears a library whose intervals.icu source was removed', async () => {
      await rememberLibraryId('library-1');
      await rememberStoredActivityCount(80);

      expect(await demoEntryAction()).toBe('confirm-then-wipe');
    });

    it('lets Try Demo keep a demo library without asking', async () => {
      await rememberLibraryId('library-1');
      await rememberStoredActivityCount(80);
      await rememberDemoLibrary();

      expect(await demoEntryAction()).toBe('keep');
    });

    it('clears a demo library without asking when a real athlete signs in', async () => {
      await rememberLibraryId('library-1');
      await rememberStoredActivityCount(80);
      await rememberDemoLibrary();
      const alert = jest.spyOn(Alert, 'alert');

      expect(await resolveLoginLibrary('i5')).toBe('wipe');
      expect(alert).not.toHaveBeenCalled();
    });
  });
});

describe('a library an older release left, with the engine closed', () => {
  /**
   * Scenario: the app updates while signed out. The database file is on disk
   * and the mirrors the current build reads were never written: 0.3.x wrote
   * none, 0.4.x wrote the count and the athlete id under the older key.
   *
   * Expected behaviour: the login screen opens the library to learn what it
   * is, and when it cannot, treats the file as a full library. Try Demo asks
   * before wiping it, and a same-athlete sign-in keeps it without a dialog.
   */
  beforeAll(() => {
    useVariant('@/shared/native/engine', 1);
  });

  beforeEach(() => {
    mockStore.clear();
    mockEngineStateDemoEntryAction.ready = false;
    mockEngineStateDemoEntryAction.count = 0;
    mockEngineStateDemoEntryAction.setting = '';
    mockDisk.exists = true;
    mockDisk.opens = true;
    mockDisk.count = 0;
    mockDisk.demo = false;
    jest.restoreAllMocks();
  });

  it('asks before Try Demo wipes a file no mirror describes when it cannot be opened', async () => {
    mockDisk.opens = false;

    expect(await demoEntryAction()).toBe('confirm-then-wipe');
  });

  it('reads the count off the opened library and mirrors it', async () => {
    mockDisk.count = 150;

    expect(await demoEntryAction()).toBe('confirm-then-wipe');
    expect(await readStoredActivityCountMirror()).toBe(150);
  });

  it('does not ask over a file that opens empty', async () => {
    expect(await demoEntryAction()).toBe('keep');
  });

  it('does not ask on a device with no database file', async () => {
    mockDisk.exists = false;
    mockDisk.opens = false;

    expect(await demoEntryAction()).toBe('keep');
  });

  it('keeps the same athlete’s 0.4.x library with no dialog, by the older id key', async () => {
    mockStore.set('cached_athlete_id', 'i5');
    mockStore.set('stored_activity_count', '200');
    mockDisk.opens = false;
    const alert = jest.spyOn(Alert, 'alert');

    expect(await resolveLoginLibrary('i5')).toBe('keep');
    expect(alert).not.toHaveBeenCalled();
  });

  it('clears demo fixtures an older release left, without a dialog', async () => {
    mockStore.set('cached_athlete_id', 'demo');
    mockStore.set('stored_activity_count', '30');
    mockDisk.opens = false;
    const alert = jest.spyOn(Alert, 'alert');

    expect(await resolveLoginLibrary('i5')).toBe('wipe');
    expect(alert).not.toHaveBeenCalled();
  });

  it('drops the older id key once the mirrors are written from the opened library', async () => {
    mockStore.set('cached_athlete_id', 'i5');
    mockDisk.count = 200;

    await demoEntryAction();

    expect(mockStore.has('cached_athlete_id')).toBe(false);
  });

  /**
   * Scenario: the library's first open was the launch that wrote the count
   * mirror as 0, before the first sync stored anything. The library id mirror
   * is set, so the file is never opened, and the 0 stands while the library
   * holds 200 activities.
   *
   * Expected behaviour: a count of 0 beside a library id is not evidence the
   * library is empty. The file is opened and the count read from it.
   */
  it('opens a library its id names when the count mirror reads 0, rather than trusting the 0', async () => {
    await rememberLibraryId('library-1');
    await rememberStoredActivityCount(0);
    mockDisk.count = 200;

    expect(await demoEntryAction()).toBe('confirm-then-wipe');
    expect(await readStoredActivityCountMirror()).toBe(200);
  });

  it('does not ask over an id-named library that opens empty', async () => {
    await rememberLibraryId('library-1');
    await rememberStoredActivityCount(0);
    mockDisk.count = 0;

    expect(await demoEntryAction()).toBe('keep');
  });

  it('asks when an id-named library with a 0 mirror cannot be opened', async () => {
    await rememberLibraryId('library-1');
    await rememberStoredActivityCount(0);
    mockDisk.opens = false;

    expect(await demoEntryAction()).toBe('confirm-then-wipe');
  });
});
