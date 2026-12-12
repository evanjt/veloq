import React from 'react';
import { Alert, StyleSheet } from 'react-native';
import { stubIdleScheduler } from '@/__tests__/__shared__/idleScheduler';
import { act, fireEvent, render, waitFor, screen } from '@testing-library/react-native';
import { DemoBanner } from '@/shared/app/DemoBanner';
import { OfflinePill } from '@/shared/ui/StatusPills';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app', [
    () => ({ useTheme: () => ({ isDark: false }) }),
    () => ({ useTheme: () => ({ isDark: mockIsDark }) }),
  ])
);

jest.mock('@/shared/app/AuthStore', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/AuthStore', [
    () => ({
      useAuthStore: (selector: (s: Record<string, unknown>) => unknown) =>
        selector({ isDemoMode: true, hideDemoBanner: false, exitDemoMode: mockExitDemoMode }),
      selectDemoBannerShown: (s: Record<string, unknown>) => s.isDemoMode && !s.hideDemoBanner,
    }),
    () => ({
      useAuthStore: (selector: (s: Record<string, unknown>) => unknown) =>
        selector({
          isDemoMode: true,
          hideDemoBanner: false,
          exitDemoMode: () => {},
        }),
      selectDemoBannerShown: (s: Record<string, unknown>) => s.isDemoMode && !s.hideDemoBanner,
    }),
  ])
);

jest.mock('@/shared/app/SyncDateRangeStore', () => ({
  useSyncDateRange: (selector: (s: Record<string, unknown>) => unknown) =>
    selector({ reset: () => {} }),
}));

jest.mock('@tanstack/react-query', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@tanstack/react-query', [
    () => ({
      ...jest.requireActual('@tanstack/react-query'),
      useQueryClient: () => ({ clear: () => {} }),
    }),
    () => ({
      ...jest.requireActual('@tanstack/react-query'),
      useQueryClient: () => ({}),
    }),
  ])
);

jest.mock('@/shared/storage', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/storage', [
    () => ({
      clearDemoData: (...args: unknown[]) => mockClearDemoData(...args),
    }),
    () => ({ clearDemoData: () => {} }),
  ])
);

jest.mock('@/shared/app/NetworkContext', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/app/NetworkContext',
    [
      () => jest.requireActual('@/shared/app/NetworkContext'),
      () => ({
        useNetwork: () => ({ isOnline: false, offlineIndicator: 'pill' }),
      }),
    ],
    1
  )
);

const mockClearDemoData = jest.fn();

const mockExitDemoMode = jest.fn();

async function tapAndSettle(): Promise<void> {
  const idle = stubIdleScheduler('immediate');
  try {
    const { getByTestId } = await render(<DemoBanner />);
    await fireEvent.press(getByTestId('demo-mode-sign-in'));
    await waitFor(() => expect(mockClearDemoData).toHaveBeenCalled());
    await act(async () => {});
  } finally {
    idle.restore();
  }
}

const AA_TEXT = 4.5;

let mockIsDark = false;

function channel(value: number): number {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function parse(colour: string): [number, number, number, number] {
  const rgba = colour.match(/rgba?\(([^)]+)\)/);
  if (rgba) {
    const parts = rgba[1].split(',').map((p) => Number(p.trim()));
    return [parts[0], parts[1], parts[2], parts[3] ?? 1];
  }
  const hex = colour.replace('#', '');
  const full = hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex;
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16),
    1,
  ];
}

function composite(ink: string, fill: string): [number, number, number] {
  const [r, g, b, a] = parse(ink);
  const [fr, fg, fb] = parse(fill);
  return [r * a + fr * (1 - a), g * a + fg * (1 - a), b * a + fb * (1 - a)];
}

