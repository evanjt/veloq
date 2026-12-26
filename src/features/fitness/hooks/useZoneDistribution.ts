import { useMemo } from 'react';
import { fitness } from 'veloqrs';
import type { ZoneDistribution } from '@/types';
import { useTranslation } from 'react-i18next';
import { DEFAULT_ZONE_NAME_KEYS } from '@/shared/app/zoneNameKeys';
import { trailingDays } from '@/shared/time/trailingWeeks';
import { useEngineRead } from '@/shared/native/useEngineSubscription';
import { epochDayKeyUtc } from '@/shared/format/format';
import { formatLocalDate } from '@/shared/time/localDay';

/** How the series groups days, matching the volume bars drawn above it. */
export type ZoneSeriesBucket = 'day' | 'week';

/** One bar of the series: its first day and its time in each zone. */
export interface ZoneSeriesBar {
  startDay: string;
  /** Seconds in each zone, lowest first. */
  seconds: number[];
  /** Each zone's whole-percent share of the bar's time. */
  shares: number[];
}

/** The range's rows and the same time bar by bar. */
export interface ZoneRead {
  rows: ZoneDistribution[] | undefined;
  series: ZoneSeriesBar[];
}

const NO_SERIES: ZoneSeriesBar[] = [];

interface UseZoneDistributionOptions {
  type: 'power' | 'hr';
  /** The sport families summed, none meaning every sport. Undefined reads nothing. */
  families: readonly string[] | undefined;
  /** The trailing range, in days, the totals cover. */
  days: number;
  /** Also answer the time per bar, undefined for none. */
  bucket?: ZoneSeriesBucket | undefined;
}

/** Name of default zone `zone` (1-based) in the app language, undefined past the seventh. */
type DefaultZoneName = (type: 'power' | 'hr', zone: number) => string | undefined;

/**
 * One row per total the engine returns, carrying the engine's whole share beside
 * it, named from the athlete's own zone names, then the app-language default for
 * that zone id, then `Z<n>`.
 */
export function buildZoneDistribution(
  totals: number[] | undefined,
  shares: number[] | undefined,
  type: 'power' | 'hr',
  names: string[] = [],
  defaultName: DefaultZoneName
): ZoneDistribution[] | undefined {
  if (!totals || totals.length === 0) return undefined;

  const totalSeconds = totals.reduce((sum, t) => sum + t, 0);
  if (totalSeconds === 0) return undefined;

  return totals.map((seconds, idx) => ({
    zone: idx + 1,
    name: names[idx] || defaultName(type, idx + 1) || `Z${idx + 1}`,
    seconds,
    share: shares?.[idx] ?? 0,
  }));
}

/**
 * Aggregates zone time over the trailing `days` from activities via Rust engine SQL aggregate.
 */
export function useZoneDistribution(
  options: UseZoneDistributionOptions
): ZoneDistribution[] | undefined {
  return useZoneRead(options).rows;
}

/** [`useZoneDistribution`] with the time per bar, from the same engine read. */
export function useZoneRead({
  type,
  families,
  days,
  bucket,
}: UseZoneDistributionOptions): ZoneRead {
  const { t } = useTranslation();
  // The trailing window ends today, so a new local day is a new read.
  const day = formatLocalDate(new Date());
  const readActivities = useEngineRead(['activities'], [day]);

  // Keyed by the names, so a caller's fresh array of the same families reads nothing new.
  const familyKey = families?.join(',');

  return useMemo(() => {
    if (familyKey === undefined) return { rows: undefined, series: NO_SERIES };
    const chosen = familyKey === '' ? [] : familyKey.split(',');

    const { startTs, endTs } = trailingDays(days, new Date());
    const read = readActivities(() =>
      fitness.getZoneDistribution(chosen, type, startTs, endTs, bucket ?? '')
    );
    const defaultName: DefaultZoneName = (zoneType, zone) => {
      const key = DEFAULT_ZONE_NAME_KEYS[zoneType][zone - 1];
      return key ? t(key) : undefined;
    };
    const rows = buildZoneDistribution(read?.seconds, read?.shares, type, read?.names, defaultName);
    const series = (read?.series ?? NO_SERIES).map((bar) => ({
      // The stamp is a wall-clock day held as UTC, so its UTC date is the day.
      startDay: epochDayKeyUtc(bar.startTs),
      seconds: bar.seconds,
      shares: bar.shares,
    }));
    return { rows, series };
  }, [type, familyKey, days, bucket, readActivities, t]);
}
