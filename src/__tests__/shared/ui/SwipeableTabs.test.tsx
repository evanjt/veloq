import React from 'react';
import { render, act, screen, fireEvent, within } from '@testing-library/react-native';
import { Gesture, type GestureType } from 'react-native-gesture-handler';
import { SwipeableTabs, flattenStyle } from '@/shared/ui';
import { PixelRatio, Text, StyleSheet } from 'react-native';
import { collectGarbage } from '@/__tests__/__shared__/collectGarbage';
import { advanceAnimationByTime, getAnimatedStyle } from '@/__tests__/__shared__/reanimatedJest';
import { spacing, typography, colors, darkColors, stroke } from '@/theme';
import { SwipeableTabs as SwipeableTabsSwipeableTabsNoStrip } from '@/shared/ui/SwipeableTabs';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { contrastRatio } from '@/__tests__/__shared__/contrast';

jest.mock('expo-haptics', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-haptics', [
    () => ({
      ...jest.requireActual('expo-haptics'),
      impactAsync: jest.fn(),
      ImpactFeedbackStyle: { Light: 'light' },
    }),
    () => ({
      ...jest.requireActual('expo-haptics'),
      impactAsync: jest.fn(),
      selectionAsync: jest.fn(),
      ImpactFeedbackStyle: { Light: 'light' },
    }),
    () => jest.requireActual('expo-haptics'),
  ])
);

jest.mock('react-native-reanimated', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'react-native-reanimated',
    [
      () => jest.requireActual('react-native-reanimated'),
      () => {
        const actual = jest.requireActual('react-native-reanimated');
        return {
          __esModule: true,
          ...actual,
          default: actual.default,
          runOnJS: (fn: (...args: unknown[]) => unknown) => {
            mockHeldByWorklets.push(fn);
            return fn;
          },
        };
      },
    ],
    1
  )
);

jest.mock('react-native-gesture-handler', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'react-native-gesture-handler',
    [
      () => ({
        ...jest.requireActual('react-native-gesture-handler'),
        GestureHandlerRootView: require('react-native').View,
      }),
      () => {
        const actual = jest.requireActual('react-native-gesture-handler');
        return {
          ...actual,
          GestureDetector: ({ gesture, children }: { gesture: GestureType; children: unknown }) => {
            mockGestures.push(gesture);
            return children;
          },
        };
      },
    ],
    1
  )
);

type Touch = { absoluteX: number; absoluteY: number; x: number; y: number };

type TouchEvent = { allTouches: Touch[] };

type Manager = { activate: jest.Mock; fail: jest.Mock };

type PanHandlers = {
  onTouchesDown?: (e: TouchEvent, mgr: Manager) => void;
  onTouchesMove?: (e: TouchEvent, mgr: Manager) => void;
};

const TABS = [
  { key: 'one', label: 'Alpha' },
  { key: 'two', label: 'Beta' },
  { key: 'three', label: 'Gamma' },
];

const MID = 375;

async function renderPager(activeTab: string) {
  const built: ReturnType<typeof Gesture.Pan>[] = [];
  const real = Gesture.Pan.bind(Gesture);
  jest.spyOn(Gesture, 'Pan').mockImplementation(() => {
    const gesture = real();
    built.push(gesture);
    return gesture;
  });
  await render(
    <SwipeableTabs tabs={TABS} activeTab={activeTab} onTabChange={jest.fn()} isDark={false}>
      {TABS.map((tab) => (
        <React.Fragment key={tab.key} />
      ))}
    </SwipeableTabs>
  );
  const pan = built[built.length - 1];
  if (!pan) throw new Error('the pager built no pan');
  return (pan as unknown as { handlers: PanHandlers }).handlers;
}

const touch = (x: number) => ({ allTouches: [{ absoluteX: x, absoluteY: 300, x, y: 100 }] });

function swipe(handlers: PanHandlers, fromX: number, toX: number, ...thenX: number[]): Manager {
  const mgr: Manager = { activate: jest.fn(), fail: jest.fn() };
  handlers.onTouchesDown?.(touch(fromX), mgr);
  for (const x of [fromX + (toX - fromX) / 4, toX, ...thenX]) {
    handlers.onTouchesMove?.(touch(x), mgr);
  }
  return mgr;
}

