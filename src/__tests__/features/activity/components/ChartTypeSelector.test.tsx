import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { Gesture } from 'react-native-gesture-handler';
import { ChartTypeSelector } from '@/features/activity/components/ChartTypeSelector';
import { CHART_CONFIGS } from '@/features/activity/lib/chartConfig';
import { SwipeableTabs } from '@/shared/ui';
import { Icon } from '@/shared/ui/Icon';
import { StyleSheet, processColor } from 'react-native';
import { chartStreamColour, colorWithOpacity, colors, darkColors, opacity } from '@/theme';
import { AA_TEXT, over, contrastOn, underBar } from '@/__tests__/__shared__/drawnContrast';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('expo-haptics', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-haptics', [
    () => ({
      ...jest.requireActual('expo-haptics'),
      impactAsync: jest.fn(),
      ImpactFeedbackStyle: { Light: 'light' },
    }),
    () => jest.requireActual('expo-haptics'),
  ])
);

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/app',
    [
      () => jest.requireActual('@/shared/app'),
      () => ({ useTheme: () => ({ isDark: mockIsDark }) }),
    ],
    1
  )
);

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'react-i18next',
    [
      () => jest.requireActual('react-i18next'),
      () => require('@/__tests__/__shared__/i18nMock').keysOnly(),
    ],
    1
  )
);

type Pan = ReturnType<typeof Gesture.Pan>;

type Native = ReturnType<typeof Gesture.Native>;

type Manager = { activate: jest.Mock; fail: jest.Mock };

type Touch = { allTouches: { absoluteX: number; absoluteY: number; x: number; y: number }[] };

type Handlers = {
  onTouchesDown?: (e: Touch, mgr: Manager) => void;
  onTouchesMove?: (e: Touch, mgr: Manager) => void;
};

const TABS = [
  { key: 'plots', label: 'Plots' },
  { key: 'notes', label: 'Notes' },
];

const STREAMS = [CHART_CONFIGS.power, CHART_CONFIGS.heartrate, CHART_CONFIGS.cadence];

function capture() {
  const pans: Pan[] = [];
  const natives: Native[] = [];
  const realPan = Gesture.Pan.bind(Gesture);
  const realNative = Gesture.Native.bind(Gesture);
  jest.spyOn(Gesture, 'Pan').mockImplementation(() => {
    const gesture = realPan();
    pans.push(gesture);
    return gesture;
  });
  jest.spyOn(Gesture, 'Native').mockImplementation(() => {
    const gesture = realNative();
    natives.push(gesture);
    return gesture;
  });
  return { pans, natives };
}

function pager(withRow: boolean) {
  return (
    <SwipeableTabs tabs={TABS} activeTab="plots" onTabChange={jest.fn()} isDark={false}>
      {withRow ? (
        <ChartTypeSelector available={STREAMS} selected={['power']} onToggle={jest.fn()} />
      ) : (
        <React.Fragment />
      )}
      <React.Fragment />
    </SwipeableTabs>
  );
}

const waitsOn = (pan: Pan) => pan.config.requireToFail ?? [];

let mockIsDark = false;

const STREAMSChartTypeChipSelected = Object.values(CHART_CONFIGS);

const THEMES = [
  ['light', false, colors],
  ['dark', true, darkColors],
] as const;

function groundOf(testID: string, tree: Awaited<ReturnType<typeof render>>): string {
  return StyleSheet.flatten(tree.getByTestId(testID).props.style).backgroundColor as string;
}

afterAll(settleVariants);

describe('swipeableTabsHorizontalScroller', () => {
  beforeAll(() => {
    useVariant('expo-haptics', 0);
    useVariant('@/shared/app', 0);
    useVariant('react-i18next', 0);
  });

  /**
   * Scenario: a page in the tab pager holds a row of chips that scrolls
   * sideways, and a sideways pan on that row paged the tabs instead.
   *
   * Expected behaviour: the pager's pan waits for the row's own gesture to fail,
   * so a pan that starts on the row scrolls it, and only for as long as the row
   * is mounted. A pan anywhere else on the page still pages.
   */

  describe('a sideways scrolling row on a pager page', () => {
    afterEach(() => jest.restoreAllMocks());

    it('makes the pager wait for the row before it pages', async () => {
      const { pans, natives } = capture();
      await render(pager(true));
      const row = natives[natives.length - 1];
      expect(row).toBeDefined();
      expect(waitsOn(pans[pans.length - 1]!)).toContain(row);
    });

    it('stops the wait once the row is gone', async () => {
      const { pans } = capture();
      const tree = await render(pager(true));
      await tree.rerender(pager(false));
      expect(waitsOn(pans[pans.length - 1]!)).toEqual([]);
    });

    it('still pages a pan that starts anywhere else', async () => {
      const { pans } = capture();
      await render(pager(true));
      const handlers = (pans[pans.length - 1] as unknown as { handlers: Handlers }).handlers;
      const mgr: Manager = { activate: jest.fn(), fail: jest.fn() };
      const at = (x: number): Touch => ({
        allTouches: [{ absoluteX: x, absoluteY: 500, x, y: 400 }],
      });
      handlers.onTouchesDown?.(at(375), mgr);
      handlers.onTouchesMove?.(at(345), mgr);
      handlers.onTouchesMove?.(at(315), mgr);
      expect(mgr.activate).toHaveBeenCalledTimes(1);
      expect(mgr.fail).not.toHaveBeenCalled();
    });

    vaultIt('is a plain row outside a pager', async () => {
      const { natives } = capture();
      await render(<ChartTypeSelector available={STREAMS} selected={[]} onToggle={jest.fn()} />);
      expect(natives).toHaveLength(1);
    });
  });
});

