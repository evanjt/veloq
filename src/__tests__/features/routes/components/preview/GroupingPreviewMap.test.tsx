import React from 'react';
import { act, render, within } from '@testing-library/react-native';
import { decodeCoords } from 'veloqrs';
import {
  GroupingPreviewMap,
  type GroupingRoute,
} from '@/features/routes/components/preview/GroupingPreviewMap';
import { MAP_ATTRIBUTIONS } from '@/features/maps/components/mapStyles';
import type { PaintedRoute } from '@/features/routes/lib/groupingParams';
import type {
  MapCameraState,
  MapSurfaceProps,
  MapSurfaceRef,
} from '@/features/maps/components/MapSurface';
import { StyleSheet } from 'react-native';
import { spacing } from '@/theme';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('@/features/maps', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/maps', [
    () => {
      const ReactActual = jest.requireActual<typeof React>('react');
      const { View } = jest.requireActual<typeof import('react-native')>('react-native');
      return {
        // The real feature, so the credit line under test is the shipped one. Only
        // the surface is stood in for.
        ...jest.requireActual('@/features/maps'),
        MapSurface: ReactActual.forwardRef((props: MapSurfaceProps, ref: React.Ref<unknown>) => {
          mockSurfaceProps.push(props);
          ReactActual.useImperativeHandle(
            ref,
            () => ({ fitBounds: mockFitBounds }) as unknown as MapSurfaceRef
          );
          return <View testID="map-surface" />;
        }),
      };
    },
    () => {
      const ReactActual = jest.requireActual<typeof React>('react');
      const { View } = jest.requireActual<typeof import('react-native')>('react-native');
      return {
        ...jest.requireActual('@/features/maps'),
        MapSurface: ReactActual.forwardRef((_props: unknown, _ref: React.Ref<unknown>) => (
          <View testID="map-surface" />
        )),
      };
    },
  ])
);

jest.mock('@/shared/app/useTheme', () => ({ useTheme: () => ({ isDark: false }) }));

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
  ])
);

const mockSurfaceProps: MapSurfaceProps[] = [];

const mockFitBounds = jest.fn();

const AARE_TOWN = { lat: 46.948, lng: 7.447 };

const FAR_TOWN = { lat: -33.9, lng: 151.2 };

const LOOP: GroupingRoute = {
  groupId: 'loop',
  encodedPolyline: new ArrayBuffer(8),
  bounds: { minLat: 46.9, maxLat: 47.02, minLng: 7.38, maxLng: 7.52 },
};

const COMMUTE: GroupingRoute = {
  groupId: 'commute',
  encodedPolyline: new ArrayBuffer(8),
  bounds: { minLat: 46.94, maxLat: 46.96, minLng: 7.44, maxLng: 7.6 },
};

const PAINT_LOOP: PaintedRoute = {
  groupId: 'loop',
  previewKey: 'a',
  previewSize: 2,
  isLargest: true,
  mergesWithAnother: false,
  splits: false,
};

function settle(center: [number, number], zoom: number) {
  const state: MapCameraState = {
    center,
    zoom,
    bearing: 0,
    pitch: 0,
    bounds: {
      sw: [center[0] - 0.01, center[1] - 0.01],
      ne: [center[0] + 0.01, center[1] + 0.01],
    },
  };
  act(() => {
    mockSurfaceProps[mockSurfaceProps.length - 1].onRegionDidChange?.(state, true);
  });
}

const LEGEND_KINDS = ['largest', 'merging', 'other', 'dropped', 'area'] as const;

afterAll(settleVariants);