const mockHeldByWorklets: ((...args: unknown[]) => unknown)[] = [];

const mockGestures: GestureType[] = [];

const TABSSwipeableTabsGestureRetention = [
  { key: 'kettle', label: 'Kettle' },
  { key: 'teapot', label: 'Teapot' },
];

class ScreenData {
  samples = new Array(1000).fill(0);
}

function swipeToNext() {
  const pan = mockGestures[mockGestures.length - 1];
  const handlers = pan.handlers as unknown as {
    onUpdate: (e: object) => void;
    onEnd: (e: object, success: boolean) => void;
  };
  act(() => {
    handlers.onUpdate({ translationX: -300 });
    handlers.onEnd({ velocityX: -1000 }, true);
  });
}

function mountScreen(onTabChange: (key: string) => void) {
  return render(
    <SwipeableTabs
      tabs={TABSSwipeableTabsGestureRetention}
      activeTab="kettle"
      onTabChange={onTabChange}
      isDark={false}
    >
      <Text>boiling water</Text>
      <Text>steeping leaves</Text>
    </SwipeableTabs>
  );
}

function mountHoldingData() {
  const data = new ScreenData();
  const view = mountScreen((key) => {
    data.samples[0] = key.length;
  });
  return { view, data: new WeakRef(data) };
}

const TABSSwipeableTabsHiddenPages = [
  { key: 'kettle', label: 'Kettle' },
  { key: 'teapot', label: 'Teapot' },
  { key: 'saucer', label: 'Saucer' },
];

function pager(activeTab: string, lazy = false) {
  return (
    <SwipeableTabs
      tabs={TABSSwipeableTabsHiddenPages}
      activeTab={activeTab}
      onTabChange={jest.fn()}
      isDark={false}
      lazy={lazy}
    >
      <Text>boiling water</Text>
      <Text>steeping leaves</Text>
      <Text>catching drips</Text>
    </SwipeableTabs>
  );
}

const visible = { includeHiddenElements: false } as const;

const TABSSwipeableTabsLabels = [
  { key: 'insights', label: 'Insights' },
  { key: 'strength', label: 'Strength' },
  { key: 'routes', label: 'Routes' },
  { key: 'sections', label: 'Sections' },
  { key: 'debug', label: 'Sync' },
];

function renderStrip() {
  return render(
    <SwipeableTabs
      tabs={TABSSwipeableTabsLabels}
      activeTab="insights"
      onTabChange={jest.fn()}
      isDark={false}
    >
      {TABSSwipeableTabsLabels.map((tab) => (
        <React.Fragment key={tab.key} />
      ))}
    </SwipeableTabs>
  );
}

const AVAILABLE = 750 - spacing.md * 2;

const PADDING = spacing.sm * 2;

const HIDDEN = { includeHiddenElements: true };

type Tab = {
  key: string;
  label: string;
};

function strip(tabs: Tab[], activeTab: string) {
  return (
    <SwipeableTabs tabs={tabs} activeTab={activeTab} onTabChange={jest.fn()} isDark={false}>
      {tabs.map((tab) => (
        <React.Fragment key={tab.key} />
      ))}
    </SwipeableTabs>
  );
}

function layoutEvent(width: number) {
  return { nativeEvent: { layout: { x: 0, y: 0, width, height: 20 } } };
}

async function renderStripSwipeableTabsOverflow(activeTab = 'one', tabs: Tab[] = TABS) {
  const utils = await render(strip(tabs, activeTab));
  const measure = async (widths: number[]) => {
    for (const [i, width] of widths.entries()) {
      await act(async () => {
        await fireEvent(
          utils.getByTestId(`tab-measure-${tabs[i].key}`, HIDDEN),
          'layout',
          layoutEvent(width)
        );
      });
    }
  };
  const hostWidth = async (width: number) => {
    await act(async () => {
      await fireEvent(utils.getByTestId('swipeable-tabs'), 'layout', layoutEvent(width));
    });
  };
  return { ...utils, measure, hostWidth };
}

const tabs = [
  { key: 'a', label: 'Alpha' },
  { key: 'b', label: 'Beta' },
];

const AA_TEXT = 4.5;

