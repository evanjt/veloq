/**
 * Scenario: the detection lab's map draws an area's live sections, then a preview over them, and
 * for a grouping setting the routes of the chosen area.
 *
 * Expected behaviour: before a run the live sections are the only lines; after it, the sections
 * the engine marks gone are drawn apart from the ones it proposes, the live catalogue turns to the
 * dashed baseline, and a lit section is drawn on its own over the rest. The grouping map draws only
 * the routes it is given and paints merging ones apart.
 */

import { groupingLabSpec, routesBox, sectionsLabSpec } from '../../../web/connect/map/labLayers';

const section = (id: string, status: string) => ({
  id,
  liveId: null,
  status,
  name: null,
  packedLine: [2, 0, 4_620_000, 735_000, 100, 100],
  visits: 3,
  distanceM: 900,
  elevationGainM: null,
  avgGradePercent: null,
  pinned: false,
});

const ids = (data: unknown) =>
  (data as { features: { id: string }[] }).features.map((feature) => feature.id);

/** The data a GeoJSON source of the spec holds. */
const dataOf = (spec: ReturnType<typeof sectionsLabSpec>, name: string) => {
  const source = spec.sources[name];
  return source?.kind === 'geojson' ? source.data : null;
};

const PAYLOAD = {
  pool: { activities: 4, empty: 0, unreadable: 0 },
  elapsedMs: 100,
  config: {
    proximityThreshold: 150,
    minSectionLength: 200,
    maxSectionLength: 5_000,
    minActivities: 2,
    divergenceThreshold: 0.3,
  },
  counts: { current: 2, proposed: 2, unchanged: 1, changed: 0, new: 1, gone: 1 },
  sections: [section('kept', 'unchanged'), section('fresh', 'new'), section('retired', 'gone')],
};

describe('the detection lab map', () => {
  it('draws only the live catalogue before a run, in the section colours', () => {
    const spec = sectionsLabSpec('light', {
      current: [section('kept', 'unchanged'), section('retired', 'unchanged')],
      preview: null,
      lit: null,
    });
    expect(ids(dataOf(spec, 'lab-current'))).toEqual(['kept', 'retired']);
    expect(ids(dataOf(spec, 'lab-proposed'))).toEqual([]);
    const line = spec.layers.find((layer) => layer.id === 'lab-current-line');
    expect(line?.paint?.['line-dasharray']).toBeUndefined();
  });

  it('draws the proposal over the dashed catalogue, the gone sections apart, and the lit one alone', () => {
    const spec = sectionsLabSpec('dark', {
      current: [section('kept', 'unchanged'), section('retired', 'unchanged')],
      preview: PAYLOAD,
      lit: 'fresh',
    });
    expect(ids(dataOf(spec, 'lab-proposed'))).toEqual(['kept', 'fresh']);
    expect(ids(dataOf(spec, 'lab-gone'))).toEqual(['retired']);
    expect(ids(dataOf(spec, 'lab-lit'))).toEqual(['fresh']);
    const line = spec.layers.find((layer) => layer.id === 'lab-current-line');
    expect(line?.paint?.['line-dasharray']).toEqual([2, 2]);
  });

  it('draws only the routes of the area and frames their bounds', () => {
    const spec = groupingLabSpec('light', {
      shown: ['r1', 'r2'],
      merging: ['r2'],
      dropped: [],
      lit: null,
    });
    expect(spec.layers[0]?.filter).toEqual(['in', ['get', 'id'], ['literal', ['r1', 'r2']]]);
    expect(JSON.stringify(spec.layers[0]?.paint?.['line-color'])).toContain('"r2"');
    const routes = [
      { groupId: 'r1', bounds: { minLat: 46, maxLat: 46.1, minLng: 7, maxLng: 7.2 } },
      { groupId: 'r2', bounds: { minLat: 45.9, maxLat: 46.05, minLng: 7.1, maxLng: 7.3 } },
      { groupId: 'far', bounds: { minLat: 10, maxLat: 11, minLng: 10, maxLng: 11 } },
    ];
    expect(routesBox(routes, new Set(['r1', 'r2']))).toEqual([7, 45.9, 7.3, 46.1]);
    expect(routesBox(routes, new Set())).toBeNull();
  });
});
