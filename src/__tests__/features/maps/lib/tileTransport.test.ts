import { AppState, Platform } from 'react-native';
import {
  getCombinedSatelliteStyle,
  rewriteGroundRasterUrls,
  rewriteSatelliteUrls,
  rewriteVectorUrls,
  terrain3DSource,
  TERRAIN_UPSTREAM_TEMPLATE,
} from '@/features/maps/components/mapStyles';
import { LIBERTY_SOURCES, NATURAL_EARTH_ORIGIN } from '@/features/maps/styles/liberty/sources';
import { heatmapTileTemplate } from '@/features/maps/lib/heatmapTiles';
import {
  mapPageBaseUrl,
  nativeHeatmapTileUrl,
  nativeTileUrls,
  tileExtension,
  registerTileListenerResume,
  handOverGroundTemplates,
  nativeGeoUrl,
} from '@/features/maps/lib/tileTransport';
import { TERRAIN_UPSTREAM_TEMPLATE as TERRAIN_UPSTREAM_TEMPLATEGroundTemplateHandover } from '@/features/maps/lib/terrainTemplate';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides({
        basemapStore: jest.fn(() => ({
          setSourceTemplate: mockSetSourceTemplate,
          setCompositeSource: mockSetCompositeSource,
          tileListener: mockTileListener,
        })),
      }),
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides({}),
  ])
);

const mockSetSourceTemplate = jest.fn();

const mockSetCompositeSource = jest.fn();

const LISTENER = { ports: [41001, 41002, 41003, 41004], token: 'a1b2c3d4' };

const mockTileListener = jest.fn<typeof LISTENER | undefined, []>(() => LISTENER);

function shards(source: string, extension: string): string[] {
  return LISTENER.ports.map(
    (port) => `http://127.0.0.1:${port}/${LISTENER.token}/${source}/{z}/{x}/{y}.${extension}`
  );
}

interface Style {
  sources: Record<string, Record<string, unknown>>;
}

const lightStyle = (): Style => ({ sources: JSON.parse(JSON.stringify(LIBERTY_SOURCES)) });

function onPlatform(os: 'android' | 'ios') {
  Object.defineProperty(Platform, 'OS', { value: os, configurable: true });
}

function setSourceTemplate(): jest.Mock {
  const { basemapStore } = require('veloqrs') as typeof import('veloqrs');
  return basemapStore().setSourceTemplate as unknown as jest.Mock;
}

afterAll(settleVariants);

