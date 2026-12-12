import React from 'react';
import { Text, StyleSheet } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ScreenScrollView, SwipeableTabs } from '@/shared/ui';
import { SportChipRow } from '@/shared/ui/SportChipRow';
import { tourCardWidth } from '@/features/settings/lib/tour/tourSlideFit';
import { layout, spacing } from '@/theme';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'react-native/Libraries/Utilities/useWindowDimensions',
    [
      () => jest.requireActual('react-native/Libraries/Utilities/useWindowDimensions'),
      () => ({
        ...jest.requireActual('react-native/Libraries/Utilities/useWindowDimensions'),
        __esModule: true,
        default: () => ({ width: 1366, height: 1024, scale: 2, fontScale: 1 }),
      }),
    ],
    1
  )
);

jest.mock('expo-haptics', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'expo-haptics',
    [
      () => jest.requireActual('expo-haptics'),
      () => ({
        ...jest.requireActual('expo-haptics'),
        impactAsync: jest.fn(),
        selectionAsync: jest.fn(),
        ImpactFeedbackStyle: { Light: 'light' },
      }),
    ],
    1
  )
);

const TABS = [
  { key: 'one', label: 'Alpha' },
  { key: 'two', label: 'Beta' },
];

const TABSReadableColumn = [
  { key: 'loom', label: 'Loom' },
  { key: 'spindle', label: 'Spindle' },
];

function contentStyle(testID: string) {
  return StyleSheet.flatten(screen.getByTestId(testID).props.contentContainerStyle);
}

afterAll(settleVariants);

describe('scrollContainersTakeNoFocus', () => {
  beforeAll(() => {
    useVariant('react-native/Libraries/Utilities/useWindowDimensions', 0);
    useVariant('expo-haptics', 0);
  });

  /**
   * Scenario: on Android a scroll view is a focusable view, so with a keyboard Tab stops on each
   * page scroller and each chip strip, which has nothing to say, and the presses run out before
   * Tab reaches the record button or the tab bar.
   *
   * Expected behaviour: the scroll containers that hold controls take no focus of their own, so
   * Tab moves from control to control.
   */

  describe('scroll containers and keyboard focus', () => {
    it('ScreenScrollView takes no focus', async () => {
      const { getByTestId } = await render(
        <ScreenScrollView testID="page">
          <Text>row</Text>
        </ScreenScrollView>
      );
      expect(getByTestId('page').props.focusable).toBe(false);
    });

    it('the scrolling tab strip takes no focus', async () => {
      const { getByTestId } = await render(
        <SwipeableTabs tabs={TABS} activeTab="one" onTabChange={jest.fn()} isDark={false}>
          {TABS.map((tab) => (
            <React.Fragment key={tab.key} />
          ))}
        </SwipeableTabs>
      );
      const layout = (width: number) => ({
        nativeEvent: { layout: { x: 0, y: 0, width, height: 20 } },
      });
      await act(async () => {
        await fireEvent(getByTestId('swipeable-tabs'), 'layout', layout(300));
      });
      for (const [i, tab] of TABS.entries()) {
        await act(async () => {
          await fireEvent(
            getByTestId(`tab-measure-${tab.key}`, { includeHiddenElements: true }),
            'layout',
            layout(i === 0 ? 100 : 400)
          );
        });
      }
      expect(getByTestId('tab-strip-scroll').props.focusable).toBe(false);
    });

    it('the sport chip row takes no focus', async () => {
      const { UNSAFE_getByType } = await render(
        <SportChipRow chips={[{ key: 'ride', label: 'Ride' }]} value="ride" onSelect={jest.fn()} />
      );
      const { ScrollView } = require('react-native');
      expect(UNSAFE_getByType(ScrollView).props.focusable).toBe(false);
    });
  });
});

describe('readableColumn', () => {
  beforeAll(() => {
    useVariant('react-native/Libraries/Utilities/useWindowDimensions', 1);
    useVariant('expo-haptics', 1);
  });

  /**
   * Scenario: on a tablet window, 1366 wide, every screen was one column the full window width, so
   * cards and rows reached across the display and a row's label sat far from its value. The tab
   * pager sized its pages from the window, so a pager inside a narrower host laid its pages out at
   * the window's width, and the tour card took the window's width less a margin.
   *
   * Expected behaviour: a screen's scroll content is at most `layout.maxContentWidth` wide and
   * centred, and a caller's own content style still applies. A horizontal scroll view is left
   * alone. A pager page takes its host's measured width. The tour card is capped the same way and
   * keeps its margin on a phone.
   */

  describe('the readable column', () => {
    it('caps and centres a screen scroll view in a wide window', async () => {
      await render(
        <ScreenScrollView testID="weaving-scroll">
          <Text>warp and weft</Text>
        </ScreenScrollView>
      );

      expect(contentStyle('weaving-scroll')).toMatchObject({
        maxWidth: layout.maxContentWidth,
        width: '100%',
        alignSelf: 'center',
      });
    });

    it('keeps the caller content style beside the cap', async () => {
      await render(
        <ScreenScrollView testID="weaving-scroll" contentContainerStyle={{ padding: spacing.md }}>
          <Text>warp and weft</Text>
        </ScreenScrollView>
      );

      expect(contentStyle('weaving-scroll')).toMatchObject({
        maxWidth: layout.maxContentWidth,
        padding: spacing.md,
      });
    });

    it('leaves a horizontal scroll view uncapped', async () => {
      await render(
        <ScreenScrollView testID="weaving-scroll" horizontal>
          <Text>warp and weft</Text>
        </ScreenScrollView>
      );

      expect(contentStyle('weaving-scroll')?.maxWidth).toBeUndefined();
    });

    it('sizes each pager page from its host rather than the window', async () => {
      await render(
        <SwipeableTabs
          tabs={TABSReadableColumn}
          activeTab="loom"
          onTabChange={jest.fn()}
          isDark={false}
        >
          <Text>threading</Text>
          <Text>spinning</Text>
        </SwipeableTabs>
      );
      await fireEvent(screen.getByTestId('swipeable-tabs'), 'layout', {
        nativeEvent: { layout: { x: 0, y: 0, width: 700, height: 900 } },
      });

      for (const key of ['loom', 'spindle']) {
        expect(
          StyleSheet.flatten(
            screen.getByTestId(`tab-page-${key}`, { includeHiddenElements: true }).props.style
          ).width
        ).toBe(700);
      }
    });

    it('caps the tour card in a wide window and keeps its margin on a phone', () => {
      expect(tourCardWidth(1366)).toBe(layout.maxContentWidth);
      expect(tourCardWidth(390)).toBe(390 - spacing.xl * 2);
      expect(tourCardWidth(layout.maxContentWidth + spacing.xl * 2)).toBe(layout.maxContentWidth);
    });
  });
});
