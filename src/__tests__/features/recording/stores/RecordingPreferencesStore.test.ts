import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  useRecordingPreferences,
  initialiseRecordingPreferences,
} from '@/features/recording/stores/RecordingPreferencesStore';
import type { DataFieldType } from '@/types';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('@/shared/storage', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/storage',
    [
      () => jest.requireActual('@/shared/storage'),
      () => ({
        getSetting: jest.fn(async (key: string) => mockStored.get(key) ?? null),
        setSetting: jest.fn(async (key: string, value: string) => {
          mockStored.set(key, value);
        }),
      }),
    ],
    1
  )
);

const STORAGE_KEY = 'veloq-recording-preferences';

const DEFAULT_AUTO_PAUSE_THRESHOLDS: Record<string, number> = {
  cycling: 2,
  running: 1,
  walking: 0.5,
};

const DEFAULT_DATA_FIELDS: Record<string, DataFieldType[]> = {
  gps: ['speed', 'distance', 'heartrate', 'power'],
  indoor: ['heartrate', 'power', 'cadence', 'timer'],
  manual: ['timer', 'distance'],
};

function resetStore() {
  useRecordingPreferences.setState({
    recentActivityTypes: [],
    autoPauseEnabled: true,
    autoPauseThresholds: { ...DEFAULT_AUTO_PAUSE_THRESHOLDS },
    dataFields: { ...DEFAULT_DATA_FIELDS },
    isLoaded: false,
  });
}

const mockStored = new Map<string, string>();

const asked = () => useRecordingPreferences.getState().notificationsAsked;

async function restart() {
  useRecordingPreferences.setState({
    notificationsAsked: false,
    mapCollapsed: {},
    isLoaded: false,
  });
  await useRecordingPreferences.getState().initialise();
}

afterAll(settleVariants);

