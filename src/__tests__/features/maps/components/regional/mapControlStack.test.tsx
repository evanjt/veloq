import React from 'react';
import { Animated, StyleSheet } from 'react-native';
import type { ReactTestInstance } from 'react-test-renderer';
import { act, render, fireEvent, screen, within } from '@testing-library/react-native';
import { MapControlStack } from '@/features/maps/components/regional/MapControlStack';
import { Icon } from '@/shared/ui/Icon';
import {
  controlHeight,
  layout,
  mapPalette,
  type MapPalette,
  colors,
  darkColors,
  raised,
  shadows,
} from '@/theme';
import { MapControlButton } from '@/features/maps/components/MapControlButton';
import { SECTION_LINE_DASH } from '@/features/maps/lib/mapLineWidths';
import { sportMarkColour } from '@/shared/activity/sportCategories';
import { initialiseI18n } from '@/i18n';
import { stubHardwareBack } from '@/__tests__/__shared__/hardwareBack';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ActivityMapControls } from '@/features/maps/components/ActivityMapControls';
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
    onToggleStyle: jest.fn(),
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
      styleIcon="weather-night"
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

const METRICS = {
  frame: { x: 0, y: 0, width: 400, height: 800 },
  insets: { top: 24, left: 0, right: 0, bottom: 0 },
};

function flat(node: { props: { style?: unknown } }) {
  return StyleSheet.flatten(node.props.style as never) ?? {};
}

function glyphColour(testID: string): string {
  const [glyph] = screen.getByTestId(testID).findAllByType(MaterialCommunityIcons);
  return glyph.props.color as string;
}

