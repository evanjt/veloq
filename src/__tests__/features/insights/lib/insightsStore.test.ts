import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  readInsightFingerprint,
  writeInsightFingerprint,
} from '@/features/insights/lib/insightFingerprint';
import {
  useInsightsStore,
  initialiseInsightsStore,
  computeInsightFingerprint,
  diffInsights,
} from '@/features/insights/store';
import type { Insight } from '@/types';

const mockEngineSettings = new Map<string, string>();

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides(
    require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    )
  )
);
jest.mock('@/shared/native/engine', () => ({
  isEngineReady: () => true,
  getEngine: () => ({
    getSetting: (key: string) => mockEngineSettings.get(key),
    setSetting: (key: string, value: string) => {
      mockEngineSettings.set(key, value);
    },
    setSettings: (pairs: { key: string; value: string }[]) => {
      for (const { key, value } of pairs) mockEngineSettings.set(key, value);
    },
    removeSetting: (key: string) => {
      mockEngineSettings.delete(key);
    },
  }),
}));

const STORAGE_KEY = 'veloq-insights-fingerprint';

const makeInsight = (id: string, title: string): Insight => ({
  id,
  category: 'section_pr',
  priority: 1,
  title,
  line: title,
  icon: 'trophy',
  iconTone: 'record',
  timestamp: Date.now(),
  isNew: false,
});

describe('InsightsStore', () => {
  beforeEach(async () => {
    useInsightsStore.setState({
      lastSeenFingerprint: '',
      hasNewInsights: false,
      isLoaded: false,
    });
    await AsyncStorage.clear();
    mockEngineSettings.clear();
    jest.clearAllMocks();
  });

  describe('initialise()', () => {
    vaultIt('sets isLoaded when no stored data', async () => {
      await initialiseInsightsStore();
      expect(useInsightsStore.getState().isLoaded).toBe(true);
      expect(useInsightsStore.getState().lastSeenFingerprint).toBe('');
    });

    vaultIt('restores fingerprint from storage', async () => {
      const fp = 'section_pr-s1|hrv_trend-position';
      await AsyncStorage.setItem(STORAGE_KEY, fp);
      await initialiseInsightsStore();
      expect(useInsightsStore.getState().lastSeenFingerprint).toBe(fp);
      expect(useInsightsStore.getState().isLoaded).toBe(true);
    });

    vaultIt('handles corrupt data gracefully', async () => {
      await AsyncStorage.setItem(STORAGE_KEY, '');
      await initialiseInsightsStore();
      expect(useInsightsStore.getState().isLoaded).toBe(true);
      expect(useInsightsStore.getState().lastSeenFingerprint).toBe('');
    });
  });

  describe('markSeen()', () => {
    vaultIt('stores fingerprint and clears hasNewInsights', () => {
      useInsightsStore.setState({ hasNewInsights: true });
      const insights = [makeInsight('a', 'Title A'), makeInsight('b', 'Title B')];
      useInsightsStore.getState().markSeen(insights);
      const state = useInsightsStore.getState();
      expect(state.lastSeenFingerprint).toBe(computeInsightFingerprint(insights));
      expect(state.hasNewInsights).toBe(false);
    });

    vaultIt('persists fingerprint to AsyncStorage', async () => {
      const insights = [makeInsight('a', 'Title A')];
      useInsightsStore.getState().markSeen(insights);
      await new Promise((r) => setTimeout(r, 10));
      const stored = await AsyncStorage.getItem(STORAGE_KEY);
      expect(stored).toBe(computeInsightFingerprint(insights));
    });
  });

  describe('setNewInsights()', () => {
    vaultIt('sets hasNewInsights true when told there are new insights', () => {
      useInsightsStore.getState().setNewInsights(true);
      expect(useInsightsStore.getState().hasNewInsights).toBe(true);
    });

    vaultIt('sets hasNewInsights false when told there are none', () => {
      useInsightsStore.setState({ hasNewInsights: true });
      useInsightsStore.getState().setNewInsights(false);
      expect(useInsightsStore.getState().hasNewInsights).toBe(false);
    });
  });

  describe('idempotency', () => {
    vaultIt('initialise is idempotent', async () => {
      const fp = 'test-insight-id';
      await AsyncStorage.setItem(STORAGE_KEY, fp);
      await initialiseInsightsStore();
      useInsightsStore.getState().setNewInsights(true);
      expect(useInsightsStore.getState().hasNewInsights).toBe(true);
      await initialiseInsightsStore();
      expect(useInsightsStore.getState().isLoaded).toBe(true);
      expect(useInsightsStore.getState().lastSeenFingerprint).toBe(fp);
    });
  });
});

