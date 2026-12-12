import {
  AVAILABLE_METRICS,
  HERO_METRICS,
  type MetricId,
} from '@/features/settings/stores/summaryCardPreferences';
import { summaryCardTarget } from '@/features/home/lib/summaryCardTargets';
import {
  FITNESS_CHART_PLACEMENT,
  fitnessChartAnchor,
  fitnessEntryFromParams,
  type FitnessChart,
} from '@/shared/app/fitnessEntry';
import { formBarLayout } from '@/features/home/lib/formBar';
import { summaryCardPhase } from '@/features/home/lib/summaryCardPhase';

function resolve(target: string): { tab: string; chart: FitnessChart | null } {
  const [pathname, query = ''] = target.split('?');
  const params = Object.fromEntries(new URLSearchParams(query));
  if (pathname === '/fitness')
    return { tab: pathname, chart: fitnessEntryFromParams(params).chart ?? null };
  return { tab: pathname, chart: null };
}

const EVERY_METRIC = AVAILABLE_METRICS.map((m) => m.id);

const base = {
  enabled: true,
  emptyState: 'none' as const,
  bundleLoading: false,
  firstReadFailed: false,
};

describe('summaryCardTargets', () => {
  /**
   * Scenario: the summary card's hero and supporting metrics opened a bare tab,
   * or nothing at all for week hours and week count, and neither tab read a
   * chart from the route, so no tap could reach the chart the metric summarised.
   *
   * Expected behaviour: every metric and every hero the picker offers resolves
   * to the fitness tab on a chart it accepts, and that chart is placed on screen.
   */

  /** The tab and the chart its own parser reads out of a target. */

  describe('summary card targets', () => {
    it.each(EVERY_METRIC)('%s opens a tab on a chart that tab accepts', (metric) => {
      const { tab, chart } = resolve(summaryCardTarget(metric));

      expect(tab).toBe('/fitness');
      expect(chart).not.toBeNull();
    });

    it.each([...HERO_METRICS])('the %s hero opens a chart too', (hero) => {
      expect(resolve(summaryCardTarget(hero)).chart).not.toBeNull();
    });

    it('places every chart it opens', () => {
      for (const metric of EVERY_METRIC) {
        const { chart } = resolve(summaryCardTarget(metric));
        expect(FITNESS_CHART_PLACEMENT[chart as FitnessChart]).toBeDefined();
      }
    });

    vaultIt.each<[MetricId, string, string]>([
      ['fitness', '/fitness', 'fitness'],
      ['form', '/fitness', 'form'],
      ['ftp', '/fitness', 'ftp'],
      ['thresholdPace', '/fitness', 'pace'],
      ['css', '/fitness', 'css'],
      ['hrv', '/fitness', 'hrv'],
      ['rhr', '/fitness', 'rhr'],
      ['weight', '/fitness', 'weight'],
      ['weekHours', '/fitness', 'week'],
      ['weekCount', '/fitness', 'week'],
    ])('%s opens %s on %s', (metric, tab, chart) => {
      expect(resolve(summaryCardTarget(metric))).toEqual({ tab, chart });
    });
  });

  describe('the fitness parser', () => {
    vaultIt('reads the wellness, week and calendar charts the tab now draws', () => {
      expect(fitnessEntryFromParams({ chart: 'hrv' }).chart).toBe('hrv');
      expect(fitnessEntryFromParams({ chart: 'rhr' }).chart).toBe('rhr');
      expect(fitnessEntryFromParams({ chart: 'weight' }).chart).toBe('weight');
      expect(fitnessEntryFromParams({ chart: 'week' }).chart).toBe('week');
      expect(fitnessEntryFromParams({ chart: 'calendar' }).chart).toBe('calendar');
    });

    it('drops a chart the tab does not draw', () => {
      expect(fitnessEntryFromParams({ chart: 'sleep' }).chart).toBeNull();
      expect(fitnessEntryFromParams({}).chart).toBeNull();
    });

    vaultIt('takes the first of a repeated chart param', () => {
      expect(fitnessEntryFromParams({ chart: ['ftp', 'css'] }).chart).toBe('ftp');
      expect(fitnessEntryFromParams({ chart: ['week', 'hrv'] }).chart).toBe('week');
    });

    vaultIt('opens the sport-agnostic cards with no sport switch', () => {
      for (const chart of ['hrv', 'rhr', 'weight', 'week', 'calendar'] as const) {
        expect(FITNESS_CHART_PLACEMENT[chart]).toMatchObject({ sport: null });
      }
    });

    vaultIt('scrolls each chart to the card that draws it', () => {
      expect(fitnessChartAnchor('hrv')).toBe('wellness');
      expect(fitnessChartAnchor('rhr')).toBe('wellness');
      expect(fitnessChartAnchor('weight')).toBe('wellness');
      expect(fitnessChartAnchor('week')).toBe('week');
      expect(fitnessChartAnchor('calendar')).toBe('calendar');
      expect(fitnessChartAnchor('fitness')).toBe('chart');
      expect(fitnessChartAnchor('ftp')).toBe('trends');
      expect(fitnessChartAnchor('css')).toBe('chart');
    });

    vaultIt('switch to the sport a fitness chart needs', () => {
      expect(FITNESS_CHART_PLACEMENT.ftp).toEqual({
        sport: 'Cycling',
        place: 'trends',
      });
      expect(FITNESS_CHART_PLACEMENT.css).toEqual({
        sport: 'Swimming',
        place: 'performance',
      });
      expect(FITNESS_CHART_PLACEMENT.fitness).toEqual({
        sport: null,
        place: 'fitness',
      });
    });
  });
});

