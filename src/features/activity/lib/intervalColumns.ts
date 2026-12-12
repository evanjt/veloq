/**
 * The columns of the intervals table. Each header carries its unit, so a cell is a bare value and
 * a row stays on one line.
 */

import {
  formatDuration,
  formatHeartRate,
  formatSportSpeedValue,
  longDistanceUnitLabel,
  metersToLongDistance,
  powerParts,
  sportSpeedUnitLabel,
} from '@/shared/format/format';
import { formatDecimal } from '@/shared/format/number';
import { ABSENT } from '@/shared/format/absent';
import type { ActivityInterval, ActivityType } from '@/types';

interface IntervalColumn {
  key: 'distance' | 'time' | 'speed' | 'heartRate' | 'power';
  /** The column's unit, or the word `time` stands for, which the caller translates. */
  header: string;
  /** The interval's value for this column, without a unit. */
  format: (interval: ActivityInterval) => string;
}

/** The columns an activity's intervals show, heart rate and power only when some interval has them. */
export function intervalColumns(
  activityType: ActivityType,
  isMetric: boolean,
  { hasHR, hasPower }: { hasHR: boolean; hasPower: boolean }
): IntervalColumn[] {
  const columns: IntervalColumn[] = [
    {
      key: 'distance',
      header: longDistanceUnitLabel(isMetric),
      format: (i) =>
        i.distance != null ? formatDecimal(metersToLongDistance(i.distance, isMetric), 2) : ABSENT,
    },
    {
      key: 'time',
      header: 'time',
      format: (i) => (i.movingTime != null ? formatDuration(i.movingTime) : ABSENT),
    },
    {
      key: 'speed',
      header: sportSpeedUnitLabel(activityType, isMetric),
      format: (i) =>
        i.averageSpeed == null || i.averageSpeed <= 0
          ? ABSENT
          : formatSportSpeedValue(i.averageSpeed, activityType, isMetric, {
              metricText: i.averageSpeedMetricText,
              imperialText: i.averageSpeedImperialText,
            }),
    },
  ];
  if (hasHR) {
    columns.push({
      key: 'heartRate',
      header: 'bpm',
      format: (i) =>
        i.averageHeartrate != null
          ? formatHeartRate(i.averageHeartrate).replace(/ .*$/, '')
          : ABSENT,
    });
  }
  if (hasPower) {
    columns.push({
      key: 'power',
      header: 'W',
      format: (i) => (i.averageWatts != null ? powerParts(i.averageWatts).value : ABSENT),
    });
  }
  return columns;
}
