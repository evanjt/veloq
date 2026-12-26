/**
 * A section's change ledger, newest first, for the history card. The section
 * screen read carries only how many rows there are, since building each row's
 * line and rides is the work, so the card that lists them reads them itself.
 * `refreshKey` reads again after a revert or an unpin writes.
 */

import { useMemo } from 'react';
import { sections } from 'veloqrs';
import { attemptEngineRead } from '@/shared/native/engineError';
import { useEngineRead } from '@/shared/native/useEngineSubscription';
import type { SectionHistoryEvent } from './useSectionLedger';

const EMPTY: SectionHistoryEvent[] = [];

export function useSectionHistory(
  sectionId: string | undefined,
  refreshKey = 0
): SectionHistoryEvent[] {
  const read = useEngineRead(['sections', 'detectionApplied'], [refreshKey]);

  return useMemo(() => {
    if (!sectionId) return EMPTY;
    const result = read(() => attemptEngineRead(() => sections.getSectionHistory(sectionId)));
    // empty-on-error: the card keeps its versions and actions, and the screen read it opened on
    // already reported whether the section could be read at all.
    if (!result.ok) return EMPTY;
    return result.value
      .map((e) => ({
        id: Number(e.id),
        at: e.at,
        kind: e.kind,
        details: e.details ?? undefined,
        geometryVersion: e.geometryVersion == null ? null : Number(e.geometryVersion),
        quietCount: e.quietCount,
        quietFrom: e.quietFrom ?? undefined,
        quietTo: e.quietTo ?? undefined,
      }))
      .reverse();
  }, [sectionId, read]);
}
