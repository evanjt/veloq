import React from 'react';
import { Keyboard, StyleSheet } from 'react-native';
import { act, fireEvent, render, within, type RenderResult } from '@testing-library/react-native';
import { createGestureController } from 'react-native-gesture-handler/jest-utils';
import { SafeAreaInsetsContext, SafeAreaProvider } from 'react-native-safe-area-context';
import { PaperProvider } from 'react-native-paper';
import { type FfiMapEmptyReason, FfiMapEmptyReason_Tags, FfiSourceKind } from 'veloqrs';

import MapScreen from '@/app/(tabs)/map';
import { RecordingReturnPill } from '@/features/recording/components/RecordingReturnPill';
import { useRecordingStore } from '@/features/recording/stores/RecordingStore';
import { mapControlColumnBottom } from '@/features/maps/lib/filterSheet';
import { getPeriodStart } from '@/features/maps/lib/mapPeriod';
import { useAuthStore } from '@/shared/app/AuthStore';
import { useMapSheetCreditStore } from '@/shared/app/mapSheetCredit';
import { formatDistance, formatDuration } from '@/shared/format/format';
import { BottomPillStack } from '@/shared/ui/BottomPillStack';
import { useBottomPills } from '@/shared/ui/bottomPills';
import { TAB_BAR_HEIGHT } from '@/shared/ui/tabBarClearance';
import { darkColors, spacing, typography } from '@/theme';
import { passFrames, renderStaged } from '../__shared__/stagedRender';
import { advanceAnimationByTime, getAnimatedStyle } from '../__shared__/reanimatedJest';
import {
  chooseMapScreen,
  mapScreenState,
  MOCK_CREDIT,
  mockLogScreenRender,
  mockMapView,
  mockNavigateTo,
  mockOpenHistoryRange,
  mockPinnedNow,
  mockTranslate,
  mockUseMap,
  setTabFocused,
} from '../__shared__/mapScreenHarness';
import { holdSources } from '../__shared__/librarySources';

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub'));
jest.mock('react-i18next', () => require('../__shared__/mapScreenHarness').i18nMock());
jest.mock('expo-router', () => require('../__shared__/mapScreenHarness').expoRouterMock());
jest.mock('react-native-safe-area-context', () =>
  require('../__shared__/mapScreenHarness').safeAreaMock()
);
jest.mock('react-native-webview', () =>
  require('../__shared__/mapScreenHarness').mapScreenModule('react-native-webview')
);
jest.mock('expo-location', () => require('../__shared__/mapScreenHarness').expoLocationMock());
jest.mock('@/features/maps', () =>
  require('../__shared__/mapScreenHarness').mapScreenModule('@/features/maps')
);
jest.mock('@/features/maps/hooks/useEngineMapActivities', () =>
  require('../__shared__/mapScreenHarness').mapScreenModule(
    '@/features/maps/hooks/useEngineMapActivities'
  )
);
jest.mock('@/features/settings/stores/MapPreferencesContext', () =>
  require('../__shared__/mapScreenHarness').mapScreenModule(
    '@/features/settings/stores/MapPreferencesContext'
  )
);
jest.mock('@/features/routes', () =>
  require('../__shared__/mapScreenHarness').mapScreenModule('@/features/routes')
);
// The sliders' own drag and commit are covered with the feed's; the stand-in keeps the props the
// screen hands them, so a test commits a range the way a released handle does.
type MockSliderProps = {
  testIDPrefix: string;
  span: unknown;
  range: unknown;
  onRange: (range: unknown) => void;
  onDistance: (range: unknown) => void;
  onDuration: (range: unknown) => void;
  onClimb: (range: unknown) => void;
  onClimbPerKm: (range: unknown) => void;
  climb: unknown;
  climbPerKm: unknown;
};
const mockSliders = { props: {} as MockSliderProps };
const mockSliderSpan = {
  oldestTs: 1_600_000_000,
  newestTs: 1_760_000_000,
  minDistance: 1_000,
  maxDistance: 101_000,
  minMovingTime: 600,
  maxMovingTime: 36_000,
  figures: [
    { figure: 0, min: 0, max: 3_000 },
    { figure: 14, min: 0, max: 80 },
  ],
};
jest.mock('@/features/activity', () => ({
  ...jest.requireActual('@/features/activity/lib/feedFilter'),
  useFeedFilterBounds: () => ({ data: mockSliderSpan }),
  FilterSliders: (props: MockSliderProps) => {
    mockSliders.props = props;
    return require('react').createElement(require('react-native').View, {
      testID: `${props.testIDPrefix}-date-button`,
    });
  },
  useActivities: () => ({ isError: false, refetch: jest.fn() }),
  useActivityBoundsCache: () => ({
    isReady: true,
    cacheStats: { oldestDate: null, newestDate: null },
  }),
}));
jest.mock('@/shared/app', () =>
  require('../__shared__/mapScreenHarness').mapScreenModule('@/shared/app')
);
jest.mock('@/shared/app/useTheme', () =>
  require('../__shared__/mapScreenHarness').mapScreenModule('@/shared/app/useTheme')
);
jest.mock('@/shared/app/AuthStore', () =>
  require('../__shared__/mapScreenHarness').mapScreenModule('@/shared/app/AuthStore')
);
jest.mock('@/shared/app/SyncDateRangeStore', () =>
  require('../__shared__/mapScreenHarness').mapScreenModule('@/shared/app/SyncDateRangeStore')
);
jest.mock('@/shared/app/navigation', () =>
  require('../__shared__/mapScreenHarness').mapScreenModule('@/shared/app/navigation')
);
jest.mock('@/shared/app/historyRange', () =>
  require('../__shared__/mapScreenHarness').mapScreenModule('@/shared/app/historyRange')
);
jest.mock('@/shared/debug/renderTimer', () =>
  require('../__shared__/mapScreenHarness').mapScreenModule('@/shared/debug/renderTimer')
);
jest.mock('@/shared/ui', () =>
  require('../__shared__/mapScreenHarness').mapScreenModule('@/shared/ui')
);

// Each block starts on the stores as a fresh screen finds them: the pills' cover, a ride under
// way, the signed-in athlete and the basemap credit all outlive a render.
beforeEach(() => {
  const auth = jest.requireActual<{ useAuthStore: typeof useAuthStore }>('@/shared/app/AuthStore');
  auth.useAuthStore.setState(auth.useAuthStore.getInitialState(), true);
  useBottomPills.setState(useBottomPills.getInitialState(), true);
  useRecordingStore.getState().reset();
  useMapSheetCreditStore.setState(useMapSheetCreditStore.getInitialState(), true);
});

/**
 * Scenario: the Map tab credits its basemap, with the filter sheet over the map.
 * Expected behaviour: the credit is a line inside the sheet under its handle, with no bar
 * drawn over the map, themed by the app rather than the basemap. The map's popups clear the
 * sheet, its credit line included, as measured, and the sheet never grows past the space under
 * the map's top controls.
 */
