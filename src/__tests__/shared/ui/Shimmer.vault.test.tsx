import React from 'react';
import { processColor, StyleSheet } from 'react-native';
import { act, render, screen } from '@testing-library/react-native';
import { duration, spacing } from '@/theme';
import { ChartSkeleton, Shimmer, shimmerColours, ActivityCardSkeleton } from '@/shared/ui/Shimmer';
import { contrastRatio } from '@/__tests__/__shared__/contrast';
import { advanceAnimationByTime, getAnimatedStyle } from '@/__tests__/__shared__/reanimatedJest';
import type { ReactTestInstance } from 'react-test-renderer';
import { RowSkeleton } from '@/features/routes/components/RowSkeleton';
import { ROW_PREVIEW_HEIGHT, ROW_PREVIEW_WIDTH } from '@/shared/ui/trackRowLayout';
import { CARD_HEIGHT, CARD_MARGIN } from '@/features/activity/lib/cardLayout';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => require('@/__tests__/__shared__/i18nMock').keysOnly(),
    () => jest.requireActual('react-i18next'),
  ])
);

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app', [
    () => ({ useTheme: () => mockTheme }),
    () => ({ useTheme: () => ({ isDark: false }) }),
  ])
);

jest.mock('@/shared/ui/reduceMotion', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/ui/reduceMotion', [
    () => ({
      ...jest.requireActual('@/shared/ui/reduceMotion'),
      useReduceMotion: () => mockReduceMotion,
      isReduceMotionOn: () => mockReduceMotion,
    }),
    () => jest.requireActual('@/shared/ui/reduceMotion'),
  ])
);

jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'react-native/Libraries/Utilities/useWindowDimensions',
    [
      () => jest.requireActual('react-native/Libraries/Utilities/useWindowDimensions'),
      () => ({
        ...jest.requireActual('react-native/Libraries/Utilities/useWindowDimensions'),
        __esModule: true,
        default: () => ({ width: 400, height: 800, scale: 3, fontScale: 1 }),
      }),
    ]
  )
);

const mockTheme = { isDark: false };

let mockReduceMotion = false;

function drawnColour(): unknown {
  const colour = getAnimatedStyle(screen.getByTestId('pulse-block')).backgroundColor;
  return typeof colour === 'number' ? colour : processColor(colour as string);
}

const PULSE_FLOOR = 1.2;

function descendants(node: ReactTestInstance): ReactTestInstance[] {
  return node.children.flatMap((child) =>
    typeof child === 'string' ? [] : [child, ...descendants(child)]
  );
}

afterAll(settleVariants);

