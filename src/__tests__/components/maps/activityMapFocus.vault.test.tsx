/**
 * Scenario: the activity map opens with the sheet at Peek and its control column drawn, and a row
 * asks the map to show its subject.
 *
 * Expected behaviour: the flown fit keeps the subject clear of the key at the top and the control
 * column at the side, by the same edges the track's own fit uses.
 */

import React from 'react';
import { View } from 'react-native';
import { act } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ActivityMapView } from '@/features/maps/components/ActivityMapView';
import { focusFitInset, selectionCameraSpec } from '@/features/maps/lib/selectionFrame';
import type { MapSideCover } from '@/features/maps/lib/selectionFrame';
import type { LngLat } from '@/features/maps/lib/coordinates';
import { MAP_SHEET_PEEK_STOP, mapSheetCoveredHeight } from '@/shared/app/mapSheetStop';
import type { LatLng } from '@/shared/geo/polyline';
import { renderStaged } from '../../__shared__/stagedRender';

interface Page {
  html: string;
  injected: string[];
  onMessage: (event: { nativeEvent: { data: string } }) => void;
}

const mockPages = new Map<string, Page>();

jest.mock('react-native-webview', () => ({
  get WebView() {
    return mockWebView;
  },
}));

const mockWebView = React.forwardRef(function MockWebView(
  props: {
    testID?: string;
    source?: { html?: string };
    onMessage: (event: { nativeEvent: { data: string } }) => void;
  },
  ref: React.Ref<unknown>
) {
  const id = props.testID ?? 'webview';
  const page = mockPages.get(id) ?? { html: '', injected: [], onMessage: props.onMessage };
  mockPages.set(id, page);
  page.onMessage = props.onMessage;
  page.html = props.source?.html ?? page.html;
  React.useImperativeHandle(ref, () => ({
    injectJavaScript: (script: string) => page.injected.push(script),
    reload: () => {},
    stopLoading: () => {},
  }));
  return <View />;
});

jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  ...jest.requireActual('react-native/Libraries/Utilities/useWindowDimensions'),
  __esModule: true,
  default: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }),
}));

jest.mock('veloqrs', () => require('../../__shared__/veloqrsStub'));

jest.mock('@/features/settings/stores/MapPreferencesContext', () => ({
  useMapPreferences: () => ({
    preferences: { defaultStyle: 'light' },
    getStyleForActivity: () => 'light',
    getTerrain3DMode: () => 'off',
  }),
}));

jest.mock('@/shared/app', () => ({
  useTheme: () => ({ isDark: false }),
}));

const METRICS = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};

const COORDINATES: LatLng[] = Array.from({ length: 6 }, (_, i) => ({
  latitude: 46.948 + i * 0.001,
  longitude: 7.447 + i * 0.001,
}));

const SUBJECT: LngLat[] = [
  [7.448, 46.949],
  [7.45, 46.951],
];

interface Padding {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

const paddingAfter = (text: string, marker: string): Padding => {
  const at = text.indexOf(marker);
  if (at < 0) throw new Error(`no ${marker} in the page`);
  const match = /\{"top":[^}]*\}/.exec(text.slice(at));
  if (!match) throw new Error(`no padding after ${marker}`);
  return JSON.parse(match[0]) as Padding;
};

describe('a row focus on the activity map', () => {
  const sheetWindow = { width: 390, height: 844, topInset: 47, bottomInset: 34 };
  const covers: MapSideCover[] = [];
  const focusCameraFor = (cover: MapSideCover) => {
    covers.push(cover);
    return selectionCameraSpec(
      { kind: 'section', id: 'a' },
      SUBJECT,
      focusFitInset('android', 35, sheetWindow, cover)
    );
  };
  const atPeek = mapSheetCoveredHeight('android', 35, sheetWindow, MAP_SHEET_PEEK_STOP);

  const map = (focusSeq: number) => (
    <SafeAreaProvider initialMetrics={METRICS}>
      <ActivityMapView
        activityType="Ride"
        coordinates={COORDINATES}
        height={sheetWindow.height}
        coveredBottom={atPeek}
        showStyleToggle
        focusSeq={focusSeq}
        focusCameraFor={focusCameraFor}
      />
    </SafeAreaProvider>
  );

  it('fits the subject clear of the key and the control column', async () => {
    const { rerender } = await renderStaged(map(0));
    const page = mockPages.get('maplibre-map');
    if (!page) throw new Error('the 2D surface did not mount');
    await act(() =>
      page.onMessage({ nativeEvent: { data: JSON.stringify({ type: 'mapReady' }) } })
    );
    await act(async () => rerender(map(1)));

    const flown = page.injected
      .filter((s) => s.includes('_veloqFitInset(window._routeBounds'))
      .at(-1);
    if (!flown) throw new Error('the focus was not flown');
    const focus = paddingAfter(flown, '_veloqFitInset(');
    const track = paddingAfter(page.html, 'var _fitPadding');

    expect(covers.at(-1)?.right).toBeGreaterThan(0);
    expect(covers.at(-1)?.top).toBeGreaterThan(0);
    expect(focus).toEqual(track);
  });
});
