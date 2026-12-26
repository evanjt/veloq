import {
  FITNESS_CHART_PLACEMENT,
  fitnessEntryFromParams,
  fitnessPlaceOf,
  fitnessTarget,
  rangeCovering,
} from '@/shared/app/fitnessEntry';
import { datedSeries } from '@/__tests__/__shared__/datedSeries';
import { hrvCards } from '@/__tests__/__shared__/hrvCandidate';
import { periodComparisonCards } from '@/__tests__/__shared__/periodComparisonCandidate';
import { fitnessMilestoneCards } from '@/__tests__/__shared__/fitnessMilestoneCandidate';

const t = ((key: string) => key) as unknown as Parameters<typeof periodComparisonCards>[7];

const week = { count: 5, totalDuration: 18_000, totalDistance: 150_000, totalTss: 400 };

const quietWeek = { count: 3, totalDuration: 9_000, totalDistance: 70_000, totalTss: 180 };

function entryOf(target: string | undefined) {
  const [path, query = ''] = (target ?? '').split('?');
  return {
    path,
    ...fitnessEntryFromParams(Object.fromEntries(new URLSearchParams(query))),
  };
}

describe('fitnessEntry', () => {
  /**
   * Scenario: an HRV or fitness-milestone card links to `/fitness`, and the tab
   * read no route params at all, so it opened on its default six-month range with
   * no day selected whatever window the card had summarised.
   *
   * Expected behaviour: the link carries the range and the day, the screen reads
   * them, and anything unparseable leaves the screen on its own defaults.
   */

  describe('fitnessEntryFromParams', () => {
    it('takes a range and a day from the params', () => {
      expect(fitnessEntryFromParams({ range: '1m', date: '2026-09-14' })).toEqual({
        range: '1m',
        date: '2026-09-14',
        chart: null,
        place: null,
      });
    });

    it('keeps the screen defaults when nothing is asked for', () => {
      expect(fitnessEntryFromParams({})).toEqual({
        range: null,
        date: null,
        chart: null,
        place: null,
      });
    });

    it('drops a range that is not one of the periods', () => {
      expect(fitnessEntryFromParams({ range: '2w' }).range).toBeNull();
      expect(fitnessEntryFromParams({ range: 'all' }).range).toBeNull();
    });

    it('drops a date that is not a real day', () => {
      for (const date of ['2026-13-01', '2026-02-30', '14/09/2026', '2026-9-4', '']) {
        expect(fitnessEntryFromParams({ date }).date).toBeNull();
      }
    });

    it('takes a place from the tab param', () => {
      expect(fitnessEntryFromParams({ tab: 'calendar' }).place).toBe('calendar');
      expect(fitnessEntryFromParams({ tab: ['trends', 'calendar'] }).place).toBe('trends');
    });

    it('drops a tab that is not one of the places', () => {
      expect(fitnessEntryFromParams({ tab: 'nowhere' }).place).toBeNull();
      expect(fitnessEntryFromParams({ tab: '' }).place).toBeNull();
      expect(fitnessEntryFromParams({}).place).toBeNull();
    });
  });

  describe('fitnessPlaceOf', () => {
    it('lets a chart win over a place that does not draw it', () => {
      expect(fitnessPlaceOf({ chart: 'ftp', place: 'calendar' })).toBe('performance');
    });

    it('opens the eFTP link on the performance page, where thresholds sit', () => {
      expect(fitnessPlaceOf({ chart: 'ftp' })).toBe('performance');
      expect(FITNESS_CHART_PLACEMENT.ftp).toEqual({ place: 'performance', sport: 'Cycling' });
      expect(fitnessPlaceOf({ chart: 'week' })).toBe('calendar');
      expect(fitnessPlaceOf({ chart: 'calendar' })).toBe('calendar');
    });

    it('opens on the named place when no chart is named', () => {
      expect(fitnessPlaceOf({ chart: null, place: 'performance' })).toBe('performance');
    });

    it('opens on the fitness place when nothing is named', () => {
      expect(fitnessPlaceOf({})).toBe('fitness');
      expect(fitnessPlaceOf({ range: '1m' })).toBe('fitness');
      expect(fitnessPlaceOf(fitnessEntryFromParams({}))).toBe('fitness');
    });

    /**
     * Scenario: a library with no fitness source and no wellness source opened the
     * Fitness page, which was the range bar and one line about where load comes from,
     * with most of the screen blank.
     *
     * Expected behaviour: such a library opens on Calendar, whose own totals it has.
     * Wellness alone, or fitness alone, still opens on Fitness, and a link that names
     * a page or a chart still wins.
     */
    vaultIt('opens on Calendar when the library has neither fitness nor wellness', () => {
      const bare = { fitness: false, wellness: false };

      expect(fitnessPlaceOf({}, bare)).toBe('calendar');
      expect(fitnessPlaceOf(fitnessEntryFromParams({}), bare)).toBe('calendar');
    });

    vaultIt('opens on Fitness when only one of fitness and wellness is in the library', () => {
      expect(fitnessPlaceOf({}, { fitness: false, wellness: true })).toBe('fitness');
      expect(fitnessPlaceOf({}, { fitness: true, wellness: false })).toBe('fitness');
    });

    vaultIt('keeps a page or a chart a link names, whatever the library holds', () => {
      const bare = { fitness: false, wellness: false };

      expect(fitnessPlaceOf({ place: 'fitness' }, bare)).toBe('fitness');
      expect(fitnessPlaceOf({ place: 'trends' }, bare)).toBe('trends');
      expect(fitnessPlaceOf({ chart: 'ftp' }, bare)).toBe('trends');
    });
  });

  describe('rangeCovering', () => {
    it('opens on the narrowest range that holds the window', () => {
      expect(rangeCovering(7)).toBe('7d');
      expect(rangeCovering(14)).toBe('1m');
      expect(rangeCovering(30)).toBe('1m');
      expect(rangeCovering(45)).toBe('3m');
    });

    it('falls back to the widest range for a window longer than any of them', () => {
      expect(rangeCovering(4000)).toBe('1y');
    });
  });

  describe('fitnessTarget', () => {
    it('round-trips through the params the screen reads', () => {
      const target = fitnessTarget({ range: rangeCovering(14), date: '2026-09-14' });

      expect(target).toBe('/fitness?range=1m&date=2026-09-14');
      const query = Object.fromEntries(new URLSearchParams(target.split('?')[1]));
      expect(fitnessEntryFromParams(query)).toEqual({
        range: '1m',
        date: '2026-09-14',
        chart: null,
        place: null,
      });
    });

    it('carries a chart beside the range and the day', () => {
      const target = fitnessTarget({ range: '3m', chart: 'ftp' });

      expect(target).toBe('/fitness?range=3m&chart=ftp');
      const query = Object.fromEntries(new URLSearchParams(target.split('?')[1]));
      expect(fitnessEntryFromParams(query)).toEqual({
        range: '3m',
        date: null,
        chart: 'ftp',
        place: null,
      });
    });

    it('carries a place, and round-trips it', () => {
      const target = fitnessTarget({ place: 'calendar' });

      expect(target).toBe('/fitness?tab=calendar');
      const query = Object.fromEntries(new URLSearchParams(target.split('?')[1]));
      expect(fitnessEntryFromParams(query)).toEqual({
        range: null,
        date: null,
        chart: null,
        place: 'calendar',
      });
    });
  });

  describe('the cards that link to the fitness tab', () => {
    const t = ((key: string) => key) as unknown as Parameters<typeof hrvCards>[2];
    const now = Date.UTC(2026, 8, 18);

    function entryOf(target: string | undefined) {
      const query = target?.split('?')[1] ?? '';
      return fitnessEntryFromParams(Object.fromEntries(new URLSearchParams(query)));
    }

    it('sends an HRV verdict to the range its window fits in', () => {
      const [insight] = hrvCards(
        {
          label: 'trendingDown',
          avg: 52,
          latest: 44,
          dataPoints: 14,
          sparkline: datedSeries([52, 44]),
        },
        now,
        t
      );

      expect(entryOf(insight.navigationTarget)).toEqual({
        range: '1m',
        date: null,
        chart: null,
        place: null,
      });
    });

    it('sends an FTP step to the day it was dated', () => {
      const insights = fitnessMilestoneCards(
        {
          latestFtp: 280,
          latestDate: Date.UTC(2026, 8, 14) / 1000,
          previousFtp: 265,
          deltaWatts: 15,
          sampleCount: 12,
        },
        null,
        null,
        now,
        t
      );

      expect(insights.length).toBeGreaterThan(0);
      expect(entryOf(insights[0].navigationTarget)).toEqual({
        range: null,
        date: '2026-09-14',
        chart: null,
        place: null,
      });
    });
  });
});