const AA_MARK = 3;

const TABSSwipeableTabsDarkLabel = [
  { key: 'one', label: 'One' },
  { key: 'two', label: 'Two' },
];

function renderStripSwipeableTabsDarkLabel(isDark: boolean) {
  return render(
    <SwipeableTabs
      tabs={TABSSwipeableTabsDarkLabel}
      activeTab="one"
      onTabChange={jest.fn()}
      isDark={isDark}
    >
      {TABSSwipeableTabsDarkLabel.map((tab) => (
        <React.Fragment key={tab.key} />
      ))}
    </SwipeableTabs>
  );
}

async function labelColour(isDark: boolean, key: string, label: string): Promise<string> {
  const { getByTestId } = await renderStripSwipeableTabsDarkLabel(isDark);
  return StyleSheet.flatten(within(getByTestId(`tab-${key}`)).getByText(label).props.style)
    .color as string;
}

const THEMES = [
  { name: 'light', isDark: false, palette: colors },
  { name: 'dark', isDark: true, palette: darkColors },
];

afterAll(settleVariants);

describe('swipeableTabsBackSwipe', () => {
  beforeAll(() => {
    useVariant('expo-haptics', 0);
    useVariant('react-native-reanimated', 0);
    useVariant('react-native-gesture-handler', 0);
  });

  /**
   * Scenario: on a pushed screen the tab pager took the rightward swipe at its
   * first tab and the swipe from the leading edge, so the system back swipe
   * never fired over it.
   *
   * Expected behaviour: the pager's pan fails those touches, leaving them to the
   * system, and still activates a swipe it can page with.
   */

  // The window is 750 wide under Jest.

  describe('the tab pager on a pushed screen', () => {
    afterEach(() => jest.restoreAllMocks());

    it('fails a rightward swipe at the first tab', async () => {
      const mgr = swipe(await renderPager('one'), MID, MID + 60);
      expect(mgr.fail).toHaveBeenCalled();
      expect(mgr.activate).not.toHaveBeenCalled();
    });

    it('fails a swipe that starts at the leading edge on a later tab', async () => {
      const mgr = swipe(await renderPager('two'), 6, 80);
      expect(mgr.fail).toHaveBeenCalled();
      expect(mgr.activate).not.toHaveBeenCalled();
    });

    it('activates a rightward swipe from mid-screen on a later tab', async () => {
      const mgr = swipe(await renderPager('two'), MID, MID + 60);
      expect(mgr.activate).toHaveBeenCalledTimes(1);
      expect(mgr.fail).not.toHaveBeenCalled();
    });

    vaultIt('activates a leftward swipe at the first tab', async () => {
      const mgr = swipe(await renderPager('one'), MID, MID - 60);
      expect(mgr.activate).toHaveBeenCalledTimes(1);
      expect(mgr.fail).not.toHaveBeenCalled();
    });

    vaultIt(
      'keeps a swipe it has taken when the finger turns back past where it began',
      async () => {
        const mgr = swipe(await renderPager('one'), MID, MID - 60, MID + 60);
        expect(mgr.activate).toHaveBeenCalledTimes(1);
        expect(mgr.fail).not.toHaveBeenCalled();
      }
    );

    vaultIt('keeps a swipe it has taken when a second finger lands', async () => {
      const handlers = await renderPager('one');
      const mgr = swipe(handlers, MID, MID - 60);
      const second = { absoluteX: 600, absoluteY: 300, x: 600, y: 100 };
      handlers.onTouchesDown?.({ allTouches: [touch(MID + 60).allTouches[0]!, second] }, mgr);
      handlers.onTouchesMove?.({ allTouches: [touch(MID + 60).allTouches[0]!, second] }, mgr);
      expect(mgr.activate).toHaveBeenCalledTimes(1);
      expect(mgr.fail).not.toHaveBeenCalled();
    });

    it('decides each touch afresh', async () => {
      const handlers = await renderPager('one');
      expect(swipe(handlers, MID, MID - 60).activate).toHaveBeenCalledTimes(1);
      expect(swipe(handlers, MID, MID + 60).fail).toHaveBeenCalled();
    });

    vaultIt('fails a leftward swipe at the last tab', async () => {
      const mgr = swipe(await renderPager('three'), MID, MID - 60);
      expect(mgr.fail).toHaveBeenCalled();
      expect(mgr.activate).not.toHaveBeenCalled();
    });
  });
});