async function renderButton(props: Partial<React.ComponentProps<typeof MapControlButton>> = {}) {
  await render(
    <MapControlButton testID="probe" accessibilityLabel="Locate" onPress={jest.fn()} {...props}>
      <MapControlButton.Glyph name="crosshairs-gps" />
    </MapControlButton>
  );
  return screen.getByTestId('probe');
}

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
    vaultIt(
      'keeps the layer toggles and fit-all out of the column until the layers menu opens',
      async () => {
        await renderStack({ compassShown: true });

        for (const id of ['map-compass', 'map-location', 'map-layers']) {
          expect(screen.getByTestId(id)).toBeTruthy();
        }
        expect(screen.queryByTestId('map-toggle-3d')).toBeNull();
        for (const id of LAYER_IDS) {
          expect(screen.queryByTestId(id)).toBeNull();
        }
        expect(screen.getByTestId('map-layers').props.accessibilityState).toMatchObject({
          expanded: false,
        });
      }
    );

    vaultIt(
      'draws each column control at the icon-button size and reaches the tap minimum by slop',
      async () => {
        await renderStack({ compassShown: true });

        for (const id of ['map-compass', 'map-location', 'map-layers']) {
          const node = screen.getByTestId(id);
          const style = StyleSheet.flatten(node.props.style);
          expect(style.width ?? style.minWidth).toBe(controlHeight.button);
          expect(style.height ?? style.minHeight).toBe(controlHeight.button);
          const slop = node.props.hitSlop;
          expect(controlHeight.button + slop.top + slop.bottom).toBeGreaterThanOrEqual(
            layout.minTapTarget
          );
          expect(controlHeight.button + slop.left + slop.right).toBeGreaterThanOrEqual(
            layout.minTapTarget
          );
        }
      }
    );

    vaultIt('draws no compass while the map faces north and lies flat', async () => {
      await renderStack({ compassShown: false });

      expect(screen.queryByTestId('map-compass')).toBeNull();
      expect(screen.getByTestId('map-location')).toBeTruthy();
      expect(screen.getByTestId('map-layers')).toBeTruthy();
    });

    vaultIt('draws the compass while the map is turned or tilted', async () => {
      const handlers = await renderStack({ compassShown: true });

      await fireEvent.press(screen.getByTestId('map-compass'));

      expect(handlers.onResetOrientation).toHaveBeenCalledTimes(1);
    });

    vaultIt(
      'offers 3D as a layers row, and leaves it out when there are no activities to tilt',
      async () => {
        const handlers = await renderStack({ compassShown: true });
        await fireEvent.press(screen.getByTestId('map-layers'));
        await fireEvent.press(screen.getByTestId('map-toggle-3d'));
        expect(handlers.onToggle3D).toHaveBeenCalledTimes(1);
      }
    );

    vaultIt('leaves the 3D row out, not greyed, when there are no activities to tilt', async () => {
      await renderStack({ can3D: false, compassShown: true });
      await fireEvent.press(screen.getByTestId('map-layers'));

      expect(screen.queryByTestId('map-toggle-3d')).toBeNull();
      expect(screen.getByTestId('map-compass')).toBeTruthy();
      expect(screen.getByTestId('map-location')).toBeTruthy();
    });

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

    it('leads the menu with the map style and closes the menu on a press of it', async () => {
      const handlers = await renderStack();

      await fireEvent.press(screen.getByTestId('map-layers'));
      const menu = screen.getByTestId('map-layers-menu');
      const rowIds = within(menu)
        .getAllByTestId(/^map-(toggle|fit)/)
        .map((row) => row.props.testID);
      expect(rowIds[0]).toBe('map-toggle-style');

      await fireEvent.press(screen.getByTestId('map-toggle-style'));
      expect(handlers.onToggleStyle).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId('map-layers-menu')).toBeNull();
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

    vaultIt('draws the check glyph on a checked layer row only', async () => {
      await renderStack({ showSections: true, showRoutes: false });

      await fireEvent.press(screen.getByTestId('map-layers'));

      const checks = (rowId: string) =>
        within(screen.getByTestId(rowId))
          .UNSAFE_queryAllByType(Icon)
          .filter((icon) => icon.props.name === 'check')
          .map((icon) => icon.props.color);
      expect(checks('map-toggle-routes')).toHaveLength(0);
      expect(checks('map-toggle-sections')).toHaveLength(1);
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

    vaultIt('lists only the layers that have something to show', async () => {
      await renderStack({ sectionCount: 0, routeCount: 0, onToggleHeatmap: undefined });

      await fireEvent.press(screen.getByTestId('map-layers'));

      expect(screen.getByTestId('map-toggle-activities')).toBeTruthy();
      expect(screen.getByTestId('map-fit-all')).toBeTruthy();
      for (const id of ['map-toggle-sections', 'map-toggle-heatmap', 'map-toggle-routes']) {
        expect(screen.queryByTestId(id)).toBeNull();
      }
    });

    vaultIt(
      'offers the layers control with the map style alone when nothing else can be layered',
      async () => {
        await renderStack({
          can3D: false,
          activityCount: 0,
          sectionCount: 0,
          routeCount: 0,
          onToggleHeatmap: undefined,
        });

        expect(screen.getByTestId('map-location')).toBeTruthy();
        await fireEvent.press(screen.getByTestId('map-layers'));

        expect(screen.getByTestId('map-toggle-style')).toBeTruthy();
        for (const id of [
          'map-toggle-3d',
          'map-toggle-activities',
          'map-toggle-sections',
          'map-toggle-heatmap',
          'map-toggle-routes',
          'map-fit-all',
        ]) {
          expect(screen.queryByTestId(id)).toBeNull();
        }
      }
    );

    describe('the key', () => {
      beforeAll(async () => {
        await initialiseI18n('en-GB');
      });

      const HEAT = ['#0B2F2B', '#2D7D74', '#B8EDE4'];

      async function openKey(props: Partial<React.ComponentProps<typeof MapControlStack>> = {}) {
        await renderStack({ keyCategories: ['Ride', 'Run'], heatKeyColours: HEAT, ...props });
        await fireEvent.press(screen.getByTestId('map-layers'));
      }

      const swatchColour = (rowId: string) =>
        StyleSheet.flatten(
          within(screen.getByTestId(rowId)).getByTestId('map-key-swatch').props.style
        ).backgroundColor;

      vaultIt(
        'names each sport in view beside a swatch in the colour its dots are drawn in',
        async () => {
          await openKey();

          expect(swatchColour('map-key-category-Ride')).toBe(sportMarkColour('Ride', false));
          expect(swatchColour('map-key-category-Run')).toBe(sportMarkColour('Run', false));
          expect(
            within(screen.getByTestId('map-key-category-Ride')).getByText('Cycling')
          ).toBeTruthy();
          expect(
            within(screen.getByTestId('map-key-category-Run')).getByText('Running')
          ).toBeTruthy();
          expect(screen.queryByTestId('map-key-category-Water')).toBeNull();
        }
      );

      vaultIt('explains the fade from a recent dot to one a year old or more', async () => {
        await openKey();

        const recency = screen.getByTestId('map-key-recency');
        expect(within(recency).getByText('Recent')).toBeTruthy();
        expect(within(recency).getByText('A year or more')).toBeTruthy();
      });

      vaultIt('names what the recency ramp measures above its bar', async () => {
        await openKey();

        expect(
          within(screen.getByTestId('map-key-recency')).getByText('Activity age')
        ).toBeTruthy();
      });

      vaultIt('names what the heat ramp measures above its bar', async () => {
        await openKey({ showHeatmap: true });

        expect(within(screen.getByTestId('map-key-heat')).getByText('Passes')).toBeTruthy();
      });

      vaultIt('draws the heat ramp from fewer to more passes while the heatmap shows', async () => {
        await openKey({ showHeatmap: true });

        const heat = screen.getByTestId('map-key-heat');
        expect(within(heat).getByText('Fewer passes')).toBeTruthy();
        expect(within(heat).getByText('More passes')).toBeTruthy();
        const steps = within(heat)
          .getAllByTestId('map-key-ramp-step')
          .map((step) => StyleSheet.flatten(step.props.style).backgroundColor);
        expect(steps[0]).toBe(HEAT[0]);
        expect(steps[steps.length - 1]).toBe(HEAT[HEAT.length - 1]);
      });

      vaultIt('hides each row with its layer', async () => {
        await openKey({ showActivities: false, showHeatmap: false });

        expect(screen.queryByTestId('map-key-category-Ride')).toBeNull();
        expect(screen.queryByTestId('map-key-recency')).toBeNull();
        expect(screen.queryByTestId('map-key-heat')).toBeNull();
      });

      vaultIt(
        "draws each shown layer's key inside its own row, the sports on one wrapping line",
        async () => {
          await openKey({ showHeatmap: true });

          const activities = within(screen.getByTestId('map-toggle-activities'));
          expect(activities.getByTestId('map-key-recency')).toBeTruthy();
          const sports = activities.getByTestId('map-key-categories');
          expect(within(sports).getByTestId('map-key-category-Ride')).toBeTruthy();
          expect(within(sports).getByTestId('map-key-category-Run')).toBeTruthy();
          expect(StyleSheet.flatten(sports.props.style).flexWrap).toBe('wrap');
          expect(
            within(screen.getByTestId('map-toggle-heatmap')).getByTestId('map-key-heat')
          ).toBeTruthy();
        }
      );

      vaultIt('keeps the layer name as the row label and reads its key as the hint', async () => {
        await openKey({ showHeatmap: true });

        const activities = screen.getByTestId('map-toggle-activities');
        expect(activities.props.accessibilityLabel).toBe('Activities');
        expect(activities.props.accessibilityHint).toContain('Cycling');
        expect(activities.props.accessibilityHint).toContain('A year or more');
        const heat = screen.getByTestId('map-toggle-heatmap');
        expect(heat.props.accessibilityHint).toContain('Fewer passes');
        expect(heat.props.accessibilityHint).toContain('More passes');
        expect(screen.getByTestId('map-toggle-routes').props.accessibilityHint).toBeUndefined();
      });

      vaultIt('stretches each ramp to the label column', async () => {
        await openKey({ showHeatmap: true });

        for (const id of ['map-key-recency', 'map-key-heat']) {
          const style = StyleSheet.flatten(screen.getByTestId(id).props.style);
          expect(style.width).toBeUndefined();
          expect(style.alignSelf).toBe('stretch');
        }
      });

      vaultIt('drops the heat ramp from its row when the heatmap is off', async () => {
        await openKey({ showHeatmap: false });

        expect(screen.getByTestId('map-toggle-heatmap')).toBeTruthy();
        expect(screen.queryByTestId('map-key-heat')).toBeNull();
        expect(screen.getByTestId('map-toggle-heatmap').props.accessibilityHint).toBeUndefined();
      });

      vaultIt('draws no heat ramp when the map has no heatmap layer to show', async () => {
        await openKey({ showHeatmap: true, onToggleHeatmap: undefined });

        expect(screen.queryByTestId('map-key-heat')).toBeNull();
      });

      describe('for the section and route lines', () => {
        const flat = (node: ReactTestInstance) =>
          StyleSheet.flatten(node.props.style) as Record<string, unknown>;

        async function openLines(base: MapPalette, props = {}) {
          await openKey({ showRoutes: true, linePalette: base, ...props });
        }

        vaultIt(
          'draws each key inside its own row, under the label, as a swatch with no caption',
          async () => {
            await openLines(mapPalette('light'));

            for (const [row, key] of [
              ['map-toggle-sections', 'map-key-sections'],
              ['map-toggle-routes', 'map-key-routes'],
            ] as const) {
              const keyNode = within(screen.getByTestId(row)).getByTestId(key);
              expect(within(keyNode).getByTestId('map-key-swatch')).toBeTruthy();
              expect(
                within(keyNode)
                  .queryAllByText(/./)
                  .map((text) => text.props.children)
              ).toEqual([]);
              expect(screen.getByTestId(row).props.accessibilityHint).toBeUndefined();
            }
            expect(screen.queryByText('Each section its own colour')).toBeNull();
            expect(screen.queryByText('Each route its own colour')).toBeNull();
          }
        );

        vaultIt.each(['light', 'dark', 'satellite'] as const)(
          "draws sections as a dash of several section colours on the %s base's edge",
          async (base) => {
            const palette = mapPalette(base);
            await openLines(palette);

            const key = within(screen.getByTestId('map-key-sections'));
            expect(flat(key.getByTestId('map-key-swatch')).backgroundColor).toBe(palette.edge);
            const dashes = key.getAllByTestId('map-key-dash').map(flat);
            const gaps = key.getAllByTestId('map-key-dash-gap').map(flat);
            const colours = new Set(dashes.map((dash) => dash.backgroundColor));
            expect(colours.size).toBeGreaterThanOrEqual(2);
            for (const colour of colours) expect(palette.layer.sections).toContain(colour);
            expect(gaps.length).toBeGreaterThanOrEqual(1);
            const [on, off] = SECTION_LINE_DASH;
            for (const dash of dashes) {
              expect((dash.width as number) / (dash.height as number)).toBeCloseTo(on);
            }
            for (const gap of gaps) {
              expect((gap.width as number) / (dashes[0]!.height as number)).toBeCloseTo(off);
            }
          }
        );

        vaultIt.each(['light', 'dark', 'satellite'] as const)(
          "draws routes as a solid run of route colours on the %s base's edge",
          async (base) => {
            const palette = mapPalette(base);
            await openLines(palette);

            const key = within(screen.getByTestId('map-key-routes'));
            expect(flat(key.getByTestId('map-key-swatch')).backgroundColor).toBe(palette.edge);
            expect(key.queryAllByTestId('map-key-dash')).toHaveLength(0);
            const runs = key.getAllByTestId('map-key-run').map((run) => flat(run).backgroundColor);
            expect(new Set(runs).size).toBeGreaterThanOrEqual(2);
            for (const colour of runs) expect(palette.layer.routes).toContain(colour);
          }
        );

        vaultIt('hides each key while its layer is off', async () => {
          await openLines(mapPalette('light'), { showSections: false, showRoutes: false });

          expect(screen.getByTestId('map-toggle-sections')).toBeTruthy();
          expect(screen.getByTestId('map-toggle-routes')).toBeTruthy();
          expect(screen.queryByTestId('map-key-sections')).toBeNull();
          expect(screen.queryByTestId('map-key-routes')).toBeNull();
          expect(screen.getByTestId('map-toggle-sections').props.accessibilityHint).toBeUndefined();
          expect(screen.getByTestId('map-toggle-routes').props.accessibilityHint).toBeUndefined();
        });
      });
    });
  });
});

