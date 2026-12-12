import { Platform } from 'react-native';
import {
  TERRAIN_UPSTREAM_TEMPLATE,
  HILLSHADE_INSERT_INDEX_SCRIPT,
  TERRAIN_3D_CONFIG,
  getNextStyle,
  getStyleIcon,
  getCombinedSatelliteStyle,
  rewriteGroundRasterUrls,
  rewriteSatelliteUrls,
  rewriteVectorUrls,
  getCombinedSatelliteAttribution,
  satelliteProviders,
  SATELLITE_SOURCES,
  SATELLITE_TILE_SIZE,
  regionalSatelliteSourceIds,
  statusBarStyleForMap,
} from '@/features/maps/components/mapStyles';
import { buildMapSurfaceHtml, buildSnapshotWorkerHtml } from '@/features/maps/lib/htmlBuilders';
import { tileProtocolsScript } from '@/features/maps/lib/htmlBuilders/shared';
import { buildRenderSnapshotScript } from '@/features/maps/lib/htmlBuilders/terrainSnapshotScripts';
import type { SnapshotRequest } from '@/features/maps/lib/htmlBuilders/terrainSnapshotScripts';
import { dropRetiredTileCachesScript } from '@/features/maps/lib/tileCacheBudget';
import { LIBERTY_STYLE } from '@/features/maps/styles/liberty';
import { heatmapTileTemplate } from '@/features/maps/lib/heatmapTiles';
import { buildSnapshotWorkerHtml as buildSnapshotWorkerHtmlPageHasNoTileProtocols } from '@/features/maps/lib/htmlBuilders/snapshotWorker';
import { LIBERTY_SOURCES } from '@/features/maps/styles/liberty/sources';
import { DARK_MATTER_STYLE } from '@/features/maps/styles/darkMatter';
import { computeAttribution } from '@/features/maps/lib/computeAttribution';
import type { LngLatBounds } from '@/features/maps/lib/coordinates';
import { MAP_SOURCE_CREDITS } from '@/features/maps/lib/mapSourceCredits';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides({
        basemapStore: () => ({
          setSourceTemplate: jest.fn(),
          tileListener: () => ({ ports: [41001, 41002], token: 'a1b2c3d4' }),
        }),
      }),
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides({
        basemapStore: () => {
          throw new Error('no store');
        },
      }),
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides({
        basemapStore: () => ({ setSourceTemplate: mockSetSourceTemplate }),
      }),
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides({
        basemapStore: () => ({
          setSourceTemplate: mockSetSourceTemplate,
          setCompositeSource: mockSetCompositeSource,
          tileListener: () => ({ ports: [41001], token: 'a1b2c3d4' }),
        }),
      }),
  ])
);

const TERRAIN_BUCKET = 'veloq-terrain-dem-v1';

function onPlatform(os: 'android' | 'ios') {
  Object.defineProperty(Platform, 'OS', { value: os, configurable: true });
}

const request: SnapshotRequest = {
  activityId: 'a1',
  coordinates: [
    [7.447, 46.948],
    [7.449, 46.95],
  ],
  camera: { center: [7.448, 46.949], zoom: 12, bearing: 0, pitch: 60 },
  mapStyle: 'light',
};

const STORE_DEM = {
  android: 'http://127.0.0.1:41002/a1b2c3d4/terrain/{z}/{x}/{y}.png',
  ios: '/veloq-tile/terrain/{z}/{x}/{y}.png',
};

type Layer = { id: string };

const hillshadeInsertIndex = new Function(
  `${HILLSHADE_INSERT_INDEX_SCRIPT}; return hillshadeInsertIndex;`
)() as (layers: Layer[], candidates: readonly string[]) => number;

const candidates = TERRAIN_3D_CONFIG.hillshadeInsertBeforeCandidates;

const PAGE_PROTOCOLS = ['cached-satellite', 'cached-ground', 'cached-vector', 'heatmap-file'];

const mockSetSourceTemplate = jest.fn();

const PLANET = 'https://tiles.openfreemap.org/planet';

type Point = { name: string; lat: number; lng: number };

const ZOOM = 15;

function tileBounds(z: number, x: number, y: number): [number, number, number, number] {
  const n = 2 ** z;
  const lng = (i: number) => (i / n) * 360 - 180;
  const lat = (j: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * j) / n))) * 180) / Math.PI;
  return [lng(x), lat(y + 1), lng(x + 1), lat(y)];
}

function resolves(p: Point, z: number = ZOOM): string | undefined {
  const n = 2 ** z;
  const x = Math.floor(((p.lng + 180) / 360) * n);
  const rad = (p.lat * Math.PI) / 180;
  const y = Math.floor(((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n);
  const [tw, ts, te, tn] = tileBounds(z, x, y);
  return satelliteProviders('satellite-regions').find(
    (provider) =>
      z >= provider.minZoom &&
      z <= provider.maxZoom &&
      provider.boxes.some(([w, s, e, nn]) => tw < e && te > w && ts < nn && tn > s)
  )?.source;
}

const AUSTRIA: Point[] = [
  { name: 'Innsbruck', lat: 47.269, lng: 11.404 },
  { name: 'Lienz', lat: 46.829, lng: 12.768 },
  { name: 'Freistadt', lat: 48.509, lng: 14.5 },
  { name: 'Gmünd', lat: 48.753, lng: 15.001 },
  { name: 'Retz', lat: 48.767, lng: 15.95 },
  { name: 'Hainburg', lat: 48.145, lng: 16.94 },
  { name: 'Eisenstadt', lat: 47.845, lng: 16.52 },
  { name: 'Klagenfurt', lat: 46.625, lng: 14.305 },
];

const NOT_AUSTRIA: Point[] = [
  { name: 'Bormio', lat: 46.467, lng: 10.37 },
  { name: 'Bolzano', lat: 46.5, lng: 11.35 },
  { name: 'Merano', lat: 46.67, lng: 11.16 },
  { name: 'Budweis', lat: 48.975, lng: 14.475 },
  { name: 'Znojmo', lat: 48.855, lng: 16.05 },
  { name: 'Bratislava', lat: 48.145, lng: 17.1 },
  { name: 'Sopron', lat: 47.685, lng: 16.59 },
];

const BLANK_GROUND: [number, number][] = [
  [46.5475, 12.8265],
  [46.5475, 12.9474],
  [46.5475, 13.0682],
  [46.5475, 13.1891],
  [46.5475, 13.3539],
  [46.6079, 15.0458],
  [46.6532, 12.3651],
  [46.6532, 12.486],
  [46.6683, 15.7489],
  [46.6683, 15.9467],
  [46.7286, 16.0455],
  [46.7512, 10.7501],
  [46.7512, 10.9039],
  [46.7512, 11.0248],
  [46.7512, 12.1454],
  [46.7512, 12.2662],
  [46.8489, 10.6293],
  [46.8489, 11.1017],
  [46.8715, 12.1454],
  [46.9465, 11.1896],
  [46.9465, 11.3104],
  [46.9465, 11.4313],
  [46.9465, 11.5521],
  [46.9465, 11.673],
  [46.9465, 11.7938],
  [46.9465, 16.2762],
  [46.9465, 16.3971],
  [46.9465, 16.5179],
  [47.0364, 16.5509],
  [47.0439, 12.1454],
  [47.2531, 16.507],
  [47.3351, 16.5509],
  [47.35, 10.3436],
  [47.5506, 9.5636],
  [47.5506, 10.5194],
  [47.6173, 13.0463],
  [47.6469, 9.7833],
  [47.6469, 12.5079],
  [47.6469, 12.7936],
  [47.6469, 16.7487],
  [47.6469, 16.8695],
  [47.6469, 16.9904],
  [47.6543, 16.5509],
  [47.8463, 17.0782],
  [47.8906, 17.1552],
  [48.0377, 17.1552],
  [48.1478, 12.7606],
  [48.2137, 12.8485],
  [48.2503, 12.9803],
  [48.2868, 16.9464],
  [48.3526, 13.3209],
  [48.411, 16.9464],
  [48.5493, 13.6835],
  [48.6075, 14.2108],
  [48.6075, 14.3756],
  [48.6511, 14.079],
  [48.6511, 14.4965],
  [48.6511, 14.6173],
  [48.6511, 16.9464],
  [48.7163, 14.7272],
  [48.7308, 14.035],
  [48.7526, 13.9362],
  [48.7526, 16.3092],
  [48.7526, 16.7047],
  [48.7526, 16.8256],
  [48.8249, 16.452],
  [48.8322, 14.9469],
  [48.8394, 15.9686],
  [48.8466, 16.5509],
  [48.9044, 15.65],
  [48.9478, 15.5182],
  [48.955, 14.9469],
  [48.9838, 15.2545],
  [49.0054, 15.3534],
  [49.0127, 15.1447],
  [49.0487, 14.9799],
];

type Box = [number, number, number, number];

function tileCorner(z: number, x: number, y: number): { lat: number; lng: number } {
  const n = 2 ** z;
  const lng = (x / n) * 360 - 180;
  const rad = Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n)));
  return { lat: (rad * 180) / Math.PI, lng };
}

function covered(boxes: Box[], p: { lat: number; lng: number }): boolean {
  return boxes.some(
    ([west, south, east, north]) =>
      p.lng >= west && p.lng <= east && p.lat >= south && p.lat <= north
  );
}

function estonianBoxes(): Box[] {
  return (
    satelliteProviders('satellite-regions').find((p) => p.source === 'satellite-estonia')?.boxes ??
    []
  );
}

function providerFor(z: number, lat: number, lng: number): string | undefined {
  return satelliteProviders('satellite-regions').find(
    (p) => p.minZoom <= z && z <= p.maxZoom && covered(p.boxes ?? [], { lat, lng })
  )?.source;
}