describe('shimmerPulse', () => {
  beforeAll(() => {
    useVariant('react-i18next', 0);
    useVariant('@/shared/app', 0);
    useVariant('@/shared/ui/reduceMotion', 0);
    useVariant('react-native/Libraries/Utilities/useWindowDimensions', 0);
  });

  /**
   * Scenario: a screen waits on data behind skeletons, in either theme.
   * Expected behaviour: each block's own colour pulses between two colours that
   * differ, so the wait visibly moves, it holds still with reduce motion on, and
   * the loading region says it is loading once rather than again on every pulse.
   */

  /** The block's drawn colour, in one form whichever way the style carries it. */

  beforeEach(() => {
    mockReduceMotion = false;
    mockTheme.isDark = false;
  });

  // A floor rather than the guide's own 1.34:1 and 1.30:1, so a later token merge
  // that folds the two colours into one fails here.

  it.each([
    ['light', false],
    ['dark', true],
  ])('the %s pulse runs between two colours that differ', (_theme, isDark) => {
    const { base, highlight } = shimmerColours(isDark);

    expect(contrastRatio(base, highlight)).toBeGreaterThanOrEqual(PULSE_FLOOR);
  });

  it.each([
    ['light', false],
    ['dark', true],
  ])(
    'an animated block in %s pulses its own colour to the highlight and back',
    async (_t, isDark) => {
      jest.useFakeTimers();
      try {
        mockTheme.isDark = isDark;
        await render(<Shimmer animated testID="pulse-block" />);
        const { base, highlight } = shimmerColours(isDark);

        expect(drawnColour()).toBe(processColor(base));
        await act(() => advanceAnimationByTime(duration.pulse));
        expect(drawnColour()).toBe(processColor(highlight));
        await act(() => advanceAnimationByTime(duration.pulse));
        expect(drawnColour()).toBe(processColor(base));
        expect(screen.toJSON()).not.toHaveProperty('children.0');
      } finally {
        jest.useRealTimers();
      }
    }
  );

  it('holds the base colour with reduce motion on', async () => {
    jest.useFakeTimers();
    try {
      mockReduceMotion = true;
      await render(<Shimmer animated testID="pulse-block" />);

      await act(() => advanceAnimationByTime(duration.pulse / 2));
      expect(drawnColour()).toBe(processColor(shimmerColours(false).base));
      await act(() => advanceAnimationByTime(duration.pulse));
      expect(drawnColour()).toBe(processColor(shimmerColours(false).base));
    } finally {
      jest.useRealTimers();
    }
  });

  it('keeps the loading label still across pulses', async () => {
    jest.useFakeTimers();
    try {
      await render(<ChartSkeleton />);
      const before = screen.getByRole('progressbar').props.accessibilityLabel;

      await act(async () => {
        jest.advanceTimersByTime(4000);
      });

      expect(screen.getByRole('progressbar').props.accessibilityLabel).toBe(before);
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('skeletonAccessibility', () => {
  beforeAll(() => {
    useVariant('react-i18next', 0);
    useVariant('@/shared/app', 1);
    useVariant('@/shared/ui/reduceMotion', 1);
    useVariant('react-native/Libraries/Utilities/useWindowDimensions', 0);
  });

  /**
   * Scenario: a screen reader moves through a screen whose content is still
   * loading behind skeletons.
   * Expected behaviour: each skeleton is one busy progress element that says it
   * is loading, and none of its grey blocks is a focus stop of its own.
   */

  it.each([
    ['chart', <ChartSkeleton key="chart" />],
    ['activity card', <ActivityCardSkeleton key="card" />],
  ])('the %s skeleton is one busy progress element', async (_name, element) => {
    await render(element);

    const root = screen.getByRole('progressbar');
    expect(root.props.accessibilityLabel).toBe('common.loading');
    expect(root.props.accessibilityState).toEqual({ busy: true });
    expect(root.props.importantForAccessibility).toBeUndefined();
    const blocks = root.children.filter((child) => typeof child !== 'string');
    expect(blocks.length).toBeGreaterThan(0);
    for (const block of blocks) {
      expect(block.props.importantForAccessibility).toBe('no-hide-descendants');
      expect(block.props.accessibilityElementsHidden).toBe(true);
    }
    expect(
      descendants(root).filter(
        (node) => node.props.accessible === true || node.props.accessibilityRole !== undefined
      )
    ).toHaveLength(0);
  });
});

describe('skeletonSizes', () => {
  beforeAll(() => {
    useVariant('react-i18next', 1);
    useVariant('@/shared/app', 1);
    useVariant('@/shared/ui/reduceMotion', 1);
    useVariant('react-native/Libraries/Utilities/useWindowDimensions', 1);
  });

  /**
   * Scenario: a list shows skeletons while its read is pending and the rows replace them.
   * Expected behaviour: each skeleton occupies the same box as the row it stands in for, so the
   * swap moves nothing.
   */

  // The default text size: past the dense cap the card stacks its name, map and stats.

  describe('skeleton sizes', () => {
    it('the activity card skeleton has the card height and margins', async () => {
      await render(<ActivityCardSkeleton />);
      const outer = StyleSheet.flatten(screen.getByTestId('activity-card-skeleton').props.style);
      const shimmer = StyleSheet.flatten(
        screen.getByTestId('activity-card-skeleton-fill', { includeHiddenElements: true }).props
          .style
      );
      expect(outer.marginHorizontal).toBe(CARD_MARGIN);
      expect(outer.marginBottom).toBe(CARD_MARGIN);
      expect(shimmer.height).toBe(CARD_HEIGHT);
      expect(CARD_MARGIN).toBe(spacing.smPlus);
      expect(CARD_HEIGHT).toBe(240);
    });

    it('the row skeleton is full bleed with the preview size', async () => {
      await render(<RowSkeleton />);
      const outer = StyleSheet.flatten(
        screen.getByTestId('row-skeleton', { includeHiddenElements: true }).props.style
      );
      expect(outer.marginHorizontal).toBeUndefined();
      const preview = StyleSheet.flatten(
        screen.getByTestId('row-skeleton-preview', { includeHiddenElements: true }).props.style
      );
      expect(preview.width).toBe(ROW_PREVIEW_WIDTH);
      expect(preview.height).toBe(ROW_PREVIEW_HEIGHT);
    });
  });
});