/**
 * Scenario: the view-in-detail buttons on the three period-comparison cards
 * led nowhere. They targeted `/insights?tab=routes`, and the sheet is opened
 * from the Insights tab, so tapping one closed the sheet and landed on the
 * tab the athlete was already on.
 *
 * Expected behaviour: a card opens the thing it is a picture of. A period
 * comparison is a picture of a fitness window, so it opens that window, and no
 * generator targets the tab the sheet is opened from.
 */

describe('where an insight card goes', () => {
  it('sends a week against the week before to the window that holds both', () => {
    const [insight] = periodComparisonCards(
      week,
      quietWeek,
      null,
      undefined,
      {
        metric: 'tss',
        current: 400,
        previous: 180,
        ratio: 1.22,
        comparedStart: 0,
        direction: 'up',
        verdict: 'moved',
      },
      null,
      Date.UTC(2026, 8, 18),
      t
    );

    expect(entryOf(insight.navigationTarget)).toMatchObject({ path: '/fitness', range: '1m' });
  });

  it('sends a week against the four-week average to the window that holds both', () => {
    const [insight] = periodComparisonCards(
      { ...week, count: 0, totalTss: 0, totalDuration: 0 },
      week,
      quietWeek,
      undefined,
      null,
      {
        metric: 'tss',
        current: 400,
        previous: 180,
        ratio: 1.22,
        comparedStart: 0,
        direction: 'up',
        verdict: 'moved',
      },
      Date.UTC(2026, 8, 18),
      t
    );

    expect(entryOf(insight.navigationTarget)).toMatchObject({ path: '/fitness', range: '3m' });
  });
});
