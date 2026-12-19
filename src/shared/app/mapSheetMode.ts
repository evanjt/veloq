/**
 * What a map host's screen puts first at each stop of its sheet, and what each layer shows there.
 *
 * At Peek and Half the map is primary: its round buttons, its credit and the header's actions show
 * over it. At Full the card is primary: the map's buttons and credit go away, and the header keeps
 * back and the card's title on an opaque bar, with the card's top line below it (`sheetStops`
 * leaves the header's height above the sheet at Full). Every map host reads the mode here, so no
 * screen decides it for itself.
 *
 * A sheet that reports its position while it moves drives the map's layers directly, fully shown
 * at or below Half and gone at Full. One that reports only the stop it settles at fades them over
 * the settle instead. The header's bar switches at the settled stop either way: the navigator
 * takes its options as props, and rewriting them on every frame of a drag would re-render the
 * stack on each one.
 */
import { useEffect, useState } from 'react';
import { Animated, Platform } from 'react-native';

import { MAP_SHEET_FULL_STOP, mapSheetHalfSlide, useMapSheetStops } from './mapSheetStop';
import { heroChrome, mapSheetPanelWidth } from './screenHeaders';
import { useSheetWindow } from './TopSafeAreaContext';
import { motionTiming } from '@/shared/ui/reduceMotion';
import { duration } from '@/theme';

/** The map first, or the card first. */
type MapSheetMode = 'map' | 'card';

/** The mode a sheet resting at `stop` gives its screen. */
export function mapSheetMode(stop: number): MapSheetMode {
  return stop >= MAP_SHEET_FULL_STOP ? 'card' : 'map';
}

/**
 * The opacity of the map's layers with the sheet `offset` along its slide, from 0 at Peek to 1 at
 * Full, and Half at `halfSlide`: 1 at or below Half, 0 at Full, linear between.
 */
export function mapChromeOpacity(offset: number, halfSlide: number): number {
  if (offset <= halfSlide) return 1;
  if (offset >= 1) return 0;
  return (1 - offset) / (1 - halfSlide);
}

/** What each layer of a map host's screen shows in a mode. */
function mapSheetLayers(mode: MapSheetMode): {
  /** The map's round buttons and its credit line. */
  mapChrome: boolean;
  /** The header's actions beside back, such as the card's menu. */
  headerActions: boolean;
} {
  const mapFirst = mode === 'map';
  return { mapChrome: mapFirst, headerActions: mapFirst };
}

/** The navigator reads an absent function as its own back control; its option type forbids undefined. */
const PLATFORM_BACK = undefined as never;

/**
 * The header options a card asked for, as the mode draws them. With the map first they are the
 * card's own. With the card first the bar takes the theme's surface and draws the title, back is
 * the platform's plain control, and the actions are dropped. The bar stays transparent to layout,
 * so nothing under it moves as the mode changes.
 */
export function mapSheetHeaderOptions<T extends object>(
  options: T,
  mode: MapSheetMode,
  isDark: boolean
): T & {
  headerLeft?: never;
  headerRight?: () => null;
  headerStyle: { backgroundColor: string };
  headerTitleStyle: { color: string };
  headerTintColor: string;
} {
  if (mode === 'map') return options as never;
  const chrome = heroChrome({ ground: 'map', scrolledPastHero: true, isDark });
  return {
    ...options,
    headerLeft: PLATFORM_BACK,
    headerRight: () => null,
    headerTransparent: true,
    headerStyle: { backgroundColor: chrome.headerBackgroundColor },
    headerTitleStyle: { color: chrome.tint },
    headerTintColor: chrome.tint,
  };
}

/**
 * The mode of the host keyed `hostKey`, from the stop its sheet rests at. Outside a host, and at
 * regular width where the card is a side panel beside the map, the map is always first.
 */
export function useMapSheetMode(hostKey: string | undefined): MapSheetMode {
  const stop = useMapSheetStops((store) =>
    hostKey ? (store.sheets[hostKey]?.stop ?? null) : null
  );
  const window = useSheetWindow();
  if (stop === null || mapSheetPanelWidth(window) !== null) return 'map';
  return mapSheetMode(stop);
}

/**
 * How a map layer that shows only with the map first is drawn: its opacity, easing between shown
 * and hidden as the mode changes, and the props that keep a hidden layer from touches and from the
 * screen reader from the moment it starts to fade.
 */
export function useMapChromeFade(hostKey: string | undefined): {
  opacity: Animated.Value;
  pointerEvents: 'box-none' | 'none';
  accessibilityElementsHidden: boolean;
  importantForAccessibility: 'auto' | 'no-hide-descendants';
} {
  const settledShown = mapSheetLayers(useMapSheetMode(hostKey)).mapChrome;
  const slide = useMapSheetStops((store) => (hostKey ? (store.slides[hostKey] ?? null) : null));
  const window = useSheetWindow();
  const halfSlide = mapSheetHalfSlide(Platform.OS, Platform.Version, window);
  const dragged = slide === null ? null : mapChromeOpacity(slide, halfSlide);
  const shown = dragged === null ? settledShown : dragged > 0.5;
  const [opacity] = useState(() => new Animated.Value(shown ? 1 : 0));
  useEffect(() => {
    if (dragged !== null) {
      opacity.stopAnimation();
      opacity.setValue(dragged);
      return undefined;
    }
    const animation = motionTiming(opacity, {
      toValue: shown ? 1 : 0,
      duration: duration.standard,
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [opacity, shown, dragged]);
  return {
    opacity,
    pointerEvents: shown ? 'box-none' : 'none',
    accessibilityElementsHidden: !shown,
    importantForAccessibility: shown ? 'auto' : 'no-hide-descendants',
  };
}