vaultDescribe('map tab attribution', () => {
  // The raised rows are hidden from screen readers while the sheet is lowered, which the default
  // queries skip.
  const HIDDEN = { includeHiddenElements: true };

  async function layOut(view: RenderResult, testID: string, height: number) {
    await act(async () => {
      await fireEvent(view.getByTestId(testID, HIDDEN), 'layout', {
        nativeEvent: { layout: { x: 0, y: 0, width: 400, height } },
      });
    });
  }

  const sheetHeight = (view: RenderResult) =>
    getAnimatedStyle(view.getByTestId('map-filter-sheet')).height as number;

  beforeEach(() => chooseMapScreen('attribution'));
  afterEach(() => jest.useRealTimers());

  it('credits the basemap once, as a line in the sheet with no bar over the map', async () => {
    const view = await renderStaged(<MapScreen />);
    expect(view.queryAllByTestId('map-attribution-bar')).toHaveLength(0);
    expect(view.getAllByText(MOCK_CREDIT)).toHaveLength(1);
    expect(view.getByTestId('map-attribution-text').props.children).toBe(MOCK_CREDIT);
  });

  it('draws the credit under the handle inside the sheet, so a drag moves both in one layout', async () => {
    const view = await renderStaged(<MapScreen />);
    jest.useFakeTimers();
    await layOut(view, 'map-filter-lowered', 140);
    const body = within(view.getByTestId('map-filter-sheet')).getByTestId('map-filter-sheet-body');
    expect(within(body).getByTestId('map-filter-handle')).toBeTruthy();
    const credit = within(body).getByTestId('map-sheet-credit');
    expect(within(credit).getByTestId('map-attribution-text').props.children).toBe(MOCK_CREDIT);
    expect(
      within(view.getByTestId('map-filter-scroll')).queryByTestId('map-sheet-credit')
    ).toBeNull();
    // Nothing of the credit's own animates: it moves only because the sheet does.
    expect(getAnimatedStyle(credit)).toEqual({});

    const lowered = sheetHeight(view);
    await layOut(view, 'map-filter-lowered', 360);
    act(() => advanceAnimationByTime(400));
    expect(sheetHeight(view)).toBe(lowered + 220);
  });

  it("keeps the sheet's top corners rounded, with no credit drawn over the map", async () => {
    const view = await renderStaged(<MapScreen />);
    const body = StyleSheet.flatten(view.getByTestId('map-filter-sheet-body').props.style);
    const radius = body.borderTopLeftRadius as number;
    expect(radius).toBeGreaterThan(0);
    expect(body.borderTopRightRadius).toBe(radius);
    expect(body.overflow).toBe('hidden');
    expect(view.queryByTestId('map-attribution')).toBeNull();
    expect(view.getByTestId('map-attribution-text').props.numberOfLines).toBeUndefined();
  });

  it('hands the map the sheet with its credit line included, as the line is measured', async () => {
    const view = await renderStaged(<MapScreen />);
    jest.useFakeTimers();
    await layOut(view, 'map-sheet-credit', 40);
    await layOut(view, 'map-filter-lowered', 140);
    const lowered = sheetHeight(view);
    expect(mapScreenState.mapClearance).toBe(lowered);

    await layOut(view, 'map-sheet-credit', 64);
    act(() => advanceAnimationByTime(400));
    expect(sheetHeight(view)).toBe(lowered + 24);
    expect(mapScreenState.mapClearance).toBe(lowered + 24);

    await fireEvent.press(view.getByTestId('map-filter-handle'));
    await layOut(view, 'map-filter-raised', 320);
    await act(async () => advanceAnimationByTime(400));
    expect(sheetHeight(view)).toBe(lowered + 24 + 320);
    expect(mapScreenState.mapClearance).toBe(lowered + 24 + 320);
  });

  it('bounds the raised sheet by the space under the top controls', async () => {
    const view = await renderStaged(<MapScreen />);
    await fireEvent(view.getByTestId('map-screen'), 'layout', {
      nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 600 } },
    });
    await fireEvent.press(view.getByTestId('map-filter-handle'));

    const sheetStyle = StyleSheet.flatten(view.getByTestId('map-filter-sheet').props.style);
    expect(sheetStyle.maxHeight).toBeGreaterThan(0);
    expect(sheetStyle.maxHeight).toBeLessThan(600);
    expect(view.getByTestId('map-filter-scroll')).toBeTruthy();
  });

  it('themes the bar by the app, not by the basemap drawn under it', async () => {
    mapScreenState.basemapDark = false;
    mapScreenState.appDark = true;
    const darkAppOnLightMap = await renderStaged(<MapScreen />);
    expect(
      StyleSheet.flatten(darkAppOnLightMap.getByTestId('map-attribution-text').props.style).color
    ).toBe(darkColors.textSecondary);
    darkAppOnLightMap.unmount();

    mapScreenState.basemapDark = true;
    mapScreenState.appDark = false;
    const lightAppOnDarkMap = await renderStaged(<MapScreen />);
    expect(
      StyleSheet.flatten(lightAppOnDarkMap.getByTestId('map-attribution-text').props.style).color
    ).not.toBe(darkColors.textSecondary);
  });
});

/**
 * Scenario: on the Map tab the filter sheet covers the foot of the screen, and raised it grows
 * well past any fixed offset, while a ride waits for review and the terrain page falls back.
 *
 * Expected behaviour: the tab reports the sheet and its credit as the stack's cover while it is
 * in front, so the recording pill sits above the measured sheet and the terrain notice above the
 * pill, and the cover goes when the tab does.
 */
