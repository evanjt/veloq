/**
 * What the large-download confirm says. A range the backfill cannot finish
 * today takes whole days, and the engine counts them (`days`) from today's
 * share less what today has already drawn; a range inside what is left, or an
 * engine that reports no days, gets the size wording alone.
 */
type HistoryConfirmCopy =
  { kind: 'days'; count: number; days: number } | { kind: 'size'; count: number };

export function historyConfirmCopy(count: number, days: number | undefined): HistoryConfirmCopy {
  if (!days) return { kind: 'size', count };
  return { kind: 'days', count, days };
}