describe('swipeableTabsGestureRetention', () => {
  beforeAll(() => {
    useVariant('expo-haptics', 1);
    useVariant('react-native-reanimated', 1);
    useVariant('react-native-gesture-handler', 1);
  });

  /**
   * Scenario: a worklet that calls back into JavaScript holds the function it
   * calls for as long as the UI runtime keeps the worklet, and that outlives the
   * screen. The pager's swipe handler held the screen's tab callback that way, so
   * every closed detail screen stayed reachable with everything it had read.
   *
   * Expected behaviour: a swipe still changes the tab while the pager is
   * mounted, and once it unmounts nothing a worklet holds reaches the screen.
   */

  // What the UI runtime keeps: every function a worklet hands to the JS thread.

  /** Stands in for everything a detail screen has read: its streams, its body. */

  /** Mounts a pager whose tab callback alone holds the screen's data. */

  beforeEach(() => {
    mockHeldByWorklets.length = 0;
    mockGestures.length = 0;
  });

  describe('the pager swipe and the screen behind it', () => {
    it('changes the tab on a swipe while mounted', () => {
      const onTabChange = jest.fn();
      mountScreen(onTabChange);

      swipeToNext();

      expect(onTabChange).toHaveBeenCalledWith('teapot');
    });

    it('calls the newest tab callback after the screen re-renders with another', () => {
      const first = jest.fn();
      const second = jest.fn();
      const view = mountScreen(first);
      view.rerender(
        <SwipeableTabs
          tabs={TABSSwipeableTabsGestureRetention}
          activeTab="kettle"
          onTabChange={second}
          isDark={false}
        >
          <Text>boiling water</Text>
          <Text>steeping leaves</Text>
        </SwipeableTabs>
      );

      swipeToNext();

      expect(first).not.toHaveBeenCalled();
      expect(second).toHaveBeenCalledWith('teapot');
    });

    it('stops reaching the screen once the pager unmounts', () => {
      const onTabChange = jest.fn();
      const view = mountScreen(onTabChange);
      swipeToNext();
      expect(mockHeldByWorklets.length).toBeGreaterThan(0);
      onTabChange.mockClear();

      view.unmount();
      for (const held of mockHeldByWorklets) held('teapot');

      expect(onTabChange).not.toHaveBeenCalled();
    });

    it('lets a closed screen be collected while the worklets keep their functions', async () => {
      const screenData = mountHoldingData();
      swipeToNext();

      screenData.view.unmount();
      // The gesture objects stand for the JS side, which unmounting releases.
      mockGestures.length = 0;
      await collectGarbage();

      expect(mockHeldByWorklets.length).toBeGreaterThan(0);
      expect(screenData.data.deref()).toBeUndefined();
    });
  });
});

describe('swipeableTabsHiddenPages', () => {
  beforeAll(() => {
    useVariant('expo-haptics', 1);
    useVariant('react-native-reanimated', 0);
    useVariant('react-native-gesture-handler', 0);
  });

  /**
   * Scenario: the pager lays every page side by side in one translated row, so a
   * page out of view is still on screen as far as the accessibility tree knows.
   * A screen reader swiping past the last element of one tab walks into the next
   * tab's content.
   *
   * Expected behaviour: only the active page is in the accessibility tree, and a
   * tab change moves that with it.
   */

  describe('the pager and the accessibility tree', () => {
    it('exposes the active page and hides the pages either side of it', () => {
      render(pager('teapot'));

      expect(screen.getByText('steeping leaves', visible)).toBeTruthy();
      expect(screen.queryByText('boiling water', visible)).toBeNull();
      expect(screen.queryByText('catching drips', visible)).toBeNull();
      // Hidden, not unmounted: a visited page keeps its state.
      expect(screen.getByText('catching drips', { includeHiddenElements: true })).toBeTruthy();
    });

    vaultIt('moves the exposed page with the active tab', () => {
      render(pager('teapot'));
      screen.rerender(pager('saucer'));

      expect(screen.getByText('catching drips', visible)).toBeTruthy();
      expect(screen.queryByText('steeping leaves', visible)).toBeNull();
    });

    it('hides a visited page that is out of view on a lazy pager', () => {
      render(pager('kettle', true));
      screen.rerender(pager('teapot', true));

      expect(screen.getByText('steeping leaves', visible)).toBeTruthy();
      expect(screen.queryByText('boiling water', visible)).toBeNull();
      expect(screen.queryByText('catching drips', { includeHiddenElements: true })).toBeNull();
    });

    it('mounts only the page a lazy pager opens on, not the first page as well', () => {
      render(pager('saucer', true));

      expect(screen.getByText('catching drips', visible)).toBeTruthy();
      expect(screen.queryByText('boiling water', { includeHiddenElements: true })).toBeNull();
      expect(screen.queryByText('steeping leaves', { includeHiddenElements: true })).toBeNull();
    });

    vaultIt('leaves the tab strip itself in the tree', () => {
      render(pager('teapot'));

      expect(screen.getAllByRole('tab', visible)).toHaveLength(3);
    });
  });
});

