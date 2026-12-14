import {
  experimentalFromStored,
  initialiseDebugStore,
  useDebugStore,
} from '@/features/settings/stores/DebugStore';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  useWhatsNewStore,
  initialiseWhatsNewStore,
} from '@/features/settings/stores/WhatsNewStore';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides({
        EngineClient: {
          setMetricRecorder: jest.fn(),
          setDebugEnabled: (...args: unknown[]) => mockSetDebugEnabled(...args),
        },
      }),
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides({
        EngineClient: {
          setMetricRecorder: jest.fn(),
          setDebugEnabled: jest.fn(),
        },
      }),
  ])
);

jest.mock('@/shared/debug/renderTimer', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/debug/renderTimer',
    [
      () => jest.requireActual('@/shared/debug/renderTimer'),
      () => ({
        recordFFIMetric: jest.fn(),
      }),
    ],
    1
  )
);

jest.mock('@/shared/debug/debug', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/debug/debug',
    [
      () => jest.requireActual('@/shared/debug/debug'),
      () => ({
        debug: { create: () => noop },
      }),
    ],
    1
  )
);

const mockSetDebugEnabled = jest.fn();

const noop = () => {};

const DEBUG_MODE_KEY = 'veloq-debug-mode';

const WHATS_NEW_KEY = 'veloq-whats-new-seen';

afterAll(settleVariants);

describe('debugStoreInit', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/shared/debug/renderTimer', 0);
    useVariant('@/shared/debug/debug', 0);
  });

  /**
   * Scenario: the debug store is initialised at launch and again after every restore.
   * Expected behaviour: one store listener stays wired however often it is initialised,
   * so a toggle reaches the engine once.
   */

  describe('engine debug-level write from initialiseDebugStore', () => {
    beforeEach(() => {
      mockSetDebugEnabled.mockClear();
      useDebugStore.setState({ unlocked: false, enabled: false, isLoaded: false });
      return AsyncStorage.clear();
    });

    it('forwards a toggle once after repeated initialisation', async () => {
      await initialiseDebugStore();
      await initialiseDebugStore();
      await initialiseDebugStore();
      mockSetDebugEnabled.mockClear();

      await useDebugStore.getState().setEnabled(true);

      expect(mockSetDebugEnabled).toHaveBeenCalledTimes(1);
      expect(mockSetDebugEnabled).toHaveBeenCalledWith(true);
    });

    it('restores an enabled switch at launch and lowers the level when turned off', async () => {
      await AsyncStorage.setItem('veloq-debug-mode', JSON.stringify({ enabled: true }));

      await initialiseDebugStore();
      expect(mockSetDebugEnabled).toHaveBeenCalledWith(true);

      mockSetDebugEnabled.mockClear();
      await useDebugStore.getState().setEnabled(false);
      expect(mockSetDebugEnabled).toHaveBeenCalledTimes(1);
      expect(mockSetDebugEnabled).toHaveBeenCalledWith(false);
    });
  });
});

