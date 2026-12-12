/**
 * The two engine writes the detection and grouping preview screens keep their trial values with.
 * They live apart from the parameter modules so that the Connect page, which reads those ranges
 * and holds no native module, imports nothing that loads one.
 */

import { detection, previewClient, type FfiSectionConfig } from 'veloqrs';

import type { GroupingParams } from './groupingParams';

/**
 * Stores the section config the preview and the saved detection both read. The engine refuses a
 * write it cannot keep by throwing, which the caller catches.
 */
export function saveSectionConfig(config: FfiSectionConfig): void {
  previewClient.setSectionConfig(config);
}

/** Stores the two grouping knobs the regroup then runs at. The caller starts the regroup. */
export function saveMatchStrictness(params: GroupingParams): void {
  detection.setMatchStrictness(params.minMatchPercentage, params.endpointThreshold);
}
