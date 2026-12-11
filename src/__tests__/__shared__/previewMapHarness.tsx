/**
 * Stand-ins for what the detection preview map reaches past its own props: the engine's line
 * decoder, the map surface, the map preferences and the theme. Each factory reads `previewMap`
 * when it is called rather than when the module is mocked, so one suite can render the map under
 * several of them, setting the state in a `beforeEach` after `resetPreviewMap`.
 *
 *     jest.mock('veloqrs', () =>
 *       require('../__shared__/veloqrsStub').withOverrides(
 *         require('../__shared__/previewMapHarness').veloqrsOverrides()
 *       )
 *     );
 *     jest.mock('@/features/maps', () => require('../__shared__/previewMapHarness').mapsMock());
 */
import React from 'react';

type Coord = { longitude: number; latitude: number };
type Decode = (buf: ArrayBuffer) => Coord[];

export type SurfaceSources = Record<string, { data: GeoJSON.FeatureCollection }>;

/** The props the map surface was rendered with, one entry per render. */
export interface SurfaceRender {
  sources: SurfaceSources;
  onPress: (event: unknown) => void;
  mapStyle: string;
}

/** Every line decodes to the same short stroke near the preview's area. */
export const decodeFixedStroke: Decode = () => [
  { longitude: 8.7, latitude: 47.5 },
  { longitude: 8.71, latitude: 47.51 },
];

/** The first byte of the buffer picks the line, so each catalogue's geometry is distinct. */
export const decodeByFirstByte: Decode = (buf) => {
  const base = new Uint8Array(buf)[0];
  return [
    { longitude: base, latitude: 47.5 },
    { longitude: base + 0.01, latitude: 47.51 },
  ];
};

interface PreviewMapState {
  /** `null` leaves the engine stub's own decoder, which decodes every line to nothing. */
  decodeCoords: Decode | null;
  /** `actual` renders the shipped map surface rather than the stand-in that records its props. */
  surface: 'stand-in' | 'actual';
  /** `actual` reads the shipped preferences context, which needs its provider around the tree. */
  preferences: 'stand-in' | 'actual';
  /** What the stand-in preferences report as the athlete's global basemap. */
  globalMapStyle: string;
  isDark: boolean;
}

export const previewMap: PreviewMapState = {
  decodeCoords: decodeFixedStroke,
  surface: 'stand-in',
  preferences: 'stand-in',
  globalMapStyle: 'light',
  isDark: false,
};

export const surfaceRenders: SurfaceRender[] = [];
export const mockFitBounds = jest.fn();
export const mockGetGlobalMapStyle = jest.fn(() => previewMap.globalMapStyle);
export const mockSetGlobalMapStyle = jest.fn();

export function resetPreviewMap() {
  previewMap.decodeCoords = decodeFixedStroke;
  previewMap.surface = 'stand-in';
  previewMap.preferences = 'stand-in';
  previewMap.globalMapStyle = 'light';
  previewMap.isDark = false;
  surfaceRenders.length = 0;
  mockFitBounds.mockClear();
  mockGetGlobalMapStyle.mockClear();
  mockSetGlobalMapStyle.mockClear();
}

/** The engine overrides the shared stub takes: the line decoder follows `previewMap`. */
export function veloqrsOverrides() {
  const stubDecode = require('./veloqrsStub').decodeCoords as Decode;
  return {
    decodeCoords: (buf: ArrayBuffer) => (previewMap.decodeCoords ?? stubDecode)(buf),
  };
}

/**
 * The real feature, so the coordinate helpers and the credit line under test are the shipped
 * ones. Only the surface is stood in for.
 */
export function mapsMock() {
  const { View } = require('react-native');
  const actual = jest.requireActual('@/features/maps');
  const StandIn = React.forwardRef(function MapSurfaceStandIn(props: SurfaceRender, ref) {
    React.useImperativeHandle(ref, () => ({ fitBounds: mockFitBounds }), []);
    surfaceRenders.push(props);
    return <View testID="map-surface" />;
  });
  const MapSurface = React.forwardRef(function MapSurface(props: SurfaceRender, ref) {
    const Surface = previewMap.surface === 'actual' ? actual.MapSurface : StandIn;
    return <Surface {...props} ref={ref} />;
  });
  return { ...actual, MapSurface };
}

export function mapPreferencesMock() {
  const actual = jest.requireActual('@/features/settings/stores/MapPreferencesContext');
  const standIn = () => ({
    preferences: { smartFallback: 'theme' },
    getGlobalMapStyle: () => mockGetGlobalMapStyle(),
    setGlobalMapStyle: mockSetGlobalMapStyle,
  });
  return {
    ...actual,
    useMapPreferences: () => {
      const read = previewMap.preferences === 'actual' ? actual.useMapPreferences : standIn;
      return read();
    },
  };
}

export function appMock() {
  return { useTheme: () => ({ isDark: previewMap.isDark }) };
}
