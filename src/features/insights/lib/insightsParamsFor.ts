/**
 * Scalar inputs for the engine's insights bundle, built from the clock and the
 * configuration alone.
 *
 * Nothing here reaches React Native, the native module or a settings store, so
 * the app and the linked browser ask for the same windows. The limits are read
 * from `INSIGHTS_CONFIG`, whose values come from `insightsAsk.json`, which the
 * `veloq` command reads too.
 */

import type { InsightsParams } from 'veloqrs';
import { localWallClockToEpochSeconds } from '@/shared/time/startDate';
import { trailingDays, trailingWeekRanges } from '@/shared/time/trailingWeeks';

import { INSIGHTS_CONFIG, maxAgeDaysFor, maxPerCategoryFor, minAgeDaysFor } from './config';
import insightsAsk from './insightsAsk.json';
import { wellnessWindow } from './wellnessWindow';

const toTs = (d: Date) => localWallClockToEpochSeconds(d);

/**
 * Build the parameters for `getInsightsData` / `getStartupData` from the
 * current clock and the insights configuration. `includeSections` is whether
 * the athlete has route matching on; the caller reads it, so the linked
 * browser builds the same parameters without the app's settings store.
 * The phone calls this through `buildInsightsParams`.
 */
export function insightsParamsFor(includeSections: boolean): InsightsParams {
  const now = new Date();

  const todayStart = new Date(now);
  todayStart.setHours(0, 0, 0, 0);

  const wellness = wellnessWindow(now, insightsAsk.wellnessBackDays);
  const { startTs, endTs } = trailingDays(insightsAsk.strengthMonthDays, now);

  return {
    historyLimit: insightsAsk.limits.historyLimit,
    currentStart: 0,
    currentEnd: toTs(now),
    prevStart: 0,
    prevEnd: 0,
    chronicStart: 0,
    todayStart: toTs(todayStart),
    includeSections,
    rankedLimit: INSIGHTS_CONFIG.limits.rankedPerSport,
    activeWindowDays: INSIGHTS_CONFIG.activeWindowDays,
    efficiencyPerSport: INSIGHTS_CONFIG.limits.efficiencyPerSport,
    efficiencyMinHrChangeBpm: INSIGHTS_CONFIG.thresholds.efficiencyMinHrChangeBpm,
    efficiencyLimit: maxPerCategoryFor('efficiency_trend'),
    efficiencyMinEfforts: INSIGHTS_CONFIG.repetition.efficiency_trend_min,
    strengthMonth: { startTs, endTs },
    strengthWeeks: trailingWeekRanges(insightsAsk.strengthWeeks),
    wellnessOldest: wellness.oldest,
    wellnessNewest: wellness.newest,
    hrvWindowDays: INSIGHTS_CONFIG.windows.hrvDays,
    sectionChangeWindowDays: maxAgeDaysFor('section_changed'),
    staleThresholdDays: minAgeDaysFor('stale_pr'),
    staleMinGainPercent: INSIGHTS_CONFIG.thresholds.staleMinGainPercent,
    staleMaxOpportunities: INSIGHTS_CONFIG.thresholds.staleMaxOpportunities,
    staleMinTraversals: INSIGHTS_CONFIG.repetition.stale_pr_min_lifetime,
    recentPrWindowDays: maxAgeDaysFor('section_pr'),
    recentPrMinOutings: INSIGHTS_CONFIG.repetition.section_pr_min_outings,
  };
}

/**
 * The window a recent section record is counted over, as the insights read
 * takes it. The Sections list filters by the same pair, so its rows are the
 * ones the Insights count counts.
 */
export function recentRecordWindow(): { days: number; minOutings: number } {
  return {
    days: maxAgeDaysFor('section_pr'),
    minOutings: INSIGHTS_CONFIG.repetition.section_pr_min_outings,
  };
}
