/**
 * Scenario: the map page paints its markers by sport or by age, dims every mark but the lit one
 * while a row or a line is under the pointer, and draws the focused activity's track from a
 * source that stays mounted when nothing is focused.
 *
 * Expected behaviour: a start point carries its sport's colour and its age; hovering turns the
 * unlit marks and lines faint and leaves the lit one at full strength; the track source is always
 * in the spec, empty with no focus and the activity's own address with one.
 */

import { mapSpec, sportColour, startPoints, TRACKS_CAP } from '../../../web/connect/map/MapScreen';

const METHODS = ['heatmap.tile', 'geo.sections', 'geo.routeLines', 'geo.track', 'geo.tracks'];
const input = { methods: METHODS, layers: ['starts'] as const, heatmapVersion: 0 };
const base = { ...input, routesVersion: 1, sectionsVersion: 1, starts: { features: [] } };

const layer = (spec: ReturnType<typeof mapSpec>, id: string) =>
  spec.layers.find((each) => each.id === id);

const activity = (id: string, sportType: string, date: number) =>
  ({
    activityId: id,
    sportType,
    isVirtual: false,
    bounds: { minLat: 0, maxLat: 1, minLng: 0, maxLng: 1 },
    startLat: 0.5,
    startLng: 0.5,
    date,
    name: id,
    distance: 1000,
    duration: 60,
  }) as Parameters<typeof startPoints>[0][number];

describe('the start points', () => {
  const NOW = 1_800_000_000;
  const YEAR = 365 * 86_400;

  it('carry the sport colour of their family and an age from now to a year back', () => {
    const points = startPoints(
      [activity('ride', 'Ride', NOW), activity('run', 'Run', NOW - YEAR / 2)],
      'light',
      NOW
    );
    const [ride, run] = points.features;
    expect(ride?.properties).toMatchObject({
      id: 'ride',
      colour: sportColour('Ride', 'light'),
      age: 0,
    });
    expect(run?.properties.age).toBeCloseTo(0.5);
    expect(sportColour('Ride', 'light')).not.toBe(sportColour('Run', 'light'));
  });

  vaultIt('leave out an activity that has no start', () => {
    const bare = { ...activity('x', 'Ride', NOW), startLat: null, startLng: null };
    expect(startPoints([bare], 'dark', NOW).features).toEqual([]);
  });

  vaultIt('take another colour on the dark base', () => {
    expect(sportColour('Run', 'dark')).not.toBe(sportColour('Run', 'light'));
  });
});

describe('the spec while a mark is under the pointer', () => {
  const opacity = (dim: boolean) =>
    layer(mapSpec('light', { ...base, dim }), 'starts')?.paint?.['circle-opacity'] as unknown[];

  vaultIt('draws the unlit marks faint and the lit one at full strength', () => {
    expect(opacity(true)?.slice(-2)).toEqual([1, 0.25]);
  });

  vaultIt('draws every mark at full strength with nothing under the pointer', () => {
    expect(opacity(false)?.slice(-2)).toEqual([1, 1]);
    const routes = layer(mapSpec('light', { ...base, dim: true }), 'routes')?.paint?.[
      'line-opacity'
    ] as unknown[];
    expect(routes.slice(-2)).toEqual([1, 0.25]);
  });
});

describe('the colouring', () => {
  const colour = (colouring: 'sport' | 'recency') =>
    layer(mapSpec('light', { ...base, colouring }), 'starts')?.paint?.['circle-color'];

  it('reads the sport colour from the point, or interpolates its age', () => {
    expect(colour('sport')).toEqual(['get', 'colour']);
    expect((colour('recency') as unknown[])[0]).toBe('interpolate');
  });
});

describe('the focused track', () => {
  vaultIt('is mounted empty with no focus, so the source is never taken down', () => {
    const spec = mapSpec('light', { ...base, track: null });
    expect(spec.sources.track).toMatchObject({
      kind: 'geojson',
      data: { type: 'FeatureCollection', features: [] },
    });
    expect(layer(spec, 'track')).toBeDefined();
  });

  it('reads the activity own line once one is focused, and escapes its id', () => {
    const spec = mapSpec('light', { ...base, track: 'a/1' });
    expect(spec.sources.track).toMatchObject({ data: 'veloq://geo/track/a%2F1' });
  });

  vaultIt('is absent when the phone lists no track read', () => {
    const spec = mapSpec('light', { ...base, methods: ['heatmap.tile'], track: 'a1' });
    expect(spec.sources.track).toBeUndefined();
  });
});

