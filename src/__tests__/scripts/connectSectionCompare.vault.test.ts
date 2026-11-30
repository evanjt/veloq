/**
 * Scenario: two to four sections are chosen in the sections table to compare side by side.
 *
 * Expected behaviour: the address names the kind and the ids and caps at four; the figures mark
 * the best of each row only where two sections have a value; every section's chart is drawn on
 * one shared range so heights mean the same across tiles.
 */

import {
  MAX_SECTIONS,
  sectionCompareHref,
  readSectionIds,
  sectionFigureRows,
  sectionChartPaths,
  type SectionFacts,
} from '../../../web/connect/sectionCompare';

const facts = (id: string, over: Partial<SectionFacts> = {}): SectionFacts => ({
  id,
  name: id,
  distance: 1000,
  visits: 4,
  bestForward: 100,
  bestReverse: null,
  recordDate: 1_700_000_000,
  ...over,
});

describe('address', () => {
  it('names the kind and the ids, and offers nothing below two', () => {
    expect(sectionCompareHref(['a', 'b'])).toBe('#/compare?kind=sections&ids=a,b');
    expect(sectionCompareHref(['a'])).toBeNull();
  });
  it('keeps at most four', () => {
    expect(readSectionIds('a,b,c,d,e')).toEqual(['a', 'b', 'c', 'd']);
    expect(MAX_SECTIONS).toBe(4);
    expect(sectionCompareHref(['a', 'b', 'c', 'd', 'e'])).toBe(
      '#/compare?kind=sections&ids=a,b,c,d'
    );
  });
});

describe('sectionFigureRows', () => {
  it('marks the fewest seconds and the most visits, ties included', () => {
    const rows = sectionFigureRows([
      facts('a', { bestForward: 90, visits: 3 }),
      facts('b', { bestForward: 80, visits: 3 }),
    ]);
    const forward = rows.find((row) => row.key === 'bestForward');
    expect(forward?.cells.map((cell) => cell.best)).toEqual([false, true]);
    const visits = rows.find((row) => row.key === 'visits');
    expect(visits?.cells.map((cell) => cell.best)).toEqual([true, true]);
  });
  it('marks nothing where only one section has a value, and drops an empty row', () => {
    const rows = sectionFigureRows([facts('a'), facts('b', { bestForward: null })]);
    const forward = rows.find((row) => row.key === 'bestForward');
    expect(forward?.cells.map((cell) => cell.best)).toEqual([false, false]);
    expect(rows.some((row) => row.key === 'bestReverse')).toBe(false);
  });
  it('does not mark a distance as best', () => {
    const rows = sectionFigureRows([facts('a', { distance: 900 }), facts('b')]);
    expect(rows.find((row) => row.key === 'distance')?.cells.some((cell) => cell.best)).toBe(false);
  });
});

describe('sectionChartPaths', () => {
  it('draws every section against one range, so the same speed sits at the same height', () => {
    const answer = sectionChartPaths(
      [
        {
          id: 'a',
          points: [
            { date: 0, speed: 2 },
            { date: 10, speed: 4 },
          ],
        },
        {
          id: 'b',
          points: [
            { date: 0, speed: 4 },
            { date: 10, speed: 8 },
          ],
        },
      ],
      100,
      50
    );
    expect(answer.range).toEqual({ low: 2, high: 8 });
    expect(answer.paths.find((path) => path.id === 'a')?.d).toBe('M0.0 50.0L100.0 33.3');
    expect(answer.paths.find((path) => path.id === 'b')?.d).toBe('M0.0 33.3L100.0 0.0');
  });
  it('draws nothing for a section without points and has no range when none has', () => {
    const answer = sectionChartPaths([{ id: 'a', points: [] }], 100, 50);
    expect(answer.range).toBeNull();
    expect(answer.paths).toEqual([]);
  });
});
