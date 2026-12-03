import { formatDecimal } from '@/shared/format';

/** The auto-pause delay in the one format the hub's stepper and its summary share. */
export function formatAutoPauseDelay(ms: number, secondsLabel: string): string {
  return `${formatDecimal(ms / 1000, 1)} ${secondsLabel}`;
}
