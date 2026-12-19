/**
 * Scenario: the activity hero map draws up to six round buttons down its right edge, some only
 * when the activity has the data for them.
 *
 * Expected behaviour: the column never runs past the hero, wrapping into a second column when the
 * buttons do not fit, and the footprint it reports is the width the hero's text must leave clear,
 * sized to the buttons actually drawn.
 */

import React from 'react';
import { renderHook } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { MAP_CONTROL_GAP, MAP_CONTROL_SIZE } from '@/features/maps/components/MapControlButton';
import {
  activityMapControlCount,
  mapControlColumnLayout,
  mapControlSet,
  useMapControlColumn,
} from '@/features/maps/lib/mapControlColumnLayout';
import { detailMapLayerRows } from '@/features/maps/components/DetailMapLayers';

/** The most buttons the activity hero's column draws: the scenario's six. */
const MAX_CONTROLS = 6;

const SMALLEST_HERO = Math.round(560 * 0.42);
const TOP = 48;
const BUTTON = MAP_CONTROL_SIZE;
const GAP = MAP_CONTROL_GAP;
/** The distance from the screen's right edge to the header's trailing button, which the column shares. */
const HEADER_BUTTON_INSET = 16;

describe('mapControlColumnLayout', () => {
  it('keeps every button inside the hero at the smallest hero height with six buttons', () => {
    const result = mapControlColumnLayout(MAX_CONTROLS, SMALLEST_HERO, TOP);
    expect(TOP + result.maxHeight).toBeLessThanOrEqual(SMALLEST_HERO);
    const perColumn = Math.floor((result.maxHeight + GAP) / (BUTTON + GAP));
    expect(perColumn * result.columns).toBeGreaterThanOrEqual(MAX_CONTROLS);
  });

  vaultIt('uses one column when the buttons fit', () => {
    const result = mapControlColumnLayout(3, 600, TOP);
    expect(result.columns).toBe(1);
    expect(result.footprint).toBe(HEADER_BUTTON_INSET + BUTTON + GAP);
  });

  vaultIt('widens the footprint by one button and gap per extra column', () => {
    const one = mapControlColumnLayout(1, 600, TOP);
    const two = mapControlColumnLayout(MAX_CONTROLS, SMALLEST_HERO, TOP);
    expect(two.footprint).toBe(one.footprint + (two.columns - 1) * (BUTTON + GAP));
  });

  vaultIt(
    'is drawn as wide as every column, since layout sizes a wrapping column to its first',
    () => {
      const one = mapControlColumnLayout(3, 600, TOP);
      const two = mapControlColumnLayout(MAX_CONTROLS, SMALLEST_HERO, TOP);
      expect(one.width).toBe(BUTTON);
      expect(two.columns).toBeGreaterThan(1);
      expect(two.width).toBe(two.columns * BUTTON + (two.columns - 1) * GAP);
    }
  );

  vaultIt('reserves nothing for no buttons', () => {
    expect(mapControlColumnLayout(0, 300, TOP).footprint).toBe(0);
  });
});

const NORTH_UP_FLAT = { bearing: 0, pitch: 0 };

vaultDescribe('mapControlSet', () => {
  it('draws layers and full screen on a detail map at rest', () => {
    expect(mapControlSet('detail', { ...NORTH_UP_FLAT, layers: true, fullscreen: true })).toEqual([
      'layers',
      'fullscreen',
    ]);
  });

  it('appends the compass without moving the other buttons when the map is rotated', () => {
    expect(
      mapControlSet('detail', { bearing: 30, pitch: 0, layers: true, fullscreen: true })
    ).toEqual(['layers', 'fullscreen', 'compass']);
  });

  it('shows the compass for a pitched map and not for a bearing that wraps to north', () => {
    expect(mapControlSet('detail', { bearing: 0, pitch: 45, fullscreen: false })).toEqual([
      'layers',
      'compass',
    ]);
    expect(mapControlSet('detail', { bearing: 359.8, pitch: 0, fullscreen: false })).toEqual([
      'layers',
    ]);
  });

  it('draws the jobs mark, locate and layers on the Map tab, and the compass after them', () => {
    expect(mapControlSet('explore', NORTH_UP_FLAT)).toEqual(['jobs', 'locate', 'layers']);
    expect(mapControlSet('explore', { bearing: 90, pitch: 0 })).toEqual([
      'jobs',
      'locate',
      'layers',
      'compass',
    ]);
  });

  it('draws the jobs mark on the Map tab only, since every other map sits under a title bar', () => {
    for (const kind of ['activity', 'detail'] as const) {
      expect(mapControlSet(kind, { bearing: 90, pitch: 30, fullscreen: true })).not.toContain(
        'jobs'
      );
    }
  });

  it('drops locate from the activity map', () => {
    expect(mapControlSet('activity', { ...NORTH_UP_FLAT, fullscreen: true })).toEqual([
      'layers',
      'fullscreen',
    ]);
  });
});

describe('detailMapLayerRows', () => {
  it('puts style and 3D ahead of the context rows', () => {
    const context = { testID: 'ctx', icon: 'fire', label: 'Heat', onPress: jest.fn() } as const;
    const rows = detailMapLayerRows({
      testIDPrefix: 'section-map',
      styleIcon: 'satellite-variant',
      styleLabel: 'Style',
      onToggleStyle: jest.fn(),
      threeD: { label: '3D', active: false, onToggle: jest.fn() },
      context: [context],
    });
    expect(rows.map((row) => row.testID)).toEqual([
      'section-map-style-toggle',
      'section-map-3d-toggle',
      'ctx',
    ]);
  });
});

describe('activityMapControlCount', () => {
  vaultIt('counts only the layers button on a map with nothing else to draw', () => {
    expect(activityMapControlCount({ shown: true, enableFullscreen: false })).toBe(1);
  });

  vaultIt('counts full screen and the compass when they are drawn', () => {
    const base = { shown: true, enableFullscreen: false };
    expect(activityMapControlCount({ ...base, enableFullscreen: true })).toBe(2);
    expect(activityMapControlCount({ ...base, compassShown: true })).toBe(2);
    expect(activityMapControlCount({ ...base, enableFullscreen: true, compassShown: true })).toBe(
      3
    );
  });

  vaultIt('counts nothing when the column is hidden', () => {
    expect(
      activityMapControlCount({ shown: false, enableFullscreen: true, compassShown: true })
    ).toBe(0);
  });
});

describe('useMapControlColumn', () => {
  const METRICS = {
    frame: { x: 0, y: 0, width: 360, height: 800 },
    insets: { top: 24, left: 0, right: 0, bottom: 0 },
  };
  const wrapper = ({ children }: { children: React.ReactNode }) =>
    React.createElement(SafeAreaProvider, { initialMetrics: METRICS }, children);

  vaultIt('reserves one column for three buttons on a hero where six would wrap', async () => {
    const height = 280;
    const { result: three } = await renderHook(() => useMapControlColumn(height, 3), { wrapper });
    const { result: six } = await renderHook(() => useMapControlColumn(height, MAX_CONTROLS), {
      wrapper,
    });
    expect(six.current.columns).toBeGreaterThan(1);
    expect(three.current.columns).toBe(1);
    expect(three.current.footprint).toBeLessThan(six.current.footprint);
  });

  vaultIt('reserves nothing when no button is drawn', async () => {
    const { result } = await renderHook(() => useMapControlColumn(320, 0), { wrapper });
    expect(result.current.footprint).toBe(0);
  });
});
