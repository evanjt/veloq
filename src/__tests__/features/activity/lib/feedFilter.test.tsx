import {
  feedFilterBoundsQuery,
  feedFilterChips,
  clampNumericRange,
  feedFilterEngineQuery,
  importRunFromParam,
  isFeedFiltered,
  isFeedSearch,
  numericRangeFor,
  toggleFeedLabel,
  type FeedFilter,
} from '@/features/activity/lib/feedFilter';
import { FfiFeedFigure } from 'veloqrs';

const NONE: FeedFilter = {
  searchText: '',
  groups: new Set(),
  range: null,
  distance: null,
  duration: null,
  climb: null,
  climbPerKm: null,
  labels: new Set(),
  importRun: null,
};

const FORMAT = {
  date: (range: { oldest: string; newest: string }) => `${range.oldest}..${range.newest}`,
  distance: (range: { low: number; high: number }) => `${range.low}-${range.high} m`,
  duration: (range: { low: number; high: number }) => `${range.low}-${range.high} s`,
  climb: (range: { low: number; high: number }) => `${range.low}-${range.high} climb`,
  climbPerKm: (range: { low: number; high: number }) => `${range.low}-${range.high} per km`,
  sport: (group: string) => group,
  importRun: () => 'imported',
};

describe('feedFilter', () => {
  /**
   * Scenario: the feed's filters are additive, and a distance or a duration range
   * narrows the feed as a sport chip or a date range does.
   *
   * Expected behaviour: a distance range alone makes the feed a search read, a
   * duration range alone makes it filtered, and the chip row names each filter set
   * in its fixed order and drops each one cleared.
   */

  describe('isFeedSearch and isFeedFiltered', () => {
    it('reads nothing as unfiltered', () => {
      expect(isFeedSearch(NONE)).toBe(false);
      expect(isFeedFiltered(NONE)).toBe(false);
    });

    it('lists the feed through the search read for a distance range alone', () => {
      const filter = { ...NONE, distance: { low: 20_000, high: 60_000 } };
      expect(isFeedSearch(filter)).toBe(true);
      expect(isFeedFiltered(filter)).toBe(true);
    });

    it('lists the feed through the search read for a duration range alone', () => {
      const filter = { ...NONE, duration: { low: 3_600, high: 10_800 } };
      expect(isFeedSearch(filter)).toBe(true);
      expect(isFeedFiltered(filter)).toBe(true);
    });

    it('keeps a date range on its own windowed read', () => {
      const filter = { ...NONE, range: { oldest: '2026-03-12', newest: '2026-06-04' } };
      expect(isFeedSearch(filter)).toBe(false);
      expect(isFeedFiltered(filter)).toBe(true);
    });

    it('lists the feed through the search read for a chosen label alone', () => {
      const filter = { ...NONE, labels: new Set(['gravel']) };
      expect(isFeedSearch(filter)).toBe(true);
      expect(isFeedFiltered(filter)).toBe(true);
    });

    it('treats a blank name as no name', () => {
      expect(isFeedFiltered({ ...NONE, searchText: '   ' })).toBe(false);
    });
  });

  describe('feedFilterChips', () => {
    const all: FeedFilter = {
      searchText: ' Hill ',
      groups: new Set(['Run', 'Ride'] as const),
      range: { oldest: '2026-03-12', newest: '2026-06-04' },
      distance: { low: 20_000, high: 60_000 },
      duration: { low: 3_600, high: 10_800 },
      climb: null,
      climbPerKm: null,
      labels: new Set(['gravel']),
      importRun: null,
    };

    it('lists date, distance, duration, sport and name in the row order', () => {
      expect(feedFilterChips(all, FORMAT)).toEqual([
        { kind: 'date', label: '2026-03-12..2026-06-04' },
        { kind: 'distance', label: '20000-60000 m' },
        { kind: 'duration', label: '3600-10800 s' },
        { kind: 'sport', label: 'Ride', group: 'Ride' },
        { kind: 'sport', label: 'Run', group: 'Run' },
        { kind: 'label', label: 'gravel', value: 'gravel' },
        { kind: 'name', label: 'Hill' },
      ]);
    });

    it('lists the import run first, and clearing it leaves every other chip', () => {
      const withRun = feedFilterChips({ ...all, importRun: 7 }, FORMAT);
      expect(withRun[0]).toEqual({ kind: 'import', label: 'imported' });
      expect(withRun.slice(1)).toEqual(feedFilterChips(all, FORMAT));
      expect(feedFilterChips({ ...all, importRun: null }, FORMAT)).toEqual(
        feedFilterChips(all, FORMAT)
      );
      expect(feedFilterChips({ ...all, importRun: 7 }, FORMAT).map((c) => c.kind)).toContain(
        'import'
      );
    });

    it('drops each chip once its filter is cleared', () => {
      expect(feedFilterChips({ ...all, range: null }, FORMAT).map((c) => c.kind)).toEqual([
        'distance',
        'duration',
        'sport',
        'sport',
        'label',
        'name',
      ]);
      expect(feedFilterChips({ ...all, distance: null }, FORMAT).map((c) => c.kind)).not.toContain(
        'distance'
      );
      expect(feedFilterChips({ ...all, duration: null }, FORMAT).map((c) => c.kind)).not.toContain(
        'duration'
      );
      expect(
        feedFilterChips({ ...all, groups: new Set() }, FORMAT).map((c) => c.kind)
      ).not.toContain('sport');
      expect(
        feedFilterChips({ ...all, searchText: '  ' }, FORMAT).map((c) => c.kind)
      ).not.toContain('name');
      expect(feedFilterChips(NONE, FORMAT)).toEqual([]);
    });
  });

  describe('engine filter record', () => {
    it('builds the engine filter record holding the chosen label', () => {
      expect(feedFilterEngineQuery({ ...NONE, labels: new Set(['gravel']) })).toEqual({
        filters: { labels: ['gravel'] },
      });
    });

    it('sends no filter record when no label or import run is chosen', () => {
      expect(feedFilterEngineQuery(NONE)).toEqual({});
    });

    it('sends the import run it is narrowed to, alone or beside the labels', () => {
      expect(feedFilterEngineQuery({ ...NONE, importRun: 7 })).toEqual({
        filters: { importRun: 7 },
      });
      expect(feedFilterEngineQuery({ ...NONE, labels: new Set(['gravel']), importRun: 7 })).toEqual(
        {
          filters: { labels: ['gravel'], importRun: 7 },
        }
      );
    });

    it('sends each climb range as a figure bound, and both together', () => {
      const climb = { low: 200, high: 800 };
      const climbPerKm = { low: 12, high: 30 };
      expect(feedFilterEngineQuery({ ...NONE, climb })).toEqual({
        filters: { figures: [{ figure: FfiFeedFigure.Climb, min: 200, max: 800 }] },
      });
      expect(feedFilterEngineQuery({ ...NONE, climbPerKm })).toEqual({
        filters: { figures: [{ figure: FfiFeedFigure.ClimbPerKm, min: 12, max: 30 }] },
      });
      expect(
        feedFilterEngineQuery({ ...NONE, climb, climbPerKm, labels: new Set(['gravel']) })
      ).toEqual({
        filters: {
          labels: ['gravel'],
          figures: [
            { figure: FfiFeedFigure.Climb, min: 200, max: 800 },
            { figure: FfiFeedFigure.ClimbPerKm, min: 12, max: 30 },
          ],
        },
      });
    });

    it('lists the feed through the search read for either climb range alone', () => {
      expect(isFeedSearch({ ...NONE, climb: { low: 200, high: 800 } })).toBe(true);
      expect(isFeedFiltered({ ...NONE, climbPerKm: { low: 12, high: 30 } })).toBe(true);
    });

    it('clears a chosen label by toggling its chip, leaving no search', () => {
      const chosen = toggleFeedLabel(new Set(), 'gravel');
      expect([...chosen]).toEqual(['gravel']);
      const cleared = toggleFeedLabel(chosen, 'gravel');
      expect(cleared.size).toBe(0);
      expect(isFeedSearch({ ...NONE, labels: cleared })).toBe(false);
    });
  });

  describe('import run', () => {
    it('is a feed search on its own, so the feed reads the engine over the whole library', () => {
      const filter = { ...NONE, importRun: 7 };
      expect(isFeedSearch(filter)).toBe(true);
      expect(isFeedFiltered(filter)).toBe(true);
    });

    it('reads its run id from the route parameter, and nothing that is not a run id', () => {
      expect(importRunFromParam('7')).toBe(7);
      expect(importRunFromParam('42')).toBe(42);
      for (const value of [undefined, '', '0', '-3', '1.5', 'seven']) {
        expect(importRunFromParam(value)).toBeNull();
      }
    });
  });

  describe('numericRangeFor', () => {
    const bounds = { min: 1_000, max: 100_000 };

    it('is no filter while both handles rest on the library span', () => {
      expect(numericRangeFor(1_000, 100_000, bounds)).toBeNull();
    });

    it('is a filter once either handle leaves its end', () => {
      expect(numericRangeFor(5_000, 100_000, bounds)).toEqual({ low: 5_000, high: 100_000 });
      expect(numericRangeFor(1_000, 80_000, bounds)).toEqual({ low: 1_000, high: 80_000 });
    });
  });

  describe('clampNumericRange', () => {
    it('pulls a range set over the whole library into the narrower bounds of a chosen sport', () => {
      const range = { low: 0, high: 100_000 };
      expect(clampNumericRange(range, { min: 0, max: 21_000 })).toEqual({ low: 0, high: 21_000 });
      expect(clampNumericRange({ low: 2_000, high: 150_000 }, { min: 5_000, max: 21_000 })).toEqual(
        { low: 5_000, high: 21_000 }
      );
    });

    it('keeps the same range when it already fits, and when there are no bounds to fit', () => {
      const range = { low: 6_000, high: 10_000 };
      expect(clampNumericRange(range, { min: 5_000, max: 21_000 })).toBe(range);
      expect(clampNumericRange(range, null)).toBe(range);
      expect(clampNumericRange(null, { min: 0, max: 1 })).toBeNull();
    });

    it('drops a range that lies wholly outside the bounds', () => {
      expect(clampNumericRange({ low: 50_000, high: 90_000 }, { min: 0, max: 21_000 })).toBeNull();
    });
  });

  describe('feedFilterBoundsQuery', () => {
    it('passes no bound for no range', () => {
      expect(feedFilterBoundsQuery(NONE)).toEqual({});
    });

    it('maps distance to metres and duration to moving seconds', () => {
      expect(
        feedFilterBoundsQuery({
          ...NONE,
          distance: { low: 20_000, high: 60_000 },
          duration: { low: 3_600, high: 10_800 },
        })
      ).toEqual({
        minDistance: 20_000,
        maxDistance: 60_000,
        minMovingTime: 3_600,
        maxMovingTime: 10_800,
      });
    });
  });
});
