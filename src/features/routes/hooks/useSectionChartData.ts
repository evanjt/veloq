/**
 * Section-detail chart data hook.
 *
 * Thin pass-through to the chart payload of the section performance screen
 * read, which carries per-lap chart points + speed ranks + best/avg/last
 * stats. Conversion here is strictly shape-matching (Rust types →
 * UI types) and null-safe defaulting - no aggregation.
 */

import { useMemo } from 'react';
import {
  fromWallClockSeconds,
  castDirection,
  castOffScale,
  ensureFinite,
} from '@/shared/ffi/ffiConversions';
import type { FfiSectionChartData, FfiSectionChartPoint } from 'veloqrs';
import type { PerformanceDataPoint } from '@/types';

interface UseSectionChartDataParams {
  /** The chart payload the screen read returned for the range and sport. */
  preComputedChart: FfiSectionChartData | null;
  /** The laps each activity crossed the section with, from the same read; one each when absent. */
  lapCounts?: ReadonlyMap<string, number> | undefined;
}

export interface UseSectionChartDataResult {
  // Chart data (from Rust)
  chartData: (PerformanceDataPoint & { x: number })[];
  hasReverseRuns: boolean;

  // Stats (from Rust)
  bestTimeValue: number | undefined;
  /** The oldest and newest attempt in the range the engine answered. */
  firstActivityDate: Date | null;
  lastActivityDate: Date | null;
}

/** One engine chart point as the chart's data point; the one converter for counted and excluded attempts. */
export function toChartPoint(
  p: FfiSectionChartPoint,
  idx: number,
  lapCount: number
): PerformanceDataPoint & { x: number } {
  return {
    x: idx,
    id: p.lapId,
    activityId: p.activityId,
    speed: ensureFinite(p.speed, 0),
    speedPace: p.speedPace ?? undefined,
    date: fromWallClockSeconds(p.activityDate) ?? new Date(),
    activityName: p.activityName,
    direction: castDirection(p.direction),
    sectionTime: ensureFinite(p.sectionTime, 0),
    sectionDistance: ensureFinite(p.sectionDistance, 0),
    lapCount,
    isBest: p.isBest,
    isRecentBest: p.isRecentBest,
    avgPower: p.avgPower ?? undefined,
    // A route attempt's band and match; false and absent on a section.
    outsideDistanceBand: p.outsideDistanceBand,
    matchPercentage: p.matchPercentage ?? undefined,
    offScale: castOffScale(p.offScale),
    recordGapSecs: p.recordGapSecs ?? undefined,
    recordGapSpeed: p.recordGapSpeed ?? undefined,
    recordGapPace: p.recordGapPace ?? undefined,
    rank: p.rank ?? undefined,
    estimated: p.estimated,
  };
}

export function useSectionChartData({
  preComputedChart,
  lapCounts,
}: UseSectionChartDataParams): UseSectionChartDataResult {
  const rustChart = preComputedChart;

  const { chartData, hasReverseRuns } = useMemo(() => {
    if (!rustChart) {
      return {
        chartData: [] as (PerformanceDataPoint & { x: number })[],
        hasReverseRuns: false,
      };
    }

    // The axis range is the engine's focus range, so nothing here pads or
    // bounds the speeds.
    const chartData = rustChart.points.map((p, idx) =>
      toChartPoint(p, idx, lapCounts?.get(p.activityId) ?? 1)
    );

    return {
      chartData,
      hasReverseRuns: rustChart.hasReverseRuns,
    };
  }, [rustChart, lapCounts]);

  const { bestTimeValue, firstActivityDate, lastActivityDate } = useMemo(() => {
    if (!rustChart) {
      return {
        bestTimeValue: undefined as number | undefined,
        firstActivityDate: null,
        lastActivityDate: null,
      };
    }
    // Preserve nullable semantics: a missing field stays undefined; a
    // present-but-non-finite Rust value (e.g. 0/0 pace) collapses to
    // undefined so the UI sees a clean absent stat, not 'NaN'.
    const sanitizeStat = (v: number | undefined): number | undefined =>
      v == null ? undefined : Number.isFinite(v) ? v : undefined;
    return {
      bestTimeValue: sanitizeStat(rustChart.bestTimeSecs),
      firstActivityDate: fromWallClockSeconds(rustChart.firstActivityDate),
      lastActivityDate: fromWallClockSeconds(rustChart.lastActivityDate),
    };
  }, [rustChart]);

  return {
    chartData,
    hasReverseRuns,
    bestTimeValue,
    firstActivityDate,
    lastActivityDate,
  };
}
