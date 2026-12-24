/**
 * The engine's curve records in the shapes the charts read.
 *
 * The bodies used to be parsed here, once per stats mount and once per sync
 * completion, on the thread drawing the frame. The engine owns
 * the body and now parses it, so what is left is naming: the charts read
 * `watts_per_kg` and a model's `type`, and the record calls them `wattsPerKg`
 * and `kind`.
 */

import type { PaceCurveRow, PowerCurveRow } from 'veloqrs';

import type { PaceCurve, PowerCurve } from '@/types';

export function powerCurveOf(row: PowerCurveRow): PowerCurve {
  return {
    type: 'power',
    sport: row.sport,
    secs: row.secs,
    watts: row.watts,
    watts_per_kg: row.wattsPerKg,
    activity_ids: row.activityIds,
    wkg_activity_ids: row.wkgActivityIds,
    weight: row.weight,
    models: row.models.map((m) => ({
      type: m.kind,
      criticalPower: m.criticalPower,
      wPrime: m.wPrime,
      ftp: m.ftp,
      ...(m.pMax === undefined ? {} : { pMax: m.pMax }),
    })),
    activities: row.activities,
    startDate: row.startDate,
    endDate: row.endDate,
    days: row.days,
    source: row.source,
    localPoints: row.localPoints,
  };
}

export function paceCurveOf(row: PaceCurveRow): PaceCurve {
  return {
    type: 'pace',
    sport: row.sport,
    distances: row.distances,
    times: row.times,
    pace: row.pace,
    pace_texts: row.paceTexts,
    activity_ids: row.activityIds,
    activities: row.activities,
    criticalSpeed: row.criticalSpeed,
    criticalPace: row.criticalPace,
    dPrime: row.dPrime,
    r2: row.r2,
    startDate: row.startDate,
    endDate: row.endDate,
    days: row.days,
    source: row.source,
    localPoints: row.localPoints,
  };
}

/**
 * The note a curve chart prints for the points the phone worked out: `whole` for a
 * curve the phone worked out entirely, `some` for a server curve holding points it
 * worked out from rides the server does not serve, and null when every point is the
 * server's.
 */
export function phoneWorkedNote(
  curve: Pick<PowerCurve, 'source' | 'localPoints'> | undefined
): 'whole' | 'some' | null {
  if (curve?.source === 'veloq') return 'whole';
  return (curve?.localPoints ?? 0) > 0 ? 'some' : null;
}
