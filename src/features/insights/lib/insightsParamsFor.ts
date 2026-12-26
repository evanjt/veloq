/**
 * Scalar inputs for the engine's insights bundle, built from the clock and the
 * configuration alone.
 *
 * Nothing here reaches React Native, the native module or a settings store, so
 * the app and the linked browser ask for the same windows. Only what the screen
 * chooses is asked: the engine owns every bound that decides a card.
 */

import type { InsightsParams } from 'veloqrs';
import { localWallClockToEpochSeconds } from '@/shared/time/startDate';
import { trailingDays, trailingWeekRanges } from '@/shared/time/trailingWeeks';

import { INSIGHTS_CONFIG } from './config';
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
    strengthMonth: { startTs, endTs },
    strengthWeeks: trailingWeekRanges(insightsAsk.strengthWeeks),
    wellnessOldest: wellness.oldest,
    wellnessNewest: wellness.newest,
  };
}

/**
 * The window the Sections list narrows to for recent records. It equals the
 * engine's own (`section_pr.rs`), which a native contract test holds, so the
 * list's rows are the ones the Insights count counts.
 */
export function recentRecordWindow(): { days: number; minOutings: number } {
  return {
    days: insightsAsk.limits.recentPrWindowDays,
    minOutings: insightsAsk.limits.recentPrMinOutings,
  };
}
