import {
  createSurfacePatcher,
  diffSpec,
  growingLine,
  planGrowth,
} from '@/features/maps/lib/mapSurfacePatch';
import {
  buildApplyScript,
  type MapLayerSpec,
  type MapSourceSpec,
} from '@/features/maps/lib/htmlBuilders';
import {
  buildActivityLayers,
  buildActivitySources,
} from '@/features/maps/lib/activityMapLayerSpecs';
import { mapPalette } from '@/theme';
import { createPendingRequests } from '@/features/maps/lib/pendingRequests';
import { computeAttribution } from '@/features/maps/lib/computeAttribution';
import type { LngLatBounds } from '@/features/maps/lib/coordinates';

const points = (n: number, from = 0): GeoJSON.Position[] =>
  Array.from({ length: n }, (_, i) => [7.3 + (from + i) * 0.001, 46.2]);

const line = (coordinates: GeoJSON.Position[], growing = true): MapSourceSpec => ({
  kind: 'geojson',
  growing,
  data: {
    type: 'FeatureCollection',
    features: [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates } }],
  },
});

const collection = (features: number): MapSourceSpec => ({
  kind: 'geojson',
  data: {
    type: 'FeatureCollection',
    features: Array.from({ length: features }, () => ({
      type: 'Feature' as const,
      properties: {},
      geometry: { type: 'Point' as const, coordinates: [7.3, 46.2] },
    })),
  },
});

const layer = (color: string): MapLayerSpec[] => [
  { id: 'traces', type: 'line', source: 'traces', paint: { 'line-color': color } },
];

function stringifiedChars(run: () => void): number {
  const stringify = JSON.stringify;
  let chars = 0;
  const spy = jest.spyOn(JSON, 'stringify').mockImplementation(((...args: unknown[]) => {
    const out = (stringify as (...a: unknown[]) => string)(...args);
    if (typeof out === 'string') chars += out.length;
    return out;
  }) as typeof JSON.stringify);
  try {
    run();
  } finally {
    spy.mockRestore();
  }
  return chars;
}

