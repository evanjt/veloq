import { FfiRunEnd_Tags, type FfiRunEnd } from 'veloqrs';
import type { TFunction } from 'i18next';

import { JOB_ERROR_REASONS, jobErrorToken } from './jobErrorReasons';

/** The sentence for each way a run ends that carries no failure reason. */
const END_KEYS = {
  [FfiRunEnd_Tags.Finished]: 'backgroundJobs.run.end.finished',
  [FfiRunEnd_Tags.DayShareSpent]: 'backgroundJobs.run.end.dayShareSpent',
  [FfiRunEnd_Tags.ServerWait]: 'backgroundJobs.run.end.serverWait',
  [FfiRunEnd_Tags.Offline]: 'backgroundJobs.run.end.offline',
  [FfiRunEnd_Tags.Stopped]: 'backgroundJobs.run.end.stopped',
  [FfiRunEnd_Tags.AppClosed]: 'backgroundJobs.run.end.appClosed',
  [FfiRunEnd_Tags.OutOfReach]: 'backgroundJobs.run.end.outOfReach',
  [FfiRunEnd_Tags.StorageFull]: 'backgroundJobs.run.end.storageFull',
} as const satisfies Record<Exclude<FfiRunEnd_Tags, FfiRunEnd_Tags.Error>, string>;

/** Why a run ended, in a sentence. A run from before the engine kept it says so. */
export function runEndLine(t: TFunction, end: FfiRunEnd | undefined): string {
  if (end === undefined) return t('backgroundJobs.run.end.unknown');
  if (end.tag === FfiRunEnd_Tags.Error) {
    const reason = JOB_ERROR_REASONS[jobErrorToken(end.inner.reason)].key;
    return t('backgroundJobs.run.end.error', { reason: t(reason) });
  }
  return t(END_KEYS[end.tag]);
}

/** What a run left for a later one, or null when the run did not say. */
export function runLeftLine(t: TFunction, left: number | undefined): string | null {
  if (left === undefined) return null;
  return left === 0
    ? t('backgroundJobs.run.leftNone')
    : t('backgroundJobs.run.left', { count: left });
}
