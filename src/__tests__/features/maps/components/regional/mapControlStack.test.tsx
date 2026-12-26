import React from 'react';
import { Animated, Platform, StyleSheet, View } from 'react-native';
import { act, render, fireEvent, screen, within } from '@testing-library/react-native';
import { MapControlStack } from '@/features/maps/components/regional/MapControlStack';
import { mapPalette } from '@/theme';
import { stubHardwareBack } from '@/__tests__/__shared__/hardwareBack';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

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

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app', [
    () => ({
      useTheme: () => ({ isDark: false }),
    }),
    () => ({
      ...jest.requireActual('@/shared/app'),
      useTheme: () => ({ isDark: mockIsDark }),
    }),
  ])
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

const LAYER_IDS = [
  'map-toggle-activities',
  'map-toggle-sections',
  'map-toggle-heatmap',
  'map-toggle-routes',
  'map-fit-all',
];

async function renderStack(props: Partial<React.ComponentProps<typeof MapControlStack>> = {}) {
  const handlers = {
    onToggle3D: jest.fn(),
    onResetOrientation: jest.fn(),
    onGetLocation: jest.fn(),
    onToggleActivities: jest.fn(),
    onToggleHeatmap: jest.fn(),
    onToggleSections: jest.fn(),
    onToggleRoutes: jest.fn(),
    onFitAll: jest.fn(),
    onChooseStyle: jest.fn(),
  };
  await render(
    <MapControlStack
      top={100}
      isDark={false}
      is3DMode={false}
      can3D
      compassShown={false}
      showActivities
      showHeatmap={false}
      showSections
      showRoutes={false}
      userLocationActive={false}
      locationLoading={false}
      drawnStyle="light"
      satelliteAvailable
      sectionCount={3}
      routeCount={2}
      activityCount={10}
      bearingAnim={new Animated.Value(0)}
      linePalette={mapPalette('light')}
      {...handlers}
      {...props}
    />
  );
  return handlers;
}

let mockIsDark = false;

afterAll(settleVariants);