function tileAt(z: number, lat: number, lng: number): { lat: number; lng: number } {
  const n = 2 ** z;
  const x = Math.floor(((lng + 180) / 360) * n);
  const rad = (lat * Math.PI) / 180;
  const y = Math.floor(((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n);
  return tileCorner(z, x, y);
}

const ESTONIA: Point[] = [
  { name: 'Tartu', lat: 58.378, lng: 26.729 },
  { name: 'Tallinn', lat: 59.437, lng: 24.745 },
  { name: 'Pärnu', lat: 58.385, lng: 24.497 },
  { name: 'Haapsalu', lat: 58.943, lng: 23.541 },
  { name: 'Kuressaare', lat: 58.253, lng: 22.486 },
  { name: 'Kärdla', lat: 58.999, lng: 22.75 },
  { name: 'Jõhvi', lat: 59.357, lng: 27.42 },
  { name: 'Otepää', lat: 58.07, lng: 26.49 },
];

const NOT_ESTONIA: Point[] = [
  { name: 'Riga', lat: 56.949, lng: 24.105 },
  { name: 'Valka', lat: 57.775, lng: 26.02 },
  { name: 'Ainaži', lat: 57.87, lng: 24.36 },
  { name: 'Rūjiena', lat: 57.9, lng: 25.33 },
  { name: 'Pskov', lat: 57.819, lng: 28.331 },
  { name: 'Pechory', lat: 57.81, lng: 27.61 },
  { name: 'St Petersburg', lat: 59.93, lng: 30.36 },
  { name: 'Helsinki', lat: 60.169, lng: 24.938 },
  { name: 'Hanko', lat: 59.82, lng: 22.96 },
];

const TILE_ZOOM = 16;

const LAENDER = [
  'berlin',
  'bremen',
  'baden-wuerttemberg',
  'bavaria',
  'brandenburg',
  'hesse',
  'lower-saxony',
  'north-rhine-westphalia',
  'rhineland-palatinate',
  'saxony-anhalt',
  'saxony',
  'schleswig-holstein',
  'thuringia',
] as const;

function providers() {
  return satelliteProviders('satellite-regions');
}

function boxesOf(source: string): Box[] {
  return providers().find((p) => p.source === source)?.boxes ?? [];
}

function coveredSatelliteGermanyCoverage(boxes: Box[], p: Point): boolean {
  return boxes.some(
    ([west, south, east, north]) =>
      p.lng >= west && p.lng <= east && p.lat >= south && p.lat <= north
  );
}

function resolve(p: Point): string | undefined {
  return providers().find(
    (provider) =>
      provider.minZoom <= TILE_ZOOM &&
      TILE_ZOOM <= provider.maxZoom &&
      coveredSatelliteGermanyCoverage(provider.boxes, p)
  )?.source;
}

const CAPITALS: (Point & { land: (typeof LAENDER)[number] })[] = [
  { land: 'north-rhine-westphalia', name: 'Düsseldorf', lat: 51.2277, lng: 6.7735 },
  { land: 'saxony', name: 'Dresden', lat: 51.05, lng: 13.738 },
  { land: 'bavaria', name: 'Munich', lat: 48.137, lng: 11.575 },
  { land: 'brandenburg', name: 'Potsdam', lat: 52.4, lng: 13.06 },
  { land: 'berlin', name: 'Berlin', lat: 52.52, lng: 13.405 },
  { land: 'thuringia', name: 'Erfurt', lat: 50.978, lng: 11.029 },
  { land: 'lower-saxony', name: 'Hanover', lat: 52.375, lng: 9.732 },
  { land: 'schleswig-holstein', name: 'Kiel', lat: 54.3233, lng: 10.1228 },
  { land: 'hesse', name: 'Wiesbaden', lat: 50.0826, lng: 8.24 },
  { land: 'rhineland-palatinate', name: 'Mainz', lat: 49.993, lng: 8.247 },
  { land: 'saxony-anhalt', name: 'Magdeburg', lat: 52.131, lng: 11.628 },
  { land: 'baden-wuerttemberg', name: 'Stuttgart', lat: 48.776, lng: 9.182 },
  { land: 'bremen', name: 'Bremen', lat: 53.076, lng: 8.807 },
];

const INSIDE: (Point & { land: (typeof LAENDER)[number] })[] = [
  { land: 'north-rhine-westphalia', name: 'Cologne', lat: 50.938, lng: 6.957 },
  { land: 'north-rhine-westphalia', name: 'Aachen', lat: 50.776, lng: 6.084 },
  { land: 'bavaria', name: 'Nuremberg', lat: 49.452, lng: 11.077 },
  { land: 'bavaria', name: 'Neu-Ulm', lat: 48.39, lng: 10.04 },
  { land: 'baden-wuerttemberg', name: 'Ulm', lat: 48.4, lng: 9.97 },
  { land: 'baden-wuerttemberg', name: 'Heidelberg', lat: 49.399, lng: 8.672 },
  { land: 'hesse', name: 'Frankfurt', lat: 50.111, lng: 8.682 },
  { land: 'rhineland-palatinate', name: 'Trier', lat: 49.75, lng: 6.64 },
  { land: 'saxony', name: 'Leipzig', lat: 51.34, lng: 12.375 },
  { land: 'saxony', name: 'Zittau', lat: 50.896, lng: 14.807 },
  { land: 'brandenburg', name: 'Cottbus', lat: 51.757, lng: 14.334 },
  { land: 'brandenburg', name: 'Frankfurt (Oder)', lat: 52.345, lng: 14.53 },
  { land: 'schleswig-holstein', name: 'Flensburg', lat: 54.78, lng: 9.437 },
  { land: 'schleswig-holstein', name: 'Lübeck', lat: 53.866, lng: 10.686 },
  { land: 'lower-saxony', name: 'Braunschweig', lat: 52.268, lng: 10.521 },
  { land: 'lower-saxony', name: 'Cuxhaven', lat: 53.86, lng: 8.7 },
  { land: 'saxony-anhalt', name: 'Halle', lat: 51.482, lng: 11.97 },
  { land: 'thuringia', name: 'Jena', lat: 50.927, lng: 11.589 },
];

const ACROSS_THE_BORDER: (Point & { provider: string | undefined })[] = [
  { provider: 'satellite-swisstopo', name: 'Basel', lat: 47.559, lng: 7.588 },
  { provider: 'satellite-ign', name: 'Strasbourg', lat: 48.573, lng: 7.752 },
  { provider: 'satellite-ign', name: 'Metz', lat: 49.119, lng: 6.176 },
  { provider: 'satellite-ign', name: 'Sarreguemines', lat: 49.11, lng: 7.07 },
  { provider: 'satellite-austria', name: 'Salzburg', lat: 47.8, lng: 13.045 },
  { provider: 'satellite-luxembourg', name: 'Luxembourg', lat: 49.611, lng: 6.13 },
  { provider: 'satellite-netherlands', name: 'Maastricht', lat: 50.851, lng: 5.69 },
  { provider: 'satellite-czechia', name: 'Liberec', lat: 50.77, lng: 15.058 },
  { provider: 'satellite-poland', name: 'Szczecin', lat: 53.428, lng: 14.553 },
  { provider: 'satellite-poland', name: 'Słubice', lat: 52.348, lng: 14.565 },
  { provider: undefined, name: 'Sønderborg', lat: 54.909, lng: 9.79 },
];

function ignBoxes(): [number, number, number, number][] {
  return (
    satelliteProviders('satellite-regions').find((p) => p.source === 'satellite-ign')?.boxes ?? []
  );
}

function coveredSatelliteIgnCoverage(boxes: [number, number, number, number][], p: Point): boolean {
  return boxes.some(
    ([west, south, east, north]) =>
      p.lng >= west && p.lng <= east && p.lat >= south && p.lat <= north
  );
}

const FRANCE: Point[] = [
  { name: 'Chamonix', lat: 45.923, lng: 6.869 },
  { name: 'Thonon-les-Bains', lat: 46.371, lng: 6.479 },
  { name: 'Briançon', lat: 44.9, lng: 6.64 },
  { name: 'Menton', lat: 43.776, lng: 7.524 },
  { name: 'Ajaccio', lat: 41.919, lng: 8.739 },
  { name: 'Mulhouse', lat: 47.75, lng: 7.339 },
  { name: 'Strasbourg', lat: 48.573, lng: 7.752 },
  { name: 'Besançon', lat: 47.238, lng: 6.024 },
  { name: 'Paris', lat: 48.857, lng: 2.352 },
  { name: 'Brest', lat: 48.39, lng: -4.49 },
  { name: 'Lille', lat: 50.63, lng: 3.06 },
  // The French side of the Pyrenees, which the south-western staircase has to
  // keep while it drops the Ebro.
  { name: 'Perpignan', lat: 42.698, lng: 2.895 },
  { name: 'Cerbère', lat: 42.44, lng: 3.17 },
  { name: 'Font-Romeu', lat: 42.505, lng: 2.038 },
  { name: 'Pas de la Casa', lat: 42.5, lng: 1.75 },
  { name: 'Latour-de-Carol', lat: 42.46, lng: 1.88 },
  { name: 'Bourg-Madame', lat: 42.43, lng: 1.95 },
  { name: 'Eyne', lat: 42.4, lng: 2.05 },
  { name: 'Prats-de-Mollo', lat: 42.4, lng: 2.43 },
  { name: 'Le Perthus', lat: 42.46, lng: 2.9 },
  { name: 'Porté-Puymorens', lat: 42.57, lng: 1.83 },
  { name: 'Ax-les-Thermes', lat: 42.72, lng: 1.838 },
  { name: 'Luchon', lat: 42.79, lng: 0.594 },
  // The French side of the Aran ridge. IGN answers imagery here at z16, and
  // the boxes must keep it while they drop the white tiles on the Spanish side.
  { name: 'Fos', lat: 42.87, lng: 0.74 },
  { name: 'Aulus-les-Bains', lat: 42.792, lng: 1.339 },
  { name: 'Biriatou', lat: 43.33, lng: -1.745 },
  { name: 'Cauterets', lat: 42.89, lng: -0.114 },
  { name: 'Gavarnie', lat: 42.733, lng: -0.011 },
  { name: 'Gèdre', lat: 42.787, lng: 0.02 },
  { name: 'Piau-Engaly', lat: 42.785, lng: 0.157 },
  { name: 'Aragnouet', lat: 42.79, lng: 0.23 },
  { name: 'Sainte-Engrâce', lat: 43.0, lng: -0.811 },
  { name: 'Larrau', lat: 43.018, lng: -0.955 },
  { name: 'Iraty chalets', lat: 43.03, lng: -1.07 },
  { name: 'Pau', lat: 43.296, lng: -0.37 },
  { name: 'Hendaye', lat: 43.365, lng: -1.775 },
  { name: 'Marseille', lat: 43.296, lng: 5.37 },
  { name: 'Bonifacio', lat: 41.387, lng: 9.159 },
];

const NOT_FRANCE: Point[] = [
  { name: 'Sion', lat: 46.233, lng: 7.36 },
  { name: 'Zermatt', lat: 46.02, lng: 7.749 },
  { name: 'Bern', lat: 46.948, lng: 7.447 },
  { name: 'Zürich', lat: 47.377, lng: 8.54 },
  { name: 'Basel', lat: 47.559, lng: 7.588 },
  { name: 'Turin', lat: 45.07, lng: 7.686 },
  // Spain and Andorra, which PNOA covers and IGN does not. The western and
  // southern edges were still one metropolitan box after the eastern staircase
  // went in, so every one of these was asked of IGN first and answered 404.
  { name: 'Barcelona', lat: 41.385, lng: 2.173 },
  { name: 'Zaragoza', lat: 41.649, lng: -0.888 },
  { name: 'Girona', lat: 41.983, lng: 2.824 },
  { name: 'Lleida', lat: 41.617, lng: 0.62 },
  { name: 'Pamplona', lat: 42.813, lng: -1.646 },
  { name: 'San Sebastián', lat: 43.321, lng: -1.984 },
  { name: 'Huesca', lat: 42.14, lng: -0.409 },
  { name: 'Torla', lat: 42.637, lng: -0.105 },
  { name: 'Bielsa', lat: 42.63, lng: 0.21 },
  { name: 'Isaba', lat: 42.857, lng: -0.87 },
  // Spanish ground inside the extents of the French-valley boxes, where IGN
  // answers 200 with an all-white tile that would paint over PNOA. Measured at
  // z16 on 2026-11-20: Bossòst, Les and Irun are white, Vielha is white at z15
  // and 404 at z16.
  { name: 'Vielha', lat: 42.702, lng: 0.797 },
  { name: 'Bossòst', lat: 42.786, lng: 0.692 },
  { name: 'Les', lat: 42.812, lng: 0.71 },
  { name: 'Irun', lat: 43.338, lng: -1.789 },
  { name: 'Bujaruelo valley', lat: 42.69, lng: -0.1 },
  { name: 'Pineta cirque', lat: 42.685, lng: 0.09 },
  { name: 'Orbaizeta', lat: 42.975, lng: -1.225 },
  { name: 'Valladolid', lat: 41.652, lng: -4.724 },
  // Andorra and the Spanish Cerdanya, measured at z16: IGN answers an
  // all-white tile at each of these and 404 further inside Andorra.
  { name: 'Andorra north-east', lat: 42.56, lng: 1.45 },
  { name: 'Andorra north', lat: 42.58, lng: 1.45 },
  { name: 'Andorra Ordino', lat: 42.57, lng: 1.47 },
  { name: 'Andorra border ridge', lat: 42.6, lng: 1.6 },
  { name: 'Andorra Canillo', lat: 42.56, lng: 1.6 },
  { name: 'Andorra Pas de la Casa side', lat: 42.5, lng: 1.7 },
  { name: 'Andorra la Vella', lat: 42.507, lng: 1.522 },
  { name: 'La Seu d’Urgell', lat: 42.358, lng: 1.46 },
  { name: 'Puigcerdà west', lat: 42.43, lng: 1.9 },
  { name: 'Cerdanya below Llívia', lat: 42.4, lng: 1.9 },
  { name: 'Spanish Cerdanya south', lat: 42.36, lng: 1.95 },
  { name: 'Ripollès edge', lat: 42.4, lng: 2.3 },
  { name: 'Alt Empordà', lat: 42.44, lng: 3.0 },
];

const ZOOMSatelliteLuxembourgCoverage = 16;

function tileBoundsSatelliteLuxembourgCoverage(
  p: Point,
  z: number
): [number, number, number, number] {
  const n = 2 ** z;
  const x = Math.floor(((p.lng + 180) / 360) * n);
  const latRad = (p.lat * Math.PI) / 180;
  const y = Math.floor(((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n);
  const lng = (tx: number) => (tx / n) * 360 - 180;
  const lat = (ty: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * ty) / n))) * 180) / Math.PI;
  return [lng(x), lat(y + 1), lng(x + 1), lat(y)];
}