describe('RecordingPreferencesStore', () => {
  beforeAll(() => {
    useVariant('@/shared/storage', 0);
  });

  /**
   * RecordingPreferencesStore edge case tests
   *
   * Target: finding bugs related to corrupt AsyncStorage data, invalid
   * values, and missing validation in the store.
   */

  describe('a choice the library did not take', () => {
    beforeAll(() => useVariant('@/shared/storage', 1));
    afterAll(() => useVariant('@/shared/storage', 0));

    beforeEach(() => {
      mockStored.clear();
      useRecordingPreferences.setState({ autoUploadEnabled: true, autoUploadAsked: false });
    });

    it('leaves auto-upload on its stored value and says the write failed', async () => {
      jest.mocked(require('@/shared/storage').setSetting).mockResolvedValueOnce(false);

      const saved = await useRecordingPreferences.getState().setAutoUpload(false);

      expect(saved).toBe(false);
      expect(useRecordingPreferences.getState().autoUploadEnabled).toBe(true);
      expect(useRecordingPreferences.getState().autoUploadAsked).toBe(false);
      expect(mockStored.has(STORAGE_KEY)).toBe(false);
    });

    it('puts every kind of choice back when the library refuses it', async () => {
      const { setSetting } = require('@/shared/storage');
      const before = useRecordingPreferences.getState();
      jest.mocked(setSetting).mockResolvedValue(false);

      before.setKeepAwake(!before.keepAwakeEnabled);
      before.setMapCollapsed('gps', true);
      before.setGpsAccuracyMode('balanced');
      await new Promise((resolve) => setImmediate(resolve));

      const after = useRecordingPreferences.getState();
      expect(after.keepAwakeEnabled).toBe(before.keepAwakeEnabled);
      expect(after.mapCollapsed).toEqual(before.mapCollapsed);
      expect(after.gpsAccuracyMode).toBe(before.gpsAccuracyMode);
      jest.mocked(setSetting).mockImplementation(async (key: string, value: string) => {
        mockStored.set(key, value);
      });
    });

    it('remembers a raised dialog for this run when the library refuses the flag', async () => {
      const { setSetting } = require('@/shared/storage');
      useRecordingPreferences.setState({
        notificationsAsked: false,
        alwaysLocationAsked: false,
      });
      jest
        .mocked(setSetting)
        .mockResolvedValueOnce(false)
        .mockResolvedValueOnce(false);

      useRecordingPreferences.getState().markNotificationsAsked();
      useRecordingPreferences.getState().markAlwaysLocationAsked();
      await new Promise((resolve) => setImmediate(resolve));

      expect(useRecordingPreferences.getState().notificationsAsked).toBe(true);
      expect(useRecordingPreferences.getState().alwaysLocationAsked).toBe(true);
    });

    it('keeps the choice the library took', async () => {
      await expect(useRecordingPreferences.getState().setAutoUpload(false)).resolves.toBe(true);
      expect(useRecordingPreferences.getState().autoUploadEnabled).toBe(false);
    });
  });

  describe('RecordingPreferencesStore', () => {
    beforeEach(async () => {
      resetStore();
      await AsyncStorage.clear();
      jest.clearAllMocks();
    });

    // ============================================================
    // Initialisation defaults
    // ============================================================

    describe('defaults', () => {
      vaultIt('initialises with valid default auto-pause thresholds', () => {
        const state = useRecordingPreferences.getState();
        expect(state.autoPauseEnabled).toBe(true);
        expect(state.autoPauseThresholds).toEqual(DEFAULT_AUTO_PAUSE_THRESHOLDS);
        expect(state.dataFields).toEqual(DEFAULT_DATA_FIELDS);
        expect(state.recentActivityTypes).toEqual([]);
      });

      vaultIt('isLoaded starts as false before initialisation', () => {
        expect(useRecordingPreferences.getState().isLoaded).toBe(false);
      });

      vaultIt('isLoaded becomes true after initialisation with no stored data', async () => {
        await initialiseRecordingPreferences();
        expect(useRecordingPreferences.getState().isLoaded).toBe(true);
      });
    });

    // ============================================================
    // Corrupt AsyncStorage recovery
    // ============================================================

    describe('corrupt AsyncStorage recovery', () => {
      /**
       * BUG FOUND: Broken JSON triggers the catch block, which sets isLoaded=true
       * but does NOT reset state to defaults - the store keeps whatever state it
       * had before. This is correct behaviour (defaults are already set), but
       * let's verify.
       */
      it('recovers from invalid JSON without crashing', async () => {
        await AsyncStorage.setItem(STORAGE_KEY, '{broken json!!!');
        await initialiseRecordingPreferences();
        expect(useRecordingPreferences.getState().isLoaded).toBe(true);
        // Should retain defaults, not garbage
        expect(useRecordingPreferences.getState().autoPauseEnabled).toBe(true);
        expect(useRecordingPreferences.getState().autoPauseThresholds).toEqual(
          DEFAULT_AUTO_PAUSE_THRESHOLDS
        );
      });

      // The `??` only guards null/undefined, so wrong-typed truthy values must be
      // type-checked: string thresholds/enabled and array dataFields must not slip through.
      it('coerces wrong-typed stored values back to their expected types', async () => {
        const cases: { payload: object; assert: () => void }[] = [
          {
            payload: { autoPauseThresholds: 'not-an-object' },
            assert: () => {
              const state = useRecordingPreferences.getState();
              expect(typeof state.autoPauseThresholds).toBe('object');
              expect(state.autoPauseThresholds).not.toBe('not-an-object');
            },
          },
          {
            payload: { autoPauseEnabled: 'false' },
            assert: () => {
              expect(typeof useRecordingPreferences.getState().autoPauseEnabled).toBe('boolean');
            },
          },
          {
            payload: { dataFields: ['gps', 'indoor'] },
            assert: () => {
              const state = useRecordingPreferences.getState();
              expect(typeof state.dataFields).toBe('object');
              expect(Array.isArray(state.dataFields)).toBe(false);
            },
          },
        ];

        for (const { payload, assert } of cases) {
          resetStore();
          await AsyncStorage.clear();
          await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
          await initialiseRecordingPreferences();
          assert();
        }
      });

      it('recovers when AsyncStorage.getItem throws', async () => {
        (AsyncStorage.getItem as jest.Mock).mockRejectedValueOnce(new Error('Storage error'));
        await initialiseRecordingPreferences();
        expect(useRecordingPreferences.getState().isLoaded).toBe(true);
        expect(useRecordingPreferences.getState().autoPauseEnabled).toBe(true);
      });
    });

    // ============================================================
    // setAutoPauseThreshold validation
    // ============================================================

    describe('setAutoPauseThreshold edge cases', () => {
      // Negative, NaN, and Infinity speeds make no physical sense and must not persist.
      it('rejects invalid threshold values, keeping a finite non-negative number', () => {
        for (const invalid of [-5, NaN, Infinity]) {
          resetStore();
          useRecordingPreferences.getState().setAutoPauseThreshold('cycling', invalid);
          const threshold = useRecordingPreferences.getState().autoPauseThresholds['cycling'];
          expect(Number.isFinite(threshold)).toBe(true);
          expect(threshold).toBeGreaterThanOrEqual(0);
        }
      });

      vaultIt('valid threshold is stored correctly', () => {
        useRecordingPreferences.getState().setAutoPauseThreshold('cycling', 3.5);
        expect(useRecordingPreferences.getState().autoPauseThresholds['cycling']).toBe(3.5);
      });
    });

    // ============================================================
    // addRecentType
    // ============================================================

    describe('addRecentType', () => {
      vaultIt('adds type to front of list', () => {
        useRecordingPreferences.getState().addRecentType('Ride');
        expect(useRecordingPreferences.getState().recentActivityTypes[0]).toBe('Ride');
      });

      it('removes duplicates when adding same type again', () => {
        useRecordingPreferences.getState().addRecentType('Ride');
        useRecordingPreferences.getState().addRecentType('Run');
        useRecordingPreferences.getState().addRecentType('Ride');
        const types = useRecordingPreferences.getState().recentActivityTypes;
        expect(types[0]).toBe('Ride');
        expect(types.filter((t) => t === 'Ride')).toHaveLength(1);
      });

      it('limits to 4 recent types', () => {
        useRecordingPreferences.getState().addRecentType('Ride');
        useRecordingPreferences.getState().addRecentType('Run');
        useRecordingPreferences.getState().addRecentType('Swim');
        useRecordingPreferences.getState().addRecentType('Hike');
        useRecordingPreferences.getState().addRecentType('Walk');
        const types = useRecordingPreferences.getState().recentActivityTypes;
        expect(types).toHaveLength(4);
        expect(types[0]).toBe('Walk');
        // 'Ride' should be evicted as the oldest
        expect(types).not.toContain('Ride');
      });
    });

    // ============================================================
    // setDataFields
    // ============================================================

    describe('setDataFields', () => {
      it('sets fields for a mode without affecting other modes', () => {
        useRecordingPreferences.getState().setDataFields('gps', ['speed', 'heartrate']);
        const fields = useRecordingPreferences.getState().dataFields;
        expect(fields.gps).toEqual(['speed', 'heartrate']);
        expect(fields.indoor).toEqual(DEFAULT_DATA_FIELDS.indoor);
      });

      vaultIt('allows setting empty fields array', () => {
        useRecordingPreferences.getState().setDataFields('gps', []);
        expect(useRecordingPreferences.getState().dataFields.gps).toEqual([]);
      });
    });

    describe('setSlotField', () => {
      it('puts the field in the slot and leaves the others', () => {
        useRecordingPreferences.getState().setSlotField('gps', 1, 'cadence');
        expect(useRecordingPreferences.getState().dataFields.gps).toEqual([
          'speed',
          'cadence',
          'heartrate',
          'power',
        ]);
      });

      it('swaps with the slot that already shows the field', () => {
        useRecordingPreferences.getState().setSlotField('gps', 3, 'speed');
        expect(useRecordingPreferences.getState().dataFields.gps).toEqual([
          'power',
          'distance',
          'heartrate',
          'speed',
        ]);
      });

      vaultIt('changes nothing when the slot already shows the field', () => {
        const before = useRecordingPreferences.getState().dataFields;
        useRecordingPreferences.getState().setSlotField('gps', 0, 'speed');
        expect(useRecordingPreferences.getState().dataFields).toBe(before);
      });

      it('starts from the default layout of a mode the stored layout never named', () => {
        useRecordingPreferences.setState({ dataFields: { gps: ['speed'] } });
        useRecordingPreferences.getState().setSlotField('indoor', 0, 'calories');
        expect(useRecordingPreferences.getState().dataFields.indoor).toEqual([
          'calories',
          'power',
          'cadence',
          'movingTime',
        ]);
      });

      it('ignores a slot outside the layout', () => {
        const before = useRecordingPreferences.getState().dataFields;
        useRecordingPreferences.getState().setSlotField('gps', 4, 'calories');
        useRecordingPreferences.getState().setSlotField('gps', -1, 'calories');
        expect(useRecordingPreferences.getState().dataFields).toBe(before);
      });

      it('persists the new layout', async () => {
        useRecordingPreferences.getState().setSlotField('gps', 2, 'elevation');
        await new Promise((resolve) => setTimeout(resolve, 10));
        const parsed = JSON.parse((await AsyncStorage.getItem(STORAGE_KEY))!);
        expect(parsed.dataFields.gps).toEqual(['speed', 'distance', 'elevation', 'power']);
      });
    });

    // ============================================================
    // Persistence
    // ============================================================

    describe('persistence', () => {
      it('persists changes to AsyncStorage', async () => {
        useRecordingPreferences.getState().setAutoPause(false);
        // Give the async write time to complete
        await new Promise((resolve) => setTimeout(resolve, 10));
        const stored = await AsyncStorage.getItem(STORAGE_KEY);
        expect(stored).toBeTruthy();
        const parsed = JSON.parse(stored!);
        expect(parsed.autoPauseEnabled).toBe(false);
      });

      it('persist failure does not crash the store', async () => {
        (AsyncStorage.setItem as jest.Mock).mockRejectedValueOnce(new Error('Write failed'));
        // Should not throw
        expect(() => {
          useRecordingPreferences.getState().setAutoPause(false);
        }).not.toThrow();
        // State should still be updated (optimistic update)
        expect(useRecordingPreferences.getState().autoPauseEnabled).toBe(false);
      });
    });
  });

  describe('RecordingPreferencesStore recorded sports', () => {
    beforeEach(async () => {
      useRecordingPreferences.setState({ recentActivityTypes: [], isLoaded: false });
      await AsyncStorage.clear();
    });

    it('keeps every distinct sport recorded while the recents hold four', () => {
      const { addRecentType } = useRecordingPreferences.getState();
      for (const type of ['Ride', 'Run', 'Walk', 'Hike', 'Swim', 'Run']) {
        addRecentType(type as never);
      }
      const state = useRecordingPreferences.getState();
      expect(state.recentActivityTypes).toEqual(['Run', 'Swim', 'Hike', 'Walk']);
      expect(state.recordedActivityTypes).toEqual(['Run', 'Swim', 'Hike', 'Walk', 'Ride']);
    });

    it('seeds the recorded list from the recents when an install has none', async () => {
      await AsyncStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ recentActivityTypes: ['Run', 'Ride'] })
      );
      await initialiseRecordingPreferences();
      const state = useRecordingPreferences.getState();
      expect(state.recordedActivityTypes).toEqual(['Run', 'Ride']);
    });

    it('restores every recorded sport after a reload, including after an unrelated change', async () => {
      const { addRecentType, setAutoPause } = useRecordingPreferences.getState();
      for (const type of ['Ride', 'Run', 'Walk', 'Hike', 'Swim']) {
        addRecentType(type as never);
      }
      setAutoPause(false);
      await new Promise((resolve) => setImmediate(resolve));
      useRecordingPreferences.setState({
        recentActivityTypes: [],
        recordedActivityTypes: [],
        isLoaded: false,
      });
      await initialiseRecordingPreferences();
      const state = useRecordingPreferences.getState();
      expect(state.recentActivityTypes).toEqual(['Swim', 'Hike', 'Walk', 'Run']);
      expect(state.recordedActivityTypes).toEqual(['Swim', 'Hike', 'Walk', 'Run', 'Ride']);
    });
  });
});