vaultDescribe('the map tab bottom pills', () => {
  type Rendered = Awaited<ReturnType<typeof render>>;

  const SHEET = 380;

  function bottomOf(view: Rendered, id: string) {
    return StyleSheet.flatten(view.getByTestId(id).props.style).bottom as number;
  }

  function sheetHeight(view: Rendered) {
    return getAnimatedStyle(view.getByTestId('map-filter-sheet')).height as number;
  }

  // The raised rows are hidden from screen readers while the sheet is lowered, which the default
  // queries skip.
  async function layOut(view: Rendered, id: string, height: number) {
    await act(() =>
      fireEvent(view.getByTestId(id, { includeHiddenElements: true }), 'layout', {
        nativeEvent: { layout: { x: 0, y: 0, width: 400, height } },
      })
    );
  }

  function mapTab() {
    return (
      <>
        <MapScreen />
        <BottomPillStack pills={{ recording: <RecordingReturnPill />, tour: null }} />
      </>
    );
  }

  beforeEach(() => {
    chooseMapScreen('bottomPills');
    useBottomPills.setState({ heights: {}, covers: {} });
    useRecordingStore.getState().reset();
    useAuthStore.setState({ athleteId: 'i1', isAuthenticated: true });
    useRecordingStore.getState().startRecording('Ride', 'gps');
  });
  afterEach(() => jest.useRealTimers());

  it('stacks the recording pill over the measured sheet and the terrain notice over the pill', async () => {
    const view = await render(mapTab());
    await layOut(view, 'map-filter-lowered', SHEET);
    await layOut(view, 'bottom-pill-recording', 44);
    await layOut(view, 'bottom-pill-terrain', 40);

    const ride = bottomOf(view, 'bottom-pill-recording');
    expect(sheetHeight(view)).toBeGreaterThan(SHEET);
    expect(ride).toBeGreaterThanOrEqual(sheetHeight(view) + spacing.md);
    expect(bottomOf(view, 'bottom-pill-terrain')).toBe(ride + 44 + spacing.xs);
  });

  it('sets the terrain notice above the sheet with no pill below it', async () => {
    useRecordingStore.getState().reset();
    const view = await render(mapTab());
    await layOut(view, 'map-filter-lowered', SHEET);
    await layOut(view, 'bottom-pill-terrain', 40);

    expect(bottomOf(view, 'bottom-pill-terrain')).toBeGreaterThanOrEqual(
      sheetHeight(view) + spacing.md
    );
  });

  it('follows the sheet as it is raised, once it settles', async () => {
    jest.useFakeTimers();
    const view = await render(mapTab());
    await layOut(view, 'map-filter-lowered', 140);
    await layOut(view, 'map-filter-raised', 320);
    await layOut(view, 'bottom-pill-recording', 44);
    const lowered = bottomOf(view, 'bottom-pill-recording');

    await fireEvent.press(view.getByTestId('map-filter-handle'));
    await act(async () => advanceAnimationByTime(400));
    expect(bottomOf(view, 'bottom-pill-recording')).toBe(lowered + 320);
  });

  it('reports no cover while the tab is not in front', async () => {
    mapScreenState.focused = false;
    const view = await render(mapTab());
    await layOut(view, 'map-filter-lowered', SHEET);

    expect(useBottomPills.getState().covers).toEqual({});
  });

  it('drops its cover when the tab goes', async () => {
    const view = await render(<MapScreen />);
    await layOut(view, 'map-filter-lowered', SHEET);
    expect(Object.keys(useBottomPills.getState().covers)).toHaveLength(1);

    await view.unmount();
    expect(useBottomPills.getState().covers).toEqual({});
  });
});

/**
 * Scenario: the Map tab's filter sheet is raised, the athlete types in the name search, and the
 * keyboard comes up over the foot of the screen.
 *
 * Expected behaviour: the raised sheet never reaches the map's control column, the keyboard lifts
 * the sheet clear of itself and caps it so the field stays above the keyboard, and choosing a
 * search result dismisses the keyboard and lowers the sheet over the chosen activity.
 */
