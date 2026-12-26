import { useCallback, useMemo } from 'react';
import { useReadRetry } from '@/shared/native/useEngineSubscription';
import type { DirectionBests } from '@/features/insights';
import { useSectionCardReads } from './useSectionCardReads';
import {
  EMPTY_PERFORMANCE_VIEW,
  toPerformanceView,
  withoutRecordMarks,
} from './useSectionPerformances';

/**
 * What an insight sheet draws of a section: the efforts of one sport over all
 * time, through the same reads the section screens make. A null id reads
 * nothing.
 */
export function useSectionSheetReads(sectionId: string | null, sportType?: string) {
  const [attempt, retry] = useReadRetry();
  const { status, streamSync, performance, performanceError } = useSectionCardReads(
    sectionId ?? '',
    'all',
    sportType,
    attempt
  );
  const { ready, error: streamError, outstanding, refetch } = streamSync;

  // A missing activity could hold a faster effort, so a best read without it
  // is shown as a best and never as a PR.
  const settled = outstanding === 0;
  const view = useMemo(
    () => (performance ? toPerformanceView(performance.performances) : EMPTY_PERFORMANCE_VIEW),
    [performance]
  );
  const records = useMemo(
    () => (settled ? view.records : withoutRecordMarks(view.records)),
    [view, settled]
  );
  const bests = useMemo<DirectionBests>(
    () => ({
      forward: view.bestForwardRecord,
      reverse: view.bestReverseRecord,
      forwardIsPr: settled && (performance?.bestForwardIsRecord ?? false),
      reverseIsPr: settled && (performance?.bestReverseIsRecord ?? false),
      forwardIsRecent: settled && (performance?.bestForwardIsRecentRecord ?? false),
      reverseIsRecent: settled && (performance?.bestReverseIsRecentRecord ?? false),
    }),
    [view, performance, settled]
  );

  const refetchStreams = useCallback(() => {
    retry();
    refetch();
  }, [retry, refetch]);

  const sectionError = status.kind === 'failed' ? status.error : undefined;

  return {
    records,
    bests,
    isLoading: !ready,
    sectionError,
    retrySection: retry,
    streamsError:
      sectionError === undefined ? (streamError ?? performanceError ?? undefined) : undefined,
    refetchStreams,
  };
}