describe('GroupingPreviewMap', () => {
  beforeAll(() => {
    useVariant('@/features/maps', 0);
    useVariant('veloqrs', 0);
  });

  /** A town on the Aare, inside the national imagery's box. */

  beforeEach(() => {
    mockSurfaceProps.length = 0;
    mockFitBounds.mockClear();
  });

  describe('GroupingPreviewMap attribution and legend', () => {
    vaultIt('credits the street basemap it draws', async () => {
      const tree = await render(
        <GroupingPreviewMap
          routes={[]}
          centre={AARE_TOWN}
          painted={[]}

          mapStyle="light"
        />
      );

      expect(tree.getByTestId('map-attribution-text').props.children).toBe(MAP_ATTRIBUTIONS.light);
    });

    vaultIt('credits the satellite source drawn where the camera settles', async () => {
      const tree = await render(
        <GroupingPreviewMap
          routes={[]}
          centre={AARE_TOWN}
          painted={[]}

          mapStyle="satellite"
        />
      );

      settle([AARE_TOWN.lng, AARE_TOWN.lat], 15);
      expect(tree.getByTestId('map-attribution-text').props.children).toContain('swisstopo');

      settle([-40, 0], 15);
      expect(tree.getByTestId('map-attribution-text').props.children).not.toContain('swisstopo');
    });

    vaultIt('draws the selected area as a box and lists it in the legend', async () => {
      const tree = await render(
        <GroupingPreviewMap
          routes={[]}
          centre={AARE_TOWN}
          painted={[]}

          mapStyle="light"
        />
      );

      const sources = mockSurfaceProps[mockSurfaceProps.length - 1].sources ?? {};
      const area = sources['preview-area'];
      expect(area?.kind).toBe('geojson');
      const features = (area as { data: GeoJSON.FeatureCollection }).data.features;
      expect(features).toHaveLength(1);
      expect(features[0]?.geometry.type).toBe('Polygon');
      expect(tree.getByTestId('grouping-legend-area')).toBeTruthy();
    });

    vaultIt('draws no box and no legend entry without an area', async () => {
      const tree = await render(
        <GroupingPreviewMap routes={[]} centre={null} painted={[]} mapStyle="light" />
      );

      const sources = mockSurfaceProps[mockSurfaceProps.length - 1].sources ?? {};
      const area = sources['preview-area'] as { data: GeoJSON.FeatureCollection };
      expect(area.data.features).toHaveLength(0);
      expect(tree.queryByTestId('grouping-legend-area')).toBeNull();
    });

    vaultIt('keys its rows on the map key card', async () => {
      const tree = await render(
        <GroupingPreviewMap routes={[]} centre={AARE_TOWN} painted={[]} mapStyle="light" />
      );

      const key = tree.getByTestId('grouping-preview-key');
      expect(within(key).getByTestId('grouping-legend-area')).toBeTruthy();
    });
  });

  describe('GroupingPreviewMap camera', () => {
    beforeEach(() => {
      jest.mocked(decodeCoords).mockReset();
      jest.mocked(decodeCoords).mockReturnValue([
        { latitude: 46.94, longitude: 7.44 },
        { latitude: 46.95, longitude: 7.45 },
      ]);
    });

    it('keeps the viewport when a knob answer repaints the same routes', () => {
      const tree = render(
        <GroupingPreviewMap
          routes={[LOOP, COMMUTE]}
          centre={AARE_TOWN}
          painted={[]}

          mapStyle="light"
        />
      );
      expect(mockFitBounds).toHaveBeenCalledTimes(1);

      tree.rerender(
        <GroupingPreviewMap
          routes={[LOOP, COMMUTE]}
          centre={AARE_TOWN}
          painted={[PAINT_LOOP]}

          mapStyle="light"
        />
      );

      expect(mockFitBounds).toHaveBeenCalledTimes(1);
    });

    vaultIt('refits when the athlete chooses another area', () => {
      const tree = render(
        <GroupingPreviewMap
          routes={[LOOP, COMMUTE]}
          centre={AARE_TOWN}
          painted={[]}

          mapStyle="light"
        />
      );

      tree.rerender(
        <GroupingPreviewMap
          routes={[LOOP, COMMUTE]}
          centre={FAR_TOWN}
          painted={[]}

          mapStyle="light"
        />
      );

      expect(mockFitBounds).toHaveBeenCalledTimes(2);
    });

    it('refits when the routes for the area land after the first paint', () => {
      const tree = render(
        <GroupingPreviewMap
          routes={[]}
          centre={AARE_TOWN}
          painted={[]}

          mapStyle="light"
        />
      );
      expect(mockFitBounds).toHaveBeenCalledTimes(1);

      tree.rerender(
        <GroupingPreviewMap
          routes={[LOOP, COMMUTE]}
          centre={AARE_TOWN}
          painted={[]}

          mapStyle="light"
        />
      );

      expect(mockFitBounds).toHaveBeenCalledTimes(2);
    });

    vaultIt('decodes each route line once across knob answers', () => {
      // Fresh buffers, since a line decoded by an earlier test stays cached.
      const routes = [
        { ...LOOP, encodedPolyline: new ArrayBuffer(8) },
        { ...COMMUTE, encodedPolyline: new ArrayBuffer(8) },
      ];
      const tree = render(
        <GroupingPreviewMap
          routes={routes}
          centre={AARE_TOWN}
          painted={[]}

          mapStyle="light"
        />
      );
      expect(decodeCoords).toHaveBeenCalledTimes(2);

      tree.rerender(
        <GroupingPreviewMap
          routes={[...routes]}
          centre={AARE_TOWN}
          painted={[PAINT_LOOP]}

          mapStyle="light"
        />
      );

      expect(decodeCoords).toHaveBeenCalledTimes(2);
    });
  });
});

vaultDescribe('groupingPreviewKey', () => {
  beforeAll(() => {
    useVariant('@/features/maps', 1);
    useVariant('veloqrs', 0);
  });

  /**
   * Scenario: the route grouping preview's key sits over a map that the expanded sheet and the
   * area chips leave shallow.
   * Expected behaviour: the key spans the map's width and lays its rows out in wrapping lines, so
   * it takes no more height than it needs and no row sits under the chips. Jest cannot measure
   * the layout; the device capture is the proof, and this test pins the layout the capture checks.
   */

  describe('GroupingPreviewMap key', () => {
    it('spans the map width and wraps its rows in one row container', async () => {
      const tree = await render(
        <GroupingPreviewMap routes={[]} centre={AARE_TOWN} painted={[]} mapStyle="light" />
      );

      const key = StyleSheet.flatten(tree.getByTestId('grouping-preview-key').props.style);
      expect(key.left).toBe(spacing.sm);
      expect(key.right).toBe(spacing.sm);

      const rows = tree.getByTestId('grouping-preview-key-rows');
      expect(StyleSheet.flatten(rows.props.style)).toEqual(
        expect.objectContaining({ flexDirection: 'row', flexWrap: 'wrap' })
      );
      for (const kind of LEGEND_KINDS) {
        expect(within(rows).getByTestId(`grouping-legend-${kind}`)).toBeTruthy();
      }
    });
  });
});
