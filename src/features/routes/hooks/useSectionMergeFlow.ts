import { useCallback, useRef } from 'react';
import { router } from 'expo-router';
import type { FfiMergeCandidate } from 'veloqrs';

import { useSheetOpener } from '@/shared/app/sheetRequest';
import {
  type MergeConfirmSheetInput,
  type MergeConfirmSheetResult,
  type MergeSectionInfo,
} from '../lib/mergeSheets';
import { useMergeSections } from './useMergeSections';

interface UseSectionMergeFlowArgs {
  section: (Omit<MergeSectionInfo, 'name'> & { name?: string | undefined }) | null | undefined;
  candidates: FfiMergeCandidate[];
}

/**
 * Starts the merge of a section into one of its candidates. One merge sheet opens, holding the
 * candidates to choose from, and a dismissal ends the flow with nothing merged. A merge that leaves
 * another section standing moves to it.
 */
export function useSectionMergeFlow({
  section,
  candidates,
}: UseSectionMergeFlowArgs): () => Promise<void> {
  const openSheet = useSheetOpener();
  const { merge } = useMergeSections();
  const running = useRef(false);

  return useCallback(async () => {
    if (!section || candidates.length === 0 || running.current) return;
    running.current = true;
    try {
      const confirmation = await openSheet<MergeConfirmSheetInput, MergeConfirmSheetResult>(
        'sheets/merge-confirm',
        {
          primary: {
            id: section.id,
            name: section.name ?? section.id,
            sportTypes: section.sportTypes,
            visitCount: section.visitCount,
            distanceMeters: section.distanceMeters,
          },
          candidates,
        }
      );
      if (confirmation.kind !== 'selected') return;
      const survivor = await merge(confirmation.value.primaryId, confirmation.value.secondaryId);
      if (survivor && survivor !== section.id) router.replace(`/section/${survivor}`);
    } finally {
      running.current = false;
    }
  }, [section, candidates, openSheet, merge]);
}
