import { useMemo } from 'react';
import { RANGE_DAYS, type SectionTimeRange } from '../constants';
import { portionActivityIds } from '../lib/sectionFacts';
import { useSectionDetailData, useSectionDetailPerformance } from './useSectionDetailData';
import { useSectionTimeStreamSync } from './useSectionPerformances';

/**
 * The reads a section card on the sheet makes: the section detail, the time
 * streams its portion still owes, and the performance read for the range and
 * sport once those streams are in.
 */
export function useSectionCardReads(
  id: string,
  range: SectionTimeRange,
  sport: string | undefined,
  refreshKey: number
) {
  const { data: detail, status } = useSectionDetailData(id, refreshKey);
  const activityIds = useMemo(() => portionActivityIds(detail?.section), [detail]);
  const streamSync = useSectionTimeStreamSync(activityIds, detail?.missingTimeStreamIds);
  const { data: performance, error: performanceError } = useSectionDetailPerformance(
    id,
    RANGE_DAYS[range],
    sport,
    streamSync.ready,
    refreshKey
  );
  return { detail, status, streamSync, performance, performanceError };
}
