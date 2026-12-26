import { FfiJobFailureReason } from 'veloqrs';

/**
 * The route token of each failure reason the engine names, and the plain sentence
 * that says it. A token a route carries that is not listed reads as the last one.
 */
export const JOB_ERROR_REASONS = {
  offline: { reason: FfiJobFailureReason.Offline, key: 'backgroundJobs.errors.reason.offline' },
  serverRefused: {
    reason: FfiJobFailureReason.ServerRefused,
    key: 'backgroundJobs.errors.reason.serverRefused',
  },
  signInExpired: {
    reason: FfiJobFailureReason.SignInExpired,
    key: 'backgroundJobs.errors.reason.signInExpired',
  },
  notFound: { reason: FfiJobFailureReason.NotFound, key: 'backgroundJobs.errors.reason.notFound' },
  noTrack: { reason: FfiJobFailureReason.NoTrack, key: 'backgroundJobs.errors.reason.noTrack' },
  tooShort: { reason: FfiJobFailureReason.TooShort, key: 'backgroundJobs.errors.reason.tooShort' },
  unreadableFile: {
    reason: FfiJobFailureReason.UnreadableFile,
    key: 'backgroundJobs.errors.reason.unreadableFile',
  },
  notActivity: { reason: FfiJobFailureReason.NotActivity, key: 'importReasons.notActivity' },
  route: { reason: FfiJobFailureReason.Route, key: 'importReasons.route' },
  changedSinceScan: {
    reason: FfiJobFailureReason.ChangedSinceScan,
    key: 'importReasons.changedSinceScan',
  },
  leftOut: { reason: FfiJobFailureReason.LeftOut, key: 'importReasons.leftOut' },
  didNotDecode: { reason: FfiJobFailureReason.DidNotDecode, key: 'importReasons.didNotDecode' },
  encrypted: { reason: FfiJobFailureReason.Encrypted, key: 'importReasons.encrypted' },
  tooLarge: { reason: FfiJobFailureReason.TooLarge, key: 'importReasons.tooLarge' },
  unsupportedFormat: {
    reason: FfiJobFailureReason.UnsupportedFormat,
    key: 'importReasons.unsupportedFormat',
  },
  storageFull: {
    reason: FfiJobFailureReason.StorageFull,
    key: 'backgroundJobs.errors.reason.storageFull',
  },
  permissionWithdrawn: {
    reason: FfiJobFailureReason.PermissionWithdrawn,
    key: 'backgroundJobs.errors.reason.permissionWithdrawn',
  },
  other: { reason: FfiJobFailureReason.Other, key: 'backgroundJobs.errors.reason.other' },
} as const;

type JobErrorToken = keyof typeof JOB_ERROR_REASONS;

/** The token a reason travels as in a route. */
export function jobErrorToken(reason: FfiJobFailureReason): JobErrorToken {
  const found = (Object.keys(JOB_ERROR_REASONS) as JobErrorToken[]).find(
    (token) => JOB_ERROR_REASONS[token].reason === reason
  );
  return found ?? 'other';
}

/** The reason a route's token names; any other token is the unnamed cause. */
export function jobErrorFromToken(token: string): (typeof JOB_ERROR_REASONS)[JobErrorToken] {
  return Object.hasOwn(JOB_ERROR_REASONS, token)
    ? JOB_ERROR_REASONS[token as JobErrorToken]
    : JOB_ERROR_REASONS.other;
}
