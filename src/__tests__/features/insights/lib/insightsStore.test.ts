import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  readInsightFingerprint,
  writeInsightFingerprint,
} from '@/features/insights/lib/insightFingerprint';
import { useInsightsStore } from '@/features/insights/store';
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

describe('diffInsights', () => {
  describe('seen fingerprint persistence', () => {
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