describe('swipeableTabsLabels', () => {
  beforeAll(() => {
    useVariant('expo-haptics', 0);
    useVariant('react-native-reanimated', 0);
    useVariant('react-native-gesture-handler', 0);
  });

  /**
   * Scenario: the tab strip lays its tabs out with `flex: 1` and draws each label
   * in a `Text` with no line limit, so a label wider than its share wraps. On the
   * Insights screen with the debug tab on, five tabs at 1080 wide rendered
   * "Insight" over "s", "Strengt" over "h" and "Section" over "s".
   *
   * Expected behaviour: a label that does not fit is truncated, not broken across
   * two lines mid-word. What the strip should do about not fitting at all, scroll
   * or shorten or drop to icons, is a wider question; a mid-word wrap is wrong
   * under every answer to it.
   */

  describe('the tab strip', () => {
    vaultIt.each(TABSSwipeableTabsLabels.map((t) => t.label))(
      'keeps %s on one line',
      async (label) => {
        const { getByText } = await renderStrip();

        expect(getByText(label).props.numberOfLines).toBe(1);
      }
    );

    it('holds every label to one line, however many tabs it is given', async () => {
      const { getByText } = await renderStrip();

      const wrapping = TABSSwipeableTabsLabels.filter(
        (t) => getByText(t.label).props.numberOfLines !== 1
      );

      expect(wrapping.map((t) => t.label)).toStrictEqual([]);
    });
  });

  describe('what a screen reader hears on a tab', () => {
    const BADGED = [
      { key: 'laps', label: 'Laps', count: 12 },
      { key: 'notes', label: 'Notes', count: 0 },
      { key: 'gear', label: 'Gear' },
    ];

    function renderBadged() {
      return render(
        <SwipeableTabs tabs={BADGED} activeTab="laps" onTabChange={jest.fn()} isDark={false}>
          {BADGED.map((tab) => (
            <React.Fragment key={tab.key} />
          ))}
        </SwipeableTabs>
      );
    }

    it('speaks the count the tab draws beside its name', () => {
      const { getByRole } = renderBadged();

      expect(getByRole('tab', { name: 'Laps, 12' })).toBeTruthy();
    });

    vaultIt('speaks the count, a zero included', () => {
      const { getByRole } = renderBadged();

      expect(getByRole('tab', { name: 'Notes, 0' })).toBeTruthy();
    });

    vaultIt('speaks only the name of a tab with no badge', () => {
      const { getByRole } = renderBadged();

      expect(getByRole('tab', { name: 'Gear' })).toBeTruthy();
    });
  });
});