function resolveSatelliteLuxembourgCoverage(p: Point): string | undefined {
  const [west, south, east, north] = tileBoundsSatelliteLuxembourgCoverage(
    p,
    ZOOMSatelliteLuxembourgCoverage
  );
  return satelliteProviders('satellite-regions').find(
    (provider) =>
      provider.minZoom <= ZOOMSatelliteLuxembourgCoverage &&
      provider.maxZoom >= ZOOMSatelliteLuxembourgCoverage &&
      provider.boxes.some(([w, s, e, n]) => west <= e && east >= w && south <= n && north >= s)
  )?.source;
}

const LUXEMBOURG: Point[] = [
  { name: 'Luxembourg city', lat: 49.611, lng: 6.13 },
  { name: 'Esch-sur-Alzette', lat: 49.496, lng: 5.981 },
  { name: 'Rodange', lat: 49.547, lng: 5.84 },
  { name: 'Wiltz', lat: 49.969, lng: 5.934 },
  { name: 'Clervaux', lat: 50.053, lng: 6.04 },
  { name: 'Echternach', lat: 49.81, lng: 6.42 },
];

const ACROSS_THE_BORDERSatelliteLuxembourgCoverage: Point[] = [
  { name: 'Arlon', lat: 49.683, lng: 5.817 },
  { name: 'Houffalize', lat: 50.132, lng: 5.79 },
  { name: 'Longwy', lat: 49.52, lng: 5.76 },
  { name: 'Villerupt', lat: 49.47, lng: 5.93 },
];

const ZOOMSatelliteSloveniaCoverage = 16;

function resolvesSatelliteSloveniaCoverage(p: Point): string | undefined {
  const n = 2 ** ZOOMSatelliteSloveniaCoverage;
  const x = Math.floor(((p.lng + 180) / 360) * n);
  const rad = (p.lat * Math.PI) / 180;
  const y = Math.floor(((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n);
  const [tw, ts, te, tn] = tileBounds(ZOOMSatelliteSloveniaCoverage, x, y);
  return satelliteProviders('satellite-regions').find(
    (p) =>
      ZOOMSatelliteSloveniaCoverage >= p.minZoom &&
      ZOOMSatelliteSloveniaCoverage <= p.maxZoom &&
      p.boxes.some(([w, s, e, nn]) => tw < e && te > w && ts < nn && tn > s)
  )?.source;
}

const SLOVENIA: Point[] = [
  { name: 'Ljubljana', lat: 46.051, lng: 14.506 },
  { name: 'Maribor', lat: 46.554, lng: 15.646 },
  { name: 'Kranjska Gora', lat: 46.485, lng: 13.786 },
  { name: 'Koper', lat: 45.548, lng: 13.73 },
  { name: 'Celje', lat: 46.231, lng: 15.267 },
  { name: 'Nova Gorica', lat: 45.956, lng: 13.649 },
  { name: 'Bovec', lat: 46.337, lng: 13.553 },
  { name: 'Murska Sobota', lat: 46.662, lng: 16.164 },
  { name: 'Novo Mesto', lat: 45.804, lng: 15.169 },
  { name: 'Ptuj', lat: 46.42, lng: 15.87 },
  { name: 'Metlika', lat: 45.646, lng: 15.32 },
  { name: 'Črnomelj', lat: 45.571, lng: 15.19 },
  { name: 'Kočevje', lat: 45.643, lng: 14.862 },
  { name: 'Ilirska Bistrica', lat: 45.568, lng: 14.241 },
  { name: 'Brežice', lat: 45.905, lng: 15.593 },
];

const NOT_SLOVENIA: Point[] = [
  { name: 'Zagreb', lat: 45.815, lng: 15.982 },
  { name: 'Trieste', lat: 45.649, lng: 13.777 },
  { name: 'Graz', lat: 47.07, lng: 15.439 },
  { name: 'Villach', lat: 46.61, lng: 13.85 },
  { name: 'Karlovac', lat: 45.487, lng: 15.548 },
  { name: 'Samobor', lat: 45.801, lng: 15.711 },
  { name: 'Jastrebarsko', lat: 45.672, lng: 15.649 },
  { name: 'Ozalj', lat: 45.618, lng: 15.472 },
  { name: 'Čabar', lat: 45.597, lng: 14.642 },
];

function swisstopoBoxes(): Box[] {
  return (
    satelliteProviders('satellite-regions').find((p) => p.source === 'satellite-swisstopo')
      ?.boxes ?? []
  );
}

function coveredSatelliteSwisstopoCoverage(boxes: Box[], p: Point): boolean {
  return boxes.some(
    ([west, south, east, north]) =>
      p.lng >= west && p.lng <= east && p.lat >= south && p.lat <= north
  );
}

const SWITZERLAND: Point[] = [
  { name: 'Geneva', lat: 46.204, lng: 6.143 },
  { name: 'Nyon', lat: 46.383, lng: 6.239 },
  { name: 'Rolle', lat: 46.459, lng: 6.338 },
  { name: 'Morges', lat: 46.511, lng: 6.498 },
  { name: 'Lausanne', lat: 46.519, lng: 6.633 },
  { name: 'Vevey', lat: 46.463, lng: 6.843 },
  { name: 'Montreux', lat: 46.437, lng: 6.911 },
  { name: 'Martigny', lat: 46.103, lng: 7.073 },
  { name: 'Sion', lat: 46.233, lng: 7.36 },
  { name: 'Zermatt', lat: 46.021, lng: 7.749 },
  { name: 'Brig', lat: 46.317, lng: 7.988 },
  { name: 'Airolo', lat: 46.528, lng: 8.612 },
  { name: 'Ascona', lat: 46.155, lng: 8.774 },
  { name: 'Locarno', lat: 46.171, lng: 8.795 },
  { name: 'Lugano', lat: 46.005, lng: 8.951 },
  { name: 'Chiasso', lat: 45.832, lng: 9.025 },
  { name: 'Bellinzona', lat: 46.195, lng: 9.025 },
  { name: 'Poschiavo', lat: 46.327, lng: 10.059 },
  { name: 'Scuol', lat: 46.797, lng: 10.284 },
  { name: 'Davos', lat: 46.801, lng: 9.836 },
  { name: 'St Moritz', lat: 46.498, lng: 9.838 },
  { name: 'Chur', lat: 46.851, lng: 9.532 },
  { name: 'Interlaken', lat: 46.686, lng: 7.863 },
  { name: 'Bern', lat: 46.948, lng: 7.447 },
  { name: 'Neuchâtel', lat: 46.99, lng: 6.931 },
  { name: 'La Chaux-de-Fonds', lat: 47.1, lng: 6.826 },
  { name: 'Lucerne', lat: 47.05, lng: 8.307 },
  { name: 'Delémont', lat: 47.366, lng: 7.345 },
  { name: 'Zürich', lat: 47.377, lng: 8.54 },
  { name: 'St Gallen', lat: 47.424, lng: 9.377 },
  { name: 'Winterthur', lat: 47.5, lng: 8.724 },
  { name: 'Basel', lat: 47.559, lng: 7.588 },
  { name: 'Kreuzlingen', lat: 47.65, lng: 9.175 },
  { name: 'Schaffhausen', lat: 47.697, lng: 8.635 },
  { name: 'Orbe', lat: 46.725, lng: 6.532 },
  { name: 'Sainte-Croix', lat: 46.822, lng: 6.502 },
  { name: 'Fleurier', lat: 46.903, lng: 6.582 },
  { name: 'Le Pont', lat: 46.666, lng: 6.331 },
  { name: 'Champéry', lat: 46.177, lng: 6.87 },
  { name: 'Morgins', lat: 46.237, lng: 6.858 },
  { name: 'Orsières', lat: 46.029, lng: 7.146 },
  { name: 'Verbier', lat: 46.096, lng: 7.228 },
  { name: 'Bourg-St-Pierre', lat: 45.949, lng: 7.207 },
  { name: 'Fionnay', lat: 46.032, lng: 7.309 },
  { name: 'Arolla', lat: 45.996, lng: 7.48 },
];

const NOT_SWITZERLAND: Point[] = [
  { name: 'Chamonix', lat: 45.923, lng: 6.869 },
  { name: 'Annecy', lat: 45.899, lng: 6.129 },
  { name: 'Thonon-les-Bains', lat: 46.371, lng: 6.479 },
  { name: 'Évian-les-Bains', lat: 46.401, lng: 6.588 },
  { name: 'Morzine', lat: 46.179, lng: 6.706 },
  { name: 'Besançon', lat: 47.238, lng: 6.024 },
  { name: 'Aosta', lat: 45.735, lng: 7.313 },
  { name: 'Domodossola', lat: 46.116, lng: 8.292 },
  { name: 'Varese', lat: 45.82, lng: 8.825 },
  { name: 'Como', lat: 45.808, lng: 9.085 },
  { name: 'Sondrio', lat: 46.17, lng: 9.87 },
  { name: 'Feldkirch', lat: 47.238, lng: 9.6 },
  { name: 'Bregenz', lat: 47.503, lng: 9.747 },
  { name: 'Landeck', lat: 47.139, lng: 10.566 },
  { name: 'Freiburg im Breisgau', lat: 47.999, lng: 7.842 },
];

const ZOOMSatelliteWalloniaCoverage = 16;

function tileBoundsSatelliteWalloniaCoverage(
  p: Point,
  z: number
): [number, number, number, number] {
  const n = 2 ** z;
  const x = Math.floor(((p.lng + 180) / 360) * n);
  const latRad = (p.lat * Math.PI) / 180;
  const y = Math.floor(((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n);
  const lng = (tx: number) => (tx / n) * 360 - 180;
  const lat = (ty: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * ty) / n))) * 180) / Math.PI;
  return [lng(x), lat(y + 1), lng(x + 1), lat(y)];
}

