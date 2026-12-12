import {
  resolveStoredActivityCount,
  demoEntryAction,
} from '@/features/auth/lib/storedActivityCount';
import {
  rememberStoredActivityCount,
  readStoredActivityCountMirror,
  forgetStoredActivityCount,
} from '@/shared/storage';
import { accountChangeAction } from '@/features/auth/lib/accountChange';
import { DEMO_ATHLETE_ID } from '@/shared/app/AuthStore';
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
        getStats: () => ({ activityCount: 0, libraryCount: mockEngineStateDemoEntryAction.count }),
        getAthleteProfile: () => null,
        getSetting: () => mockEngineStateDemoEntryAction.athleteId,
      }),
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

const mockEngineStateDemoEntryAction = { ready: false, count: 0, athleteId: '' };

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

    vaultIt('turns Try Demo over a restored library into a confirmation', async () => {
      await rememberStoredActivityCount(240);

      const count = await resolveStoredActivityCount();
      expect(accountChangeAction(null, DEMO_ATHLETE_ID, count)).toBe('confirm-then-wipe');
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
      mockEngineStateDemoEntryAction.athleteId = '';
    });

    it('asks before seeding over a library restored while the engine was closed', async () => {
      await rememberStoredActivityCount(240);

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
});