/**
 * Scenario: the summary card's bar under the sparkline draws one rect per day,
 * in the zone the engine judged for that day, and a divider where two days
 * differ.
 *
 * Expected behaviour: each rect takes its day's engine zone, a day with no
 * zone draws nothing, a divider sits only between days whose zones differ,
 * and the rects run edge to edge across the width.
 */

describe('the summary card form bar', () => {
  it('takes each day its own zone', () => {
    const { rects } = formBarLayout(['optimal', 'greyZone'], 100);

    expect(rects.map((r) => r.zone)).toEqual(['optimal', 'greyZone']);
  });

  it('puts a divider where the zone changes and none between days in one zone', () => {
    const { transitions } = formBarLayout(['optimal', 'optimal', 'greyZone'], 100);

    expect(transitions).toEqual([75]);
  });

  it('draws no zone on a day the engine judged none', () => {
    const { rects } = formBarLayout([null], 100);

    expect(rects[0].zone).toBeNull();
  });

  it('lays the bars edge to edge across the width', () => {
    const { rects } = formBarLayout(['fresh', 'fresh', 'fresh'], 100);

    expect(rects[0].x).toBe(0);
    expect(rects[2].x + rects[2].width - 0.5).toBe(100);
  });

  it('lays out one rect per day when each sits in another zone', () => {
    const { rects } = formBarLayout(
      ['highRisk', 'optimal', 'greyZone', 'fresh', 'transition'],
      100
    );

    expect(new Set(rects.map((r) => r.zone)).size).toBe(5);
  });
});

/**
 * Scenario: the feed's summary card while the engine failed to open, or the
 * first bundle read threw.
 *
 * Expected behaviour: the card is hidden in both, never a skeleton that pulses
 * for ever. A skeleton shows only while a bundle is still expected.
 */

describe('summary card phase', () => {
  it('shows the card once the bundle has answered', () => {
    expect(summaryCardPhase(base)).toBe('card');
  });

  it('shows the skeleton while the first bundle is awaited', () => {
    expect(summaryCardPhase({ ...base, bundleLoading: true })).toBe('skeleton');
  });

  it('hides the card when the engine gave up, even with no bundle', () => {
    expect(
      summaryCardPhase({ ...base, emptyState: 'engineUnavailable', bundleLoading: true })
    ).toBe('hidden');
  });

  it('hides the card when the first read failed', () => {
    expect(summaryCardPhase({ ...base, bundleLoading: true, firstReadFailed: true })).toBe(
      'hidden'
    );
  });

  it('hides the card while a first sync stands by, and when turned off', () => {
    expect(summaryCardPhase({ ...base, emptyState: 'standby' })).toBe('hidden');
    expect(summaryCardPhase({ ...base, enabled: false })).toBe('hidden');
  });
});
