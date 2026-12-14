/**
 * The line that names why the last sync failed.
 *
 * The engine's own message is never what an athlete reads. It is written in
 * English, in the engine's vocabulary, and it changes whenever a message is
 * reworded. The engine classifies the failure instead, and the reason it hands
 * over picks a translated line. The sync banner and the empty feed both name
 * the failure, so they read it from this one table.
 */

import type { TFunction } from 'i18next';
import { FfiSourceKind, FfiSyncErrorReason, type FfiSourceFailure } from 'veloqrs';

/** The line each reason names. Written out so the key type checks. */
export const SYNC_ERROR_REASON_KEY = {
  [FfiSyncErrorReason.Unauthorized]: 'emptyState.syncError.reason.unauthorized',
  [FfiSyncErrorReason.RateLimited]: 'emptyState.syncError.reason.rateLimited',
  [FfiSyncErrorReason.Server]: 'emptyState.syncError.reason.server',
  [FfiSyncErrorReason.Network]: 'emptyState.syncError.reason.network',
  [FfiSyncErrorReason.Storage]: 'emptyState.syncError.reason.storage',
  [FfiSyncErrorReason.NotConfigured]: 'emptyState.syncError.reason.notConfigured',
  [FfiSyncErrorReason.Internal]: 'emptyState.syncError.reason.internal',
  [FfiSyncErrorReason.EngineClosed]: 'emptyState.syncError.reason.engineClosed',
  [FfiSyncErrorReason.StorageFull]: 'emptyState.syncError.reason.storageFull',
  [FfiSyncErrorReason.PermissionWithdrawn]: 'emptyState.syncError.reason.permissionWithdrawn',
} as const satisfies Record<FfiSyncErrorReason, string>;

/** The name each source answers to, the same one the Sources list prints. */
export const SOURCE_NAME_KEY = {
  [FfiSourceKind.Intervals]: 'sources.kind.intervals',
  [FfiSourceKind.Garmin]: 'sources.kind.garmin',
  [FfiSourceKind.Files]: 'sources.kind.files',
  [FfiSourceKind.Phone]: 'sources.kind.phone',
  [FfiSourceKind.HealthConnect]: 'sources.kind.healthConnect',
  [FfiSourceKind.AppleHealth]: 'sources.kind.appleHealth',
} as const satisfies Record<FfiSourceKind, string>;

/**
 * The translated line for one failed source, naming the source. A reason the
 * bundle has no line for, which an engine newer than the bundle can send, reads
 * as Internal. The engine's stored message is never an input.
 */
export function syncErrorLine(
  t: TFunction,
  kind: FfiSourceKind,
  reason: FfiSyncErrorReason
): string {
  const key = SYNC_ERROR_REASON_KEY[reason] ?? SYNC_ERROR_REASON_KEY[FfiSyncErrorReason.Internal];
  return t(key, { source: t(SOURCE_NAME_KEY[kind]) });
}

/** What an athlete can do about a failed source, by where it takes them. */
export type FailureAction = 'signIn' | 'garminConnector' | 'sources' | 'freeSpace' | 'retry';

/**
 * The next step for one failed source. A refused credential is fixed where the
 * credential is entered, which differs by source; a withdrawn platform
 * permission is granted from Sources; a full device offers its own screen; any
 * other failure is retried.
 */
export function failureAction(failure: FfiSourceFailure): FailureAction {
  switch (failure.reason) {
    case FfiSyncErrorReason.StorageFull:
      return 'freeSpace';
    case FfiSyncErrorReason.PermissionWithdrawn:
      return 'sources';
    case FfiSyncErrorReason.Unauthorized:
    case FfiSyncErrorReason.NotConfigured:
      if (failure.kind === FfiSourceKind.Intervals) return 'signIn';
      if (failure.kind === FfiSourceKind.Garmin) return 'garminConnector';
      return 'sources';
    default:
      return 'retry';
  }
}
