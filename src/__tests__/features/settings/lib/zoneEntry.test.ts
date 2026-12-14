import { formatZoneEdges, readZoneEntry, zoneTableCells } from '@/features/settings/lib/zoneEntry';

describe('readZoneEntry', () => {
  it('leaves a list unchanged when it matches the stored edges without the open-top sentinel', () => {
    expect(readZoneEntry('55, 75, 90, 105, 120, 150', [55, 75, 90, 105, 120, 150, 999])).toEqual({
      kind: 'unchanged',
    });
  });

  it('leaves an empty field unchanged when the athlete has set no edges', () => {
    expect(readZoneEntry('', null)).toEqual({ kind: 'unchanged' });
    expect(readZoneEntry('   ', null)).toEqual({ kind: 'unchanged' });
  });

  it('clears the athlete edges when the field is emptied', () => {
    expect(readZoneEntry('', [1, 2])).toEqual({ kind: 'clear' });
  });

  it('sets a new ascending list, split on commas, semicolons and spaces', () => {
    expect(readZoneEntry('120; 140 160,180', null)).toEqual({
      kind: 'set',
      upper: [120, 140, 160, 180],
    });
  });

  it('sets a list that differs from the stored edges', () => {
    expect(readZoneEntry('60, 80', [55, 75])).toEqual({ kind: 'set', upper: [60, 80] });
  });

  it('refuses a list the engine would refuse', () => {
    expect(readZoneEntry('1,2,3,4,5,6,7,8,9,10,11', null)).toEqual({ kind: 'invalid' });
    expect(readZoneEntry('90, 75', null)).toEqual({ kind: 'invalid' });
    expect(readZoneEntry('90, 90', null)).toEqual({ kind: 'invalid' });
    expect(readZoneEntry('0, 10', null)).toEqual({ kind: 'invalid' });
    expect(readZoneEntry('abc', null)).toEqual({ kind: 'invalid' });
  });

  it('accepts exactly ten edges', () => {
    expect(readZoneEntry('1,2,3,4,5,6,7,8,9,10', null)).toEqual({
      kind: 'set',
      upper: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
    });
  });
});

describe('formatZoneEdges', () => {
  it('drops the open-top sentinel', () => {
    expect(formatZoneEdges([55, 75, 999])).toBe('55, 75');
  });
});

/**
 * Scenario: the athlete's zone edges are drawn as a row of zones beneath each
 * zone field.
 *
 * Expected behaviour: each upper edge is one zone's top, numbered from one, and
 * the edge at the open-top sentinel is the open top zone with no number.
 */
vaultDescribe('zoneTableCells', () => {
  it('draws one zone per upper edge, each with its top', () => {
    expect(zoneTableCells([142, 155, 168, 180])).toEqual([
      { zone: 1, top: 142 },
      { zone: 2, top: 155 },
      { zone: 3, top: 168 },
      { zone: 4, top: 180 },
    ]);
  });

  it('marks the open top zone where the list ends in the sentinel', () => {
    expect(zoneTableCells([55, 75, 90, 105, 120, 150, 999])).toEqual([
      { zone: 1, top: 55 },
      { zone: 2, top: 75 },
      { zone: 3, top: 90 },
      { zone: 4, top: 105 },
      { zone: 5, top: 120 },
      { zone: 6, top: 150 },
      { zone: 7, top: null },
    ]);
  });

  it('keeps a pace list in the percent of threshold pace its field is entered in', () => {
    expect(zoneTableCells([78, 89, 104, 999])).toEqual([
      { zone: 1, top: 78 },
      { zone: 2, top: 89 },
      { zone: 3, top: 104 },
      { zone: 4, top: null },
    ]);
  });

  it('draws no zones for an empty list', () => {
    expect(zoneTableCells([])).toEqual([]);
  });
});