vaultDescribe('remainingStores', () => {
  beforeAll(() => {
    useVariant('veloqrs', 1);
    useVariant('@/shared/debug/renderTimer', 1);
    useVariant('@/shared/debug/debug', 1);
  });

  /**
   * Remaining Zustand Store Tests
   *
   * Tests for two stores not covered by existing provider tests:
   * - DebugStore (unlock/enable debug mode, AsyncStorage persistence, sync helper)
   * - WhatsNewStore (version tracking, tour state machine)
   */

  // Mock veloqrs and renderTimer so syncDebugToFFI doesn't crash

  // DebugStore imports debug, whose chain pulls in engine -> expo-file-system.
  // Mock the debug module so the chain stays out of node tests.

  // Storage keys (must match store implementations)

  // ================================================================
  // Declared defaults
  // ================================================================

  /**
   * Expected behaviour: every store declares un-loaded, inert defaults so callers gate
   * on isLoaded instead of rendering persisted-looking state before initialise() runs.
   * Each test dirties the shared singleton first, then reads a store built from a fresh
   * module registry, so what is asserted is the declaration and not leftover state.
   */

  describe('experimentalFromStored', () => {
    it.each(['{not json', '{"features":', '5', 'null', '"text"'])(
      'reads a corrupt row %s as no choices and rewrites it',
      (row) => {
        expect(experimentalFromStored(row)).toEqual({ features: {}, rewrite: true });
      }
    );
  });

  describe('declared defaults', () => {
    function freshState(path: string, hookName: string): Record<string, unknown> {
      let state: Record<string, unknown> = {};
      jest.isolateModules(() => {
        const mod = require(path) as Record<string, { getState: () => Record<string, unknown> }>;
        state = mod[hookName].getState();
      });
      return state;
    }

    it('DebugStore starts locked, disabled, and un-loaded', () => {
      useDebugStore.setState({ unlocked: true, enabled: true, isLoaded: true });
      const state = freshState('@/features/settings/stores/DebugStore', 'useDebugStore');
      expect(state.unlocked).toBe(false);
      expect(state.enabled).toBe(false);
      expect(state.isLoaded).toBe(false);
    });

    it('WhatsNewStore starts with no seen version, no tour, and un-loaded', () => {
      useWhatsNewStore.setState({
        lastSeenVersion: '9.9.9',
        isLoaded: true,
        tourState: {
          mode: 'tutorial',
          only: null,
          held: [],
          shownIndex: 3,
          resumeIndex: 4,
          exploring: true,
          tip: null,
        },
      });
      const state = freshState('@/features/settings/stores/WhatsNewStore', 'useWhatsNewStore');
      expect(state.lastSeenVersion).toBeNull();
      expect(state.tourState).toBeNull();
      expect(state.isLoaded).toBe(false);
    });
  });

  // ================================================================
  // DebugStore
  // ================================================================

  describe('DebugStore', () => {
    beforeEach(async () => {
      useDebugStore.setState({
        unlocked: false,
        enabled: false,
        isLoaded: false,
      });
      await AsyncStorage.clear();
      jest.clearAllMocks();
    });

    describe('initialise()', () => {
      it('sets isLoaded when no stored data', async () => {
        await useDebugStore.getState().initialise();
        const state = useDebugStore.getState();
        expect(state.isLoaded).toBe(true);
        expect(state.unlocked).toBe(false);
        expect(state.enabled).toBe(false);
      });

      it('restores enabled=true from storage and sets unlocked', async () => {
        await AsyncStorage.setItem(DEBUG_MODE_KEY, JSON.stringify({ enabled: true }));
        await useDebugStore.getState().initialise();
        const state = useDebugStore.getState();
        expect(state.isLoaded).toBe(true);
        expect(state.enabled).toBe(true);
        expect(state.unlocked).toBe(true);
      });

      it('restores enabled=false from storage', async () => {
        await AsyncStorage.setItem(DEBUG_MODE_KEY, JSON.stringify({ enabled: false }));
        await useDebugStore.getState().initialise();
        const state = useDebugStore.getState();
        expect(state.isLoaded).toBe(true);
        expect(state.enabled).toBe(false);
        expect(state.unlocked).toBe(false);
      });

      it('handles corrupt JSON gracefully', async () => {
        await AsyncStorage.setItem(DEBUG_MODE_KEY, 'not valid json');
        await useDebugStore.getState().initialise();
        expect(useDebugStore.getState().isLoaded).toBe(true);
        expect(useDebugStore.getState().enabled).toBe(false);
      });

      it('sets isLoaded even when AsyncStorage throws', async () => {
        (AsyncStorage.getItem as jest.Mock).mockRejectedValueOnce(new Error('fail'));
        await useDebugStore.getState().initialise();
        expect(useDebugStore.getState().isLoaded).toBe(true);
      });
    });

    describe('unlock()', () => {
      it('sets unlocked to true', async () => {
        await useDebugStore.getState().unlock();
        expect(useDebugStore.getState().unlocked).toBe(true);
      });

      it('does not affect enabled state', async () => {
        await useDebugStore.getState().unlock();
        expect(useDebugStore.getState().enabled).toBe(false);
      });
    });

    describe('setEnabled()', () => {
      it('enables debug mode and persists', async () => {
        await useDebugStore.getState().setEnabled(true);
        expect(useDebugStore.getState().enabled).toBe(true);
        expect(useDebugStore.getState().unlocked).toBe(true);
        const stored = JSON.parse((await AsyncStorage.getItem(DEBUG_MODE_KEY))!);
        expect(stored.enabled).toBe(true);
      });

      it('disables debug mode and persists', async () => {
        await useDebugStore.getState().setEnabled(true);
        await useDebugStore.getState().setEnabled(false);
        expect(useDebugStore.getState().enabled).toBe(false);
        expect(useDebugStore.getState().unlocked).toBe(false);
        const stored = JSON.parse((await AsyncStorage.getItem(DEBUG_MODE_KEY))!);
        expect(stored.enabled).toBe(false);
      });
    });
  });

  // ================================================================
  // WhatsNewStore
  // ================================================================

  describe('WhatsNewStore', () => {
    beforeEach(async () => {
      useWhatsNewStore.setState({
        lastSeenVersion: null,
        isLoaded: false,
        tourState: null,
      });
      await AsyncStorage.clear();
      jest.clearAllMocks();
    });

    describe('initialise()', () => {
      it('sets isLoaded when no stored data', async () => {
        await initialiseWhatsNewStore();
        const state = useWhatsNewStore.getState();
        expect(state.isLoaded).toBe(true);
        expect(state.lastSeenVersion).toBeNull();
      });

      it('restores version from storage', async () => {
        await AsyncStorage.setItem(WHATS_NEW_KEY, '0.3.0');
        await initialiseWhatsNewStore();
        expect(useWhatsNewStore.getState().lastSeenVersion).toBe('0.3.0');
        expect(useWhatsNewStore.getState().isLoaded).toBe(true);
      });

      it('sets isLoaded even when AsyncStorage throws', async () => {
        (AsyncStorage.getItem as jest.Mock).mockRejectedValueOnce(new Error('fail'));
        await initialiseWhatsNewStore();
        expect(useWhatsNewStore.getState().isLoaded).toBe(true);
      });
    });

    describe('markSeen()', () => {
      it('updates lastSeenVersion and persists', async () => {
        await useWhatsNewStore.getState().markSeen('0.3.0');
        expect(useWhatsNewStore.getState().lastSeenVersion).toBe('0.3.0');
        expect(await AsyncStorage.getItem(WHATS_NEW_KEY)).toBe('0.3.0');
      });

      it('overwrites previous version', async () => {
        await useWhatsNewStore.getState().markSeen('0.2.0');
        await useWhatsNewStore.getState().markSeen('0.3.0');
        expect(useWhatsNewStore.getState().lastSeenVersion).toBe('0.3.0');
        expect(await AsyncStorage.getItem(WHATS_NEW_KEY)).toBe('0.3.0');
      });
    });

    describe('Tour State Machine', () => {
      describe('startTour()', () => {
        it('starts whatsNew tour with initial state', () => {
          useWhatsNewStore.getState().startTour('whatsNew');
          const tour = useWhatsNewStore.getState().tourState;
          expect(tour).not.toBeNull();
          expect(tour!.mode).toBe('whatsNew');
          expect(tour!.resumeIndex).toBe(0);
          expect(tour!.exploring).toBe(false);
          expect(tour!.tip).toBeNull();
        });

        it('starts tutorial tour', () => {
          useWhatsNewStore.getState().startTour('tutorial');
          expect(useWhatsNewStore.getState().tourState!.mode).toBe('tutorial');
        });
      });

      describe('showMe()', () => {
        it('sets exploring state with next index and tip', () => {
          useWhatsNewStore.getState().startTour('whatsNew');
          useWhatsNewStore.getState().showMe(1, 2, 'Try this feature');
          const tour = useWhatsNewStore.getState().tourState;
          expect(tour!.resumeIndex).toBe(2);
          expect(tour!.exploring).toBe(true);
          expect(tour!.tip).toBe('Try this feature');
        });

        it('defaults tip to null when not provided', () => {
          useWhatsNewStore.getState().startTour('whatsNew');
          useWhatsNewStore.getState().showMe(0, 1);
          expect(useWhatsNewStore.getState().tourState!.tip).toBeNull();
        });

        it('is a no-op when no tour is active', () => {
          useWhatsNewStore.getState().showMe(4, 5, 'ignored');
          expect(useWhatsNewStore.getState().tourState).toBeNull();
        });
      });

      describe('resumeTour()', () => {
        it('clears exploring flag while keeping index', () => {
          useWhatsNewStore.getState().startTour('whatsNew');
          useWhatsNewStore.getState().showMe(2, 3, 'Exploring');
          useWhatsNewStore.getState().resumeTour();
          const tour = useWhatsNewStore.getState().tourState;
          expect(tour!.exploring).toBe(false);
          expect(tour!.resumeIndex).toBe(3);
        });

        it('is a no-op when no tour is active', () => {
          useWhatsNewStore.getState().resumeTour();
          expect(useWhatsNewStore.getState().tourState).toBeNull();
        });
      });

      describe('endTour()', () => {
        it('clears tour state', () => {
          useWhatsNewStore.getState().startTour('whatsNew');
          useWhatsNewStore.getState().showMe(1, 2);
          useWhatsNewStore.getState().endTour();
          expect(useWhatsNewStore.getState().tourState).toBeNull();
        });

        it('is safe to call when no tour active', () => {
          useWhatsNewStore.getState().endTour();
          expect(useWhatsNewStore.getState().tourState).toBeNull();
        });
      });
    });
  });
});

describe('experimentalFromStored', () => {
  it.each(['{not json', '{"features":', 'null', '7'])(
    'reads a stored row of %s as no choices, rewritten clean',
    (stored) => {
      expect(experimentalFromStored(stored)).toEqual({ features: {}, rewrite: true });
    }
  );

  it('drops a choice for a feature that has left the experimental page, and rewrites the row', () => {
    expect(experimentalFromStored('{"features":{"remoteLink":true}}')).toEqual({
      features: {},
      rewrite: true,
    });
  });
});
