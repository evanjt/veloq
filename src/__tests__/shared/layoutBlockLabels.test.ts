/**
 * Scenario: the layout editor names each block of a screen, whichever screen opens it: a section
 * from its page, a fitness card from the tab, or a lane from the Settings list.
 *
 * Expected behaviour: one table names every block of every screen the engine has, so the same
 * block carries the same name everywhere it is edited. A screen the table does not know is named by
 * its engine name rather than by an empty title.
 */

import {
  layoutBlockLabels,
  layoutReorders,
  layoutScreenTitle,
  LAYOUT_BLOCK_LABEL_KEYS,
} from '@/shared/app/layoutBlockLabels';

const keyOf = (key: string) => key;

describe('layoutReorders', () => {
  it('lets the athlete order every screen but Insights, whose cards the engine ranks', () => {
    expect(layoutReorders('section')).toBe(true);
    expect(layoutReorders('fitness')).toBe(true);
    expect(layoutReorders('insights')).toBe(false);
  });
});

describe('layoutBlockLabels', () => {
  it('names each block of a section by its page label', () => {
    expect(layoutBlockLabels('section', keyOf)).toEqual({
      performance: 'sections.performanceOverTime',
      calendar: 'sections.calendarLink',
      laps: 'sections.laps',
      history: 'sectionHistory.title',
      export: 'export.title',
    });
  });

  it('names each fitness card by the label of its place', () => {
    expect(layoutBlockLabels('fitness', keyOf)).toEqual(LAYOUT_BLOCK_LABEL_KEYS.fitness);
    expect(LAYOUT_BLOCK_LABEL_KEYS.fitness.chart).toBe('fitnessScreen.fitnessAndFatigue');
  });

  it('names each Insights card by the kind of insight it shows', () => {
    expect(layoutBlockLabels('insights', keyOf)).toEqual({
      section_pr: 'systemSurfaces.insightKind.sectionPr',
      section_trend: 'systemSurfaces.insightKind.sectionTrend',
      route: 'systemSurfaces.insightKind.route',
      stale_pr: 'systemSurfaces.insightKind.stalePr',
      fitness_milestone: 'systemSurfaces.insightKind.fitnessMilestone',
      period_comparison: 'systemSurfaces.insightKind.periodComparison',
      strength_progression: 'systemSurfaces.insightKind.strengthProgression',
      strength_balance: 'systemSurfaces.insightKind.strengthBalance',
      hrv_trend: 'systemSurfaces.insightKind.hrvTrend',
      efficiency_trend: 'systemSurfaces.insightKind.efficiencyTrend',
      section_changed: 'systemSurfaces.insightKind.sectionChanged',
    });
  });

  it('takes the lane names of an activity from the caller, beside its cards', () => {
    const labels = layoutBlockLabels('activity', keyOf, { lane_power: 'Power' });

    expect(labels).toMatchObject({
      chart: 'activityDetail.tabs.charts',
      zones: 'activityDetail.zones.title',
      stats: 'activityDetail.statCards',
      lane_power: 'Power',
    });
  });

  it('names nothing for a screen the table does not know', () => {
    expect(layoutBlockLabels('unknown_screen', keyOf)).toEqual({});
  });
});

describe('layoutScreenTitle', () => {
  it('titles a known screen from its label key', () => {
    expect(layoutScreenTitle('feed_card', keyOf)).toBe('layout.screenTitle.feed_card');
  });

  it('falls back to the engine name for a screen the app has no title for', () => {
    expect(layoutScreenTitle('future_screen', keyOf)).toBe('future_screen');
  });
});