describe('tileTransport', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  /**
   * Scenario: on Android the engine serves basemap tiles from a loopback
   * listener on several ports, because the WebView opens at most six connections
   * per host and port and the interceptor would hold a WebView thread per miss.
   *
   * Expected behaviour: on Android the satellite, ground, vector and terrain
   * sources each carry one URL per listener port, every one with the listener's
   * token, and hand Rust their upstream template. On iOS they ask the scheme
   * handler on the custom-scheme origin the page loads on, since
   * `WKURLSchemeHandler` will not claim https. Where Rust cannot be reached, or
   * the listener could not be bound, every one of them keeps its upstream URL.
   */

  /** The URLs one source is asked for on Android, one per listener port. */

  beforeEach(() => {
    jest.requireMock('veloqrs').basemapStore.mockClear();
    mockSetSourceTemplate.mockClear();
    mockSetCompositeSource.mockClear();
    mockTileListener.mockClear();
    onPlatform('android');
  });

  afterEach(() => onPlatform('ios'));

  describe('on Android, where the loopback listener serves the tiles', () => {
    it('points both satellite composites at every listener port and tells Rust their providers', () => {
      const out = rewriteSatelliteUrls(getCombinedSatelliteStyle());

      expect(Object.keys(out.sources)).toEqual(['satellite-global', 'satellite-regions']);
      expect(out.sources['satellite-global'].tiles).toEqual(shards('satellite-global', 'jpg'));
      expect(out.sources['satellite-regions'].tiles).toEqual(shards('satellite-regions', 'jpg'));
      expect(mockSetSourceTemplate).toHaveBeenCalledWith(
        'satellite-swisstopo',
        expect.stringContaining('wmts.geo.admin.ch')
      );
      expect(mockSetCompositeSource).toHaveBeenCalledTimes(2);
      expect(mockSetCompositeSource.mock.calls.map(([name]) => name)).toEqual([
        'satellite-global',
        'satellite-regions',
      ]);
    });

    it('points the shaded-relief ground at every listener port under its own source name', () => {
      const out = rewriteGroundRasterUrls(lightStyle());

      expect(out.sources.ne2_shaded.tiles).toEqual(shards('ne2_shaded', 'png'));
      expect(mockSetSourceTemplate).toHaveBeenCalledWith(
        'ne2_shaded',
        `${NATURAL_EARTH_ORIGIN}/ne2sr/{z}/{x}/{y}.png`
      );
    });

    /**
     * The TileJSON is what Rust is handed, not a tile template: the origin serves
     * tiles from a dated snapshot segment only that document names, and Rust
     * resolves it. So the page states the extension, which a TileJSON url has not
     * got, and a vector tile is always `pbf`.
     */
    it('hands Rust the vector TileJSON and asks for pbf tiles', () => {
      const out = rewriteVectorUrls(lightStyle()) as Style;

      expect(out.sources.openmaptiles.tiles).toEqual(shards('openmaptiles', 'pbf'));
      expect(out.sources.openmaptiles.url).toBeUndefined();
      expect(out.sources.openmaptiles.maxzoom).toBe(14);
      expect(mockSetSourceTemplate).toHaveBeenCalledWith(
        'openmaptiles',
        'https://tiles.openfreemap.org/planet'
      );
    });

    vaultIt('leaves a vector source that already names its own tiles alone', () => {
      const tiles = ['https://tiles.example.test/v/{z}/{x}/{y}.pbf'];
      const out = rewriteVectorUrls({ sources: { direct: { type: 'vector', tiles } } }) as Style;

      expect(out.sources.direct.tiles).toEqual(tiles);
      expect(mockSetSourceTemplate).not.toHaveBeenCalled();
    });

    /**
     * The DEM is the one source a 3D open cannot do without: a miss leaves the
     * page reporting terrain unavailable and dropping to 2D, and the Cache API
     * bucket it used to read is one Rust can neither pre-seed nor evict from.
     */
    it('points the terrain DEM at every listener port and tells Rust where it comes from', () => {
      const source = terrain3DSource();

      expect(source.tiles).toEqual(shards('terrain', 'png'));
      expect(source.encoding).toBe('terrarium');
      expect(mockSetSourceTemplate).toHaveBeenCalledWith('terrain', TERRAIN_UPSTREAM_TEMPLATE);
    });

    vaultIt('leaves a raster that is not the shaded ground on the network', () => {
      const tiles = ['https://tiles.example.test/r/{z}/{x}/{y}.png'];
      const out = rewriteGroundRasterUrls({
        sources: { other: { type: 'raster', tiles } },
      }) as Style;

      expect(out.sources.other.tiles).toEqual(tiles);
      expect(mockSetSourceTemplate).not.toHaveBeenCalled();
    });
  });

  describe('on iOS, where the scheme handler answers the page own origin', () => {
    beforeEach(() => onPlatform('ios'));

    it('loads the page on the scheme the handler owns, so a tile is same-origin', () => {
      expect(mapPageBaseUrl()).toBe('veloq-tile://map/');
      expect(nativeTileUrls('terrain', TERRAIN_UPSTREAM_TEMPLATE)).toEqual([
        'veloq-tile://map/veloq-tile/terrain/{z}/{x}/{y}.png',
      ]);
      expect(mockTileListener).not.toHaveBeenCalled();
    });

    it('points both satellite composites at the handler', () => {
      const out = rewriteSatelliteUrls(getCombinedSatelliteStyle());

      expect(out.sources['satellite-global'].tiles).toEqual([
        'veloq-tile://map/veloq-tile/satellite-global/{z}/{x}/{y}.jpg',
      ]);
      expect(out.sources['satellite-regions'].tiles).toEqual([
        'veloq-tile://map/veloq-tile/satellite-regions/{z}/{x}/{y}.jpg',
      ]);
      expect(mockSetSourceTemplate).toHaveBeenCalledWith(
        'satellite-swisstopo',
        expect.stringContaining('wmts.geo.admin.ch')
      );
    });

    it('points the shaded-relief ground and the vector tiles at the handler', () => {
      const out = rewriteVectorUrls(rewriteGroundRasterUrls(lightStyle())) as Style;

      expect(out.sources.ne2_shaded.tiles).toEqual([
        'veloq-tile://map/veloq-tile/ne2_shaded/{z}/{x}/{y}.png',
      ]);
      expect(out.sources.openmaptiles.tiles).toEqual([
        'veloq-tile://map/veloq-tile/openmaptiles/{z}/{x}/{y}.pbf',
      ]);
      expect(out.sources.openmaptiles.url).toBeUndefined();
    });

    it('points the terrain DEM at the handler', () => {
      expect(terrain3DSource().tiles).toEqual([
        'veloq-tile://map/veloq-tile/terrain/{z}/{x}/{y}.png',
      ]);
    });
  });

  describe('on Android, the page keeps the https origin the interceptor already claims', () => {
    vaultIt('loads on the origin the listener admits', () => {
      expect(mapPageBaseUrl()).toBe('https://veloq.fit/');
    });
  });

  describe('on Android, where the listener could not be bound', () => {
    beforeEach(() => mockTileListener.mockReturnValue(undefined));
    afterEach(() => mockTileListener.mockImplementation(() => LISTENER));

    it('keeps every source on its upstream URL and hands Rust nothing', () => {
      const out = rewriteVectorUrls(rewriteGroundRasterUrls(lightStyle())) as Style;

      expect(out.sources.ne2_shaded.tiles).toEqual([
        `${NATURAL_EARTH_ORIGIN}/ne2sr/{z}/{x}/{y}.png`,
      ]);
      expect(out.sources.openmaptiles.url).toBe('https://tiles.openfreemap.org/planet');
      expect(terrain3DSource().tiles).toEqual([TERRAIN_UPSTREAM_TEMPLATE]);
      expect(mockSetSourceTemplate).not.toHaveBeenCalled();
    });
  });

  describe('where the store cannot be reached, which is the test bench', () => {
    beforeEach(() => {
      mockSetSourceTemplate.mockImplementation(() => {
        throw new Error('no store');
      });
    });
    afterEach(() => mockSetSourceTemplate.mockReset());

    it('keeps the ground on its upstream URL', () => {
      const out = rewriteGroundRasterUrls(lightStyle());

      expect(out.sources.ne2_shaded.tiles).toEqual([
        `${NATURAL_EARTH_ORIGIN}/ne2sr/{z}/{x}/{y}.png`,
      ]);
    });

    it('keeps the vector source on its TileJSON URL', () => {
      const out = rewriteVectorUrls(lightStyle()) as Style;

      expect(out.sources.openmaptiles.url).toBe('https://tiles.openfreemap.org/planet');
    });

    it('keeps the terrain DEM on its upstream host', () => {
      expect(terrain3DSource().tiles).toEqual([TERRAIN_UPSTREAM_TEMPLATE]);
    });

    it('keeps the global imagery on its upstream host and draws no regions', () => {
      const out = rewriteSatelliteUrls(getCombinedSatelliteStyle());

      expect(out.sources['satellite-global'].tiles?.[0]).toMatch(/^https:\/\//);
      expect(out.sources['satellite-regions']).toBeUndefined();
      expect(out.layers.map((layer) => layer.id)).toEqual(['background', 'satellite-layer-global']);
    });
  });

  /**
   * A long stay in the background can take the listener's sockets while a map
   * page already holds their URLs, so the engine has to probe and bind again
   * before the page's next tile.
   */

  describe('a return to the foreground', () => {
    let changes: ((state: string) => void)[];
    beforeEach(() => {
      changes = [];
      jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, handler) => {
        changes.push(handler as (state: string) => void);
        return { remove: jest.fn() };
      });
    });
    afterEach(() => jest.restoreAllMocks());

    it('asks the engine for its listener on Android, which probes and binds again', () => {
      const off = registerTileListenerResume();
      changes.forEach((change) => change('background'));
      expect(mockTileListener).not.toHaveBeenCalled();

      changes.forEach((change) => change('active'));
      expect(mockTileListener).toHaveBeenCalledTimes(1);
      off();
    });

    vaultIt('registers nothing on iOS, which has no listener', () => {
      onPlatform('ios');
      registerTileListenerResume();
      expect(changes).toHaveLength(0);
    });
  });

  describe('the extension a tile template is asked for under', () => {
    it('types a map service request by its FORMAT, whatever its path ends in', () => {
      expect(
        tileExtension(
          'https://h/wms/rp_dop20.fcgi?SERVICE=WMS&FORMAT=image/jpeg&BBOX={bbox-epsg-3857}'
        )
      ).toBe('jpeg');
      expect(tileExtension('https://h/owsproxy/ows/L?FORMAT=image/png&BBOX={bbox-epsg-3857}')).toBe(
        'png'
      );
    });

    it('keeps the path extension for a template with no FORMAT, and bin for none', () => {
      expect(tileExtension('https://h/{z}/{x}/{y}.PNG?v=2')).toBe('png');
      expect(tileExtension('https://h/wmts?TILEROW={y}')).toBe('bin');
    });
  });

  /**
   * Scenario: heatmap tiles are PNGs a Rust pass writes to the app's cache
   * directory. A page cannot read that directory, so every tile was requested
   * over the React Native bridge and answered as base64, measured at 47.8 ms a
   * tile against 6.6 ms intercepted.
   *
   * Expected behaviour: on Android the raster source asks the interceptor for an
   * ordinary URL, which Rust answers off disk, and on iOS it asks the scheme
   * handler on the page's custom-scheme origin. The base map is in the path, so
   * each base asks for its own colours and a base change is a new URL.
   */

  describe('where the page asks for a heatmap tile', () => {
    afterEach(() => onPlatform('android'));

    it('asks the interceptor on Android, on the page own origin', () => {
      onPlatform('android');

      expect(nativeHeatmapTileUrl('light')).toBe(
        'https://veloq.fit/veloq-tile/heatmap-light/{z}/{x}/{y}.png'
      );
      expect(heatmapTileTemplate('light')).toBe(nativeHeatmapTileUrl('light'));
    });

    it('asks the scheme handler on iOS, on the page own origin', () => {
      onPlatform('ios');

      expect(nativeHeatmapTileUrl('satellite')).toBe(
        'veloq-tile://map/veloq-tile/heatmap-satellite/{z}/{x}/{y}.png'
      );
      expect(heatmapTileTemplate('satellite')).toBe(nativeHeatmapTileUrl('satellite'));
    });

    it('asks each base map under a source of its own', () => {
      onPlatform('android');
      const templates = (['light', 'dark', 'satellite'] as const).map((base) =>
        heatmapTileTemplate(base, 2)
      );

      expect(new Set(templates).size).toBe(3);
      expect(heatmapTileTemplate('dark', 2)).toBe(
        'https://veloq.fit/veloq-tile/heatmap-dark/{z}/{x}/{y}.png?v=2'
      );
    });

    vaultIt('hands Rust no template, because the heatmap is drawn rather than fetched', () => {
      onPlatform('android');
      const { basemapStore } = jest.requireMock('veloqrs');

      nativeHeatmapTileUrl('dark');

      expect(basemapStore).not.toHaveBeenCalled();
    });
  });
});

