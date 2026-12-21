// engine pulls in react-native through its import chain, so the mock must be
// declared before any import that triggers it.
import { formZoneBands, type FormZone } from '@/features/fitness/lib/fitness';

jest.mock('@/shared/native/engine', () => ({
  isEngineReady: () => true,
  getEngine: () => null,
}));

describe('formZoneBands', () => {
  const allZones: FormZone[] = ['highRisk', 'optimal', 'greyZone', 'fresh', 'transition'];

  it('are contiguous with no gap between zones', () => {
    const bands = formZoneBands([-30, -10, 5, 25]);
    const sorted = allZones.map((z) => ({ zone: z, ...bands[z]! })).sort((a, b) => a.min - b.min);

    for (let i = 0; i < sorted.length - 1; i++) {
      expect(sorted[i].max).toBe(sorted[i + 1].min);
      expect(sorted[i].min).toBeLessThan(sorted[i].max);
    }
  });
});