vaultDescribe('recordingPreferencesNotificationsAsked', () => {
  beforeAll(() => {
    useVariant('@/shared/storage', 1);
  });

  /**
   * Scenario: Android shows the notification dialog twice at most, so a record
   * screen that asks on every visit spends both on the first two rides.
   *
   * Expected behaviour: the ask is remembered across a restart, and a stored
   * file that predates it reads as not asked.
   */

  beforeEach(() => {
    mockStored.clear();
    useRecordingPreferences.setState({ notificationsAsked: false, isLoaded: true });
  });

  it('remembers the notification ask across a restart', async () => {
    useRecordingPreferences.getState().markNotificationsAsked();
    expect(asked()).toBe(true);

    await restart();
    expect(asked()).toBe(true);
  });

  it('reads a stored file from before the flag as not asked', async () => {
    mockStored.set(
      'veloq-recording-preferences',
      JSON.stringify({ recentActivityTypes: ['Ride'] })
    );

    await restart();
    expect(asked()).toBe(false);
  });

  it('keeps the flag when another preference is written after it', async () => {
    useRecordingPreferences.getState().markNotificationsAsked();
    useRecordingPreferences.getState().setKeepAwake(false);

    await restart();
    expect(asked()).toBe(true);
  });

  it('keeps the upload answer and its choice across a restart', async () => {
    useRecordingPreferences.getState().setAutoUpload(false);

    await restart();
    expect(useRecordingPreferences.getState()).toMatchObject({
      autoUploadAsked: true,
      autoUploadEnabled: false,
    });
  });

  it('reads a stored file from before the upload question as not yet answered', async () => {
    mockStored.set('veloq-recording-preferences', JSON.stringify({ autoUploadEnabled: false }));

    await restart();
    expect(useRecordingPreferences.getState()).toMatchObject({
      autoUploadAsked: false,
      autoUploadEnabled: false,
    });
  });
});