function resolveSatelliteWalloniaCoverage(p: Point): string | undefined {
  const [west, south, east, north] = tileBoundsSatelliteWalloniaCoverage(
    p,
    ZOOMSatelliteWalloniaCoverage
  );
  return satelliteProviders('satellite-regions').find(
    (provider) =>
      provider.minZoom <= ZOOMSatelliteWalloniaCoverage &&
      provider.maxZoom >= ZOOMSatelliteWalloniaCoverage &&
      provider.boxes.some(([w, s, e, n]) => west <= e && east >= w && south <= n && north >= s)
  )?.source;
}

const WALLONIA: Point[] = [
  { name: 'Namur', lat: 50.467, lng: 4.867 },
  { name: 'Liège', lat: 50.633, lng: 5.567 },
  { name: 'Charleroi', lat: 50.411, lng: 4.444 },
  { name: 'Bastogne', lat: 50.0, lng: 5.718 },
  { name: 'Mons', lat: 50.454, lng: 3.952 },
  { name: 'Tournai', lat: 50.606, lng: 3.389 },
  { name: 'Dinant', lat: 50.261, lng: 4.912 },
  { name: 'Eupen', lat: 50.628, lng: 6.037 },
  { name: 'Virton', lat: 49.567, lng: 5.532 },
  { name: 'Wavre', lat: 50.717, lng: 4.61 },
];

const mockSetCompositeSource = jest.fn();

interface Style {
  sources: Record<string, Record<string, unknown>>;
}

function styleWith(sources: Style['sources']): Style {
  return { sources };
}

const HIGH_ZOOM = 14;

afterAll(settleVariants);