function luminance([r, g, b]: [number, number, number]): number {
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function ratio(ink: string, fill: string): number {
  const a = luminance(composite(ink, fill));
  const [fr, fg, fb] = parse(fill);
  const b = luminance([fr, fg, fb]);
  const [hi, lo] = a > b ? [a, b] : [b, a];
  return (hi + 0.05) / (lo + 0.05);
}

function inks(testID: string): { fill: string; inks: string[] } {
  const banner = screen.getByTestId(testID);
  const fill = StyleSheet.flatten(banner.props.style)?.backgroundColor as string;
  const texts = [
    ...screen.UNSAFE_queryAllByType(require('react-native-paper').Text as React.ComponentType),
    ...banner.findAll((node) => node.props.testID?.startsWith(`${testID}-`) ?? false),
  ];
  return {
    fill,
    inks: texts
      .map((node) => StyleSheet.flatten(node.props.style)?.color as string)
      .filter(Boolean),
  };
}

function actionInk(testID: string): { fill: string; ink: string } {
  const button = screen.getByTestId(testID);
  const style = button.props.style;
  const resolved = typeof style === 'function' ? style({ pressed: false }) : style;
  return {
    fill: StyleSheet.flatten(resolved)?.backgroundColor as string,
    ink: StyleSheet.flatten(screen.getByTestId(`${testID}-label`).props.style)?.color as string,
  };
}

afterAll(settleVariants);

describe('demoBannerWipeFailure', () => {
  beforeAll(() => {
    useVariant('@/shared/app', 0);
    useVariant('@/shared/app/AuthStore', 0);
    useVariant('@tanstack/react-query', 0);
    useVariant('@/shared/storage', 0);
    useVariant('@/shared/app/NetworkContext', 0);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  /**
   * Scenario: the athlete taps sign in on the demo banner, which signs them out
   * of demo mode at once and discards the fixtures after the navigation settles.
   * Expected behaviour: a discard that fails says so. The banner has already
   * gone, so a silent failure leaves the fixtures on disk with nothing on screen.
   */

  /** Tap the banner and let the deferred discard run to its end. */

  describe('leaving demo mode from the banner', () => {
    beforeEach(() => {
      jest.restoreAllMocks();
      jest.spyOn(Alert, 'alert').mockImplementation(() => {});
      mockClearDemoData.mockReset();
      mockExitDemoMode.mockReset();
    });

    it('says the fixtures could not be cleared when the wipe fails', async () => {
      mockClearDemoData.mockRejectedValue(
        new Error('Engine wipe stopped without finishing (idle)')
      );

      await tapAndSettle();

      expect(mockExitDemoMode).toHaveBeenCalledTimes(1);
      expect(mockClearDemoData).toHaveBeenCalledTimes(1);
      // No locale is loaded here, so the translator answers with the key.
      expect(Alert.alert).toHaveBeenCalledWith(
        'alerts.clearFailedTitle',
        'alerts.failedToClear',
        undefined,
        expect.objectContaining({ cancelable: true })
      );
    });

    vaultIt('says nothing when the wipe lands', async () => {
      mockClearDemoData.mockResolvedValue(undefined);

      await tapAndSettle();

      expect(mockClearDemoData).toHaveBeenCalledTimes(1);
      expect(Alert.alert).not.toHaveBeenCalled();
    });
  });
});

vaultDescribe('bannerTextContrast', () => {
  beforeAll(() => {
    useVariant('@/shared/app', 1);
    useVariant('@/shared/app/AuthStore', 1);
    useVariant('@tanstack/react-query', 1);
    useVariant('@/shared/storage', 1);
    useVariant('@/shared/app/NetworkContext', 1);
  });

  /**
   * Scenario: the demo banner and the offline pill are read at a glance, and
   * both drew white on a mid-tone fill. Neither is an inactive control, so no
   * WCAG exemption reaches them.
   *
   * Expected behaviour: every word in either banner clears 4.5:1 against the
   * ground it is drawn on, in both schemes: the fill for the banner's own text,
   * the button's ground for its action. Measured from what the components
   * actually render, so a palette edit that undoes it fails here.
   */

  /** WCAG 2.2 AA for body text. */

  /** The ink as it lands, with any alpha composited onto the fill behind it. */

  /** Every colour the flattened style of each rendered `Text` draws in. */

  /** The action's label against the ground of the button it sits on. */

  describe('a banner read at a glance clears the text bar', () => {
    afterEach(() => {
      mockIsDark = false;
    });

    it('draws every demo-banner word over its light fill at 4.5:1', async () => {
      await render(<DemoBanner />);
      const { fill, inks: colours } = inks('demo-mode-banner');
      const action = actionInk('demo-mode-sign-in');

      expect(colours.length).toBeGreaterThan(0);
      for (const ink of colours) {
        expect(ratio(ink, fill)).toBeGreaterThanOrEqual(AA_TEXT);
      }
      expect(ratio(action.ink, action.fill)).toBeGreaterThanOrEqual(AA_TEXT);
    });

    it('draws every demo-banner word over its dark fill at 4.5:1', async () => {
      mockIsDark = true;
      await render(<DemoBanner />);
      const { fill, inks: colours } = inks('demo-mode-banner');
      const action = actionInk('demo-mode-sign-in');

      expect(colours.length).toBeGreaterThan(0);
      for (const ink of colours) {
        expect(ratio(ink, fill)).toBeGreaterThanOrEqual(AA_TEXT);
      }
      expect(ratio(action.ink, action.fill)).toBeGreaterThanOrEqual(AA_TEXT);
    });

    it('draws every offline-pill word over its fill at 4.5:1', async () => {
      await render(<OfflinePill />);
      const { fill, inks: colours } = inks('offline-pill');

      expect(colours.length).toBeGreaterThan(1);
      for (const ink of colours) {
        expect(ratio(ink, fill)).toBeGreaterThanOrEqual(AA_TEXT);
      }
    });
  });
});
