/**
 * The map tab's distance filter: the bands the engine filters on, named
 * through the shared distance formatter in the athlete's units.
 */

import type { TFunction } from 'i18next';
import { MapDistanceBand } from 'veloqrs';
import { formatDistance } from '@/shared/format/format';
import type { SelectOption } from '@/shared/ui/SelectButton';

/**
 * The bounds between the bands in metres, the ones the engine's map read
 * compares against: 5, 10 and 50 km, or 3, 6 and 30 mi.
 */
const BAND_BOUNDS_M = {
  metric: [5_000, 10_000, 50_000],
  imperial: [4_828, 9_656, 48_280],
} as const;

/** The value a band takes in a select list, which keys its options by string. */
export function mapDistanceValue(band: MapDistanceBand): string {
  return String(band);
}

/** The band a select list's value names, Any for a value that is none of them. */
export function mapDistanceBandOf(value: string): MapDistanceBand {
  const band = Number(value);
  return band in MapDistanceBand ? (band as MapDistanceBand) : MapDistanceBand.All;
}

/** The bands as a select list's options, Any first, each named by its bounds. */
export function mapDistanceOptions(isMetric: boolean, t: TFunction): SelectOption<string>[] {
  const [xshortM, shortM, mediumM] = BAND_BOUNDS_M[isMetric ? 'metric' : 'imperial'];
  const xshort = formatDistance(xshortM, isMetric);
  const short = formatDistance(shortM, isMetric);
  const medium = formatDistance(mediumM, isMetric);
  const between = (from: string, to: string) => t('mapScreen.distanceBetween', { from, to });
  return [
    { band: MapDistanceBand.All, label: t('mapScreen.distanceAny') },
    { band: MapDistanceBand.XShort, label: t('mapScreen.distanceUnder', { distance: xshort }) },
    { band: MapDistanceBand.Short, label: between(xshort, short) },
    { band: MapDistanceBand.Medium, label: between(short, medium) },
    { band: MapDistanceBand.Long, label: t('mapScreen.distanceOver', { distance: medium }) },
  ].map(({ band, label }) => ({ value: mapDistanceValue(band), label }));
}