describe('map-surface-patch-diff', () => {
  /**
   * Scenario: the regional map carries a megabyte of memoised GeoJSON and the
   * user taps a marker, which changes only a paint expression on one layer. And
   * a recording draws a line that gains one point a second for five hours.
   *
   * Expected behaviour: the patch names only what moved, an unchanged memoised
   * source is never serialised to find that out, and a growing line ships the
   * points it gained rather than every point it has.
   */

  describe('planGrowth', () => {
    it('appends only the points the line gained', () => {
      expect(planGrowth(points(3), points(5))).toEqual({
        kind: 'append',
        coordinates: points(2, 3),
      });
    });

    it('says nothing changed when the line is the same length and joins the same', () => {
      expect(planGrowth(points(3), points(3))).toEqual({ kind: 'unchanged' });
    });

    it('sends the whole line when it got shorter, which is a trim', () => {
      expect(planGrowth(points(9), points(4))).toEqual({ kind: 'whole' });
    });

    it('sends the whole line when the start moved', () => {
      expect(planGrowth(points(4), points(6, 2))).toEqual({ kind: 'whole' });
    });

    it('sends the whole line when the join point moved', () => {
      const rewritten = points(6);
      rewritten[3] = [0, 0];
      expect(planGrowth(points(4), rewritten)).toEqual({ kind: 'whole' });
    });

    it('sends the whole line when the page holds nothing yet', () => {
      expect(planGrowth(null, points(4))).toEqual({ kind: 'whole' });
      expect(planGrowth([], points(4))).toEqual({ kind: 'whole' });
    });
  });

  describe('growingLine', () => {
    it('reads the coordinates of a single-LineString collection that says it grows', () => {
      expect(growingLine(line(points(3)))).toEqual(points(3));
    });

    it('refuses a source that did not say it grows', () => {
      expect(growingLine(line(points(3), false))).toBeNull();
    });

    it('refuses a collection that is not one line', () => {
      expect(growingLine({ ...collection(2), growing: true } as MapSourceSpec)).toBeNull();
    });
  });

  describe('createSurfacePatcher', () => {
    const traces = collection(1);
    const markersSource = collection(2);

    it('sends everything on the first patch', () => {
      const p = createSurfacePatcher();

      const { patch } = p.next({ sources: { traces, markersSource }, layers: layer('#fff') });

      expect(patch?.sources).toEqual({ traces, markersSource });
    });

    it('serialises no source when only the layers changed', () => {
      const p = createSurfacePatcher();
      const layers = layer('#fff');
      p.next({ sources: { traces, markersSource }, layers });

      const selected = layer('#f00');
      const { patch, serialised } = p.next({
        sources: { traces, markersSource },
        layers: selected,
      });

      expect(patch?.sources).toBeUndefined();
      expect(patch?.layers).toBe(selected);
      // Both sources are compared by identity. Only the layer list is stringified;
      // the absent marker and image lists keep their identity too.
      expect(serialised).toBe(1);
    });

    vaultIt('serialises nothing for a fresh wrapper around the same data', () => {
      const p = createSurfacePatcher();
      const layers = layer('#fff');
      const data = (collection(3) as { data: unknown }).data;
      const wrap = (extra: object = {}) =>
        ({ kind: 'geojson', data, ...extra }) as unknown as MapSourceSpec;
      p.next({ sources: { traces: wrap() }, layers });

      const same = p.next({ sources: { traces: wrap() }, layers });

      expect(same.serialised).toBe(0);
      expect(same.patch).toBeNull();
    });

    vaultIt('still serialises a wrapper whose field or data changed', () => {
      const p = createSurfacePatcher();
      const layers = layer('#fff');
      const data = (collection(3) as { data: unknown }).data;
      const wrap = (d: unknown, extra: object = {}) =>
        ({ kind: 'geojson', data: d, ...extra }) as unknown as MapSourceSpec;
      p.next({ sources: { traces: wrap(data) }, layers });

      const metrics = p.next({ sources: { traces: wrap(data, { lineMetrics: true }) }, layers });
      expect(metrics.serialised).toBe(1);
      expect(metrics.patch?.sources).toBeDefined();

      const fresh = p.next({
        sources: { traces: wrap((collection(4) as { data: unknown }).data, { lineMetrics: true }) },
        layers,
      });
      expect(fresh.serialised).toBe(1);
      expect(fresh.patch?.sources).toBeDefined();
    });

    it('sends the images once, since the page keeps them for the patches after', () => {
      const p = createSurfacePatcher();
      const layers = layer('#fff');
      const images = [{ id: 'glyph', uri: 'data:image/png;base64,AAAA', sdf: true }];
      const first = p.next({ sources: { traces }, layers, images });
      expect(first.patch?.images).toBe(images);

      const scrub = p.next({ sources: { traces: collection(4) }, layers, images });
      expect(scrub.patch?.sources).toBeDefined();
      expect(scrub.patch?.images).toBeUndefined();

      p.forget();
      expect(p.next({ sources: { traces }, layers, images }).patch?.images).toBe(images);
    });

    it('sends nothing at all when nothing moved', () => {
      const p = createSurfacePatcher();
      const layers = layer('#fff');
      p.next({ sources: { traces }, layers });

      const { patch, serialised } = p.next({ sources: { traces }, layers });

      expect(patch).toBeNull();
      expect(serialised).toBe(0);
    });

    it('sends the whole map again after the page forgets', () => {
      const p = createSurfacePatcher();
      const layers = layer('#fff');
      p.next({ sources: { traces }, layers });

      p.forget();
      const { patch } = p.next({ sources: { traces }, layers });

      expect(patch?.sources).toEqual({ traces });
      expect(patch?.layers).toBe(layers);
    });

    it('carries a removed source as null', () => {
      const p = createSurfacePatcher();
      const layers = layer('#fff');
      p.next({ sources: { traces }, layers });

      const { patch } = p.next({ sources: {}, layers });

      expect(patch?.sources).toEqual({ traces: null });
    });

    it('holds back a rebuilt source whose data is unchanged', () => {
      const p = createSurfacePatcher();
      const layers = layer('#fff');
      p.next({ sources: { traces: collection(1) }, layers });

      const { patch } = p.next({ sources: { traces: collection(1) }, layers });

      expect(patch).toBeNull();
    });

    it('keeps interactive layers on every patch it sends', () => {
      const p = createSurfacePatcher();
      const layers = layer('#fff');
      const interactiveLayers = ['traces'];
      p.next({ sources: { traces }, layers, interactiveLayers });

      const { patch } = p.next({ sources: { traces: collection(3) }, layers, interactiveLayers });

      expect(patch?.interactiveLayers).toBe(interactiveLayers);
    });

    it('ships one fix as one point, not as the whole recording', () => {
      const p = createSurfacePatcher();
      const layers = layer('#fff');
      p.next({ sources: { route: line(points(18_000)) }, layers });

      const { patch, serialised } = p.next({ sources: { route: line(points(18_001)) }, layers });

      expect(patch?.appends).toEqual({ route: points(1, 18_000) });
      expect(patch?.sources).toBeUndefined();
      // The line is never stringified, whatever its length.
      expect(serialised).toBe(0);
    });

    it('sends a trimmed recording whole', () => {
      const p = createSurfacePatcher();
      const layers = layer('#fff');
      p.next({ sources: { route: line(points(100)) }, layers });

      const trimmed = line(points(40));
      const { patch } = p.next({ sources: { route: trimmed }, layers });

      expect(patch?.sources).toEqual({ route: trimmed });
      expect(patch?.appends).toBeUndefined();
    });

    vaultIt('says nothing when a rebuilt line holds the same points', () => {
      const p = createSurfacePatcher();
      const layers = layer('#fff');
      p.next({ sources: { route: line(points(50)) }, layers });

      const { patch } = p.next({ sources: { route: line(points(50)) }, layers });

      expect(patch).toBeNull();
    });

    it('ships only the new points of a line that grows in place', () => {
      // The live map keeps one flipped array and appends to it, so the line it
      // hands over on the next fix is the same array, longer.
      const p = createSurfacePatcher();
      const layers = layer('#fff');
      const track = points(50);
      p.next({ sources: { route: line(track) }, layers });

      track.push(...points(2, 50));
      const { patch } = p.next({ sources: { route: line(track) }, layers });

      expect(patch?.appends).toEqual({ route: points(2, 50) });
      expect(patch?.sources).toBeUndefined();

      track.push(...points(1, 52));
      const next = p.next({ sources: { route: line(track) }, layers });
      expect(next.patch?.appends).toEqual({ route: points(1, 52) });
    });

    vaultIt('sends a growing line whole again after the page forgets', () => {
      const p = createSurfacePatcher();
      const layers = layer('#fff');
      p.next({ sources: { route: line(points(50)) }, layers });

      p.forget();
      const grown = line(points(51));
      const { patch } = p.next({ sources: { route: grown }, layers });

      expect(patch?.sources).toEqual({ route: grown });
      expect(patch?.appends).toBeUndefined();
    });
  });

  describe('diffSpec', () => {
    vaultIt('serialises nothing when the list is the same object', () => {
      const layers = layer('#fff');
      const first = diffSpec(undefined, layers);

      const second = diffSpec(first.sent, layers);

      expect(second.changed).toBe(false);
      expect(second.serialised).toBe(0);
    });

    it('holds back a rebuilt list whose contents are unchanged', () => {
      const first = diffSpec(undefined, layer('#fff'));

      const second = diffSpec(first.sent, layer('#fff'));

      expect(second.changed).toBe(false);
      expect(second.serialised).toBe(1);
    });

    it('sends a list whose contents moved', () => {
      const first = diffSpec(undefined, layer('#fff'));

      const second = diffSpec(first.sent, layer('#f00'));

      expect(second.changed).toBe(true);
    });
  });

  describe('terrain in the surface patch', () => {
    const traces = collection(2);
    const tilted = { exaggeration: 1.5, pitch: 60 };

    it('ships a terrain change alone, with no source or layer in it', () => {
      const p = createSurfacePatcher();
      const layers = layer('#fff');
      p.next({ sources: { traces }, layers });

      const { patch, sourceJson } = p.next({ sources: { traces }, layers, terrain: tilted });

      expect(patch).toEqual({ terrain: tilted });
      const script = buildApplyScript(patch!, sourceJson);
      expect(script).toContain('"terrain":{"exaggeration":1.5,"pitch":60}');
      expect(script).not.toContain('"sources"');
      expect(script).not.toContain('"layers"');
    });

    it('turns terrain off as null, and absent is off', () => {
      const p = createSurfacePatcher();
      const layers = layer('#fff');
      p.next({ sources: { traces }, layers, terrain: tilted });

      const off = p.next({ sources: { traces }, layers, terrain: null });
      expect(off.patch).toEqual({ terrain: null });
      expect(buildApplyScript(off.patch!)).toContain('"terrain":null');

      p.next({ sources: { traces }, layers, terrain: tilted });
      expect(p.next({ sources: { traces }, layers }).patch).toEqual({ terrain: null });
    });

    it('sends nothing for a rebuilt terrain spec of the same values', () => {
      const p = createSurfacePatcher();
      const layers = layer('#fff');
      p.next({ sources: { traces }, layers, terrain: tilted });

      expect(p.next({ sources: { traces }, layers, terrain: { ...tilted } }).patch).toBeNull();
    });

    it('sends a new pitch or exaggeration', () => {
      const p = createSurfacePatcher();
      const layers = layer('#fff');
      p.next({ sources: { traces }, layers, terrain: tilted });

      expect(
        p.next({ sources: { traces }, layers, terrain: { ...tilted, pitch: 45 } }).patch
      ).toEqual({ terrain: { exaggeration: 1.5, pitch: 45 } });
    });

    it('sends a changed terrain field that the spec type gains later', () => {
      const p = createSurfacePatcher();
      const layers = layer('#fff');
      const withExtra = (value: number) => ({ ...tilted, extra: value }) as typeof tilted;
      p.next({ sources: { traces }, layers, terrain: withExtra(1) });

      expect(p.next({ sources: { traces }, layers, terrain: withExtra(1) }).patch).toBeNull();
      expect(p.next({ sources: { traces }, layers, terrain: withExtra(2) }).patch).not.toBeNull();
    });

    it('leaves terrain out of a first patch that has none, and sends it again after a forget', () => {
      const p = createSurfacePatcher();
      const layers = layer('#fff');
      expect(p.next({ sources: { traces }, layers }).patch).not.toHaveProperty('terrain');
      p.next({ sources: { traces }, layers, terrain: tilted });

      p.forget();

      expect(p.next({ sources: { traces }, layers, terrain: tilted }).patch?.terrain).toEqual(
        tilted
      );
    });
  });

  describe('buildApplyScript', () => {
    it('carries the appends the patcher decided on', () => {
      const script = buildApplyScript({ appends: { route: [[7.3, 46.2]] } });

      expect(script).toContain('"appends":{"route":[[7.3,46.2]]}');
    });
  });

  /** Every character JSON.stringify produces while `run` runs. */

  describe('the first send of a large source', () => {
    // A six-hour ride recorded at one point a second.
    const track = (): GeoJSON.Feature => ({
      type: 'Feature',
      properties: {},
      geometry: { type: 'LineString', coordinates: points(21_600) },
    });
    const empty: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };
    const activitySources = (routeGeoJSON: GeoJSON.Feature) =>
      buildActivitySources({
        routeGeoJSON,
        overlayGeoJSON: empty,
        consolidatedPortionsGeoJSON: empty,
        sectionMarkersGeoJSON: empty,
        highlightGeoJSON: {
          type: 'Feature',
          properties: {},
          geometry: { type: 'Point', coordinates: [0, 0] },
        },
        endpointsGeoJSON: empty,
        sectionCreationLine: empty,
        sectionCreationMarkers: empty,
        userLocationGeoJSON: empty,
      });

    it('carries the activity track in one source, which both route layers draw from', () => {
      const routeGeoJSON = track();
      const sources = activitySources(routeGeoJSON);

      const carrying = Object.keys(sources).filter((id) => {
        const spec = sources[id];
        return spec.kind === 'geojson' && spec.data === routeGeoJSON;
      });
      expect(carrying).toEqual(['route']);
      // The gradient reads line-progress, which only a lineMetrics source has.
      expect(sources.route).toMatchObject({ lineMetrics: true });

      for (const gradientActive of [false, true]) {
        const layers = buildActivityLayers({
          palette: mapPalette('light'),
          overlayHasData: false,
          gradientActive,
          gradientLineExpression: [
            'interpolate',
            ['linear'],
            ['line-progress'],
            0,
            '#000',
            1,
            '#fff',
          ],
          hasSectionOverlays: false,
          hasHighlightPoint: false,
          creationMode: false,
          hasUserLocation: false,
        });
        const routeLayers = layers.filter((l) => l.id.startsWith('route-'));
        expect(routeLayers.map((l) => l.id)).toEqual([
          'route-casing',
          'route-line',
          'route-gradient-line',
        ]);
        expect(routeLayers.every((l) => l.source === 'route')).toBe(true);
        for (const l of layers) expect(Object.keys(sources)).toContain(l.source);
      }
    });

    vaultIt('stringifies each source once between the patcher and the script', () => {
      const route = { kind: 'geojson', data: track() } as MapSourceSpec;
      const trackChars = JSON.stringify(route).length;
      const p = createSurfacePatcher();

      let script = '';
      const chars = stringifiedChars(() => {
        const { patch, sourceJson } = p.next({ sources: { route }, layers: layer('#fff') });
        script = buildApplyScript(patch!, sourceJson);
      });

      expect(chars).toBeLessThan(trackChars * 1.1);
      // The script still carries the whole source, as the page reads it.
      const applied = JSON.parse(script.slice(script.indexOf('(') + 1, script.lastIndexOf(')')));
      expect(applied.sources.route).toEqual(JSON.parse(JSON.stringify(route)));
      expect(applied.layers).toEqual(layer('#fff'));
    });

    vaultIt('stringifies a changed source once on a later send too', () => {
      const p = createSurfacePatcher();
      p.next({
        sources: { route: { kind: 'geojson', data: track() } as MapSourceSpec },
        layers: layer('#fff'),
      });

      const moved = track();
      (moved.geometry as GeoJSON.LineString).coordinates[0] = [0, 0];
      const route = { kind: 'geojson', data: moved } as MapSourceSpec;
      const trackChars = JSON.stringify(route).length;

      let script = '';
      const chars = stringifiedChars(() => {
        const { patch, sourceJson } = p.next({ sources: { route }, layers: layer('#fff') });
        script = buildApplyScript(patch!, sourceJson);
      });

      expect(chars).toBeLessThan(trackChars * 1.1);
      expect(script).toContain('"coordinates":[[0,0],');
    });

    it('builds the same script with or without the strings the patcher kept', () => {
      const p = createSurfacePatcher();
      const sources = { traces: collection(3), gone: collection(1) };
      p.next({ sources, layers: layer('#fff') });

      const { patch, sourceJson } = p.next({
        sources: { traces: collection(4) },
        layers: layer('#f00'),
        interactiveLayers: ['traces'],
      });

      expect(patch?.sources).toEqual({ traces: collection(4), gone: null });
      expect(buildApplyScript(patch!, sourceJson)).toBe(buildApplyScript(patch!));
    });
  });
});

