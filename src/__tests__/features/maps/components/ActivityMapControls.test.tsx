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
import { Animated, Dimensions } from 'react-native';
import { act, render, fireEvent, screen } from '@testing-library/react-native';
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
          styleChoice={{ drawn: 'light', satelliteAvailable: true, onChoose: jest.fn() }}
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
                styleChoice={{ drawn: 'light', satelliteAvailable: true, onChoose: jest.fn() }}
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

  it('draws the layers button without gradient data, since style is still a row', async () => {
    await renderControls({ hasGradientData: false });
    expect(screen.getByTestId('activity-map-layers')).toBeTruthy();
  });

  it('closes the menu on a tap outside it', async () => {
    await renderControls();

    await fireEvent.press(screen.getByTestId('activity-map-layers'));
    await fireEvent.press(screen.getByTestId('menu-dismiss'));
    expect(screen.queryByTestId('activity-map-layers-menu')).toBeNull();
  });

  it.each([['activity-map-3d-toggle', 'onToggle3D']] as const)(
    'activates the %s menu row',
    async (control, handlerName) => {
      const handler = jest.fn();
      await renderControls({ [handlerName]: handler });

      await fireEvent.press(screen.getByTestId('activity-map-layers'));
      await fireEvent.press(screen.getByTestId(control));
      expect(handler).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId('activity-map-layers-menu')).toBeNull();
    }
  );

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