describe('mapStyles', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
  });

  describe('dem-through-the-store', () => {
    beforeAll(() => {
      useVariant('veloqrs', 0);
    });

    /**
     * Scenario: the terrain DEM reaches the map surface page, and the
     * preview worker through the tile intercept, so the Rust store is the one tier
     * that holds it. The page kept a second DEM cache beside it: a `cached-terrain` protocol, a
     * `veloq-terrain-dem-v1` Cache API bucket, a zoom prefetch into that bucket and
     * a share of the page budget, none of which Rust could see or evict from.
     *
     * Expected behaviour: no page names the protocol, the bucket or the prefetch,
     * the old bucket is dropped once on load, and every DEM source names the
     * intercept.
     */

    afterEach(() => onPlatform('ios'));

    describe('no page keeps a DEM cache of its own', () => {
      vaultIt('registers no terrain protocol and no prefetch into a bucket', () => {
        const script = tileProtocolsScript();
        expect(script).not.toContain('cached-terrain');
        // Named once, to be deleted, never opened.
        expect(script).not.toContain(`caches.open('${TERRAIN_BUCKET}')`);
        expect(script).not.toContain(`TERRAIN_CACHE = '${TERRAIN_BUCKET}'`);
        expect(script).not.toContain('_prefetchTerrainTile');
        expect(script).not.toContain('terrainTile(');
      });

      vaultIt('carries no protocol decoder, every request is answered by the intercept', () => {
        expect(tileProtocolsScript()).not.toContain('demBlobToImage');
      });

      vaultIt('leaves the preview worker with no terrain protocol', () => {
        const html = buildSnapshotWorkerHtml(0);
        expect(html).not.toContain('cached-terrain');
        expect(html).not.toContain(`TERRAIN_CACHE = '${TERRAIN_BUCKET}'`);
      });
    });

    describe('the DEM source', () => {
      it.each(['android', 'ios'] as const)(
        'reaches the map surface page through the store on %s',
        (os) => {
          onPlatform(os);
          const html = buildMapSurfaceHtml({
            style: 'light',
            camera: { center: [7.448, 46.949], zoom: 12 },
            interaction: { scroll: true, zoom: true, rotate: false, pitch: false },
            devicePixelRatio: 2,
            regionChangeThrottleMs: 100,
            reduceMotion: false,
          });
          expect(html).toContain(STORE_DEM[os]);
          expect(html).not.toContain('cached-terrain');
          expect(html).not.toContain(TERRAIN_UPSTREAM_TEMPLATE);
        }
      );

      it.each(['android', 'ios'] as const)(
        'reaches the preview worker through the store on %s',
        (os) => {
          onPlatform(os);
          const script = buildRenderSnapshotScript(request, 0, 1);
          expect(script).toContain(STORE_DEM[os]);
          expect(script).not.toContain('cached-terrain');
          expect(script).not.toContain(TERRAIN_UPSTREAM_TEMPLATE);
        }
      );
    });

    describe('the page buckets', () => {
      it('drops the old bucket on load, guarded like the satellite one', () => {
        const script = dropRetiredTileCachesScript();
        expect(script).toContain(`caches.delete('${TERRAIN_BUCKET}')`);
      });
    });
  });

  describe('hillshadeInsertIndex', () => {
    beforeAll(() => {
      useVariant('veloqrs', 1);
    });

    describe('hillshadeInsertIndex', () => {
      it('lands before the first road in the light style, not at its later building layer', () => {
        const layers = LIBERTY_STYLE.layers as unknown as Layer[];
        const idx = hillshadeInsertIndex(layers, candidates);
        const firstRoad = layers.findIndex((l) => l.id === 'tunnel_motorway_link_casing');
        const building = layers.findIndex((l) => l.id === 'building');
        expect(idx).toBeLessThanOrEqual(firstRoad);
        expect(idx).toBeLessThan(building);
      });

      it('takes the earliest candidate in layer order, whatever the candidate order', () => {
        const layers = [{ id: 'bg' }, { id: 'road_pier' }, { id: 'building' }];
        expect(hillshadeInsertIndex(layers, ['building', 'road_pier'])).toBe(1);
      });

      it('answers the layer count when no candidate is present', () => {
        expect(hillshadeInsertIndex([{ id: 'a' }, { id: 'b' }], candidates)).toBe(2);
        expect(hillshadeInsertIndex([], candidates)).toBe(0);
      });
    });
  });

  describe('mapStyleCycle', () => {
    beforeAll(() => {
      useVariant('veloqrs', 1);
    });

    describe('getNextStyle', () => {
      it('steps light, dark, satellite, light when satellite can be drawn', () => {
        expect(getNextStyle('light', { satellite: true })).toBe('dark');
        expect(getNextStyle('dark', { satellite: true })).toBe('satellite');
        expect(getNextStyle('satellite', { satellite: true })).toBe('light');
      });

      vaultIt('skips satellite from dark when satellite cannot be drawn', () => {
        expect(getNextStyle('dark', { satellite: false })).toBe('light');
      });

      it('never returns satellite when it cannot be drawn, from any style', () => {
        expect(getNextStyle('light', { satellite: false })).toBe('dark');
        expect(getNextStyle('satellite', { satellite: false })).toBe('light');
      });
    });

    describe('getStyleIcon', () => {
      vaultIt('names the style a tap draws', () => {
        expect(getStyleIcon('dark')).toBe('weather-night');
        expect(getStyleIcon('satellite')).toBe('satellite-variant');
        expect(getStyleIcon('light')).toBe('weather-sunny');
      });

      vaultIt('names the light style when a dark theme offline steps back to it', () => {
        expect(getStyleIcon(getNextStyle('dark', { satellite: false }))).toBe('weather-sunny');
      });
    });
  });

  describe('pageHasNoTileProtocols', () => {
    beforeAll(() => {
      useVariant('veloqrs', 2);
    });

    /**
     * Scenario: every map page loads on an origin the platform answers for, so each
     * tile is asked for by URL and Rust serves it from the tile store. The page's own
     * `cached-*` and `heatmap-file` protocols kept a second copy of the tiles in
     * Cache API buckets Rust cannot size or evict from.
     *
     * Expected behaviour: no page registers those protocols, and a style built
     * where the store cannot be reached keeps its upstream URLs rather than naming
     * a protocol nothing answers.
     */

    describe('the page registers no tile protocol of its own', () => {
      vaultIt.each(PAGE_PROTOCOLS)('%s is not registered by the shared script', (name) => {
        expect(tileProtocolsScript()).not.toContain(`addProtocol('${name}'`);
      });

      vaultIt.each(PAGE_PROTOCOLS)('%s is not registered by the snapshot worker', (name) => {
        expect(buildSnapshotWorkerHtmlPageHasNoTileProtocols(0)).not.toContain(
          `addProtocol('${name}'`
        );
      });

      vaultIt('opens no Cache API bucket for tiles', () => {
        expect(tileProtocolsScript()).not.toContain('caches.open(');
        expect(buildSnapshotWorkerHtmlPageHasNoTileProtocols(0)).not.toContain('caches.open(');
      });

      vaultIt('registers no bundled-asset protocol, the interceptor answers those too', () => {
        expect(tileProtocolsScript()).not.toContain("addProtocol('bundled'");
        expect(tileProtocolsScript()).not.toContain('addProtocol(');
      });
    });

    describe('a style built with no store to hand the template to', () => {
      const style = () => ({ sources: JSON.parse(JSON.stringify(LIBERTY_SOURCES)) });

      it('keeps the ground raster on its upstream URL', () => {
        const out = rewriteGroundRasterUrls(style()) as {
          sources: Record<string, { tiles?: string[]; url?: string }>;
        };
        expect(out.sources.ne2_shaded.tiles?.[0]).toMatch(/^https:\/\//);
      });

      it('keeps the vector source on its TileJSON URL', () => {
        const out = rewriteVectorUrls(style()) as {
          sources: Record<string, { tiles?: string[]; url?: string }>;
        };
        expect(out.sources.openmaptiles.url).toMatch(/^https:\/\//);
      });

      it('keeps every satellite raster on its upstream URL', () => {
        const out = rewriteSatelliteUrls(getCombinedSatelliteStyle());
        for (const source of Object.values(out.sources)) {
          if (source.type === 'raster' && source.tiles) {
            expect(source.tiles[0]).not.toMatch(/^cached-/);
          }
        }
      });

      vaultIt('asks for heatmap tiles under the tile prefix', () => {
        expect(heatmapTileTemplate('dark')).toMatch(
          /\/veloq-tile\/heatmap-dark\/\{z\}\/\{x\}\/\{y\}\.png$/
        );
      });
    });
  });

  describe('planet-tile-resolution', () => {
    beforeAll(() => {
      useVariant('veloqrs', 3);
    });

    /**
     * Scenario: a 2D WebView surface routes its planet source through the tile store.
     *
     * Expected behaviour: Rust is handed the TileJSON URL, not a tile template. The
     * origin serves tiles from a dated snapshot segment only that document names and
     * answers the unversioned path with HTTP 200 and an empty body, so a template
     * fabricated as `/planet/{z}/{x}/{y}.pbf` draws nothing.
     */

    beforeEach(() => mockSetSourceTemplate.mockClear());

    describe('planet vector tiles resolve through the TileJSON', () => {
      it('hands Rust the TileJSON url and fabricates no tile path', () => {
        const rewritten = JSON.parse(JSON.stringify(rewriteVectorUrls(DARK_MATTER_STYLE)));
        const source = rewritten.sources.openmaptiles;

        expect(mockSetSourceTemplate).toHaveBeenCalledWith('openmaptiles', PLANET);
        for (const template of source.tiles as string[]) {
          expect(template).not.toMatch(/\/planet\/\{z\}/);
          expect(template).toMatch(/\{z\}\/\{x\}\/\{y\}\.pbf$/);
        }
        expect(source.url).toBeUndefined();
      });
    });
  });

  describe('satellite-attribution-visible', () => {
    beforeAll(() => {
      useVariant('veloqrs', 1);
    });

    /**
     * Scenario: the satellite basemap over Valais, where the swisstopo and IGN
     * France boxes overlap and EOX runs underneath both.
     * Expected behaviour: the credit names the imagery on screen and nothing else.
     * Every regional raster is opaque and they are stacked in one fixed order, so
     * at any one point only the topmost layer whose bounds contain it and whose
     * minzoom is met is visible. Crediting a source that is not drawing is a
     * licence claim nobody made.
     */

    describe('satellite attribution names only what is drawn', () => {
      it('credits swisstopo alone over Valais, not IGN France underneath it', () => {
        const attribution = getCombinedSatelliteAttribution(46.23, 7.36, 14);

        expect(attribution).toContain('swisstopo');
        expect(attribution).not.toContain('IGN');
      });

      vaultIt('drops the global base once a regional source covers the point', () => {
        const attribution = getCombinedSatelliteAttribution(46.23, 7.36, 14);

        expect(attribution).not.toMatch(/EOX|Sentinel/i);
      });

      it('falls back to the global base where nothing is drawn over it', () => {
        expect(getCombinedSatelliteAttribution(-37.8136, 144.9631, 14)).toMatch(/EOX|Sentinel/i);
      });

      vaultIt('follows the provider minzoom, not the region minzoom', () => {
        // Swisstopo is asked for from map zoom 8 while REGIONS.switzerland says 6,
        // so between the two nothing swiss is drawn and nothing swiss is credited.
        const swisstopo = satelliteProviders('satellite-global').find(
          (p) => p.source === 'satellite-swisstopo'
        );
        expect(swisstopo?.minZoom).toBe(10);

        expect(getCombinedSatelliteAttribution(46.23, 7.36, 7)).not.toContain('swisstopo');
        expect(getCombinedSatelliteAttribution(46.23, 7.36, 8)).toContain('swisstopo');
      });

      vaultIt('credits one source for a point with no viewport extent', () => {
        expect(getCombinedSatelliteAttribution(46.23, 7.36, 14)).not.toContain('·');
        expect(getCombinedSatelliteAttribution(48.8566, 2.3522, 14)).not.toContain('·');
      });
    });

    describe('satellite attribution over a viewport', () => {
      // Switzerland meets France at Geneva: the west edge draws IGN France and the
      // east edge draws swisstopo, with the centre inside swisstopo.
      const straddling: LngLatBounds = { sw: [5.7, 46.1], ne: [6.5, 46.3] };

      it('credits every source drawn across a region border', () => {
        const attribution = getCombinedSatelliteAttribution(46.2, 6.3, 12, straddling);

        expect(attribution).toContain('swisstopo');
        expect(attribution).toContain('IGN');
      });

      vaultIt(
        'credits the global base where a corner of the viewport is over uncovered ground',
        () => {
          const coast: LngLatBounds = { sw: [-8, 40], ne: [10, 52] };

          expect(getCombinedSatelliteAttribution(46, 1, 8, coast)).toMatch(/EOX|Sentinel/i);
        }
      );

      vaultIt('credits swisstopo alone for a viewport wholly inside Valais', () => {
        const valais: LngLatBounds = { sw: [7.3, 46.2], ne: [7.4, 46.26] };
        const attribution = getCombinedSatelliteAttribution(46.23, 7.36, 14, valais);

        expect(attribution).toContain('swisstopo');
        expect(attribution).not.toContain('IGN');
        expect(attribution).not.toMatch(/EOX|Sentinel/i);
      });

      vaultIt('lists each source once, in stack order', () => {
        const parts = getCombinedSatelliteAttribution(46.2, 6.3, 12, straddling).split(' · ');

        expect(new Set(parts).size).toBe(parts.length);
      });

      vaultIt('is passed through computeAttribution as the viewport bounds', () => {
        const text = computeAttribution({
          style: 'satellite',
          is3D: false,
          center: [6.3, 46.2],
          zoom: 12,
          bounds: straddling,
        });

        expect(text).toContain('swisstopo');
        expect(text).toContain('IGN');
      });
    });
  });

  describe('satellite-austria-coverage', () => {
    beforeAll(() => {
      useVariant('veloqrs', 1);
    });

    /**
     * Scenario: the satellite style over Austria and the ground beside it. The Austrian orthophoto
     * answers a blank 200 outside its data, so a box reaching into Italy, Czechia, Slovakia or
     * Hungary paints a flat tile over ground another provider holds.
     *
     * Expected behaviour: a tile over an Austrian town resolves to the Austrian source, and a tile
     * over a town across the Italian, Czech, Slovak or Hungarian border does not.
     */

    /** The ground a web-mercator tile covers, as [west, south, east, north]. */

    /** The source the engine answers the tile over a point from, as the engine picks it. */

    /**
     * Centres of zoom 15 tiles on the boxes' edges. basemap.at answers each with its flat blank
     * tile, a 200 with no imagery, so Austria must not be the source for any of them.
     */

    describe('the Austrian source is asked only for tiles over Austria', () => {
      it.each(AUSTRIA)('draws $name from the Austrian source', (p) => {
        expect(resolves(p)).toBe('satellite-austria');
      });

      it.each(BLANK_GROUND)('leaves blank ground at %f, %f to another source', (lat, lng) => {
        expect(resolves({ name: 'blank tile', lat, lng })).not.toBe('satellite-austria');
      });

      it.each(NOT_AUSTRIA)('leaves $name to another source at zoom 15', (p) => {
        expect(resolves(p)).not.toBe('satellite-austria');
      });

      it.each(NOT_AUSTRIA)('leaves $name to another source at zoom 16', (p) => {
        expect(resolves(p, 16)).not.toBe('satellite-austria');
      });
    });
  });

  describe('satellite-estonia-coverage', () => {
    beforeAll(() => {
      useVariant('veloqrs', 1);
    });

    /**
     * Scenario: the satellite style over Estonia, where the regional orthophoto service answers a blank
     * image for every tile outside Estonia rather than a 404.
     * Expected behaviour: MapLibre asks the Estonian source for tiles over Estonia at deep zoom and
     * never for tiles over Latvia, Russia or Finland, because a blank 200 there would paint over the
     * global imagery beneath it.
     */

    /** The north-west corner of a web-mercator tile, in degrees. */

    /** The boxes the engine is handed for the Estonian provider. */

    /** The regional provider a tile at this zoom resolves to, in the order the engine asks them. */

    describe('the Estonian source is asked only for tiles over Estonia', () => {
      it.each(ESTONIA)('draws $name at zoom 16 from the Estonian source', ({ lat, lng }) => {
        const corner = tileAt(16, lat, lng);
        expect(providerFor(16, corner.lat, corner.lng)).toBe('satellite-estonia');
      });

      it.each(NOT_ESTONIA)('leaves out $name', ({ lat, lng }) => {
        expect(covered(estonianBoxes(), { lat, lng })).toBe(false);
      });

      it('keeps no two boxes overlapping, so each tile is requested from one box', () => {
        const boxes = estonianBoxes();
        expect(boxes.length).toBeGreaterThan(1);
        for (let i = 0; i < boxes.length; i++) {
          for (let j = i + 1; j < boxes.length; j++) {
            const [aw, as, ae, an] = boxes[i];
            const [bw, bs, be, bn] = boxes[j];
            const overlaps = aw < be && bw < ae && as < bn && bs < an;
            expect(overlaps).toBe(false);
          }
        }
      });

      it('is listed among the regional providers the engine is handed', () => {
        const names = satelliteProviders('satellite-regions').map((p) => p.source);
        expect(names).toContain('satellite-estonia');
      });
    });
  });

  describe('satellite-germany-coverage', () => {
    beforeAll(() => {
      useVariant('veloqrs', 1);
    });

    /**
     * Scenario: the satellite style over Germany, where each Land publishes its own open orthophotos and
     * the national border is shared with countries that have imagery of their own.
     *
     * Expected behaviour: the state capital of each Land draws from that Land's provider and from no
     * other, the ground over the border draws from the neighbour that holds it, and the boxes of one
     * Land never overlap, so a tile is asked of one box alone. A WMS answers a blank tile outside its
     * Land, which is not a refusal the next provider could cover.
     */

    /** The provider a tile over this point is asked of first, as the engine chooses it. */

    /** Ground inside a Land, away from its capital, one side of a Land border. */

    /** Ground held today by a neighbour with imagery of its own, or by none. */

    describe('each Land draws from its own provider', () => {
      it.each(CAPITALS)(
        'resolves $name to $land and to no other Land',
        ({ land, lat, lng, name }) => {
          expect(resolve({ name, lat, lng })).toBe(`satellite-${land}`);
        }
      );

      it.each(INSIDE)('resolves $name to $land', ({ land, lat, lng, name }) => {
        expect(resolve({ name, lat, lng })).toBe(`satellite-${land}`);
      });

      it('draws Berlin from Berlin, an enclave Brandenburg surrounds', () => {
        expect(resolve({ name: 'Berlin', lat: 52.52, lng: 13.405 })).toBe('satellite-berlin');
        expect(resolve({ name: 'Spandau', lat: 52.535, lng: 13.2 })).toBe('satellite-berlin');
      });

      it('draws Bremen from Bremen, an enclave Lower Saxony surrounds', () => {
        expect(resolve({ name: 'Bremen', lat: 53.076, lng: 8.807 })).toBe('satellite-bremen');
        expect(resolve({ name: 'Bremen-Nord', lat: 53.18, lng: 8.62 })).toBe('satellite-bremen');
      });

      it('leaves Bremerhaven to the global imagery, which neither Bremen nor Lower Saxony serves', () => {
        expect(resolve({ name: 'Bremerhaven', lat: 53.55, lng: 8.58 })).toBeUndefined();
      });

      it('leaves Hamburg and Saarland out, which publish no open orthophotos over a service', () => {
        expect(resolve({ name: 'Hamburg', lat: 53.55, lng: 10.0 })).toBeUndefined();
        expect(resolve({ name: 'Saarbrücken', lat: 49.234, lng: 6.997 })).toBeUndefined();
        expect(resolve({ name: 'Saarlouis', lat: 49.314, lng: 6.752 })).toBeUndefined();
      });

      it('credits the global imagery over Saarland, where the French service answers 404', () => {
        expect(getCombinedSatelliteAttribution(49.234, 6.997, 16)).toContain('EOX');
        expect(getCombinedSatelliteAttribution(49.314, 6.752, 16)).toContain('EOX');
      });
    });

    describe('Mecklenburg-Vorpommern has no regional source', () => {
      it('leaves its ground to the global imagery, since its service is licensed for internal use only', () => {
        expect(resolve({ name: 'Schwerin', lat: 53.629, lng: 11.401 })).toBeUndefined();
        expect(resolve({ name: 'Rostock', lat: 54.092, lng: 12.099 })).toBeUndefined();
        expect(resolve({ name: 'Greifswald', lat: 54.093, lng: 13.38 })).toBeUndefined();
      });

      it('names no provider tile template on its host', () => {
        for (const provider of providers()) {
          expect(provider.template).not.toContain('geodaten-mv.de');
        }
      });
    });

    describe('Rhineland-Palatinate stops at the French and Luxembourg border', () => {
      it.each([
        { name: 'Thionville', lat: 49.36, lng: 6.17 },
        { name: 'French Moselle', lat: 49.44, lng: 6.25 },
        { name: 'Metz', lat: 49.1197, lng: 6.1757 },
        { name: 'Metz north', lat: 49.14, lng: 6.18 },
        { name: 'Luxembourg east', lat: 49.6, lng: 6.3 },
      ])('does not draw $name from Rhineland-Palatinate', (point) => {
        expect(resolve(point)).not.toBe('satellite-rhineland-palatinate');
      });

      it.each([
        { name: 'Trier', lat: 49.75, lng: 6.7 },
        { name: 'Bitburg', lat: 49.97, lng: 6.52 },
        { name: 'Prüm', lat: 50.21, lng: 6.42 },
        { name: 'Mayen', lat: 50.33, lng: 7.22 },
      ])('draws $name from Rhineland-Palatinate', (point) => {
        expect(resolve(point)).toBe('satellite-rhineland-palatinate');
      });
    });

    describe('the national border stays with the neighbour that holds the ground', () => {
      it.each(ACROSS_THE_BORDER)('resolves $name to $provider', ({ provider, lat, lng, name }) => {
        expect(resolve({ name, lat, lng })).toBe(provider);
      });
    });

    describe('the stack order', () => {
      const order = () => providers().map((p) => p.source);

      it('puts Berlin above Brandenburg and Bremen above Lower Saxony', () => {
        expect(order().indexOf('satellite-berlin')).toBeLessThan(
          order().indexOf('satellite-brandenburg')
        );
        expect(order().indexOf('satellite-bremen')).toBeLessThan(
          order().indexOf('satellite-lower-saxony')
        );
      });

      it('keeps swisstopo above every Land and every Land above the rectangles that reach into Germany', () => {
        const names = order();
        const lands = LAENDER.map((id) => names.indexOf(`satellite-${id}`));
        expect(Math.min(...lands)).toBeGreaterThan(names.indexOf('satellite-swisstopo'));
        for (const neighbour of [
          'ign',
          'austria',
          'netherlands',
          'czechia',
          'poland',
          'luxembourg',
        ]) {
          expect(Math.max(...lands)).toBeLessThan(names.indexOf(`satellite-${neighbour}`));
        }
      });
    });

    describe('the boxes of one Land', () => {
      it.each(LAENDER)('%s has no two boxes that overlap', (id) => {
        const boxes = boxesOf(`satellite-${id}`);
        expect(boxes.length).toBeGreaterThan(0);
        for (let i = 0; i < boxes.length; i++) {
          for (let j = i + 1; j < boxes.length; j++) {
            const [aw, as, ae, an] = boxes[i];
            const [bw, bs, be, bn] = boxes[j];
            const overlapLng = Math.min(ae, be) - Math.max(aw, bw);
            const overlapLat = Math.min(an, bn) - Math.max(as, bs);
            expect(overlapLng > 0 && overlapLat > 0).toBe(false);
          }
        }
      });

      it('no point lies in the boxes of two Länder', () => {
        const all = LAENDER.flatMap((id) => boxesOf(`satellite-${id}`).map((box) => ({ id, box })));
        for (let i = 0; i < all.length; i++) {
          for (let j = i + 1; j < all.length; j++) {
            if (all[i].id === all[j].id) continue;
            const [aw, as, ae, an] = all[i].box;
            const [bw, bs, be, bn] = all[j].box;
            const overlapLng = Math.min(ae, be) - Math.max(aw, bw);
            const overlapLat = Math.min(an, bn) - Math.max(as, bs);
            expect({
              pair: [all[i].id, all[j].id],
              overlaps: overlapLng > 0 && overlapLat > 0,
            }).toEqual({ pair: [all[i].id, all[j].id], overlaps: false });
          }
        }
      });
    });

    describe('each Land has one source, one template and one credit', () => {
      it.each(LAENDER)('%s asks for its tiles by bbox over WMS and credits its licensor', (id) => {
        const source = SATELLITE_SOURCES[id];
        expect(source.tiles).toHaveLength(1);
        expect(source.tiles[0]).toMatch(/^https:\/\/[^/]+\/.*SERVICE=WMS.*CRS=EPSG:3857.*/);
        expect(source.tiles[0]).toContain('BBOX={bbox-epsg-3857}');
        expect(source.tiles[0]).toContain('FORMAT=image/jpeg');
        expect(source.tileSize).toBe(SATELLITE_TILE_SIZE);
        expect(source.maxzoom).toBe(20);
        expect(source.attribution).toBe(MAP_SOURCE_CREDITS[id].shortCredit);
        expect(MAP_SOURCE_CREDITS[id].url).toMatch(/^https:\/\//);
        expect(MAP_SOURCE_CREDITS[id].shortCredit.length).toBeGreaterThan(0);
      });

      it('credits the Land that draws a point, and only that Land', () => {
        expect(getCombinedSatelliteAttribution(48.137, 11.575, 14)).toBe(
          MAP_SOURCE_CREDITS.bavaria.shortCredit
        );
        expect(getCombinedSatelliteAttribution(52.52, 13.405, 14)).toBe(
          MAP_SOURCE_CREDITS.berlin.shortCredit
        );
      });
    });
  });

  describe('satellite-ign-coverage', () => {
    beforeAll(() => {
      useVariant('veloqrs', 1);
    });

    /**
     * Scenario: the satellite style over the Franco-Swiss border, where the IGN
     * source used to declare one metropolitan-France bbox that reached to 9.56°E
     * and so covered Geneva, Valais and the Bernese Oberland.
     * Expected behaviour: MapLibre never asks IGN for a tile outside France, and
     * still asks it for the French side of the same mountains. IGN serves French
     * orthophotos only, so a tile over Valais is a 404 the map cannot use and a
     * request no user asked for.
     */

    /** The north-west corner of a web-mercator tile, in degrees. */

    /** Every bbox the engine is handed for the IGN provider. */

    describe('the IGN source is asked only for tiles over France', () => {
      it('leaves out the tile a test handset logged 247 dead fetches around', () => {
        // 13/4277/2894, one of the tiles `[basemap] satellite-ign ... 404` named
        // while panning the Valais demo rides.
        const { lat, lng } = tileCorner(13, 4277, 2894);
        expect(coveredSatelliteIgnCoverage(ignBoxes(), { name: 'Valais tile', lat, lng })).toBe(
          false
        );
      });

      it.each(NOT_FRANCE)('leaves out $name', (p) => {
        expect(coveredSatelliteIgnCoverage(ignBoxes(), p)).toBe(false);
      });

      it.each(FRANCE)('still covers $name', (p) => {
        expect(coveredSatelliteIgnCoverage(ignBoxes(), p)).toBe(true);
      });

      vaultIt('ranks IGN under swisstopo, which covers the residual border overlap', () => {
        const names = satelliteProviders('satellite-regions').map((p) => p.source);

        expect(names.indexOf('satellite-ign')).toBeGreaterThan(
          names.indexOf('satellite-swisstopo')
        );
      });

      it('credits IGN over France and nothing over Turin, where it draws nothing', () => {
        // Chamonix as well as Briançon: the swisstopo boxes stop at the border, so
        // the credit there no longer names swisstopo over IGN's own imagery.
        expect(getCombinedSatelliteAttribution(44.9, 6.64, 14)).toContain('IGN');
        expect(getCombinedSatelliteAttribution(45.923, 6.869, 14)).toContain('IGN');
        expect(getCombinedSatelliteAttribution(45.07, 7.686, 14)).not.toContain('IGN');
        // Barcelona is PNOA's, and IGN was credited over it while the box reached
        // the Ebro.
        expect(getCombinedSatelliteAttribution(41.385, 2.173, 14)).not.toContain('IGN');
      });

      vaultIt('keeps one IGN entry, one template and one credit behind the boxes', () => {
        expect(SATELLITE_SOURCES.ign.attribution).toBe('© IGN');
        expect(SATELLITE_SOURCES.ign.tiles).toHaveLength(1);
      });
    });
  });

  describe('satellite-luxembourg-coverage', () => {
    beforeAll(() => {
      useVariant('veloqrs', 1);
    });

    /**
     * Scenario: the satellite style over Luxembourg and the towns across its French and Belgian
     * borders, where the Luxembourg service answers a blank white tile.
     * Expected behaviour: a tile over a Luxembourg town resolves to the Luxembourg provider, and a
     * tile over a Belgian or French town never does, so the white tile is not drawn over ground
     * Wallonia or IGN holds. The boxes are a staircase that follows the borders.
     */

    /** The ground of the web-mercator tile holding a point, as [west, south, east, north]. */

    /** The provider the composite draws a tile over a point from, topmost first. */

    describe('Luxembourg satellite provider', () => {
      it.each(LUXEMBOURG)('draws $name from Luxembourg', (p) => {
        expect(resolveSatelliteLuxembourgCoverage(p)).toBe('satellite-luxembourg');
      });

      it.each(ACROSS_THE_BORDERSatelliteLuxembourgCoverage)(
        'does not draw $name from Luxembourg',
        (p) => {
          expect(resolveSatelliteLuxembourgCoverage(p)).not.toBe('satellite-luxembourg');
        }
      );

      it('keeps every box inside the bounding rectangle of Luxembourg', () => {
        const [west, south, east, north] = [5.73, 49.44, 6.53, 50.18];
        const boxes = SATELLITE_SOURCES.luxembourg.boxes ?? [];
        expect(boxes.length).toBeGreaterThan(1);
        for (const [w, s, e, n] of boxes) {
          expect(w).toBeGreaterThanOrEqual(west);
          expect(s).toBeGreaterThanOrEqual(south);
          expect(e).toBeLessThanOrEqual(east);
          expect(n).toBeLessThanOrEqual(north);
        }
      });

      it('has no two boxes that overlap', () => {
        const boxes = SATELLITE_SOURCES.luxembourg.boxes ?? [];
        expect(boxes.length).toBeGreaterThan(1);
        for (let i = 0; i < boxes.length; i++) {
          for (let j = i + 1; j < boxes.length; j++) {
            const [aw, as, ae, an] = boxes[i];
            const [bw, bs, be, bn] = boxes[j];
            const overlapLng = Math.min(ae, be) - Math.max(aw, bw);
            const overlapLat = Math.min(an, bn) - Math.max(as, bs);
            expect(overlapLng > 0 && overlapLat > 0).toBe(false);
          }
        }
      });
    });
  });

  describe('satellite-slovenia-coverage', () => {
    beforeAll(() => {
      useVariant('veloqrs', 1);
    });

    /**
     * Scenario: the satellite style over Slovenia and the ground beside it. The
     * Slovene orthophoto is a WMS that answers a blank 200 outside its data, so a
     * box reaching into Austria, Italy, Croatia or Hungary draws white over
     * ground another provider holds.
     *
     * Expected behaviour: a tile over a Slovene town resolves to the Slovene
     * source, a tile over a neighbouring town does not, and Klagenfurt keeps the
     * Austrian source although Austria's box reaches south over the border.
     */

    /** The ground a web-mercator tile covers, as [west, south, east, north]. */

    /** The source the engine answers the tile over a point from, as the engine picks it. */

    describe('the Slovene source is asked only for tiles over Slovenia', () => {
      it.each(SLOVENIA)('draws $name from the Slovene source', (p) => {
        expect(resolvesSatelliteSloveniaCoverage(p)).toBe('satellite-slovenia');
      });

      it.each(NOT_SLOVENIA)('leaves $name to another source', (p) => {
        expect(resolvesSatelliteSloveniaCoverage(p)).not.toBe('satellite-slovenia');
      });

      it('still draws Klagenfurt from the Austrian source', () => {
        expect(
          resolvesSatelliteSloveniaCoverage({ name: 'Klagenfurt', lat: 46.624, lng: 14.308 })
        ).toBe('satellite-austria');
      });

      it('asks the WMS for each tile through the bbox placeholder', () => {
        const [template] = SATELLITE_SOURCES.slovenia.tiles;
        expect(template).toContain('{bbox-epsg-3857}');
        expect(template).not.toContain('{z}');
        expect(SATELLITE_SOURCES.slovenia.maxzoom).toBe(20);
      });

      it('credits the Slovene survey over Ljubljana', () => {
        expect(getCombinedSatelliteAttribution(46.051, 14.506, 17)).toContain('GURS');
      });
    });
  });

  describe('satellite-swisstopo-coverage', () => {
    beforeAll(() => {
      useVariant('veloqrs', 1);
    });

    /**
     * Scenario: the satellite style over the Swiss border, where the swisstopo
     * source declared one bbox of the Swiss extent and sits above every other
     * regional raster. Chamonix, Annecy, Aosta and Vorarlberg all fall inside that
     * rectangle.
     *
     * Expected behaviour: MapLibre never asks swisstopo for a tile outside
     * Switzerland, the credit over French, Italian and Austrian ground names
     * whoever draws it, and every Swiss town keeps its imagery. Swisstopo serves
     * Swiss orthophotos only, so a tile over Chamonix is a 404 drawn over IGN's
     * own imagery and credited to the wrong licence.
     */

    /** Every bbox the engine is handed for the swisstopo provider. */

    describe('the swisstopo source is asked only for tiles over Switzerland', () => {
      it.each(NOT_SWITZERLAND)('leaves out $name', (p) => {
        expect(coveredSatelliteSwisstopoCoverage(swisstopoBoxes(), p)).toBe(false);
      });

      it.each(SWITZERLAND)('still covers $name', (p) => {
        expect(coveredSatelliteSwisstopoCoverage(swisstopoBoxes(), p)).toBe(true);
      });

      it.each(SWITZERLAND)('leaves no white IGN tile over $name', (p) => {
        const ign = SATELLITE_SOURCES.ign.boxes as Box[];
        if (coveredSatelliteSwisstopoCoverage(ign, p))
          expect(coveredSatelliteSwisstopoCoverage(swisstopoBoxes(), p)).toBe(true);
      });

      vaultIt('credits whoever draws Chamonix, which is IGN and not swisstopo', () => {
        expect(getCombinedSatelliteAttribution(45.923, 6.869, 14)).toBe('© IGN');
      });

      vaultIt('still credits swisstopo over Switzerland', () => {
        expect(getCombinedSatelliteAttribution(46.233, 7.36, 14)).toBe('© swisstopo');
        expect(getCombinedSatelliteAttribution(47.377, 8.54, 14)).toBe('© swisstopo');
      });

      vaultIt('credits basemap.at over Vorarlberg, under the box that reached over it', () => {
        expect(getCombinedSatelliteAttribution(47.503, 9.747, 14)).toContain('basemap.at');
      });

      it('has no two boxes overlap, so a tile is asked of one box alone', () => {
        const boxes = swisstopoBoxes();
        for (let i = 0; i < boxes.length; i++) {
          for (let j = i + 1; j < boxes.length; j++) {
            const [aw, as, ae, an] = boxes[i];
            const [bw, bs, be, bn] = boxes[j];
            const overlapLng = Math.min(ae, be) - Math.max(aw, bw);
            const overlapLat = Math.min(an, bn) - Math.max(as, bs);
            expect(overlapLng > 0 && overlapLat > 0).toBe(false);
          }
        }
      });

      vaultIt('ranks swisstopo above IGN where their boxes meet', () => {
        const names = satelliteProviders('satellite-regions').map((p) => p.source);

        expect(names.indexOf('satellite-swisstopo')).toBeLessThan(names.indexOf('satellite-ign'));
      });

      vaultIt('keeps one swisstopo entry, one template and one credit behind the boxes', () => {
        expect(SATELLITE_SOURCES.swisstopo.attribution).toBe('© swisstopo');
        expect(SATELLITE_SOURCES.swisstopo.tiles).toHaveLength(1);
      });
    });
  });

  describe('satellite-wallonia-coverage', () => {
    beforeAll(() => {
      useVariant('veloqrs', 1);
    });

    /**
     * Scenario: the satellite style over Wallonia and the borders it shares with
     * Luxembourg, the Netherlands, France and the Brussels region.
     * Expected behaviour: a tile over a Walloon town resolves to the Wallonia
     * provider, and a tile over ground another provider holds, or that nobody
     * holds, never resolves to it. The Wallonia source is a WMS asked by the tile's
     * web-mercator bounding box, because its own tile grid is not web mercator.
     */

    /** The ground of the web-mercator tile holding a point, as [west, south, east, north]. */

    /** The provider the composite draws a tile over a point from, topmost first. */

    describe('Wallonia satellite provider', () => {
      it.each(WALLONIA)('draws $name from Wallonia', (p) => {
        expect(resolveSatelliteWalloniaCoverage(p)).toBe('satellite-wallonia');
      });

      it.each([
        ['Luxembourg city', { name: 'Luxembourg', lat: 49.611, lng: 6.13 }, 'satellite-luxembourg'],
        ['Maastricht', { name: 'Maastricht', lat: 50.851, lng: 5.69 }, 'satellite-netherlands'],
        ['Lille', { name: 'Lille', lat: 50.629, lng: 3.057 }, 'satellite-ign'],
        ['Brussels', { name: 'Brussels', lat: 50.847, lng: 4.352 }, undefined],
      ])('leaves %s to its own provider', (_label, point, expected) => {
        expect(resolveSatelliteWalloniaCoverage(point as Point)).toBe(expected);
      });

      it('asks the WMS by bounding box', () => {
        const [template] = SATELLITE_SOURCES.wallonia.tiles;
        expect(template).toContain('geoservices.wallonie.be');
        expect(template).toContain('{bbox-epsg-3857}');
        expect(template).toContain('CRS=EPSG:3857');
      });

      it('credits the SPW where it draws, and nowhere else', () => {
        expect(SATELLITE_SOURCES.wallonia.attribution).toMatch(/SPW/);
        expect(getCombinedSatelliteAttribution(50.467, 4.867, 12)).toContain('SPW');
        expect(getCombinedSatelliteAttribution(48.857, 2.352, 12)).not.toContain('SPW');
      });
    });
  });

  describe('satelliteComposite', () => {
    beforeAll(() => {
      useVariant('veloqrs', 4);
    });

    /**
     * Scenario: the satellite style used to mount a raster source per region and
     * per box, and MapLibre asked every one of them for the viewport's tiles
     * whether or not another covered the same ground.
     *
     * Expected behaviour: the style carries two raster sources and one layer each,
     * and the engine chooses a region's tile per position. The providers handed to
     * the engine keep the style's priority order, each with its own zoom range and
     * boxes.
     */

    beforeEach(() => {
      mockSetSourceTemplate.mockClear();
      mockSetCompositeSource.mockClear();
      Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
    });

    afterEach(() => Object.defineProperty(Platform, 'OS', { value: 'ios', configurable: true }));

    describe('the satellite style', () => {
      vaultIt('draws through one raster layer per composite source', () => {
        const style = getCombinedSatelliteStyle();

        const rasters = style.layers.filter((layer) => layer.type === 'raster');
        expect(rasters.map((layer) => layer.id)).toEqual([
          'satellite-layer-global',
          'satellite-layer-regions',
        ]);
        expect(Object.keys(style.sources)).toEqual(['satellite-global', 'satellite-regions']);
      });

      it('caps the global source at the global imagery and starts the regions source below it', () => {
        const { sources, layers } = getCombinedSatelliteStyle();

        expect(sources['satellite-global'].maxzoom).toBe(SATELLITE_SOURCES.eox.maxzoom);
        expect(sources['satellite-regions'].minzoom).toBe(SATELLITE_SOURCES.eox.maxzoom + 1);
        expect(sources['satellite-regions'].maxzoom).toBe(
          Math.max(...Object.values(SATELLITE_SOURCES).map((s) => s.maxzoom))
        );
        // The tile size is 128, so MapLibre asks for tile zoom = map zoom + 2: the
        // regions layer appears exactly where the global source stops.
        const regions = layers.find((layer) => layer.id === 'satellite-layer-regions');
        expect(regions && 'minzoom' in regions ? regions.minzoom : null).toBe(13);
      });

      vaultIt('treats a 404 from the regions source alone as out of coverage', () => {
        expect(regionalSatelliteSourceIds()).toEqual(['satellite-regions']);
      });
    });

    describe('the providers a composite answers from', () => {
      vaultIt('hands the engine the blank bodies a provider answers without imagery', () => {
        rewriteSatelliteUrls(getCombinedSatelliteStyle());

        const members = mockSetCompositeSource.mock.calls[0][1];
        const blanks = (source: string) =>
          members.find((m: { source: string }) => m.source === source)?.blankTiles;
        expect(blanks('satellite-ign')).toEqual([
          {
            length: 1651,
            sha256: '11c9176ec2896e0a2a5e945e47b0ee223686701c32aab229952b5f150e191bc5',
          },
          {
            length: 1653,
            sha256: '463a16632e268d64bf59d1f794e822a73378475620c65833176aca4d70d23a54',
          },
        ]);
        expect(blanks('satellite-estonia')).toEqual([
          {
            length: 116,
            sha256: '87b260416aa0f50736d3ca51bcb6aae3eff373bf471d5662883b8b6797e73e85',
          },
          {
            length: 670,
            sha256: 'ff498b58fe91aee7a30cec5bf7b113d5121f07491f68b21f2df418ff3a7edd54',
          },
        ]);
        expect(blanks('satellite-bavaria')).toEqual([
          {
            length: 667,
            sha256: 'c0c6e896ba6cb3503d48ce55b04916ca36e4d4d6b0f3838e7a5e1f95fa9acf79',
          },
        ]);
        expect(blanks('satellite-austria')).toHaveLength(2);
        expect(blanks('satellite-eox')).toEqual([]);
        for (const member of members) {
          for (const blank of member.blankTiles) {
            expect(blank.sha256).toMatch(/^[0-9a-f]{64}$/);
          }
        }
      });

      vaultIt(
        'lists the regions topmost first and ends the global composite on the world imagery',
        () => {
          const names = satelliteProviders('satellite-global').map((p) => p.source);

          expect(names[0]).toBe('satellite-swisstopo');
          expect(names.indexOf('satellite-swisstopo')).toBeLessThan(names.indexOf('satellite-ign'));
          expect(names.indexOf('satellite-ign')).toBeLessThan(names.indexOf('satellite-spain'));
          expect(names.at(-1)).toBe('satellite-eox');
          expect(satelliteProviders('satellite-regions').map((p) => p.source)).toEqual(
            names.slice(0, -1)
          );
        }
      );

      vaultIt('gives every provider its own maxzoom, and the world imagery no boxes', () => {
        const providers = satelliteProviders('satellite-global');

        expect(providers.find((p) => p.source === 'satellite-naip')?.maxZoom).toBe(17);
        expect(providers.find((p) => p.source === 'satellite-luxembourg')?.maxZoom).toBe(21);
        const world = providers.at(-1);
        expect(world).toMatchObject({
          source: 'satellite-eox',
          minZoom: 0,
          maxZoom: 14,
          boxes: [],
        });
        for (const provider of providers.slice(0, -1)) {
          expect(provider.boxes.length).toBeGreaterThan(0);
        }
      });

      it('asks the regions composite only for tiles deeper than the global imagery', () => {
        for (const provider of satelliteProviders('satellite-regions')) {
          expect(provider.minZoom).toBeGreaterThan(SATELLITE_SOURCES.eox.maxzoom);
        }
      });

      vaultIt('hands the engine every provider template and both composites', () => {
        rewriteSatelliteUrls(getCombinedSatelliteStyle());

        const templated = mockSetSourceTemplate.mock.calls.map(([name]) => name);
        for (const provider of satelliteProviders('satellite-global')) {
          expect(templated).toContain(provider.source);
        }
        const [name, members] = mockSetCompositeSource.mock.calls[0];
        expect(name).toBe('satellite-global');
        expect(members[0]).toMatchObject({
          source: 'satellite-swisstopo',
          minZoom: 10,
          maxZoom: 20,
        });
        expect(members[0].boxes[0]).toEqual({
          west: expect.any(Number),
          south: expect.any(Number),
          east: expect.any(Number),
          north: expect.any(Number),
        });
      });
    });
  });

  describe('vectorSourceRewrite', () => {
    beforeAll(() => {
      useVariant('veloqrs', 3);
    });

    /**
     * Scenario: a style names a vector source. The rewrite matched one literal
     * url, `https://tiles.openfreemap.org/planet`, so a style pointed at any other
     * vector host went through uncached with nothing saying so.
     *
     * Expected behaviour: every vector source with a TileJSON url is handed to the
     * tile store, whichever host serves it, and a source that already names its
     * tiles is left alone.
     */

    beforeEach(() => mockSetSourceTemplate.mockClear());

    describe('the vector source rewrite', () => {
      it('rewrites the openfreemap planet source', () => {
        const out = rewriteVectorUrls(
          styleWith({ ofm: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' } })
        ) as Style;

        expect(out.sources.ofm.tiles).toEqual(['veloq-tile://map/veloq-tile/ofm/{z}/{x}/{y}.pbf']);
        expect(out.sources.ofm.url).toBeUndefined();
        expect(out.sources.ofm.maxzoom).toBe(14);
        expect(mockSetSourceTemplate).toHaveBeenCalledWith(
          'ofm',
          'https://tiles.openfreemap.org/planet'
        );
      });

      it('rewrites a vector source on any other host', () => {
        const out = rewriteVectorUrls(
          styleWith({ other: { type: 'vector', url: 'https://tiles.example.test/planet' } })
        ) as Style;

        expect(out.sources.other.tiles).toEqual([
          'veloq-tile://map/veloq-tile/other/{z}/{x}/{y}.pbf',
        ]);
        expect(mockSetSourceTemplate).toHaveBeenCalledWith(
          'other',
          'https://tiles.example.test/planet'
        );
      });

      /** A source that already names its tiles has no TileJSON to resolve. */
      it('leaves a source that names its own tiles alone', () => {
        const tiles = ['https://tiles.example.test/v/{z}/{x}/{y}.pbf'];
        const out = rewriteVectorUrls(styleWith({ direct: { type: 'vector', tiles } })) as Style;

        expect(out.sources.direct.tiles).toEqual(tiles);
        expect(out.sources.direct.url).toBeUndefined();
        expect(mockSetSourceTemplate).not.toHaveBeenCalled();
      });

      vaultIt('leaves a raster source alone', () => {
        const out = rewriteVectorUrls(
          styleWith({ sat: { type: 'raster', url: 'https://tiles.example.test/sat' } })
        ) as Style;

        expect(out.sources.sat.url).toBe('https://tiles.example.test/sat');
      });

      vaultIt('does not mind a style with no sources', () => {
        expect(() => rewriteVectorUrls({} as object)).not.toThrow();
      });
    });
  });
});

vaultDescribe('mapStyles', () => {
  beforeAll(() => {
    useVariant('veloqrs', 1);
  });

  /**
   * Scenario: satellite attribution must name the imagery MapLibre actually draws.
   *
   * Expected behaviour: attribution follows each source's `bounds`, which is the
   * same rectangle MapLibre clips the raster to. Anything that decides it from a
   * separate border polygon can disagree with what was drawn: Geneva falls
   * outside a transcribed Swiss border, so the credit reads IGN over swisstopo
   * tiles.
   */

  describe('satellite attribution follows the rendered bounds', () => {
    it('credits swisstopo in Geneva, where swisstopo tiles are served', () => {
      const attribution = getCombinedSatelliteAttribution(46.2044, 6.1432, HIGH_ZOOM);
      expect(attribution).toContain('swisstopo');
    });

    it.each([
      ['Lausanne', 46.5197, 6.6323],
      ['Zermatt', 46.0207, 7.7491],
      ['Zurich', 47.3769, 8.5417],
    ])('credits swisstopo in %s', (_name, lat, lng) => {
      expect(getCombinedSatelliteAttribution(lat, lng, HIGH_ZOOM)).toContain('swisstopo');
    });

    it.each([
      ['Strasbourg', 48.573, 7.752],
      ['Marseille', 43.296, 5.369],
      ['Nice', 43.71, 7.262],
      ['Paris', 48.8566, 2.3522],
    ])('credits IGN in %s', (_name, lat, lng) => {
      expect(getCombinedSatelliteAttribution(lat, lng, HIGH_ZOOM)).toContain('IGN');
    });

    it('credits the global base layer where no regional source covers the point', () => {
      expect(getCombinedSatelliteAttribution(-37.8136, 144.9631, HIGH_ZOOM)).toMatch(
        /EOX|Sentinel/i
      );
    });

    it('omits regional credit below the region minimum zoom', () => {
      expect(getCombinedSatelliteAttribution(46.2044, 6.1432, 3)).not.toContain('swisstopo');
    });
  });

  /**
   * Scenario: every satellite source serves 256-pixel tiles.
   * Expected behaviour: each declares the one shared tile size, which asks for
   * a quarter of the tiles a 64 declaration does, and the combined style
   * carries it through to every raster source.
   */

  describe('satellite tile size', () => {
    it('declares 128 for the 2x oversample', () => {
      expect(SATELLITE_TILE_SIZE).toBe(128);
    });

    it('has every satellite source read the shared constant', () => {
      for (const source of Object.values(SATELLITE_SOURCES)) {
        expect(source.tileSize).toBe(SATELLITE_TILE_SIZE);
      }
    });

    it('carries the constant into every source of the combined style', () => {
      const sources = Object.values(getCombinedSatelliteStyle().sources);
      expect(sources.length).toBeGreaterThan(0);
      for (const source of sources) {
        expect(source.tileSize).toBe(SATELLITE_TILE_SIZE);
      }
    });
  });

  /**
   * Scenario: a full-bleed map draws under the system status bar, and the athlete
   * can switch it between the light, dark and satellite styles whatever the app theme.
   *
   * Expected behaviour: the status bar glyphs follow the map drawn beneath them,
   * light over the dark and satellite styles, dark over the light style.
   */

  describe('statusBarStyleForMap', () => {
    it('draws light glyphs over satellite imagery', () => {
      expect(statusBarStyleForMap('satellite')).toBe('light');
    });

    it('draws light glyphs over the dark style', () => {
      expect(statusBarStyleForMap('dark')).toBe('light');
    });

    it('draws dark glyphs over the light style', () => {
      expect(statusBarStyleForMap('light')).toBe('dark');
    });
  });
});
