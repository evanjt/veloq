import {
  getEffectiveWindow,
  smoothDataPoints,
  getSmoothingChipLabel,
  getSmoothingDescription,
  getSmoothingPresetLabel,
  SMOOTHING_PRESETS,
  type SmoothingWindow,
} from '@/shared/math/smoothing';
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import SmoothingSheet from '@/app/sheets/smoothing';
import type { TimeRange } from '@/shared/app/timeRange';
import { openSheet } from '@/shared/app/sheetRequest';
import { initialiseI18n } from '@/i18n';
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

async function open(current: SmoothingWindow, timeRange: TimeRange = '3m') {
  const result = openSheet('sheets/smoothing', {
    window: current,
    timeRange,
  });
  mockParams = { request: mockPush.mock.calls.at(-1)[0].params.request };
  await render(<SmoothingSheet />);
  return { result };
}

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
    vaultIt('returns input unchanged when windowSize <= 1', () => {
      const data = [{ x: 0, value: 10, rawValue: 10 }];
      const result = smoothDataPoints(data, 1);
      expect(result).toBe(data); // reference equality
    });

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

    vaultIt('preserves rawValue in output', () => {
      const data = [
        { x: 0, value: 10, rawValue: 10 },
        { x: 1, value: 20, rawValue: 20 },
        { x: 2, value: 30, rawValue: 30 },
      ];
      const result = smoothDataPoints(data, 3);
      expect(result[0].rawValue).toBe(10);
      expect(result[1].rawValue).toBe(20);
      expect(result[2].rawValue).toBe(30);
    });

    vaultIt('all-same values remain unchanged after smoothing', () => {
      const data = [
        { x: 0, value: 42, rawValue: 42 },
        { x: 1, value: 42, rawValue: 42 },
        { x: 2, value: 42, rawValue: 42 },
        { x: 3, value: 42, rawValue: 42 },
      ];
      const result = smoothDataPoints(data, 3);
      result.forEach((point) => {
        expect(point.value).toBe(42);
      });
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

  describe('getSmoothingDescription', () => {
    const t = (key: string, opts?: Record<string, unknown>) =>
      `${key}${opts ? JSON.stringify(opts) : ''}`;

    vaultIt('"none" names the raw-data key', () => {
      expect(getSmoothingDescription('none', '3m', t)).toBe('wellness.smoothingRaw');
    });

    vaultIt('"auto" + "7d" names the raw-data key (window=0)', () => {
      expect(getSmoothingDescription('auto', '7d', t)).toBe('wellness.smoothingRaw');
    });

    vaultIt('"auto" + "3m" counts a 7-day average', () => {
      expect(getSmoothingDescription('auto', '3m', t)).toBe('wellness.smoothingAverage{"count":7}');
    });

    vaultIt('numeric 14 counts a 14-day average', () => {
      expect(getSmoothingDescription(14, '7d', t)).toBe('wellness.smoothingAverage{"count":14}');
    });
  });

  describe('getSmoothingPresetLabel', () => {
    const t = (key: string, opts?: Record<string, unknown>) =>
      `${key}${opts ? JSON.stringify(opts) : ''}`;

    vaultIt('names a key for the word presets and passes the day count for the rest', () => {
      expect(getSmoothingPresetLabel('auto', t)).toBe('wellness.smoothingAuto');
      expect(getSmoothingPresetLabel('none', t)).toBe('wellness.smoothingNone');
      expect(getSmoothingPresetLabel(21, t)).toBe('units.daysShort{"days":21}');
    });
  });

  describe('getSmoothingChipLabel', () => {
    const t = (key: string, opts?: Record<string, unknown>) =>
      `${key}${opts ? JSON.stringify(opts) : ''}`;

    vaultIt('names the window in force for Auto, resolved through the range', () => {
      expect(getSmoothingChipLabel('auto', '1m', t)).toBe('wellness.smoothingChip{"count":3}');
      expect(getSmoothingChipLabel('auto', '6m', t)).toBe('wellness.smoothingChip{"count":14}');
    });

    vaultIt('names no smoothing when Auto or the athlete resolves to none', () => {
      expect(getSmoothingChipLabel('auto', '7d', t)).toBe('wellness.smoothingChipNone');
      expect(getSmoothingChipLabel('none', '1y', t)).toBe('wellness.smoothingChipNone');
    });

    vaultIt('names an explicit window whatever the range', () => {
      expect(getSmoothingChipLabel(14, '7d', t)).toBe('wellness.smoothingChip{"count":14}');
    });
  });

  describe('getSmoothingPresetLabel with the range', () => {
    const t = (key: string, opts?: Record<string, unknown>) =>
      `${key}${opts ? JSON.stringify(opts) : ''}`;

    vaultIt('names the window Auto resolves to for the range it is shown on', () => {
      expect(getSmoothingPresetLabel('auto', t, '6m')).toBe(
        'wellness.smoothingAutoDays{"count":14}'
      );
      expect(getSmoothingPresetLabel('auto', t, '7d')).toBe('wellness.smoothingAutoNone');
    });

    vaultIt('keeps the plain Auto label when no range is given', () => {
      expect(getSmoothingPresetLabel('auto', t)).toBe('wellness.smoothingAuto');
    });
  });
});

vaultDescribe('smoothingSheet', () => {
  beforeAll(() => {
    useVariant('expo-router', 1);
    useVariant('@/shared/app', 1);
  });

  /**
   * Scenario: the smoothing picker is a formSheet route that answers its caller through the sheet
   * request channel.
   *
   * Expected behaviour: a tapped preset resolves the caller with its value and dismisses, the
   * current window reads as selected, and closing without a tap cancels.
   */

  beforeAll(async () => {
    await initialiseI18n();
  });

  beforeEach(() => {
    mockPush.mockClear();
    mockBack.mockClear();
  });

  describe('smoothing sheet', () => {
    it('lists every preset and resolves the caller with the tapped one', async () => {
      const { result } = await open('auto');
      for (const preset of SMOOTHING_PRESETS) {
        expect(screen.getByTestId(`smoothing-option-${preset.value}`)).toBeTruthy();
      }
      await fireEvent.press(screen.getByTestId('smoothing-option-21'));
      await expect(result).resolves.toEqual({ kind: 'selected', value: 21 });
      expect(mockBack).toHaveBeenCalledTimes(1);
    });

    it('marks the current window as selected', async () => {
      await open('none');
      expect(screen.getByTestId('smoothing-option-none').props.accessibilityState).toMatchObject({
        selected: true,
      });
      expect(screen.getByTestId('smoothing-option-auto').props.accessibilityState).toMatchObject({
        selected: false,
      });
    });

    it('names the window Auto resolves to for the range the caller shows', async () => {
      await open('auto', '6m');
      expect(
        within(screen.getByTestId('smoothing-option-auto')).getByText('Auto, 14 days')
      ).toBeTruthy();
    });

    it('names Auto as no smoothing where the range has none', async () => {
      await open('auto', '7d');
      expect(
        within(screen.getByTestId('smoothing-option-auto')).getByText('Auto, no smoothing')
      ).toBeTruthy();
    });

    it('resolves cancelled when it unmounts without a tap', async () => {
      const { result } = await open('auto');
      await screen.unmount();
      await expect(result).resolves.toEqual({ kind: 'cancelled' });
    });
  });
});
