/**
 * Scenario: the activity hero's map starts at y = 0 and runs under the status bar, and the
 * transparent native header is drawn over it and takes the touches there. On Android that bar is
 * 56 dp below the inset, so a column placed from a guessed row height puts the top of the first
 * button under the bar, where a tap does nothing.
 *
 * Expected behaviour: the column starts at or below the header's measured bottom edge. A hero too
 * short for every button wraps the rest into a second column, and the column is drawn wide enough
 * to hold it, or the full screen button is laid out past the map's edge.
 */

import React from 'react';
import { Animated, Dimensions, StyleSheet } from 'react-native';
import { act, render, fireEvent, screen, within } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { HeaderHeightContext } from 'expo-router/react-navigation';

import { ActivityMapControls } from '@/features/maps/components/ActivityMapControls';
import { MapSheetHostContext } from '@/shared/app/MapSheetHost';
import {
  MAP_SHEET_FULL_STOP,
  MAP_SHEET_HALF_STOP,
  useMapSheetStopActions,
  useMapSheetStops,
} from '@/shared/app/mapSheetStop';
import { mapPalette } from '@/theme';
import { MAP_CONTROL_GAP, MAP_CONTROL_SIZE } from '@/features/maps/components/MapControlButton';

jest.mock('@/shared/ui/ContextMenu', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/ui/ContextMenu', [
    () => require('@/__tests__/__shared__/inlineMenu').contextMenuOpenAtOnce(),
  ])
);

jest.mock('react-native-paper', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-native-paper', [
    () => require('@/__tests__/__shared__/inlineMenu').paperWithInlineMenu(),
  ])
);

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());

const INSET_TOP = 24;
const ANDROID_TOOLBAR_HEIGHT = 56;
const HEADER_BOTTOM = INSET_TOP + ANDROID_TOOLBAR_HEIGHT;
const METRICS = {
  frame: { x: 0, y: 0, width: 400, height: 800 },
  insets: { top: INSET_TOP, left: 0, right: 0, bottom: 0 },
};

function renderControls(handlers: Partial<React.ComponentProps<typeof ActivityMapControls>> = {}) {
  return render(
    <SafeAreaProvider initialMetrics={METRICS}>
      <HeaderHeightContext.Provider value={HEADER_BOTTOM}>
        <ActivityMapControls
          nextStyle="satellite"
          onToggleStyle={jest.fn()}
          hasGradientData={true}
          gradientActive={false}
          onToggleGradient={jest.fn()}
          is3DMode={false}
          is3DLoading={false}
          hasRoute={true}
          onToggle3D={jest.fn()}
          bearingAnim={new Animated.Value(0)}
          onResetOrientation={jest.fn()}
          compassShown={false}
          enableFullscreen={true}
          onOpenFullscreen={jest.fn()}
          mapHeight={400}
          isDark={false}
          basePalette={mapPalette('light')}
          {...handlers}
        />
      </HeaderHeightContext.Provider>
    </SafeAreaProvider>
  );
}

