import { FfiRunPart } from 'veloqrs';
import type { FfiJobRunEntry } from 'veloqrs';
import type { ParseKeys, TFunction } from 'i18next';

import { formatFileSize } from '@/shared/format/format';

const PART_KEYS = {
  [FfiRunPart.Record]: 'backgroundJobs.run.part.record',
  [FfiRunPart.Activities]: 'backgroundJobs.run.part.activities',
  [FfiRunPart.Wellness]: 'backgroundJobs.run.part.wellness',
  [FfiRunPart.Ground]: 'backgroundJobs.run.part.ground',
  [FfiRunPart.Terrain]: 'backgroundJobs.run.part.terrain',
} as const satisfies Record<FfiRunPart, string>;

/** The phases the engine may name, each with its label. A name outside the list is not shown. */
const PHASE_KEYS: Record<string, ParseKeys> = {
  signatures: 'backgroundJobs.run.phase.signatures',
  grouping: 'backgroundJobs.run.phase.grouping',
  matching: 'backgroundJobs.run.phase.matching',
  writing: 'backgroundJobs.run.phase.writing',
  detection: 'backgroundJobs.run.phase.detection',
  refinement: 'backgroundJobs.run.phase.refinement',
  naming: 'backgroundJobs.run.phase.naming',
  rebuild: 'backgroundJobs.run.phase.rebuild',
};

/** The part a run took, or null for a job with one part and a run from before parts were kept. */
export function runPartLabel(t: TFunction, part: FfiRunPart | undefined): string | null {
  return part === undefined ? null : t(PART_KEYS[part]);
}

/** What a run wrote or fetched, or null when not recorded. */
export function runBytesLabel(bytes: number | bigint | undefined): string | null {
  return bytes === undefined ? null : formatFileSize(Number(bytes));
}

/** Where a run's time went, in the order it took the phases. */
export function runPhaseRows(
  t: TFunction,
  phases: FfiJobRunEntry['phases']
): { phase: string; label: string; millis: number }[] {
  return phases.flatMap(({ phase, millis }) => {
    const key = Object.hasOwn(PHASE_KEYS, phase) ? PHASE_KEYS[phase] : undefined;
    return key ? [{ phase, label: t(key), millis }] : [];
  });
}

/** The part and size of a run on one line, for its row in the history. */
export function runPartLine(t: TFunction, run: FfiJobRunEntry): string | null {
  const line = [runPartLabel(t, run.part), runBytesLabel(run.bytes)].filter(Boolean).join(' · ');
  return line === '' ? null : line;
}