describe('groundTemplateHandover', () => {
  beforeAll(() => {
    useVariant('veloqrs', 1);
  });

  describe('groundTemplateHandover', () => {
    /**
     * Scenario: a fresh install signs in, syncs a library and loses the radio
     * without a map ever having been opened. The pre-seed runs off that sync, and
     * Rust can only fetch ground it has a template for.
     *
     * Expected behaviour: the two ground sources are handed over at launch, under
     * the keys the Rust pre-seed knows them by.
     */

    beforeEach(() => setSourceTemplate().mockClear());

    afterEach(() => onPlatform('android'));

    describe('the ground templates a pre-seed needs', () => {
      it('hands over the vector source by its TileJSON url', () => {
        onPlatform('android');

        handOverGroundTemplates();

        expect(setSourceTemplate()).toHaveBeenCalledWith(
          'openmaptiles',
          LIBERTY_SOURCES.openmaptiles.url
        );
      });

      it('hands over the shaded-relief ground by its tile template', () => {
        onPlatform('ios');

        handOverGroundTemplates();

        expect(setSourceTemplate()).toHaveBeenCalledWith(
          'ne2_shaded',
          LIBERTY_SOURCES.ne2_shaded.tiles[0]
        );
      });

      it('hands over the terrain template before a 3D page opens', () => {
        handOverGroundTemplates();

        expect(setSourceTemplate()).toHaveBeenCalledWith(
          'terrain',
          TERRAIN_UPSTREAM_TEMPLATEGroundTemplateHandover
        );
      });

      it('names the ground and terrain sources the styles draw from', () => {
        onPlatform('android');

        handOverGroundTemplates();

        const named = setSourceTemplate().mock.calls.map((call) => call[0]);
        expect(named.sort()).toEqual([...Object.keys(LIBERTY_SOURCES), 'terrain'].sort());
      });
    });
  });

  describe('geoTransport', () => {
    /**
     * Scenario: one activity's line is answered by Rust as GeoJSON at a URL on
     * the map page's own origin, so a source can point at it rather than carry
     * the line as text.
     *
     * Expected behaviour: the URL sits beside the tile URLs on each platform's
     * origin, and its revision is a query string, so a re-ingest that moves the
     * revision moves the URL and the page fetches the line again.
     */

    afterEach(() => onPlatform('android'));

    describe('where the page asks for an activity line', () => {
      it('asks the interceptor on Android, on the page own origin', () => {
        onPlatform('android');

        expect(nativeGeoUrl('track', 'i9001', 0)).toBe(
          'https://veloq.fit/veloq-geo/track/i9001?v=0'
        );
      });

      it('asks the scheme handler on iOS, on the page own origin', () => {
        onPlatform('ios');

        expect(nativeGeoUrl('track', 'i9001', 2)).toBe(
          'veloq-tile://map/veloq-geo/track/i9001?v=2'
        );
      });

      it('moves the URL when the revision moves and only then', () => {
        expect(nativeGeoUrl('track', 'i9001', 1)).toBe(nativeGeoUrl('track', 'i9001', 1));
        expect(nativeGeoUrl('track', 'i9001', 1)).not.toBe(nativeGeoUrl('track', 'i9001', 2));
      });

      it('keeps a key with a separator in it inside one path segment', () => {
        expect(nativeGeoUrl('track', '../x', 0)).toBe(
          'https://veloq.fit/veloq-geo/track/..%2Fx?v=0'
        );
      });
    });
  });
});
