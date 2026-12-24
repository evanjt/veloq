/**
 * The two reads a section card on the sheet can fail at: the time streams its portion still owes,
 * and the performance read the card draws from. Each failure is a row with its own Retry, drawn the
 * same way on every card that makes those reads, so a failed read never leaves a card blank.
 */

import { ErrorState } from '@/shared/ui';

interface SectionReadFailuresProps {
  /** The stem of each row's testID, the card's own: `section-laps`, `section-calendar`. */
  testIDPrefix: string;
  /** The time streams' failure and its refetch. A card that reads no streams omits it. */
  streams?: { error: string | null; retry: () => void } | undefined;
  /** The performance read's failure, `undefined` while it has none, and its retry. */
  performance: { error: unknown; retry: () => void };
}

export function SectionReadFailures({
  testIDPrefix,
  streams,
  performance,
}: SectionReadFailuresProps) {
  return (
    <>
      {streams?.error ? (
        <ErrorState
          variant="inline"
          error={streams.error}
          onRetry={streams.retry}
          testID={`${testIDPrefix}-stream-failure`}
        />
      ) : null}
      {performance.error !== undefined ? (
        <ErrorState
          variant="inline"
          error={performance.error}
          onRetry={performance.retry}
          testID={`${testIDPrefix}-performance-failure`}
        />
      ) : null}
    </>
  );
}