describe('mapControlStack', () => {
  beforeAll(() => {
    useVariant('@/shared/app', 0);
    useVariant('react-i18next', 0);
  });

  /**
   * Scenario: the Map tab's control column over a library with activities,
   * sections, routes and the heatmap all available.
   *
   * Expected behaviour: the column holds locate and one layers control, then the
   * compass only while the map is turned or tilted, each drawn at the icon-button
   * size and lifted to the platform tap minimum by hit slop. 3D, the layer toggles
   * and fit-all live in the menu the layers control opens.
   */

  describe('MapControlStack', () => {
    it('draws the jobs mark first in the column, and a press opens it and shuts the menu', async () => {
      const open = jest.fn();
      await renderStack({
        jobsMark: { label: 'All background jobs done', glyph: null, open },
      });
      await fireEvent.press(screen.getByTestId('map-layers'));
      expect(screen.getByTestId('map-layers-menu')).toBeTruthy();

      const mark = screen.getByTestId('map-jobs');
      expect(mark.props.accessibilityLabel).toBe('All background jobs done');
      const column = screen.getByTestId('map-jobs-anchor').parent?.parent;
      const ids = (column?.children ?? []).map(
        (child) => (typeof child === 'string' ? null : child.props.testID) as string | null
      );
      expect(ids.indexOf('map-jobs-anchor')).toBe(0);
      expect(ids).toContain('map-location');

      await fireEvent.press(mark);
      expect(open).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId('map-layers-menu')).toBeNull();
    });

    it('draws the jobs mark glyph with no clipping ancestor on Android, so its count badge overhangs', async () => {
      const original = Platform.OS;
      Platform.OS = 'android';
      try {
        await renderStack({
          jobsMark: {
            label: 'Jobs running',
            glyph: <View testID="map-jobs-count" />,
            open: jest.fn(),
          },
        });
        const clipping: string[] = [];
        for (let at = screen.getByTestId('map-jobs-count').parent; at; at = at.parent) {
          if (
            typeof at.type === 'string' &&
            StyleSheet.flatten(at.props.style)?.overflow === 'hidden'
          ) {
            clipping.push(String(at.props.testID ?? at.type));
          }
        }
        expect(clipping).toEqual([]);
        const other = screen.getByTestId('map-location');
        expect(StyleSheet.flatten(other.props.style)?.overflow).toBe('hidden');
      } finally {
        Platform.OS = original;
      }
    });

    it('hands the jobs mark box to the anchor publisher, and lets go of it when the column unmounts', async () => {
      const attach = jest.fn();
      const onLayout = jest.fn();
      await renderStack({
        jobsMark: {
          label: 'All background jobs done',
          glyph: null,
          open: jest.fn(),
          anchor: { attach, onLayout },
        },
      });
      const wrapper = screen.getByTestId('map-jobs-anchor');
      expect(attach).toHaveBeenCalledTimes(1);
      expect(attach.mock.calls[0][0]).not.toBeNull();
      expect(wrapper.props.onLayout).toBe(onLayout);

      screen.unmount();
      expect(attach.mock.calls.at(-1)?.[0]).toBeNull();
    });

    it('leads the menu with the three styles, and one tap on a name sets it and closes the menu', async () => {
      const handlers = await renderStack();

      await fireEvent.press(screen.getByTestId('map-layers'));
      const menu = screen.getByTestId('map-layers-menu');
      const rowIds = within(menu)
        .getAllByTestId(/^map-(toggle|fit)/)
        .map((row) => row.props.testID);
      expect(rowIds[0]).toBe('map-toggle-style');

      expect(screen.getByTestId('map-toggle-style-light').props.accessibilityState).toMatchObject({
        selected: true,
      });

      await fireEvent.press(screen.getByTestId('map-toggle-style-satellite'));
      expect(handlers.onChooseStyle).toHaveBeenCalledTimes(1);
      expect(handlers.onChooseStyle).toHaveBeenCalledWith('satellite');
      expect(screen.queryByTestId('map-layers-menu')).toBeNull();
    });

    it('marks the drawn style, and disables satellite while it cannot be drawn', async () => {
      await renderStack({ drawnStyle: 'dark', satelliteAvailable: false });

      await fireEvent.press(screen.getByTestId('map-layers'));
      expect(screen.getByTestId('map-toggle-style-dark').props.accessibilityState).toMatchObject({
        selected: true,
      });
      expect(screen.getByTestId('map-toggle-style-light').props.accessibilityState).toMatchObject({
        selected: false,
      });
      expect(
        screen.getByTestId('map-toggle-style-satellite').props.accessibilityState
      ).toMatchObject({ disabled: true });
    });

    it('words the 3D row the same on and off, with its tick carrying the state', async () => {
      await renderStack({ is3DMode: false });
      await fireEvent.press(screen.getByTestId('map-layers'));
      const off = screen.getByTestId('map-toggle-3d').props.accessibilityLabel;
      expect(screen.getByTestId('map-toggle-3d').props.accessibilityState).toMatchObject({
        checked: false,
      });
      await screen.unmount();

      await renderStack({ is3DMode: true });
      await fireEvent.press(screen.getByTestId('map-layers'));
      expect(screen.getByTestId('map-toggle-3d').props.accessibilityLabel).toBe(off);
      expect(screen.getByTestId('map-toggle-3d').props.accessibilityState).toMatchObject({
        checked: true,
      });
    });

    it('opens a menu with every available layer, its state, and fit-all', async () => {
      const handlers = await renderStack();

      await fireEvent.press(screen.getByTestId('map-layers'));

      expect(screen.getByTestId('map-layers').props.accessibilityState).toMatchObject({
        expanded: true,
      });
      for (const id of LAYER_IDS) {
        expect(screen.getByTestId(id)).toBeTruthy();
      }
      expect(screen.getByTestId('map-toggle-activities').props.accessibilityState).toMatchObject({
        checked: true,
      });
      expect(screen.getByTestId('map-toggle-routes').props.accessibilityState).toMatchObject({
        checked: false,
      });

      await fireEvent.press(screen.getByTestId('map-toggle-routes'));
      await fireEvent.press(screen.getByTestId('map-toggle-heatmap'));
      expect(handlers.onToggleRoutes).toHaveBeenCalledTimes(1);
      expect(handlers.onToggleHeatmap).toHaveBeenCalledTimes(1);
      // A toggle leaves the menu open, so several layers change in one visit.
      expect(screen.getByTestId('map-toggle-sections')).toBeTruthy();
    });

    it('closes the menu on fit-all, on the layers control again, and on a tap outside it', async () => {
      const handlers = await renderStack();

      await fireEvent.press(screen.getByTestId('map-layers'));
      await fireEvent.press(screen.getByTestId('map-fit-all'));
      expect(handlers.onFitAll).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId('map-fit-all')).toBeNull();

      await fireEvent.press(screen.getByTestId('map-layers'));
      await fireEvent.press(screen.getByTestId('map-layers'));
      expect(screen.queryByTestId('map-toggle-activities')).toBeNull();

      await fireEvent.press(screen.getByTestId('map-layers'));
      await fireEvent.press(screen.getByTestId('menu-dismiss'));
      expect(screen.queryByTestId('map-toggle-activities')).toBeNull();
    });

    it('closes the open menu on back, and leaves back alone once it is shut', async () => {
      const back = stubHardwareBack();
      try {
        await renderStack();
        expect(back.press()).toBe(false);

        await fireEvent.press(screen.getByTestId('map-layers'));
        await act(() => {
          expect(back.press()).toBe(true);
        });

        expect(screen.queryByTestId('map-toggle-activities')).toBeNull();
        expect(back.press()).toBe(false);
      } finally {
        back.restore();
      }
    });
  });
});