describe('recordingPreferencesMapCollapsed', () => {
  beforeAll(() => {
    useVariant('@/shared/storage', 1);
  });

  beforeEach(() => {
    mockStored.clear();
    useRecordingPreferences.setState({ mapCollapsed: {}, isLoaded: true });
  });

  /**
   * Scenario: a 0.4.0 file holds no map collapse choice.
   * Expected behaviour: every mode reads expanded, every other field survives, and a
   * choice made later is kept per mode across a restart.
   */
  it('reads a 0.4.0 file with no collapse key as expanded and keeps its other fields', async () => {
    mockStored.set(
      'veloq-recording-preferences',
      JSON.stringify({
        recentActivityTypes: ['Ride'],
        autoPauseEnabled: false,
        keepAwakeEnabled: false,
        dataFields: { gps: ['speed', 'distance'] },
      })
    );

    await restart();
    const state = useRecordingPreferences.getState();
    expect(state.mapCollapsed).toEqual({});
    expect(state.recentActivityTypes).toEqual(['Ride']);
    expect(state.autoPauseEnabled).toBe(false);
    expect(state.keepAwakeEnabled).toBe(false);
    expect(state.dataFields['gps']).toEqual(['speed', 'distance']);
  });

  it('keeps the collapse choice per mode across a restart', async () => {
    useRecordingPreferences.getState().setMapCollapsed('gps', true);
    useRecordingPreferences.getState().setKeepAwake(false);

    await restart();
    expect(useRecordingPreferences.getState().mapCollapsed).toEqual({ gps: true });
  });

  it('drops a malformed collapse value instead of keeping it', async () => {
    mockStored.set(
      'veloq-recording-preferences',
      JSON.stringify({ mapCollapsed: { gps: 'yes', indoor: true } })
    );

    await restart();
    expect(useRecordingPreferences.getState().mapCollapsed).toEqual({ indoor: true });
  });
});