/**
 * Scenario: a cluster expansion or a feature query is in flight when the
 * screen unmounts, the surface reclaimer releases the map, or the render
 * process crashes. The page that would answer is gone in all three.
 *
 * Expected behaviour: every waiting caller is settled with the empty answer
 * its call site named, so no closure is retained for the life of the process.
 * A page that is alive but never answers settles the same way once the
 * deadline passes.
 */

describe('createPendingRequests', () => {
  it('resolves a request when its answer arrives', async () => {
    const pending = createPendingRequests();
    const sent: string[] = [];
    const answer = pending.open<number[]>([], (id) => sent.push(id));

    expect(sent).toHaveLength(1);
    pending.settle(sent[0], [1, 2, 3]);
    await expect(answer).resolves.toEqual([1, 2, 3]);
    expect(pending.size()).toBe(0);
  });

  vaultIt('gives every request a distinct id', () => {
    const pending = createPendingRequests();
    const sent: string[] = [];
    pending.open<number[]>([], (id) => sent.push(id));
    pending.open<number[]>([], (id) => sent.push(id));

    expect(sent[0]).not.toBe(sent[1]);
    expect(pending.size()).toBe(2);
  });

  vaultIt('settles every waiting caller with its own empty answer on abandon', async () => {
    const pending = createPendingRequests();
    const ids: string[] = [];
    const features = pending.open<GeoJSON.Feature[]>([], (id) => ids.push(id));
    const zoom = pending.open<number | null>(null, (id) => ids.push(id));

    pending.abandon();

    await expect(features).resolves.toEqual([]);
    await expect(zoom).resolves.toBeNull();
    expect(pending.size()).toBe(0);
  });

  it('ignores an answer to a request that has already been settled', async () => {
    const pending = createPendingRequests();
    const ids: string[] = [];
    const answer = pending.open<number[]>([], (id) => ids.push(id));

    pending.abandon();
    pending.settle(ids[0], [9]);

    await expect(answer).resolves.toEqual([]);
  });

  vaultIt('ignores an answer to an id it never issued', () => {
    const pending = createPendingRequests();
    expect(() => pending.settle('req_never', [1])).not.toThrow();
  });

  it('settles a request opened after an abandon, not before', async () => {
    const pending = createPendingRequests();
    pending.abandon();

    const ids: string[] = [];
    const answer = pending.open<number[]>([], (id) => ids.push(id));
    expect(pending.size()).toBe(1);
    pending.settle(ids[0], [4]);
    await expect(answer).resolves.toEqual([4]);
  });

  describe('the deadline', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    vaultIt('hands a request the page never answers its empty answer', async () => {
      const pending = createPendingRequests(2000);
      const features = pending.open<number[]>([], () => {});
      const zoom = pending.open<number | null>(null, () => {});

      jest.advanceTimersByTime(1999);
      expect(pending.size()).toBe(2);
      jest.advanceTimersByTime(1);

      await expect(features).resolves.toEqual([]);
      await expect(zoom).resolves.toBeNull();
      expect(pending.size()).toBe(0);
    });

    it('ignores an answer that arrives after the deadline', async () => {
      const pending = createPendingRequests(2000);
      const ids: string[] = [];
      const answer = pending.open<number[]>([], (id) => ids.push(id));

      jest.advanceTimersByTime(2000);
      pending.settle(ids[0], [5]);

      await expect(answer).resolves.toEqual([]);
    });

    it('leaves no timer behind once the page answers or goes away', () => {
      const pending = createPendingRequests(2000);
      const ids: string[] = [];
      pending.open<number[]>([], (id) => ids.push(id));
      pending.open<number[]>([], (id) => ids.push(id));

      pending.settle(ids[0], [1]);
      pending.abandon();

      expect(jest.getTimerCount()).toBe(0);
    });

    it('starts the clock per request', async () => {
      const pending = createPendingRequests(2000);
      const first = pending.open<string>('empty', () => {});
      jest.advanceTimersByTime(1500);
      const ids: string[] = [];
      const second = pending.open<string>('empty', (id) => ids.push(id));
      jest.advanceTimersByTime(500);

      await expect(first).resolves.toBe('empty');
      expect(pending.size()).toBe(1);
      pending.settle(ids[0], 'answered');
      await expect(second).resolves.toBe('answered');
    });
  });
});

