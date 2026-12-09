/**
 * Scenario: the Map tab's filter sheet is raised, the athlete types in the name search, and the
 * keyboard comes up over the foot of the screen.
 *
 * Expected behaviour: the raised sheet never reaches the map's control column, the keyboard lifts
 * the sheet clear of itself and caps it so the field stays above the keyboard, and choosing a
 * search result dismisses the keyboard and lowers the sheet over the chosen activity.
 */
import React from 'react';
import { Keyboard, StyleSheet } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';

import MapScreen from '@/app/(tabs)/map';
import { mapControlColumnBottom } from '@/features/maps/lib/filterSheet';
import { advanceAnimationByTime, getAnimatedStyle } from '../__shared__/reanimatedJest';

const SCREEN_HEIGHT = 844;
const INSET_TOP = 0;
const KEYBOARD_HEIGHT = 300;

type KeyboardListener = (event: { endCoordinates: { height: number; screenY: number } }) => void;

let keyboardListeners: Record<string, KeyboardListener> = {};

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({ t: (key: string) => key }),
}));
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useRouter: () => ({ push: jest.fn() }),
  useSegments: () => ['(tabs)', 'map'],
  usePathname: () => '/map',
  useIsFocused: () => true,
  useLocalSearchParams: () => ({}),
}));
jest.mock('react-native-safe-area-context', () => ({
  ...jest.requireActual('react-native-safe-area-context'),
  useSafeAreaInsets: () => ({ top: INSET_TOP, bottom: 34, left: 0, right: 0 }),
}));
jest.mock('@/features/maps', () => ({
  resolveFocusActivityId: jest.requireActual('@/features/maps/lib/linkedFocus')
    .resolveFocusActivityId,
  ...jest.requireActual('@/features/maps/lib/mapDistanceBand'),
  ATTRIBUTION_CLEARANCE: 0,
  AttributionOverlay: () => null,
  DEFAULT_MAP_PERIOD: 'all',
  ...jest.requireActual('@/features/maps/lib/filterSheet'),
  getPeriodStart: () => new Date('2026-01-01'),
  MapEmptyState: () => null,
  MapNameSearch: ({
    results,
    onChangeNeedle,
    onChoose,
  }: {
    results: { id: string }[];
    onChangeNeedle: (text: string) => void;
    onChoose: (id: string) => void;
  }) => {
    const { Pressable, Text, TextInput } = require('react-native');
    return (
      <>
        <TextInput testID="map-name-search-field" onChangeText={onChangeNeedle} />
        {results.map(({ id }) => (
          <Pressable key={id} testID={`map-search-result-${id}`} onPress={() => onChoose(id)}>
            <Text>{id}</Text>
          </Pressable>
        ))}
      </>
    );
  },
  PERIOD_OPTIONS: [{ id: 'all', labelKey: 'all' }],
  periodSelectLabelKey: () => 'all',
  RegionalMapView: () => null,
  sportChipOrder: (chips: unknown[]) => chips,
  SyncProgressBanner: () => null,
  useEngineMapActivities: () => ({
    activities: [{ id: 'a1' }, { id: 'a2' }],
    availableTypes: [],
    categoryCounts: [],
    totalCount: 2,
    unmapped: { withoutGps: 0, downloading: 0 },
  }),
  useHeatmapPreference: (select: (s: unknown) => unknown) => select({ routesVisible: false }),
}));
jest.mock('@/features/activity', () => ({
  useActivityBoundsCache: () => ({
    isReady: true,
    cacheStats: { oldestDate: null, newestDate: null },
  }),
}));
jest.mock('@/shared/app', () => ({
  useMetricSystem: () => true,
  useTheme: () => ({ isDark: false, colors: {} }),
}));
jest.mock('@/shared/debug/renderTimer', () => ({ logScreenRender: () => () => {} }));
jest.mock('@/shared/ui', () => {
  const { Text: RNText } = require('react-native');
  return {
    SelectButton: () => null,
    Button: ({ label }: { label: string }) => <RNText>{label}</RNText>,
    ComponentErrorBoundary: ({ children }: { children: React.ReactNode }) => children,
    ErrorState: () => null,
    useBottomClearance: jest.requireActual('@/shared/ui/tabBarClearance').useBottomClearance,
    Shimmer: () => null,
    PressTarget: require('react-native').Pressable,
    TextLink: () => null,
  };
});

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

describe('the Map tab filter sheet, raised', () => {
  beforeEach(() => {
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