describe('swipeableTabsOverflow', () => {
  beforeAll(() => {
    useVariant('expo-haptics', 0);
    useVariant('react-native-reanimated', 0);
    useVariant('react-native-gesture-handler', 0);
  });

  /**
   * Scenario: a label wider than its equal share of the strip ended in an
   * ellipsis, so on a narrow phone in a long locale the tab could not be read.
   * A tab measured in the visible row reports the width it was squeezed to, and
   * the selected tab's heavier weight made a borderline strip flip between
   * equal shares and scrolling as the selection moved.
   *
   * Expected behaviour: each tab is measured in a hidden row nothing constrains,
   * at the selected weight. While every tab fits its share the tabs stay equal;
   * once one does not, the strip scrolls with each tab sized to its measured
   * width, the indicator takes the active tab's width, and no label is truncated.
   */

  // The window is 750 wide under Jest, so the strip has 750 - 2 * spacing.md to share.

  // The measuring row is hidden from screen readers, which the default queries skip.

  describe('the tab strip when labels are measured', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('keeps equal tabs and no scroller while every label fits its share', async () => {
      const { measure, queryByTestId, getByTestId } = await renderStripSwipeableTabsOverflow();

      await measure([60, 50, 60]);

      expect(queryByTestId('tab-strip-scroll')).toBeNull();
      expect(StyleSheet.flatten(getByTestId('tab-one').props.style).width).toBe(AVAILABLE / 3);
    });

    it('fills the row, giving every tab an equal gain, when one label is past its share', async () => {
      const { measure, queryByTestId, getByTestId } = await renderStripSwipeableTabsOverflow();
      const wide = AVAILABLE / TABS.length + 40;

      await measure([60, wide, 60]);

      expect(queryByTestId('tab-strip-scroll')).toBeNull();
      const width = (key: string) =>
        StyleSheet.flatten(getByTestId(`tab-${key}`).props.style).width as number;
      const gain = (AVAILABLE - (60 + 60 + wide + PADDING * 3)) / 3;
      expect(width('one') + width('two') + width('three')).toBeCloseTo(AVAILABLE);
      expect(Math.abs(width('two') - (wide + PADDING + gain))).toBeLessThan(1);
      expect(Math.abs(width('one') - (60 + PADDING + gain))).toBeLessThan(1);
    });

    it('scrolls, with tabs sized to their labels, only when shrinking to the floor cannot fit', async () => {
      const { measure, getByTestId } = await renderStripSwipeableTabsOverflow();
      const wide = AVAILABLE;

      await measure([wide, wide, wide]);

      expect(getByTestId('tab-strip-scroll')).toBeTruthy();
      expect(StyleSheet.flatten(getByTestId('tab-two').props.style).width).toBe(wide + PADDING);
    });

    it('shrinks every label by one factor when the labels just exceed the row', async () => {
      const { measure, queryByTestId, getByTestId } = await renderStripSwipeableTabsOverflow();
      const each = AVAILABLE / 3 + 20 - PADDING;

      await measure([each, each, each]);

      expect(queryByTestId('tab-strip-scroll')).toBeNull();
      const sizes = TABS.map(
        (tab) =>
          StyleSheet.flatten(within(getByTestId(`tab-${tab.key}`)).getByText(tab.label).props.style)
            .fontSize as number
      );
      expect(sizes[0]).toBeLessThan(typography.bodySmallBold.fontSize);
      expect(new Set(sizes).size).toBe(1);
    });

    it.each([2.625, 2.75, 3.5])(
      'keeps the same layout and room for the semibold label as each Fitness tab is selected at density %s',
      async (density) => {
        jest.spyOn(PixelRatio, 'get').mockReturnValue(density);
        const fitness: Tab[] = [
          { key: 'calendar', label: 'Calendar' },
          { key: 'fitness', label: 'Fitness' },
          { key: 'performance', label: 'Performance' },
          { key: 'trends', label: 'Trends' },
        ];
        const natural = [70.3, 52.7, 91.9, 48.1];
        const { measure, getByTestId, queryByTestId, rerender } =
          await renderStripSwipeableTabsOverflow('calendar', fitness);
        await measure(natural);

        for (const active of fitness) {
          await rerender(strip(fitness, active.key));
          expect(queryByTestId('tab-strip-scroll')).toBeNull();
          fitness.forEach((tab, i) => {
            const width = StyleSheet.flatten(getByTestId(`tab-${tab.key}`).props.style)
              .width as number;
            expect(width).toBeGreaterThanOrEqual(natural[i] + PADDING);
          });
        }
        jest.restoreAllMocks();
      }
    );

    it('keeps equal tabs until every label is measured, even when the measured one is too wide', async () => {
      const { measure, queryByTestId } = await renderStripSwipeableTabsOverflow();

      await measure([AVAILABLE / TABS.length + 40]);

      expect(queryByTestId('tab-strip-scroll')).toBeNull();
    });

    vaultIt('gives the indicator the active tab width in the scrolling strip', async () => {
      const { measure, getByTestId } = await renderStripSwipeableTabsOverflow('two');
      const wide = AVAILABLE;

      await measure([wide, wide, wide]);
      await act(() => advanceAnimationByTime(300));

      expect(flattenStyle(getAnimatedStyle(getByTestId('tab-indicator'))).width).toBe(
        wide + PADDING
      );
    });

    it('never limits a label to a line that can cut it off', async () => {
      const { measure, getByTestId } = await renderStripSwipeableTabsOverflow();

      await measure([60, AVAILABLE, 60]);

      const label = within(getByTestId('tab-two')).getByText('Beta');
      expect(label.props.ellipsizeMode).toBeUndefined();
      expect(label.props.numberOfLines).toBe(1);
      expect(StyleSheet.flatten(label.props.style).flexShrink).not.toBe(1);
    });

    vaultIt('measures every tab at the selected weight, whichever tab is selected', async () => {
      const { getByTestId, rerender } = await renderStripSwipeableTabsOverflow('one');
      const measuredWeights = () =>
        TABS.map(
          (tab) =>
            StyleSheet.flatten(
              within(getByTestId(`tab-measure-${tab.key}`, HIDDEN)).getByText(tab.label, HIDDEN)
                .props.style
            ).fontWeight
        );

      const whenFirst = measuredWeights();
      await rerender(strip(TABS, 'two'));

      expect(whenFirst).toStrictEqual(TABS.map(() => typography.bodySmallBold.fontWeight));
      expect(measuredWeights()).toStrictEqual(whenFirst);
    });

    it('keeps a borderline strip in the same layout when the selection moves', async () => {
      const { measure, queryByTestId, rerender } = await renderStripSwipeableTabsOverflow('one');

      await measure([AVAILABLE / TABS.length - PADDING, 60, 60]);
      const before = queryByTestId('tab-strip-scroll');
      await rerender(strip(TABS, 'two'));

      expect(before).toBeNull();
      expect(queryByTestId('tab-strip-scroll')).toBeNull();
    });

    vaultIt('hides the measuring row from touch and from screen readers', async () => {
      const { getByTestId } = await renderStripSwipeableTabsOverflow();

      const row = getByTestId('tab-measure-row', HIDDEN);

      expect(row.props.pointerEvents).toBe('none');
      expect(row.props.importantForAccessibility).toBe('no-hide-descendants');
      expect(row.props.accessibilityElementsHidden).toBe(true);
      expect(StyleSheet.flatten(row.props.style).opacity).toBe(0);
    });

    it.each([1.3, 2])(
      'gives every long label at least its measured width on a 360 wide phone at %s times text',
      async (fontScale) => {
        const tabs: Tab[] = [
          { key: 'insights', label: 'Erkenntnisse' },
          { key: 'training', label: 'Trainingsbelastung' },
          { key: 'routes', label: 'Streckenabschnitte' },
        ];
        // A label at about 7 points a character at 1x, scaled with the text.
        const natural = tabs.map((tab) => Math.round(tab.label.length * 7 * fontScale));
        const { measure, hostWidth, getByTestId } = await renderStripSwipeableTabsOverflow(
          'insights',
          tabs
        );

        await hostWidth(360);
        await measure(natural);

        expect(getByTestId('tab-strip-scroll')).toBeTruthy();
        const short = tabs.flatMap((tab, i) => {
          const width = StyleSheet.flatten(getByTestId(`tab-${tab.key}`).props.style).width;
          return width >= natural[i] + PADDING ? [] : [`${tab.label} ${width}`];
        });
        expect(short).toStrictEqual([]);
        for (const tab of tabs) {
          const label = within(getByTestId(`tab-${tab.key}`)).getByText(tab.label);
          expect(label.props.ellipsizeMode).toBeUndefined();
          expect(StyleSheet.flatten(label.props.style).flexShrink).not.toBe(1);
        }
      }
    );

    vaultIt('fades the trailing edge of a scrolling strip into the page', async () => {
      const { measure, queryByTestId } = await renderStripSwipeableTabsOverflow();

      expect(queryByTestId('tab-strip-fade')).toBeNull();
      await measure([AVAILABLE, AVAILABLE, AVAILABLE]);

      expect(queryByTestId('tab-strip-fade')).toBeTruthy();
    });
  });
});

