import { zoneTableCells } from '@/features/settings/lib/zoneEntry';

/**
 * Scenario: the athlete's zone edges are drawn as a row of zones beneath each
 * zone field.
 *
 * Expected behaviour: each upper edge is one zone's top, numbered from one, and
 * the edge at the open-top sentinel is the open top zone with no number.
 */
describe('zoneTableCells', () => {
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
