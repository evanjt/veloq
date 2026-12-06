import type { MaterialCommunityIcons } from '@expo/vector-icons';

import { formatCadence, formatHeartRate, formatPower } from '@/shared/format/format';

import type { SensorMetric } from '../types';
import type { SignalLevel } from './sensorRows';

type IconName = React.ComponentProps<typeof MaterialCommunityIcons>['name'];

/** The glyph for a signal strength bucket. */
export const SIGNAL_ICONS: Record<SignalLevel, IconName> = {
  1: 'signal-cellular-1',
  2: 'signal-cellular-2',
  3: 'signal-cellular-3',
};

/** A live sample of each metric, as the athlete reads it. */
export const FORMAT_SAMPLE: Record<SensorMetric, (value: number) => string> = {
  heartRate: formatHeartRate,
  power: formatPower,
  cadence: formatCadence,
};