vaultDescribe('swipeableTabsNoStrip', () => {
  beforeAll(() => {
    useVariant('expo-haptics', 2);
    useVariant('react-native-reanimated', 0);
    useVariant('react-native-gesture-handler', 0);
  });

  /**
   * Scenario: a pager that pages on its own, a card carousel with its own dots, draws no strip of
   * tabs. Expected behaviour: with the strip off no tab, indicator or measuring row is drawn, and
   * the pages and the active page's exposure are unchanged.
   */

  describe('SwipeableTabs without its strip', () => {
    it('draws the pages and no tabs', () => {
      render(
        <SwipeableTabsSwipeableTabsNoStrip
          tabs={tabs}
          activeTab="b"
          onTabChange={jest.fn()}
          isDark={false}
          showTabBar={false}
        >
          {[<Text key="a">first page</Text>, <Text key="b">second page</Text>]}
        </SwipeableTabsSwipeableTabsNoStrip>
      );
      expect(screen.getByTestId('tab-page-a', { includeHiddenElements: true })).toBeTruthy();
      expect(screen.getByTestId('tab-page-b')).toBeTruthy();
      expect(screen.queryByTestId('tab-a')).toBeNull();
      expect(screen.queryByTestId('tab-indicator')).toBeNull();
      expect(screen.queryByTestId('tab-measure-row')).toBeNull();
    });

    it('keeps the strip by default', () => {
      render(
        <SwipeableTabsSwipeableTabsNoStrip
          tabs={tabs}
          activeTab="a"
          onTabChange={jest.fn()}
          isDark={false}
        >
          {[<Text key="a">first page</Text>, <Text key="b">second page</Text>]}
        </SwipeableTabsSwipeableTabsNoStrip>
      );
      expect(screen.getByTestId('tab-indicator')).toBeTruthy();
    });
  });
});