describe('computeInsightFingerprint', () => {
  vaultIt('returns empty string for empty array', () => {
    expect(computeInsightFingerprint([])).toBe('');
  });

  vaultIt('produces deterministic fingerprint regardless of input order', () => {
    const a = makeInsight('a', 'Title A');
    const b = makeInsight('b', 'Title B');
    expect(computeInsightFingerprint([a, b])).toBe(computeInsightFingerprint([b, a]));
  });

  vaultIt('is stable when only title changes', () => {
    const v1 = [makeInsight('a', 'Old Title')];
    const v2 = [makeInsight('a', 'New Title')];
    expect(computeInsightFingerprint(v1)).toBe(computeInsightFingerprint(v2));
  });

  vaultIt('changes when insight added', () => {
    const v1 = [makeInsight('a', 'Title A')];
    const v2 = [makeInsight('a', 'Title A'), makeInsight('b', 'Title B')];
    expect(computeInsightFingerprint(v1)).not.toBe(computeInsightFingerprint(v2));
  });
});

describe('diffInsights', () => {
  vaultIt('returns all IDs when previous fingerprint is empty', () => {
    const insights = [makeInsight('a', 'A'), makeInsight('b', 'B')];
    const changed = diffInsights(insights, '');
    expect(changed.size).toBe(2);
    expect(changed.has('a')).toBe(true);
    expect(changed.has('b')).toBe(true);
  });

  vaultIt('returns empty set when fingerprints match', () => {
    const insights = [makeInsight('a', 'A'), makeInsight('b', 'B')];
    const fp = computeInsightFingerprint(insights);
    const changed = diffInsights(insights, fp);
    expect(changed.size).toBe(0);
  });

  vaultIt('detects new insight added', () => {
    const original = [makeInsight('a', 'A')];
    const fp = computeInsightFingerprint(original);
    const updated = [makeInsight('a', 'A'), makeInsight('b', 'B')];
    const changed = diffInsights(updated, fp);
    expect(changed.size).toBe(1);
    expect(changed.has('b')).toBe(true);
  });

  vaultIt('does not flag title-only change as new', () => {
    const original = [makeInsight('a', 'Old')];
    const fp = computeInsightFingerprint(original);
    const updated = [makeInsight('a', 'New')];
    const changed = diffInsights(updated, fp);
    expect(changed.size).toBe(0);
  });

  describe('seen fingerprint persistence', () => {
    vaultIt('initialises from the last persisted seen fingerprint', async () => {
      useInsightsStore.getState().markSeen([makeInsight('a', 'A')]);
      await Promise.resolve();

      await writeInsightFingerprint('a|b');
      useInsightsStore.setState({ lastSeenFingerprint: '', isLoaded: false });
      await initialiseInsightsStore();

      const seen = useInsightsStore.getState().lastSeenFingerprint;
      expect(seen).toBe('a|b');
      expect(diffInsights([makeInsight('a', 'A'), makeInsight('b', 'B')], seen).size).toBe(0);
    });

    it('writes through to SQLite, so a later read cannot pick up a stale copy', async () => {
      await AsyncStorage.setItem(STORAGE_KEY, 'section_pr-stale');

      await writeInsightFingerprint('a|b');

      expect(mockEngineSettings.get(STORAGE_KEY)).toBe('a|b');
    });

    it('serves a foreground markSeen to the next read', async () => {
      await AsyncStorage.setItem(STORAGE_KEY, 'section_pr-stale');

      useInsightsStore.getState().markSeen([makeInsight('a', 'A'), makeInsight('b', 'B')]);
      await Promise.resolve();

      expect(await readInsightFingerprint()).toBe('a|b');
    });
  });
});
