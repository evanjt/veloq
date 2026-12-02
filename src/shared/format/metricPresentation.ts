import type { IconName } from '@/shared/ui/Icon';
import { formatCalories, formatHeartRate, formatLoad, formatPower } from './format';

/**
 * The glyph and the formatter each activity metric carries wherever it is
 * shown. The feed card and the detail tiles read the glyph from here, so one
 * number carries one symbol on every surface; the feed card reads the formatter
 * too.
 */
export const METRIC_PRESENTATION = {
  load: { icon: 'gauge', format: formatLoad },
  heartRate: { icon: 'heart-pulse', format: formatHeartRate },
  power: { icon: 'lightning-bolt', format: formatPower },
  energy: { icon: 'fire', format: formatCalories },
} satisfies Record<string, { icon: IconName; format: (value: number) => string }>;