vaultDescribe('swipeableTabsDarkLabel', () => {
  beforeAll(() => {
    useVariant('expo-haptics', 0);
    useVariant('react-native-reanimated', 0);
    useVariant('react-native-gesture-handler', 0);
  });

  /**
   * Scenario: the active tab label was drawn in the light theme's link teal in
   * both themes, `#00796B` on `#0D0D0F`, 3.65:1, and later in the link colour,
   * which marks a link rather than a selected place.
   *
   * Expected behaviour: the selected label is the primary text and clears 4.5:1
   * on the page, the others are the secondary text, and the indicator is the on
   * role at the tab indicator stroke and holds 3:1 on the page, in both themes.
   */

  describe('the tab strip ink', () => {
    it.each(THEMES)(
      'draws the selected label in the primary text in the $name theme',
      async (theme) => {
        const colour = await labelColour(theme.isDark, 'one', 'One');

        expect(colour).toBe(theme.palette.textPrimary);
        expect(contrastRatio(colour, theme.palette.surfacePage)).toBeGreaterThanOrEqual(AA_TEXT);
      }
    );

    it.each(THEMES)(
      'draws the other labels in the secondary text in the $name theme',
      async (theme) => {
        expect(await labelColour(theme.isDark, 'two', 'Two')).toBe(theme.palette.textSecondary);
      }
    );

    it.each(THEMES)(
      'draws the indicator in the on role at the tab stroke, 3:1 on the page, in the $name theme',
      async (theme) => {
        const { getByTestId } = await renderStripSwipeableTabsDarkLabel(theme.isDark);
        const style = StyleSheet.flatten(getByTestId('tab-indicator').props.style);

        expect(style.backgroundColor).toBe(theme.palette.controlOn);
        expect(style.height).toBe(stroke.three);
        expect(
          contrastRatio(style.backgroundColor as string, theme.palette.surfacePage)
        ).toBeGreaterThanOrEqual(AA_MARK);
      }
    );
  });
});
