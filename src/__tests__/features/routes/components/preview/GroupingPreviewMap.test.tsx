import React from 'react';
import { render } from '@testing-library/react-native';
import { decodeCoords } from 'veloqrs';
import {
  GroupingPreviewMap,
  type GroupingRoute,
} from '@/features/routes/components/preview/GroupingPreviewMap';
import type { PaintedRoute } from '@/features/routes/lib/groupingParams';
import type { MapSurfaceProps, MapSurfaceRef } from '@/features/maps/components/MapSurface';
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
  });
});
