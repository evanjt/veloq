import { getEffectiveWindow, smoothDataPoints } from '@/shared/math/smoothing';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('expo-router', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'expo-router',
    [
      () => jest.requireActual('expo-router'),
      () => ({
        ...jest.requireActual('expo-router'),
        router: {
          push: (...a: unknown[]) => mockPush(...a),
          canGoBack: () => true,
          back: () => mockBack(),
        },
        useLocalSearchParams: () => mockParams,
      }),
    ],
    1
  )
);

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/app',
    [() => jest.requireActual('@/shared/app'), () => ({ useTheme: () => ({ isDark: false }) })],
    1
  )
);

const mockPush = jest.fn();

const mockBack = jest.fn();

let mockParams: { request?: string } = {};

afterAll(settleVariants);

describe('smoothing', () => {
  beforeAll(() => {
    useVariant('expo-router', 0);
    useVariant('@/shared/app', 0);
  });

  describe('getEffectiveWindow', () => {
    it('"none" returns 0 for any time range', () => {
      expect(getEffectiveWindow('none', '7d')).toBe(0);
      expect(getEffectiveWindow('none', '1y')).toBe(0);
    });

    it('"auto" + "7d" returns 0 (no smoothing)', () => {
      expect(getEffectiveWindow('auto', '7d')).toBe(0);
    });

    it('"auto" + "1y" returns 21', () => {
      expect(getEffectiveWindow('auto', '1y')).toBe(21);
    });

    it('numeric 14 passes through for any time range', () => {
      expect(getEffectiveWindow(14, '7d')).toBe(14);
    });
  });

  describe('smoothDataPoints', () => {
    it('smooths 5 known points with window=3', () => {
      // Window=3 means halfWindow=1, so each point averages with ±1 neighbors
      const data = [
        { x: 0, value: 10, rawValue: 10 },
        { x: 1, value: 20, rawValue: 20 },
        { x: 2, value: 30, rawValue: 30 },
        { x: 3, value: 40, rawValue: 40 },
        { x: 4, value: 50, rawValue: 50 },
      ];
      const result = smoothDataPoints(data, 3);

      // x=0: avg of rawValues at x=-1(missing), x=0(10), x=1(20) → (10+20)/2 = 15
      expect(result[0].value).toBe(15);
      // x=1: avg of x=0(10), x=1(20), x=2(30) → 20
      expect(result[1].value).toBe(20);
      // x=2: avg of x=1(20), x=2(30), x=3(40) → 30
      expect(result[2].value).toBe(30);
      // x=3: avg of x=2(30), x=3(40), x=4(50) → 40
      expect(result[3].value).toBe(40);
      // x=4: avg of x=3(40), x=4(50), x=5(missing) → (40+50)/2 = 45
      expect(result[4].value).toBe(45);
    });
  });

  describe('smoothDataPoints window span', () => {
    const spikeAt = (spikeX: number, rows: number, height: number) =>
      Array.from({ length: rows }, (_, x) => {
        const v = x === spikeX ? height : 0;
        return { x, value: v, rawValue: v };
      });

    it.each([3, 7, 14, 21, 28])('a window of %i averages exactly that many interior rows', (n) => {
      const result = smoothDataPoints(spikeAt(50, 101, n), n);
      expect(result[50].value).toBe(1);
      expect(result.filter((p) => p.value > 0)).toHaveLength(n);
    });

    it('an even window leans one row forward', () => {
      const result = smoothDataPoints(spikeAt(50, 101, 14), 14);
      const touched = result.filter((p) => p.value > 0).map((p) => p.x);
      expect(touched[0]).toBe(43);
      expect(touched[touched.length - 1]).toBe(56);
    });

    it('averages only the rows that exist when fewer than the window are present', () => {
      const data = [0, 1, 2, 3, 4].map((x) => ({ x, value: x * 10, rawValue: x * 10 }));
      const result = smoothDataPoints(data, 14);
      expect(result.map((p) => p.value)).toEqual([20, 20, 20, 20, 20]);
    });
  });
});
