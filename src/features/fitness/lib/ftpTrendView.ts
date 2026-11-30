import type { FtpTrend } from 'veloqrs';
import { epochDayKeyUtc } from '@/shared/format/format';
import type { TrendGlyph } from '@/shared/format/trend';

/** One daily eFTP estimate, keyed by the local day it was stored for. */
export interface FtpSeriesPoint {
  date: string;
  eftp: number;
}

export interface FtpTrendView {
  series: FtpSeriesPoint[];
  latest: number;
  /** The earlier estimate the step was measured from, absent with nothing to compare against. */
  previous: number | undefined;
  /** The engine's step in watts, with its sign. Zero with nothing to compare against. */
  change: number;
  /** The engine's judgement of the step. Flat with nothing to compare against. */
  glyph: TrendGlyph;
  /** The step as a percentage of the earlier estimate it was measured from. */
  changePercent: number;
  /** The window in days the engine measured the step over, for the caption to name. */
  lookbackDays: number;
}

/**
 * The engine's FTP trend as the eFTP chart draws it.
 *
 * The step is the engine's `deltaWatts` over the engine's `lookbackDays`; this only dates the points by
 * the day they were stored for and states the step against the earlier estimate.
 */
export function ftpTrendView(trend: FtpTrend): FtpTrendView {
  const change = trend.deltaWatts ?? 0;
  const previous = trend.previousFtp ?? 0;
  return {
    series: trend.history.map((point) => ({
      // The engine dates a day at its midnight UTC, so the UTC day is the stored one.
      date: epochDayKeyUtc(Number(point.date)),
      eftp: point.value,
    })),
    latest: trend.latestFtp ?? 0,
    previous: trend.previousFtp,
    change,
    // No glyph means nothing to compare against, which reads flat.
    glyph: trend.glyph === '↑' || trend.glyph === '↓' ? trend.glyph : '→',
    changePercent: previous > 0 ? (change / previous) * 100 : 0,
    lookbackDays: trend.lookbackDays,
  };
}