describe('the Map tab filter sheet, raised', () => {
  const SCREEN_HEIGHT = 844;
  const INSET_TOP = 0;
  const KEYBOARD_HEIGHT = 300;

  type KeyboardListener = (event: { endCoordinates: { height: number; screenY: number } }) => void;

  let keyboardListeners: Record<string, KeyboardListener> = {};

  async function layOut(view: Awaited<ReturnType<typeof render>>, id: string, height: number) {
    await act(() =>
      fireEvent(view.getByTestId(id, { includeHiddenElements: true }), 'layout', {
        nativeEvent: { layout: { x: 0, y: 0, width: 400, height } },
      })
    );
  }

  async function mountTab() {
    const view = await render(<MapScreen />);
    await act(() =>
      fireEvent(view.getByTestId('map-screen'), 'layout', {
        nativeEvent: { layout: { x: 0, y: 0, width: 400, height: SCREEN_HEIGHT } },
      })
    );
    await layOut(view, 'map-filter-lowered', 140);
    await layOut(view, 'map-filter-raised', 900);
    return view;
  }

  function sheetStyle(view: Awaited<ReturnType<typeof render>>) {
    return StyleSheet.flatten(view.getByTestId('map-filter-sheet').props.style);
  }

  function sheetHeight(view: Awaited<ReturnType<typeof render>>) {
    return getAnimatedStyle(view.getByTestId('map-filter-sheet')).height as number;
  }

  async function raiseSheet(view: Awaited<ReturnType<typeof render>>) {
    await fireEvent.press(view.getByTestId('map-filter-handle'));
    await act(async () => advanceAnimationByTime(400));
  }

  function showKeyboard(height: number) {
    act(() => {
      keyboardListeners.keyboardDidShow?.({
        endCoordinates: { height, screenY: SCREEN_HEIGHT - height },
      });
    });
  }

  beforeEach(() => {
    chooseMapScreen('filterSheetReach');
    jest.useFakeTimers();
    keyboardListeners = {};
    jest.spyOn(Keyboard, 'addListener').mockImplementation(((
      event: string,
      listener: KeyboardListener
    ) => {
      keyboardListeners[event] = listener;
      return { remove: () => undefined };
    }) as unknown as typeof Keyboard.addListener);
    jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('stops at the control column, so the column is never covered', async () => {
    const view = await mountTab();
    await raiseSheet(view);

    expect(sheetHeight(view)).toBe(SCREEN_HEIGHT - mapControlColumnBottom(INSET_TOP));
  });

  it('lifts clear of the keyboard by its height while the search has focus', async () => {
    const view = await mountTab();
    await raiseSheet(view);
    showKeyboard(KEYBOARD_HEIGHT);

    expect(sheetStyle(view).bottom).toBe(KEYBOARD_HEIGHT);
  });

  it('caps the raised sheet between the control column and the keyboard while it is up', async () => {
    const view = await mountTab();
    await raiseSheet(view);
    showKeyboard(KEYBOARD_HEIGHT);
    await act(async () => advanceAnimationByTime(400));

    expect(sheetHeight(view)).toBe(
      SCREEN_HEIGHT - mapControlColumnBottom(INSET_TOP) - KEYBOARD_HEIGHT
    );
  });

  it('lowers the sheet and dismisses the keyboard when a search result is chosen', async () => {
    const view = await mountTab();
    await raiseSheet(view);
    fireEvent.changeText(view.getByTestId('map-name-search-field'), 'a');
    expect(view.getByTestId('map-filter-handle').props.accessibilityState).toEqual(
      expect.objectContaining({ expanded: true })
    );

    await fireEvent.press(view.getByTestId('map-search-result-a1'));
    await act(async () => advanceAnimationByTime(400));

    expect(Keyboard.dismiss).toHaveBeenCalled();
    expect(view.getByTestId('map-filter-handle').props.accessibilityState).toEqual(
      expect.objectContaining({ expanded: false })
    );
  });
});

/**
 * Scenario: the athlete opens the Map tab for the first time.
 * Expected behaviour: the first commit carries the screen and its filter sheet
 * with no map page in it, and the map page mounts once on the following frame.
 * The screen stays mounted after that, so a return to the tab is not staged
 * again: the page is back in the commit that shows the tab, built once. The
 * ready marker a capture flow waits on appears with the map page, never with
 * the screen alone.
 */
vaultDescribe('the map tab on its first visit', () => {
  const METRICS = {
    frame: { x: 0, y: 0, width: 390, height: 844 },
    insets: { top: 47, left: 0, right: 0, bottom: 34 },
  };

  function screen() {
    return (
      <SafeAreaProvider initialMetrics={METRICS}>
        <MapScreen />
      </SafeAreaProvider>
    );
  }

  async function setFocused(focused: boolean): Promise<void> {
    await act(() => setTabFocused(focused));
  }

  beforeEach(() => chooseMapScreen('firstVisit'));

  it('commits the screen and its sheet first and mounts the map page on the next frame', async () => {
    const view = await render(screen());

    expect(view.getByTestId('map-screen')).toBeTruthy();
    expect(view.getByTestId('map-filter-sheet')).toBeTruthy();
    expect(view.queryByTestId('map-page', { includeHiddenElements: true })).toBeNull();
    expect(mapScreenState.pageMounts).toBe(0);

    await passFrames();
    expect(view.getByTestId('map-page', { includeHiddenElements: true })).toBeTruthy();
    expect(mapScreenState.pageMounts).toBe(1);
    expect(mapScreenState.pageHtml).toHaveLength(1);
    expect(mapScreenState.pageHtml[0]).toContain('<html');
    await view.unmount();
  });

  it('does not stage the page again when the kept-mounted screen is shown a second time', async () => {
    const view = await render(screen());
    await passFrames();
    expect(mapScreenState.pageMounts).toBe(1);

    await setFocused(false);
    expect(view.queryByTestId('map-page', { includeHiddenElements: true })).toBeNull();

    await setFocused(true);
    expect(view.getByTestId('map-page', { includeHiddenElements: true })).toBeTruthy();
    expect(mapScreenState.pageMounts).toBe(2);

    await passFrames();
    expect(mapScreenState.pageMounts).toBe(2);
    await view.unmount();
  });

  it('shows the map ready marker only once the map page has mounted', async () => {
    const view = await render(screen());
    expect(view.getByTestId('map-screen')).toBeTruthy();
    expect(view.queryByTestId('regional-map-ready', { includeHiddenElements: true })).toBeNull();

    await passFrames();
    expect(view.getByTestId('regional-map-ready', { includeHiddenElements: true })).toBeTruthy();
    await view.unmount();
  });

  it('keeps the map ready marker in the native hierarchy with a size a flow can see', async () => {
    const view = await render(screen());
    await passFrames();
    const marker = view.getByTestId('regional-map-ready', { includeHiddenElements: true });
    // Android flattens an empty view away, and a flow never finds a view with no area.
    expect(marker.props.collapsable).toBe(false);
    expect(StyleSheet.flatten(marker.props.style)).toMatchObject({
      position: 'absolute',
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
    });
    await view.unmount();
  });
});

describe('the map tab over its library read', () => {
  const mockRefetchMapRead = jest.fn();
  // The period list opens on the popup's portal.
  const mapScreen = () => (
    <PaperProvider>
      <MapScreen />
    </PaperProvider>
  );

  // The raised rows are hidden from screen readers while the sheet is lowered, which the default
  // queries skip.
  const HIDDEN = { includeHiddenElements: true };

  const DISTANCE = { low: 20_000, high: 60_000 };
  const DURATION = { low: 3_600, high: 10_800 };
  const DISTANCE_NAME = `${formatDistance(DISTANCE.low, true)}–${formatDistance(DISTANCE.high, true)}`;
  const DURATION_NAME = `${formatDuration(DURATION.low)}–${formatDuration(DURATION.high)}`;

  /** Releases a handle on one of the sliders, as its commit hands the screen a range. */
  const release = async (
    kind: 'onRange' | 'onDistance' | 'onDuration' | 'onClimb' | 'onClimbPerKm',
    range: { low: number; high: number } | { oldest: string; newest: string } | null
  ) => {
    await act(async () => {
      mockSliders.props[kind](range);
    });
  };

  /** Opens the list behind a select button and chooses the row with this label. */
  async function chooseFrom(view: RenderResult, testID: string, label: string) {
    await act(async () => {
      await fireEvent.press(view.getByTestId(testID));
    });
    await view.findAllByRole('menuitem');
    await act(async () => {
      await fireEvent.press(view.getByLabelText(label));
    });
  }

  /** Opens the period list and chooses the row with this label. */
  const choosePeriod = (view: RenderResult, label: string) =>
    chooseFrom(view, 'map-period-select', label);

  /** The sport chips in the order the row draws them. */
  const sportChipOrder = (view: RenderResult) =>
    view.UNSAFE_root.findAll(
      (node) =>
        typeof node.type === 'string' && /^map-sport-[A-Za-z]+$/.test(node.props.testID ?? '')
    ).map((node) => (node.props.testID as string).slice('map-sport-'.length));

  async function layOut(view: RenderResult, testID: string, height: number) {
    await act(async () => {
      await fireEvent(view.getByTestId(testID, HIDDEN), 'layout', {
        nativeEvent: { layout: { x: 0, y: 0, width: 390, height } },
      });
    });
  }

  beforeEach(() => {
    chooseMapScreen('librarySummary');
    holdSources(FfiSourceKind.Intervals);
  });

  describe('map filter sheet drag', () => {
    beforeEach(() => {
      jest.clearAllMocks();
      mockUseMap.mockReturnValue({
        activities: [],
        availableTypes: ['Ride', 'Run'],
        categoryCounts: [
          { category: 'Ride', count: 0 },
          { category: 'Run', count: 0 },
        ],
        totalCount: 292,
      });
    });
    afterEach(() => jest.useRealTimers());

    async function renderMeasured() {
      // The staged first visit waits on a real frame; the sheet's animations then run on fake time.
      const view = await renderStaged(mapScreen());
      jest.useFakeTimers();
      await layOut(view, 'map-sheet-detail', 30);
      await layOut(view, 'map-filter-lowered', 120);
      await layOut(view, 'map-filter-raised', 200);
      return view;
    }

    const sheetHeight = (view: RenderResult) =>
      getAnimatedStyle(view.getByTestId('map-filter-sheet')).height as number;
    // The credit rides inside the sheet, so it moves with the sheet's own layout.
    const creditInSheet = (view: RenderResult) =>
      within(view.getByTestId('map-filter-sheet')).getByTestId('map-sheet-credit');

    it('carries the sheet and its credit line with the finger before it lifts, with no render', async () => {
      const view = await renderMeasured();
      const lowered = sheetHeight(view);
      expect(lowered).toBeGreaterThan(120);
      expect(creditInSheet(view)).toBeTruthy();

      const renders = mockLogScreenRender.mock.calls.length;
      const drag = createGestureController('map-filter-handle-drag');
      act(() => {
        drag.begin();
        drag.activate({ translationY: -80 });
        drag.update({ translationY: -80 });
      });
      expect(sheetHeight(view)).toBe(lowered + 80);
      expect(creditInSheet(view)).toBeTruthy();
      expect(mockLogScreenRender.mock.calls.length).toBe(renders);

      await act(async () => {
        drag.end({ translationY: -80, velocityY: -100 });
      });
      act(() => advanceAnimationByTime(400));
      expect(sheetHeight(view)).toBe(lowered + 200);
      expect(creditInSheet(view)).toBeTruthy();
      expect(view.getByTestId('map-filter-handle').props.accessibilityState).toEqual({
        expanded: true,
      });
      expect(view.getByTestId('map-filter-date-button')).toBeTruthy();
    });

    it('stops at the raised height on a drag past it and lowers on a flick back down', async () => {
      const view = await renderMeasured();
      const lowered = sheetHeight(view);
      const drag = createGestureController('map-filter-handle-drag');
      act(() => {
        drag.begin();
        drag.activate({ translationY: -500 });
        drag.update({ translationY: -500 });
      });
      expect(sheetHeight(view)).toBe(lowered + 200);
      await act(async () => {
        drag.end({ translationY: -500, velocityY: 0 });
      });
      act(() => advanceAnimationByTime(400));

      act(() => {
        drag.begin();
        drag.activate({ translationY: 20 });
        drag.update({ translationY: 20 });
      });
      expect(sheetHeight(view)).toBe(lowered + 180);
      await act(async () => {
        drag.end({ translationY: 20, velocityY: 1200 });
      });
      act(() => advanceAnimationByTime(400));
      expect(sheetHeight(view)).toBe(lowered);
      expect(view.getByTestId('map-filter-handle').props.accessibilityState).toEqual({
        expanded: false,
      });
      expect(view.queryByTestId('map-filter-date-button')).toBeNull();
    });

    it('returns to the lowered stop after a short slow drag', async () => {
      const view = await renderMeasured();
      const lowered = sheetHeight(view);
      const drag = createGestureController('map-filter-handle-drag');
      act(() => {
        drag.begin();
        drag.activate({ translationY: -16 });
        drag.update({ translationY: -16 });
      });
      expect(sheetHeight(view)).toBe(lowered + 16);
      await act(async () => {
        drag.end({ translationY: -16, velocityY: -100 });
      });
      act(() => advanceAnimationByTime(400));
      expect(sheetHeight(view)).toBe(lowered);
    });

    it('counts the foot line in the lowered stop and keeps it at the raised one', async () => {
      const view = await renderStaged(mapScreen());
      jest.useFakeTimers();
      await layOut(view, 'map-filter-lowered', 120);
      await layOut(view, 'map-filter-raised', 200);
      const withoutLine = sheetHeight(view);
      await layOut(view, 'map-sheet-detail', 30);
      act(() => advanceAnimationByTime(400));
      const lowered = sheetHeight(view);
      expect(lowered).toBe(withoutLine + 30);

      await fireEvent.press(view.getByTestId('map-filter-handle'));
      act(() => advanceAnimationByTime(400));
      expect(sheetHeight(view)).toBe(lowered + 200);
    });

    it('animates to the other stop on a tap of the handle', async () => {
      const view = await renderMeasured();
      const lowered = sheetHeight(view);
      await fireEvent.press(view.getByTestId('map-filter-handle'));
      act(() => advanceAnimationByTime(400));
      expect(sheetHeight(view)).toBe(lowered + 200);
      await fireEvent.press(view.getByTestId('map-filter-handle'));
      act(() => advanceAnimationByTime(400));
      expect(sheetHeight(view)).toBe(lowered);
    });
  });

  describe('map library summary', () => {
    beforeEach(() => {
      jest.clearAllMocks();
      mockUseMap.mockReturnValue({
        activities: [],
        availableTypes: ['Ride', 'Run'],
        categoryCounts: [
          { category: 'Ride', count: 0 },
          { category: 'Run', count: 0 },
        ],
        totalCount: 292,
      });
    });

    it('opens on the sport chips beside the period button and the count line, and shows the other filters once the handle is raised', async () => {
      mockUseMap.mockReturnValue({
        activities: [],
        availableTypes: ['Ride', 'Run'],
        categoryCounts: [
          { category: 'Ride', count: 12 },
          { category: 'Run', count: 30 },
        ],
        totalCount: 292,
      });
      const view = await renderStaged(mapScreen());
      const controls = view.getByTestId('map-filter-controls');
      expect(within(controls).getByTestId('map-period-select')).toHaveTextContent(
        'maps.periodAllTime'
      );
      expect(within(controls).getByTestId('map-sport-Ride-count')).toHaveTextContent('12');
      expect(within(controls).getByTestId('map-sport-Run-count')).toHaveTextContent('30');
      expect(view.queryByText('period.short.all')).toBeNull();
      expect(view.queryByText('period.short.1m')).toBeNull();
      expect(view.queryByTestId('map-filter-date-button')).toBeNull();
      expect(view.getByText('292:0')).toBeTruthy();

      await fireEvent.press(view.getByTestId('map-filter-handle'));
      expect(view.getByTestId('map-filter-date-button')).toBeTruthy();
      expect(view.getByText('292:0')).toBeTruthy();

      await fireEvent.press(view.getByTestId('map-filter-handle'));
      expect(view.queryByTestId('map-filter-date-button')).toBeNull();
      expect(view.getByTestId('map-period-select')).toBeTruthy();
    });

    it('sets the count on a caption foot line, last in the sheet, with Expand range as a text link that opens the history sheet', async () => {
      const view = await renderStaged(mapScreen());
      const sheet = view.getByTestId('map-filter-sheet-body');
      const detail = within(sheet).getByTestId('map-sheet-detail');
      const lastInSheet = sheet.children.filter((child) => typeof child !== 'string').at(-1);
      expect(typeof lastInSheet !== 'string' && lastInSheet?.props.testID).toBe('map-sheet-detail');

      const count = within(detail).getByText('292:0');
      expect(StyleSheet.flatten(count.props.style).fontSize).toBe(typography.caption.fontSize);
      const link = within(detail).getByRole('link', { name: 'mapScreen.expandRange' });
      expect(view.getAllByText('mapScreen.expandRange')).toHaveLength(1);
      const linkText = within(link).getByText('mapScreen.expandRange');
      expect(StyleSheet.flatten(linkText.props.style).fontSize).toBe(typography.caption.fontSize);
      await fireEvent.press(link);
      expect(mockOpenHistoryRange).toHaveBeenCalledTimes(1);
      expect(mockNavigateTo).not.toHaveBeenCalled();

      await fireEvent.press(view.getByTestId('map-filter-handle'));
      const raisedDetail = view.getByTestId('map-sheet-detail');
      expect(within(raisedDetail).getByText('292:0')).toBeTruthy();
      expect(
        within(raisedDetail).getByRole('link', { name: 'mapScreen.expandRange' })
      ).toBeTruthy();
      expect(mockMapView).toHaveBeenLastCalledWith(expect.objectContaining({ mapLabel: '292:0' }));
    });

    it('offers no Expand range in a library fed by Garmin alone', async () => {
      holdSources(FfiSourceKind.Garmin);

      const view = await renderStaged(mapScreen());

      expect(view.getByTestId('map-sheet-detail')).toBeTruthy();
      expect(view.queryByText('mapScreen.expandRange')).toBeNull();
    });

    it('names the activities without GPS in the window after the drawn count, and no download part', async () => {
      mockUseMap.mockReturnValue({
        activities: Array.from({ length: 195 }, (_, i) => ({ id: `ride-${i}`, type: 'Ride' })),
        availableTypes: ['Ride', 'Run'],
        categoryCounts: [
          { category: 'Ride', count: 195 },
          { category: 'Run', count: 0 },
        ],
        totalCount: 245,
        unmapped: { withoutGps: 50, downloading: 0 },
      });
      const view = await renderStaged(mapScreen());
      const detail = view.getByTestId('map-sheet-detail');
      expect(within(detail).getByText('245:195')).toBeTruthy();
      expect(view.queryByText('50 without GPS')).toBeNull();

      await fireEvent.press(view.getByTestId('map-status-line'));
      expect(
        within(view.getByTestId('map-status-detail')).getByText('50 without GPS')
      ).toBeTruthy();
      expect(view.queryByText(/downloading/)).toBeNull();
      expect(view.getByLabelText('245:195 · 50 without GPS')).toBeTruthy();
      expect(mockMapView).toHaveBeenLastCalledWith(
        expect.objectContaining({ mapLabel: '245:195 · 50 without GPS' })
      );
    });

    it('names the tracks still downloading after the drawn count, and no GPS part', async () => {
      mockUseMap.mockReturnValue({
        activities: [],
        availableTypes: ['Ride', 'Run'],
        categoryCounts: [
          { category: 'Ride', count: 0 },
          { category: 'Run', count: 0 },
        ],
        totalCount: 292,
        unmapped: { withoutGps: 0, downloading: 12 },
      });
      const view = await renderStaged(mapScreen());
      const detail = view.getByTestId('map-sheet-detail');
      expect(within(detail).getByText('292:0')).toBeTruthy();
      expect(view.queryByText('12 downloading')).toBeNull();

      await fireEvent.press(view.getByTestId('map-status-line'));
      expect(
        within(view.getByTestId('map-status-detail')).getByText('12 downloading')
      ).toBeTruthy();
      expect(view.queryByText(/without GPS/)).toBeNull();
      expect(mockMapView).toHaveBeenLastCalledWith(
        expect.objectContaining({ mapLabel: '292:0 · 12 downloading' })
      );
    });

    it('names both causes, GPS first, and leaves the line as it was when both are zero', async () => {
      mockUseMap.mockReturnValue({
        activities: [],
        availableTypes: ['Ride', 'Run'],
        categoryCounts: [
          { category: 'Ride', count: 0 },
          { category: 'Run', count: 0 },
        ],
        totalCount: 292,
        unmapped: { withoutGps: 3, downloading: 1 },
      });
      const view = await renderStaged(mapScreen());
      await fireEvent.press(view.getByTestId('map-status-line'));
      expect(
        within(view.getByTestId('map-status-detail')).getByText('3 without GPS · 1 downloading')
      ).toBeTruthy();
      expect(view.getByLabelText('292:0 · 3 without GPS · 1 downloading')).toBeTruthy();

      mockUseMap.mockReturnValue({
        activities: [],
        availableTypes: ['Ride', 'Run'],
        categoryCounts: [
          { category: 'Ride', count: 0 },
          { category: 'Run', count: 0 },
        ],
        totalCount: 292,
        unmapped: { withoutGps: 0, downloading: 0 },
      });
      await view.rerender(mapScreen());
      expect(within(view.getByTestId('map-sheet-detail')).getByText('292:0')).toBeTruthy();
      expect(mockMapView).toHaveBeenLastCalledWith(expect.objectContaining({ mapLabel: '292:0' }));
    });

    it('chooses the period from a list on the lowered sheet', async () => {
      const view = await renderStaged(mapScreen());
      await act(async () => {
        await fireEvent.press(view.getByTestId('map-period-select'));
      });
      const rows = await view.findAllByRole('menuitem');
      expect(rows.map((row) => row.props.accessibilityLabel)).toEqual([
        'maps.periodAllTime',
        'maps.periodThisYear',
        'period.long.6m',
        'period.long.3m',
        'period.long.1m',
        'period.long.7d',
      ]);
      const checked = rows.filter((row) => row.props.accessibilityState?.checked);
      expect(checked.map((row) => row.props.accessibilityLabel)).toEqual(['maps.periodAllTime']);

      await act(async () => {
        await fireEvent.press(view.getByLabelText('period.long.1m'));
      });
      expect(mockUseMap).toHaveBeenLastCalledWith(
        expect.objectContaining({ startDate: getPeriodStart('1m', mockPinnedNow) })
      );
      expect(view.getByTestId('map-period-select')).toHaveTextContent('period.long.1m');
      expect(view.getByTestId('map-period-select').props.accessibilityLabel).toBe(
        'settings.dateRange: period.long.1m'
      );
    });

    it('redraws the sport counts with a new read while lowered, the order fixed', async () => {
      mockUseMap.mockReturnValue({
        activities: [],
        availableTypes: ['Ride', 'Run'],
        categoryCounts: [
          { category: 'Ride', count: 12 },
          { category: 'Run', count: 30 },
        ],
        totalCount: 292,
      });
      const view = await renderStaged(mapScreen());
      expect(sportChipOrder(view)).toEqual(['Ride', 'Run']);
      expect(view.getByTestId('map-sport-Run-count')).toHaveTextContent('30');
      await fireEvent.press(view.getByTestId('map-sport-Run'));
      expect(sportChipOrder(view)).toEqual(['Ride', 'Run']);

      mockUseMap.mockReturnValue({
        activities: [],
        availableTypes: ['Ride', 'Run'],
        categoryCounts: [
          { category: 'Ride', count: 2 },
          { category: 'Run', count: 5 },
        ],
        totalCount: 292,
      });
      await choosePeriod(view, 'period.long.1m');
      expect(view.getByTestId('map-sport-Ride-count')).toHaveTextContent('2');
      expect(view.getByTestId('map-sport-Run-count')).toHaveTextContent('5');
      expect(sportChipOrder(view)).toEqual(['Ride', 'Run']);
      expect(view.getByTestId('map-filter-handle').props.accessibilityState).toEqual({
        expanded: false,
      });
    });

    it('lifts the period chips clear of the tab bar and the navigation bar under it', async () => {
      const view = await renderStaged(
        <SafeAreaInsetsContext.Provider value={{ top: 0, left: 0, right: 0, bottom: 48 }}>
          {mapScreen()}
        </SafeAreaInsetsContext.Provider>
      );
      let sheet = view.getByTestId('map-filter-handle').parent;
      while (sheet && StyleSheet.flatten(sheet.props.style)?.paddingBottom === undefined) {
        sheet = sheet.parent;
      }
      // The bar draws its tab row over the inset.
      expect(StyleSheet.flatten(sheet?.props.style).paddingBottom).toBeGreaterThanOrEqual(
        TAB_BAR_HEIGHT + 48
      );
    });

    it('reads a duration range once it is committed, and none while it is unset', async () => {
      const view = await renderStaged(mapScreen());
      await fireEvent.press(view.getByTestId('map-filter-handle'));
      const unset = mockUseMap.mock.lastCall?.[0];
      expect(unset.durationRange).toBeNull();
      expect(unset.distanceRange).toBeNull();

      await release('onDuration', DURATION);
      expect(mockUseMap).toHaveBeenLastCalledWith(
        expect.objectContaining({ durationRange: DURATION, distanceRange: null })
      );
    });

    it('reads a distance range committed on the raised sheet and keeps it while lowered', async () => {
      const view = await renderStaged(mapScreen());
      await fireEvent.press(view.getByTestId('map-filter-handle'));
      await release('onDistance', DISTANCE);
      await fireEvent.press(view.getByTestId('map-filter-handle'));
      expect(mockUseMap).toHaveBeenLastCalledWith(
        expect.objectContaining({ distanceRange: DISTANCE })
      );
    });

    it('reads a climb range and a climb per km range committed on the raised sheet', async () => {
      const view = await renderStaged(mapScreen());
      await fireEvent.press(view.getByTestId('map-filter-handle'));
      await release('onClimb', { low: 100, high: 800 });
      expect(mockUseMap).toHaveBeenLastCalledWith(
        expect.objectContaining({ climbRange: { low: 100, high: 800 }, climbPerKmRange: null })
      );
      await release('onClimbPerKm', { low: 10, high: 30 });
      expect(mockUseMap).toHaveBeenLastCalledWith(
        expect.objectContaining({
          climbRange: { low: 100, high: 800 },
          climbPerKmRange: { low: 10, high: 30 },
        })
      );
      expect(mockSliders.props.climb).toEqual({ low: 100, high: 800 });
      expect(mockSliders.props.climbPerKm).toEqual({ low: 10, high: 30 });
    });

    it('names a set climb on the lowered sheet and clears it there', async () => {
      const view = await renderStaged(mapScreen());
      await fireEvent.press(view.getByTestId('map-filter-handle'));
      await release('onClimb', { low: 100, high: 800 });
      await release('onClimbPerKm', { low: 10, high: 30 });
      await fireEvent.press(view.getByTestId('map-filter-handle'));
      expect(view.getByTestId('map-filter-summary').props.children).toBe(
        'filtered by feed.filter.climbChip, 10–30 m/km'
      );
      await fireEvent.press(view.getByText('mapScreen.emptyClearFilters'));
      expect(mockUseMap).toHaveBeenLastCalledWith(
        expect.objectContaining({ climbRange: null, climbPerKmRange: null })
      );
      expect(view.queryByTestId('map-filter-summary')).toBeNull();
    });

    it('reads a custom date range, names it on the period button and drops it for a period', async () => {
      const view = await renderStaged(mapScreen());
      await fireEvent.press(view.getByTestId('map-filter-handle'));
      await release('onRange', { oldest: '2026-03-12', newest: '2026-06-04' });
      expect(mockUseMap).toHaveBeenLastCalledWith(
        expect.objectContaining({
          startDate: new Date(Date.UTC(2026, 2, 12)),
          endDate: new Date(Date.UTC(2026, 5, 4, 23, 59, 59)),
        })
      );
      expect(view.getByTestId('map-period-select')).not.toHaveTextContent('period.long.1m');

      await choosePeriod(view, 'period.long.1m');
      expect(mockUseMap).toHaveBeenLastCalledWith(
        expect.objectContaining({ startDate: getPeriodStart('1m', mockPinnedNow) })
      );
      expect(mockSliders.props.range).toBeNull();
    });

    it('follows the chosen sports for the sliders span', async () => {
      const view = await renderStaged(mapScreen());
      await fireEvent.press(view.getByTestId('map-filter-handle'));
      expect(mockSliders.props.span).toBe(mockSliderSpan);
    });

    it('names the distance, duration and name filters the lowered sheet hides and clears only those there', async () => {
      const view = await renderStaged(mapScreen());
      await fireEvent.press(view.getByTestId('map-sport-Run'));
      expect(view.queryByTestId('map-filter-summary')).toBeNull();
      expect(view.queryByText('mapScreen.emptyClearFilters')).toBeNull();

      await fireEvent.press(view.getByTestId('map-filter-handle'));
      await release('onDistance', DISTANCE);
      await release('onDuration', DURATION);
      await fireEvent.changeText(view.getByTestId('map-search-input'), 'harbour loop');
      expect(view.queryByTestId('map-filter-summary')).toBeNull();
      await fireEvent.press(view.getByTestId('map-filter-handle'));

      expect(view.getByTestId('map-filter-summary').props.children).toBe(
        `filtered by ${DISTANCE_NAME}, ${DURATION_NAME}, harbour loop`
      );
      await fireEvent.press(view.getByText('mapScreen.emptyClearFilters'));
      expect(mockUseMap).toHaveBeenLastCalledWith(
        expect.objectContaining({
          distanceRange: null,
          durationRange: null,
          nameNeedle: '',
          selectedFamilies: new Set(['Run']),
        })
      );
      expect(view.queryByTestId('map-filter-summary')).toBeNull();
      expect(view.queryByText('mapScreen.emptyClearFilters')).toBeNull();
    });

    it('names a typed name on the lowered sheet and clears it there', async () => {
      const view = await renderStaged(mapScreen());
      await fireEvent.press(view.getByTestId('map-filter-handle'));
      await fireEvent.changeText(view.getByTestId('map-search-input'), '  harbour loop ');
      await fireEvent.press(view.getByTestId('map-filter-handle'));

      expect(view.getByTestId('map-filter-summary').props.children).toBe(
        'filtered by harbour loop'
      );
      await fireEvent.press(view.getByText('mapScreen.emptyClearFilters'));
      expect(mockUseMap).toHaveBeenLastCalledWith(expect.objectContaining({ nameNeedle: '' }));
      expect(view.queryByTestId('map-filter-summary')).toBeNull();
    });

    it('leaves the lowered sheet without a filter line when only the period is chosen', async () => {
      const view = await renderStaged(mapScreen());
      await choosePeriod(view, 'period.long.1m');
      expect(view.queryByTestId('map-filter-summary')).toBeNull();
    });

    it('shows the full library while mapped activities arrive and narrows the mapped count', async () => {
      const view = await renderStaged(mapScreen());
      await fireEvent.press(view.getByTestId('map-filter-handle'));
      expect(view.getByText('292:0')).toBeTruthy();

      mockUseMap.mockImplementation(({ selectedFamilies }: { selectedFamilies: Set<string> }) => ({
        activities: [
          { id: 'ride-1', type: 'Ride' },
          { id: 'run-1', type: 'Run' },
        ].filter((activity) => selectedFamilies.size === 0 || selectedFamilies.has(activity.type)),
        availableTypes: ['Ride', 'Run'],
        categoryCounts: [
          { category: 'Ride', count: 1 },
          { category: 'Run', count: 1 },
        ],
        totalCount: 292,
      }));
      await view.rerender(mapScreen());
      expect(view.getByText('292:2')).toBeTruthy();

      await fireEvent.press(view.getByTestId('map-sport-Run'));
      expect(view.getByText('292:1')).toBeTruthy();
      expect(mockUseMap).toHaveBeenLastCalledWith(
        expect.objectContaining({
          selectedFamilies: new Set(['Run']),
        })
      );
      expect(mockMapView).toHaveBeenCalledWith(
        expect.objectContaining({ activities: [{ id: 'run-1', type: 'Run' }] })
      );

      await release('onDistance', DISTANCE);
      expect(mockUseMap).toHaveBeenLastCalledWith(
        expect.objectContaining({
          selectedFamilies: new Set(['Run']),
          distanceRange: DISTANCE,
        })
      );
    });
  });

  describe('map with its screen read failing', () => {
    const answered = {
      activities: [{ id: 'ride-1', type: 'Ride' }],
      availableTypes: ['Ride'],
      categoryCounts: [{ category: 'Ride', count: 1 }],
      totalCount: 1,
      isError: false,
      error: undefined,
      refetch: mockRefetchMapRead,
    };
    const failed = {
      ...answered,
      activities: [],
      availableTypes: [],
      categoryCounts: [],
      totalCount: 0,
      isError: true,
      error: { tag: 'Busy', message: 'a job is running' },
    };

    beforeEach(() => {
      jest.clearAllMocks();
      mockUseMap.mockReturnValue(failed);
    });

    it('keeps the map and its filters and shows the failure with a Retry', async () => {
      const view = await renderStaged(mapScreen());
      expect(view.getByTestId('regional-map')).toBeTruthy();
      expect(view.getByTestId('map-filter-handle')).toBeTruthy();
      expect(view.getByTestId('map-activities-failed')).toBeTruthy();
      expect(view.getByText('engine.failure.busy')).toBeTruthy();

      await fireEvent.press(view.getByText('common.retry'));
      expect(mockRefetchMapRead).toHaveBeenCalledTimes(1);
    });

    it('drops the failure once the read answers', async () => {
      const view = await renderStaged(mapScreen());
      expect(view.getByTestId('map-activities-failed')).toBeTruthy();
      mockUseMap.mockReturnValue(answered);
      await view.rerender(mapScreen());
      expect(view.queryByTestId('map-activities-failed')).toBeNull();
      expect(mockMapView).toHaveBeenLastCalledWith(
        expect.objectContaining({ activities: [{ id: 'ride-1', type: 'Ride' }] })
      );
    });
  });

  describe('map with no activity to draw', () => {
    const emptyBecause = (tag: FfiMapEmptyReason_Tags, inner?: Record<string, number>) =>
      ({ tag, inner }) as unknown as FfiMapEmptyReason;
    const read = (emptyReason: FfiMapEmptyReason | undefined) => ({
      activities: [],
      availableTypes: ['Ride', 'Run'],
      categoryCounts: [
        { category: 'Ride', count: 0 },
        { category: 'Run', count: 0 },
      ],
      totalCount: 12,
      emptyReason,
      isError: false,
      error: undefined,
      refetch: mockRefetchMapRead,
    });

    beforeEach(() => {
      jest.clearAllMocks();
    });

    it('names activities without GPS over the map with the count line under it, the sheet lowered', async () => {
      mockUseMap.mockReturnValue(
        read(emptyBecause(FfiMapEmptyReason_Tags.NoGps, { activities: 12 }))
      );
      const view = await renderStaged(mapScreen());
      expect(view.getByTestId('regional-map')).toBeTruthy();
      expect(view.getByTestId('map-empty-state')).toBeTruthy();
      expect(view.getByText('mapScreen.emptyNoGps')).toBeTruthy();
      expect(view.getByText('12:0')).toBeTruthy();
      expect(view.queryByTestId('map-filter-date-button')).toBeNull();
    });

    it('names tracks still to download with how many', async () => {
      mockUseMap.mockReturnValue(
        read(emptyBecause(FfiMapEmptyReason_Tags.TracksPending, { activities: 12, pending: 7 }))
      );
      const view = await renderStaged(mapScreen());
      expect(view.getByText('mapScreen.emptyTracksPending')).toBeTruthy();
      expect(mockTranslate).toHaveBeenCalledWith('mapScreen.emptyTracksPendingHint', { count: 7 });
    });

    it('offers the whole library for an empty period, and the sync range once on it', async () => {
      mockUseMap.mockReturnValue(read(emptyBecause(FfiMapEmptyReason_Tags.NoActivities)));
      const view = await renderStaged(mapScreen());
      await choosePeriod(view, 'period.long.1m');
      expect(mockUseMap).toHaveBeenLastCalledWith(
        expect.objectContaining({ startDate: getPeriodStart('1m', mockPinnedNow) })
      );

      await fireEvent.press(view.getByText('mapScreen.emptyShowAllTime'));
      expect(mockUseMap).toHaveBeenLastCalledWith(
        expect.objectContaining({ startDate: getPeriodStart('all', mockPinnedNow) })
      );
      expect(view.queryByText('mapScreen.emptyShowAllTime')).toBeNull();
      expect(view.getByText('mapScreen.emptyNoActivitiesAllTimeHint')).toBeTruthy();
    });

    it('clears the filters that hide every track', async () => {
      mockUseMap.mockReturnValue(
        read(emptyBecause(FfiMapEmptyReason_Tags.Filtered, { mapped: 4 }))
      );
      const view = await renderStaged(mapScreen());
      await fireEvent.press(view.getByTestId('map-filter-handle'));
      await release('onDistance', DISTANCE);
      await fireEvent.press(view.getByTestId('map-sport-Run'));
      expect(mockUseMap).toHaveBeenLastCalledWith(
        expect.objectContaining({ distanceRange: DISTANCE })
      );

      await fireEvent.press(view.getByText('mapScreen.emptyClearFilters'));
      expect(mockUseMap).toHaveBeenLastCalledWith(
        expect.objectContaining({
          distanceRange: null,
          durationRange: null,
          selectedFamilies: new Set(),
          nameNeedle: '',
        })
      );
    });

    it('draws no explanation while the map draws an activity', async () => {
      mockUseMap.mockReturnValue({
        ...read(undefined),
        activities: [{ id: 'ride-1', type: 'Ride' }],
      });
      const view = await renderStaged(mapScreen());
      expect(view.queryByTestId('map-empty-state')).toBeNull();
    });
  });
});

vaultDescribe('map screen route matching switch', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    chooseMapScreen('routeMatching');
    mapScreenState.params = { section: 'section-1' };
    mockUseMap.mockReturnValue({
      activities: [],
      availableTypes: [],
      categoryCounts: [],
      totalCount: 0,
      sectionCount: 0,
      sections: [],
    });
  });

  it('hands the engine read, the map view and the deep link the switch when it is off', async () => {
    mapScreenState.routeMatchingEnabled = false;
    await renderStaged(<MapScreen />);
    expect(mockUseMap).toHaveBeenLastCalledWith(
      expect.objectContaining({ sectionsEnabled: false })
    );
    const props = mockMapView.mock.calls.at(-1)?.[0] as Record<string, unknown>;
    expect(props.sectionsEnabled).toBe(false);
    expect(props.selectSectionId).toBeUndefined();
  });

  it('carries the switch and the deep-linked section through when it is on', async () => {
    mapScreenState.routeMatchingEnabled = true;
    await renderStaged(<MapScreen />);
    expect(mockUseMap).toHaveBeenLastCalledWith(expect.objectContaining({ sectionsEnabled: true }));
    const props = mockMapView.mock.calls.at(-1)?.[0] as Record<string, unknown>;
    expect(props.sectionsEnabled).toBe(true);
    expect(props.selectSectionId).toBe('section-1');
  });
});
