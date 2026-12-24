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
const SYNC_ERROR_REASON_KEY = {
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

/** The i18next key a source's name is held under. */
export type SourceNameKey = (typeof SOURCE_NAME_KEY)[FfiSourceKind];

/** Whether an engine-given key is one of the source name keys, so `t` can take it. */
export function isSourceNameKey(key: string | undefined): key is SourceNameKey {
  return key !== undefined && (Object.values(SOURCE_NAME_KEY) as string[]).includes(key);
}

/** The kind a stored source word names, none for a word that names no connector. */
export function sourceKindOfWord(word: string): FfiSourceKind | undefined {
  switch (word) {
    case 'intervals':
      return FfiSourceKind.Intervals;
    case 'garmin':
      return FfiSourceKind.Garmin;
    case 'files':
      return FfiSourceKind.Files;
    case 'phone':
      return FfiSourceKind.Phone;
    case 'health_connect':
      return FfiSourceKind.HealthConnect;
    case 'apple_health':
      return FfiSourceKind.AppleHealth;
    default:
      return undefined;
  }
}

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
