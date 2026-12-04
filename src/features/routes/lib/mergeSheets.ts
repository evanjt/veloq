import type { FfiMergeCandidate } from 'veloqrs';

export interface MergeSectionInfo {
  id: string;
  name: string;
  /** Every sport that has taken the section. */
  sportTypes: readonly string[];
  visitCount: number;
  distanceMeters: number;
}

/**
 * The merge sheet holds the section and the sections it could merge with. One candidate is merged
 * without a choice; several are listed and the athlete picks one before Merge is enabled.
 */
export interface MergeConfirmSheetInput {
  primary: MergeSectionInfo;
  candidates: readonly FfiMergeCandidate[];
}

/** The merge sheet is answered with the section to keep and the one merged into it. */
export interface MergeConfirmSheetResult {
  primaryId: string;
  secondaryId: string;
}