vaultDescribe('mapControlButton', () => {
  beforeAll(() => {
    useVariant('@/shared/app', 1);
    useVariant('react-i18next', 1);
  });

  /**
   * Scenario: a round button floats over a map, on the activity hero, the section page, the Map tab
   * and the recording map, in either theme and either state.
   *
   * Expected behaviour: it is drawn as a 40 px disc on the raised surface with the map-overlay
   * shadow, keeping that shadow in dark mode and adding the card edge there, and its hit area reaches
   * the platform tap minimum through slop. A toggle that is on fills the control-on blue under the
   * on-fill glyph and tells a screen reader it is selected, and every map draws that state alike.
   */

  afterEach(() => {
    mockIsDark = false;
  });

  describe('MapControlButton', () => {
    it('draws a 40 px disc and lifts its hit area to the tap minimum through slop', async () => {
      const node = await renderButton();
      const style = flat(node);

      expect(style.width).toBe(controlHeight.button);
      expect(style.height).toBe(controlHeight.button);
      expect(style.borderRadius).toBe(layout.borderRadiusFull);
      const slop = node.props.hitSlop;
      expect(controlHeight.button + slop.top + slop.bottom).toBeGreaterThanOrEqual(
        layout.minTapTarget
      );
      expect(controlHeight.button + slop.left + slop.right).toBeGreaterThanOrEqual(
        layout.minTapTarget
      );
    });

    it('sits on the raised surface with the map-overlay shadow in light', async () => {
      const style = flat(await renderButton());

      expect(style.backgroundColor).toBe(colors.surfaceRaised);
      expect(style).toMatchObject(shadows.mapOverlay);
    });

    it('keeps the map-overlay shadow in dark and adds the card edge', async () => {
      mockIsDark = true;
      const style = flat(await renderButton());

      expect(style.backgroundColor).toBe(darkColors.surfaceRaised);
      expect(style).toMatchObject(shadows.mapOverlay);
      expect(style).toMatchObject(raised('mapOverlay', true));
    });

    it('carries its label to a screen reader', async () => {
      const node = await renderButton();

      expect(node.props.accessibilityLabel).toBe('Locate');
      expect(node.props.accessibilityRole).toBe('button');
    });

    it.each([false, true])(
      'fills control-on under the on-fill glyph when selected (dark %s)',
      async (isDark) => {
        mockIsDark = isDark;
        const node = await renderButton({ selected: true });

        expect(node.props.accessibilityState).toMatchObject({ selected: true });
        expect(flat(node).backgroundColor).toBe((isDark ? darkColors : colors).controlOn);
        expect(glyphColour('probe')).toBe(colors.textOnFill);
      }
    );

    it('reports an unselected toggle as not selected, on the raised surface', async () => {
      const node = await renderButton({ selected: false });

      expect(node.props.accessibilityState).toMatchObject({ selected: false });
      expect(flat(node).backgroundColor).toBe(colors.surfaceRaised);
      expect(glyphColour('probe')).toBe(colors.iconSecondary);
    });
  });

  describe('the map control columns draw one button', () => {
    it('reports locate on to a screen reader, and draws the layers button alike on both maps', async () => {
      await render(
        <SafeAreaProvider initialMetrics={METRICS}>
          <MapControlStack
            top={100}
            linePalette={mapPalette('light')}
            isDark={false}
            is3DMode
            can3D
            styleIcon="weather-night"
            onToggleStyle={jest.fn()}
            compassShown={false}
            showActivities
            showHeatmap={false}
            showSections={false}
            showRoutes={false}
            userLocationActive
            locationLoading={false}
            sectionCount={0}
            routeCount={0}
            activityCount={0}
            bearingAnim={new Animated.Value(0)}
            onToggle3D={jest.fn()}
            onResetOrientation={jest.fn()}
            onGetLocation={jest.fn()}
            onToggleActivities={jest.fn()}
            onFitAll={jest.fn()}
          />
          <ActivityMapControls
            nextStyle="light"
            onToggleStyle={jest.fn()}
            hasGradientData={false}
            gradientActive={false}
            onToggleGradient={jest.fn()}
            is3DMode
            is3DLoading={false}
            hasRoute
            onToggle3D={jest.fn()}
            bearingAnim={new Animated.Value(0)}
            onResetOrientation={jest.fn()}
            compassShown={false}
            enableFullscreen={false}
            onOpenFullscreen={jest.fn()}
            mapHeight={400}
            isDark={false}
            basePalette={mapPalette('light')}
          />
        </SafeAreaProvider>
      );

      expect(screen.getByTestId('map-location').props.accessibilityState).toMatchObject({
        selected: true,
      });
      for (const id of ['map-layers', 'activity-map-layers']) {
        const style = flat(screen.getByTestId(id));
        expect(style.width).toBe(controlHeight.button);
        expect(style.height).toBe(controlHeight.button);
        expect(style).toMatchObject(shadows.mapOverlay);
      }
    });
  });
});
