import { useMemo } from 'react';
import { fitness } from 'veloqrs';
import type { ZoneDistribution } from '@/types';
import { useTranslation } from 'react-i18next';
import { DEFAULT_ZONE_NAME_KEYS } from '@/shared/app/zoneNameKeys';
import { trailingDays } from '@/shared/time/trailingWeeks';
import { useEngineRead } from '@/shared/native/useEngineSubscription';
import { formatLocalDate } from '@/shared/time/localDay';

interface UseZoneDistributionOptions {
  type: 'power' | 'hr';
  /** The sport families summed, none meaning every sport. Undefined reads nothing. */
  families: readonly string[] | undefined;
  /** The trailing range, in days, the totals cover. */
  days: number;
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
export function useZoneDistribution({
  type,
  families,
  days,
}: UseZoneDistributionOptions): ZoneDistribution[] | undefined {
  const { t } = useTranslation();
  // The trailing window ends today, so a new local day is a new read.
  const day = formatLocalDate(new Date());
  const readActivities = useEngineRead(['activities'], [day]);

  // Keyed by the names, so a caller's fresh array of the same families reads nothing new.
  const familyKey = families?.join(',');

  return useMemo(() => {
    if (familyKey === undefined) return undefined;
    const chosen = familyKey === '' ? [] : familyKey.split(',');

    const { startTs, endTs } = trailingDays(days, new Date());
    const read = readActivities(() => fitness.getZoneDistribution(chosen, type, startTs, endTs));
    const defaultName: DefaultZoneName = (zoneType, zone) => {
      const key = DEFAULT_ZONE_NAME_KEYS[zoneType][zone - 1];
      return key ? t(key) : undefined;
    };
    return buildZoneDistribution(read?.seconds, read?.shares, type, read?.names, defaultName);
  }, [type, familyKey, days, readActivities, t]);
}