describe('the tracks layer', () => {
  const ask = {
    startDate: 100,
    endDate: 200,
    sportTypes: ['Run'],
    distanceBand: 'all',
    isMetric: true,
    nameNeedle: '',
  };
  const tracks = (count: number) => ({ ask, stamp: 7, count });
  const source = (spec: ReturnType<typeof mapSpec>) =>
    spec.sources.tracks as { kind: string; data: unknown };
  const key = (data: unknown) => {
    const found = /^veloq:\/\/geo\/tracks\/([^?]*)\?v=(.*)$/.exec(String(data));
    return { ask: JSON.parse(decodeURIComponent(found?.[1] ?? 'null')), stamp: found?.[2] };
  };

  it('reads the filtered lines at the ask and the stamp while the layer is on and under the cap', () => {
    const spec = mapSpec('light', { ...base, layers: ['tracks'], tracks: tracks(TRACKS_CAP) });
    expect(key(source(spec).data)).toEqual({
      ask: { ...ask, limit: TRACKS_CAP },
      stamp: '7',
    });
    expect(layer(spec, 'tracks')?.visible).toBe(true);
    expect(spec.interactiveLayers).toContain('tracks');
  });

  vaultIt('holds the empty collection over the cap and keeps the layer mounted', () => {
    const spec = mapSpec('light', { ...base, layers: ['tracks'], tracks: tracks(TRACKS_CAP + 1) });
    expect(source(spec).data).toEqual({ type: 'FeatureCollection', features: [] });
    expect(layer(spec, 'tracks')).toBeDefined();
  });

  vaultIt('keeps the source mounted and the layer hidden while off, and asks for nothing', () => {
    const spec = mapSpec('light', { ...base, layers: ['starts'], tracks: tracks(10) });
    expect(source(spec).data).toEqual({ type: 'FeatureCollection', features: [] });
    expect(layer(spec, 'tracks')?.visible).toBe(false);
  });

  vaultIt('is drawn under routes and sections and above the heatmap', () => {
    const ids = mapSpec('light', { ...base, layers: ['tracks'], tracks: tracks(1) }).layers.map(
      (each) => each.id
    );
    expect(ids.indexOf('tracks')).toBeGreaterThan(ids.indexOf('heatmap'));
    expect(ids.indexOf('tracks')).toBeLessThan(ids.indexOf('sections'));
    expect(ids.indexOf('tracks')).toBeLessThan(ids.indexOf('routes'));
  });

  vaultIt('is absent from a phone that does not offer geo.tracks', () => {
    const spec = mapSpec('light', {
      ...base,
      methods: METHODS.filter((m) => m !== 'geo.tracks'),
      layers: ['tracks'],
      tracks: tracks(1),
    });
    expect(spec.sources.tracks).toBeUndefined();
  });
  it('mounts one full track per listed activity and hides the coarse layer while they show', () => {
    const spec = mapSpec('light', {
      ...base,
      layers: ['tracks'],
      tracks: tracks(2),
      fullTracks: ['b', 'a'],
    });
    expect(spec.sources['tracks-full-b']).toEqual({
      kind: 'geojson',
      data: 'veloq://geo/track/b',
    });
    expect(spec.sources['tracks-full-a']).toMatchObject({ data: 'veloq://geo/track/a' });
    const full = layer(spec, 'tracks-full-b') as {
      paint: Record<string, unknown>;
      visible: boolean;
    };
    const coarse = layer(spec, 'tracks') as { paint: Record<string, unknown> };
    expect(full.visible).toBe(true);
    expect(full.paint['line-color']).toEqual(coarse.paint['line-color']);
    expect(full.paint['line-width']).toEqual(coarse.paint['line-width']);
    expect(layer(spec, 'tracks')?.visible).toBe(false);
  });

  vaultIt('shows the coarse layer again with no full tracks listed', () => {
    const spec = mapSpec('light', {
      ...base,
      layers: ['tracks'],
      tracks: tracks(2),
      fullTracks: [],
    });
    expect(layer(spec, 'tracks')?.visible).toBe(true);
    expect(Object.keys(spec.sources).filter((id) => id.startsWith('tracks-full'))).toEqual([]);
  });

  vaultIt('draws no full track while the layer is off or the phone lacks geo.track', () => {
    const off = mapSpec('light', {
      ...base,
      layers: ['starts'],
      tracks: tracks(2),
      fullTracks: ['a'],
    });
    expect(off.sources['tracks-full-a']).toBeUndefined();
    const without = mapSpec('light', {
      ...base,
      methods: METHODS.filter((m) => m !== 'geo.track'),
      layers: ['tracks'],
      tracks: tracks(2),
      fullTracks: ['a'],
    });
    expect(without.sources['tracks-full-a']).toBeUndefined();
    expect(layer(without, 'tracks')?.visible).toBe(true);
  });
});