describe('the activity map control column', () => {
  /**
   * Scenario: with the activity's card raised to Full the map is not first, and buttons floating
   * over it at the card's top edge took the drag meant for the card.
   *
   * Expected behaviour: at Full the column takes no touch and leaves the screen reader, and at Half
   * it takes both again.
   */
  it('takes no touch at Full, and takes them again at Half', async () => {
    const savedWindow = Dimensions.get('window');
    Dimensions.set({ window: { width: 390, height: 844, scale: 3, fontScale: 1 } });
    const host = {
      kind: 'activity' as const,
      id: 'a1',
      key: 'activity:a1',
      focused: true,
      setHeaderOptions: () => undefined,
    };
    let actions: ReturnType<typeof useMapSheetStopActions> | null = null;
    function Probe() {
      actions = useMapSheetStopActions(host.key);
      return null;
    }
    const column = () =>
      screen.getByTestId('activity-map-controls', { includeHiddenElements: true });
    try {
      await render(
        <MapSheetHostContext.Provider value={host}>
          <Probe />
          <SafeAreaProvider initialMetrics={METRICS}>
            <HeaderHeightContext.Provider value={HEADER_BOTTOM}>
              <ActivityMapControls
                nextStyle="satellite"
                onToggleStyle={jest.fn()}
                hasGradientData={false}
                gradientActive={false}
                onToggleGradient={jest.fn()}
                is3DMode={false}
                is3DLoading={false}
                hasRoute={true}
                onToggle3D={jest.fn()}
                bearingAnim={new Animated.Value(0)}
                onResetOrientation={jest.fn()}
                compassShown={false}
                enableFullscreen={true}
                onOpenFullscreen={jest.fn()}
                mapHeight={400}
                isDark={false}
                basePalette={mapPalette('light')}
              />
            </HeaderHeightContext.Provider>
          </SafeAreaProvider>
        </MapSheetHostContext.Provider>
      );
      expect(column().props.pointerEvents).toBe('box-none');

      await act(async () => {
        actions?.onDetentChanged({ index: MAP_SHEET_FULL_STOP, isStable: true });
      });
      expect(column().props.pointerEvents).toBe('none');
      expect(column().props.accessibilityElementsHidden).toBe(true);

      await act(async () => {
        actions?.onDetentChanged({ index: MAP_SHEET_HALF_STOP, isStable: true });
      });
      expect(column().props.pointerEvents).toBe('box-none');
      expect(column().props.accessibilityElementsHidden).toBe(false);
    } finally {
      Dimensions.set({ window: savedWindow });
      act(() => useMapSheetStops.setState({ sheets: {}, presenters: {} }));
    }
  });

  vaultIt('starts below the measured header, not a guessed row height', async () => {
    await renderControls();

    const column = screen.getByTestId('activity-map-controls');
    const top = StyleSheet.flatten(column.props.style).top;
    expect(top).toBeGreaterThanOrEqual(HEADER_BOTTOM);
  });

  vaultIt(
    'is as wide as every column it wraps into, so no button is laid out off the map',
    async () => {
      await renderControls({ mapHeight: HEADER_BOTTOM + 90, compassShown: true });

      const style = StyleSheet.flatten(screen.getByTestId('activity-map-controls').props.style);
      const step = MAP_CONTROL_SIZE + MAP_CONTROL_GAP;
      const perColumn = Math.floor((style.maxHeight + MAP_CONTROL_GAP) / step);
      expect(perColumn).toBeLessThan(3);
      const columns = Math.ceil(3 / perColumn);
      expect(style.width).toBe(columns * step - MAP_CONTROL_GAP);
    }
  );

  vaultIt('holds one column when every button fits', async () => {
    await renderControls({ mapHeight: 2000 });

    const style = StyleSheet.flatten(screen.getByTestId('activity-map-controls').props.style);
    expect(style.width).toBe(MAP_CONTROL_SIZE);
  });

  it('replaces the gradient button with a layers button whose menu holds the gradient row', async () => {
    const onToggleGradient = jest.fn();
    await renderControls({ onToggleGradient });

    expect(screen.queryByTestId('activity-map-gradient-toggle')).toBeNull();
    expect(screen.queryByTestId('activity-map-layers-menu')).toBeNull();

    await fireEvent.press(screen.getByTestId('activity-map-layers'));
    expect(screen.getByTestId('activity-map-layers-menu')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('activity-map-layer-gradient'));
    expect(onToggleGradient).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('activity-map-layers-menu')).toBeNull();
  });

  vaultIt('shows the gradient key under the row while the colouring is on', async () => {
    await renderControls({ gradientActive: true });

    await fireEvent.press(screen.getByTestId('activity-map-layers'));
    expect(
      within(screen.getByTestId('activity-map-layer-gradient')).getAllByTestId('map-key-ramp-step')
    ).toHaveLength(7);
  });

  vaultIt('draws only layers and full screen at rest, with style and 3D as menu rows', async () => {
    await renderControls();

    expect(screen.getByTestId('activity-map-layers')).toBeTruthy();
    expect(screen.getByTestId('activity-map-fullscreen')).toBeTruthy();
    for (const id of [
      'activity-map-style-toggle',
      'activity-map-3d-toggle',
      'activity-map-location',
      'activity-map-compass',
    ]) {
      expect(screen.queryByTestId(id)).toBeNull();
    }

    await fireEvent.press(screen.getByTestId('activity-map-layers'));
    expect(screen.getByTestId('activity-map-style-toggle')).toBeTruthy();
    expect(screen.getByTestId('activity-map-3d-toggle')).toBeTruthy();
  });

  it('draws the layers button without gradient data, since style is still a row', async () => {
    await renderControls({ hasGradientData: false });
    expect(screen.getByTestId('activity-map-layers')).toBeTruthy();
  });

  vaultIt('draws the compass after full screen only while the camera is rotated', async () => {
    await renderControls({ compassShown: true });
    const ids = screen
      .getByTestId('activity-map-controls')
      .children.map((child) => (typeof child === 'string' ? child : child.props.testID));
    expect(ids).toEqual(['activity-map-layers', 'activity-map-fullscreen', 'activity-map-compass']);
  });

  it('closes the menu on a tap outside it', async () => {
    await renderControls();

    await fireEvent.press(screen.getByTestId('activity-map-layers'));
    await fireEvent.press(screen.getByTestId('menu-dismiss'));
    expect(screen.queryByTestId('activity-map-layers-menu')).toBeNull();
  });

  it.each([
    ['activity-map-style-toggle', 'onToggleStyle'],
    ['activity-map-3d-toggle', 'onToggle3D'],
  ] as const)('activates the %s menu row', async (control, handlerName) => {
    const handler = jest.fn();
    await renderControls({ [handlerName]: handler });

    await fireEvent.press(screen.getByTestId('activity-map-layers'));
    await fireEvent.press(screen.getByTestId(control));
    expect(handler).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('activity-map-layers-menu')).toBeNull();
  });

  it.each([
    ['activity-map-fullscreen', 'onOpenFullscreen'],
    ['activity-map-compass', 'onResetOrientation'],
  ] as const)('activates %s on release', async (control, handlerName) => {
    const handler = jest.fn();
    await renderControls({ [handlerName]: handler, compassShown: true });

    const button = screen.getByTestId(control);
    await fireEvent(button, 'pressIn');
    expect(handler).not.toHaveBeenCalled();

    await fireEvent.press(button);
    expect(handler).toHaveBeenCalledTimes(1);
  });
});
