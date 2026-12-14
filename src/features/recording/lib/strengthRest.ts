/** The rests a lift or a group offers, in seconds; 0 is off. */
export const REST_PRESETS_SECS = [0, 30, 60, 90, 120, 180, 300] as const;

/**
 * The rests the menu lists: the presets, plus the stored value when it is off the list, in
 * ascending order.
 */
export function restOptions(current: number | undefined): number[] {
  const stored = current ?? 0;
  const options: number[] = [...REST_PRESETS_SECS];
  if (stored > 0 && !options.includes(stored)) options.push(stored);
  return options.sort((a, b) => a - b);
}

/** A rest as minutes and seconds, "1:30". */
export function restClock(secs: number): string {
  return `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
}