vaultDescribe('chartTypeChipSelected', () => {
  beforeAll(() => {
    useVariant('expo-haptics', 1);
    useVariant('@/shared/app', 1);
    useVariant('react-i18next', 1);
  });

  /**
   * Scenario: a chart type chip is selected. Its label is text on the chip's
   * ground, in either theme, for every stream, and the row sits on the sheet.
   *
   * Expected behaviour: the selected chip is washed with its stream's colour at
   * the tint step and outlined in it, its label takes the primary text colour,
   * and that label clears 4.5:1 on the wash. The stream is told by a line key in
   * its own hue, selected or not, and no chip draws an icon.
   */

  describe.each(THEMES)('a selected chart type chip in the %s theme', (_, isDark, palette) => {
    beforeEach(() => {
      mockIsDark = isDark;
    });

    it.each(STREAMSChartTypeChipSelected.map((c) => [c.id, c] as const))(
      '%s takes its stream colour as a wash with an outline of it, and its text clears 4.5:1 on the wash',
      async (id, config) => {
        const hue = chartStreamColour(config.stream, isDark);
        const tree = await render(
          <ChartTypeSelector
            available={[config]}
            selected={[id]}
            onToggle={jest.fn()}
            ground={palette.surface}
          />
        );
        const chip = tree.getByTestId(`chart-type-${id}`);
        const wash = StyleSheet.flatten(chip.props.style).backgroundColor as string;

        expect(wash).toBe(colorWithOpacity(hue, opacity.tint2));
        expect(StyleSheet.flatten(chip.props.style).borderColor).toBe(hue);
        expect(underBar(over(wash, palette.surface), chip)).toEqual([]);
        expect(contrastOn(palette.textPrimary, over(wash, palette.surface))).toBeGreaterThanOrEqual(
          AA_TEXT
        );
      }
    );

    it.each(STREAMSChartTypeChipSelected.map((c) => [c.id, c] as const))(
      '%s draws no icon',
      async (id, config) => {
        const tree = await render(
          <ChartTypeSelector available={[config]} selected={[id]} onToggle={jest.fn()} />
        );
        expect(tree.getByTestId(`chart-type-${id}`).findAllByType(Icon)).toHaveLength(0);
      }
    );

    it.each(STREAMSChartTypeChipSelected.map((c) => [c.id, c] as const))(
      '%s shows its stream as a line key in both states',
      async (id, config) => {
        for (const selected of [[id], []]) {
          const tree = await render(
            <ChartTypeSelector available={[config]} selected={selected} onToggle={jest.fn()} />
          );
          expect(groundOf(`chart-type-${id}-key`, tree)).toBe(
            chartStreamColour(config.stream, mockIsDark)
          );
          tree.unmount();
        }
      }
    );
  });

  it('draws the trailing fade in the ground the parent passes, once the chips overflow', async () => {
    const PARENT_GROUND = '#123456';
    const tree = await render(
      <ChartTypeSelector
        available={STREAMS}
        selected={[]}
        onToggle={jest.fn()}
        ground={PARENT_GROUND}
      />
    );
    expect(tree.queryByTestId('chart-type-selector-fade')).toBeNull();

    fireEvent(tree.getByTestId('chart-type-selector'), 'layout', {
      nativeEvent: { layout: { width: 300 } },
    });
    fireEvent(tree.getByTestId('chart-type-selector'), 'contentSizeChange', 500);

    expect(tree.getByTestId('chart-type-selector-fade').props.colors[1]).toBe(
      processColor(PARENT_GROUND)
    );
  });
});
