import { mapTapTarget } from '@/features/maps/lib/mapTapTarget';

const hit = (layerId: string, properties: Record<string, unknown>) => ({
  layerId,
  id: null,
  properties,
  geometry: null,
});

describe('mapTapTarget', () => {
  it('maps a section marker to its section', () => {
    expect(mapTapTarget([hit('section-marker-circle', { sectionId: 's1', label: '2' })])).toEqual({
      kind: 'section',
      id: 's1',
    });
  });

  it('maps a record marker to its section', () => {
    expect(mapTapTarget([hit('section-marker-pr-icon', { sectionId: 's9', isPR: true })])).toEqual({
      kind: 'section',
      id: 's9',
    });
  });

  it('maps a section line to its section', () => {
    expect(mapTapTarget([hit('portion-line', { id: 's2', type: 'portion' })])).toEqual({
      kind: 'section',
      id: 's2',
    });
  });

  it('maps the route overlay to its route', () => {
    expect(mapTapTarget([hit('overlay-line', { routeId: 'r7' })])).toEqual({
      kind: 'route',
      id: 'r7',
    });
  });

  it('prefers a marker over a line under the same finger', () => {
    expect(
      mapTapTarget([
        hit('portion-line', { id: 'line' }),
        hit('section-marker-circle', { sectionId: 'marker' }),
      ])
    ).toEqual({ kind: 'section', id: 'marker' });
  });

  vaultIt('returns null for an empty hit and for a feature with no id', () => {
    expect(mapTapTarget([])).toBeNull();
    expect(mapTapTarget([hit('overlay-line', {})])).toBeNull();
    expect(mapTapTarget([hit('portion-line', { id: 5 })])).toBeNull();
  });
});
