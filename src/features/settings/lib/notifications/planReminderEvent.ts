/** The event a plan reminder carries, which a tap opens Plan on its day for. */
export const PLAN_REMINDER_EVENT = 'PLAN_REMINDER';

/** The day a plan reminder's data names, or null when the data is not one. */
export function planReminderDay(data: unknown): string | null {
  if (typeof data !== 'object' || data === null) return null;
  const record = data as Record<string, unknown>;
  if (record.event_type !== PLAN_REMINDER_EVENT) return null;
  return typeof record.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(record.day)
    ? record.day
    : null;
}