vaultDescribe('map-attribution-composition', () => {
  /**
   * Tests for computeAttribution - pure attribution-text computation.
   * Imports from `@/features/maps/components/mapStyles`, which pulls only JSON and
   * pure geometry helpers (no MapLibre). No mocking needed.
   */

  describe('computeAttribution', () => {
    it('returns the light-style attribution without 3D', () => {
      const result = computeAttribution({
        style: 'light',
        is3D: false,
        center: null,
        zoom: 0,
      });
      expect(result).toContain('OpenFreeMap');
      expect(result).not.toContain('Terrain');
    });

    it('returns the dark-style attribution without 3D', () => {
      const result = computeAttribution({
        style: 'dark',
        is3D: false,
        center: null,
        zoom: 0,
      });
      expect(result).toContain('OpenFreeMap');
      expect(result).not.toContain('Terrain');
    });

    it('appends terrain attribution when is3D is true on non-satellite style', () => {
      const result = computeAttribution({
        style: 'light',
        is3D: true,
        center: null,
        zoom: 0,
      });
      expect(result).toContain('OpenFreeMap');
      expect(result).toBe('© OpenFreeMap · © OpenMapTiles · © OpenStreetMap · Mapzen');
    });

    it('returns the fallback satellite attribution when center is null', () => {
      const result = computeAttribution({
        style: 'satellite',
        is3D: false,
        center: null,
        zoom: 0,
      });
      // When no center, MAP_ATTRIBUTIONS.satellite default is used
      expect(result).toContain('EOX');
    });

    it('returns dynamic satellite attribution when center is provided', () => {
      // Center over the ocean (no regional source) at low zoom → just EOX
      const result = computeAttribution({
        style: 'satellite',
        is3D: false,
        center: [-30, 0], // mid-atlantic
        zoom: 5,
      });
      expect(result).toContain('EOX');
    });

    it('appends terrain attribution when is3D is true on satellite with center', () => {
      const result = computeAttribution({
        style: 'satellite',
        is3D: true,
        center: [-30, 0],
        zoom: 5,
      });
      expect(result).toBe('Sentinel-2 cloudless by EOX · Mapzen');
    });

    it('names each source across the Geneva border in 3D by its short credit', () => {
      // The west edge draws IGN France, the north-east swisstopo, and the
      // south-east corner over the Aosta valley falls onto the global base.
      const genevaBorder: LngLatBounds = { sw: [5.6, 45.6], ne: [7.6, 46.5] };
      const result = computeAttribution({
        style: 'satellite',
        is3D: true,
        center: [6.6, 46.05],
        zoom: 11,
        bounds: genevaBorder,
      });
      expect(result).toBe('© swisstopo · © IGN · Sentinel-2 cloudless by EOX · Mapzen');
    });

    it('includes regional source attribution when center is in a supported region', () => {
      // Center over Switzerland at zoom that unlocks swisstopo (≥8 per REGIONS)
      const result = computeAttribution({
        style: 'satellite',
        is3D: false,
        center: [8.5, 46.8], // Zurich area
        zoom: 14,
      });
      // Switzerland attribution from swisstopo source
      expect(result.toLowerCase()).toMatch(/swisstopo|swiss/);
    });
  });
});
