/**
 * Section query delegates (read-only).
 *
 * Pure read operations over sections: CRUD list/get, polylines, performances,
 * calendar summaries, reference info, nearby/merge candidates, matching
 * queries, indicators, encounters, and trace extraction.
 * No mutations emitted from this module.
 */

import { validateId } from '../../conversions';
import type {
  FfiSection,
  FfiNamedCorridor,
  FfiSectionDetailData,
  FfiSectionHistoryEvent,
  FfiSectionPerformanceData,
  FfiWorkoutSection,
  SectionSummary,
  FfiSectionChartData,
  FfiSectionArea,
} from '../../generated/veloqrs';
import { FfiPerformanceSubject } from '../../generated/veloqrs';
import type { DelegateHost } from '../host';
import { present } from '../optional';

/**
 * Total section count without deserializing section blobs. Cheap alternative
 * to `getSectionSummaries().totalCount` for callers
 * that only need to test emptiness or show a count. Backed by
 * `SectionManager.get_count`.
 */
export function getSectionCount(host: DelegateHost): number {
  if (!host.ready) return 0;
  return host.timed('getSectionCount', () => host.engine.sections().getCount());
}

export function getSectionSummaries(
  host: DelegateHost,
  sportType?: string
): { totalCount: number; summaries: SectionSummary[] } {
  if (!host.ready) return { totalCount: 0, summaries: [] };
  return host.timed('getSectionSummaries', () =>
    host.engine.sections().getSummaries(present({ sportType }), undefined)
  );
}

/**
 * The riding area and first-band place of each section asked for, in the order asked. A section
 * the engine does not hold is left out.
 */
export function getSectionAreas(host: DelegateHost, sectionIds: string[]): FfiSectionArea[] {
  if (!host.ready || sectionIds.length === 0) return [];
  return host.timed('getSectionAreas', () => host.engine.sections().areas(sectionIds));
}

/**
 * Every named corridor with its current resolution, dormant ones included
 * (sectionId is undefined while no visible section covers the named ground).
 */
export function getNamedCorridors(host: DelegateHost): FfiNamedCorridor[] {
  if (!host.ready) return [];
  return host.timed('getNamedCorridors', () => host.engine.sections().getNamedCorridors());
}

export type SectionSortKey = 'visits' | 'distance' | 'name';

/**
 * Filtered + sorted section summaries in a single FFI call. Visit-count
 * threshold and sort key are applied in Rust so `useSectionSummaries` /
 * `useFrequentSections` stop re-iterating in TS.
 */
export function getFilteredSectionSummaries(
  host: DelegateHost,
  sportType: string | undefined,
  minVisits: number,
  sortKey: SectionSortKey
): { totalCount: number; summaries: SectionSummary[] } {
  if (!host.ready) return { totalCount: 0, summaries: [] };
  return host.timed('getFilteredSectionSummaries', () =>
    host.engine.sections().getSummaries(present({ sportType, minVisits }), sortKey)
  );
}

export function getSectionById(host: DelegateHost, sectionId: string): FfiSection | null {
  if (!host.ready) return null;
  validateId(sectionId, 'section ID');
  return host.timed('getSectionById', () => host.engine.sections().getById(sectionId)) ?? null;
}

export type { FfiWorkoutSection } from '../../generated/veloqrs';

export function getWorkoutSections(
  host: DelegateHost,
  sportType: string,
  limit: number
): FfiWorkoutSection[] {
  if (!host.ready) return [];
  return host.timed('getWorkoutSections', () =>
    host.engine.sections().getWorkoutSections(sportType, limit)
  );
}
export type { FfiSectionChartData };
export type { FfiSectionChartPoint } from '../../generated/veloqrs';

/**
 * Get the representative activity's full GPS track for section expansion.
 * Returns the track as delta+varint encoded coords + section start/end indices.
 */
export function getSectionExtensionTrack(
  host: DelegateHost,
  sectionId: string
): {
  activityId: string;
  encodedTrack: ArrayBuffer;
  sectionStartIdx: number;
  sectionEndIdx: number;
} | null {
  if (!host.ready) return null;
  validateId(sectionId, 'section ID');
  return host.timed('getSectionExtensionTrack', () => {
    const result = host.engine.sections().getExtensionTrack(sectionId);
    return {
      activityId: result.activityId,
      encodedTrack: result.encodedTrack,
      sectionStartIdx: result.sectionStartIdx,
      sectionEndIdx: result.sectionEndIdx,
    };
  });
}

/**
 * The version of the line a section holds now, 0 when none is stored. A trim
 * of the stored line sends it back, and the engine refuses the trim when a
 * detection has replaced the line since.
 */
export function getLineVersion(host: DelegateHost, sectionId: string): number {
  if (!host.ready) return 0;
  validateId(sectionId, 'section ID');
  return host.timed('getLineVersion', () => host.engine.sections().getLineVersion(sectionId));
}

export function getExcludedActivityIds(host: DelegateHost, sectionId: string): string[] {
  if (!host.ready) return [];
  return host.timed('getExcludedActivityIds', () =>
    host.engine.sections().getExcludedActivities(sectionId)
  );
}

/**
 * The section's change ledger, oldest first, as the history card lists it. The
 * detail read carries only how many rows that is.
 */
export function getSectionHistory(host: DelegateHost, sectionId: string): FfiSectionHistoryEvent[] {
  if (!host.ready || !sectionId) return [];
  validateId(sectionId, 'section ID');
  return host.timed('getSectionHistory', () => host.engine.sections().getHistory(sectionId));
}

/**
 * The section detail reads that do not depend on time streams: the section,
 * its merge candidates, exclusions, bounds state, per-activity
 * metrics and signatures, and the streams still to be fetched.
 */
export function getSectionDetailData(
  host: DelegateHost,
  sectionId: string
): FfiSectionDetailData | undefined {
  if (!host.ready || !sectionId) return undefined;
  return host.timed('getSectionDetailData', () => host.engine.sections().getDetailData(sectionId));
}

/**
 * The section detail reads that need lap times. Call once the streams named
 * by `getSectionDetailData` have landed.
 */
export function getSectionDetailPerformance(
  host: DelegateHost,
  sectionId: string,
  timeRangeDays: number,
  sportFilter?: string,
  highlightActivityId?: string
): FfiSectionPerformanceData | undefined {
  if (!host.ready || !sectionId) return undefined;
  return host.timed('getSectionDetailPerformance', () =>
    host.engine
      .sections()
      .getDetailPerformance(sectionId, timeRangeDays, sportFilter, highlightActivityId)
  );
}

/**
 * The same read with the delta curves computed, on a Rust thread. Rejects with
 * the engine's message when the read fails.
 */
export async function loadSectionDetailPerformance(
  host: DelegateHost,
  sectionId: string,
  timeRangeDays: number,
  sportFilter?: string,
  highlightActivityId?: string
): Promise<FfiSectionPerformanceData | undefined> {
  if (!host.ready || !sectionId) return undefined;
  return host.timedAsync('loadSectionDetailPerformance', () =>
    host.engine
      .sections()
      .loadDetailPerformance(
        FfiPerformanceSubject.Section,
        sectionId,
        timeRangeDays,
        sportFilter,
        highlightActivityId
      )
  );
}
