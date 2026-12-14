import { FfiSourceKind, FfiSyncErrorReason, settings } from 'veloqrs';

/** Thrown by a platform read the phone refused because the athlete withdrew its permission. */
export class HealthPermissionWithdrawn extends Error {
  constructor() {
    super('The health permission was withdrawn');
    this.name = 'HealthPermissionWithdrawn';
  }
}

/** The reason a failed read is stamped with: the withdrawn permission, or Internal. */
export function healthReadReason(error: unknown): FfiSyncErrorReason {
  return error instanceof HealthPermissionWithdrawn
    ? FfiSyncErrorReason.PermissionWithdrawn
    : FfiSyncErrorReason.Internal;
}

/**
 * Record on the source's row how its read ended: a success when `error` is
 * absent, the reason the error maps to otherwise. A stamp the engine cannot take
 * is dropped, since it must never fail the read it reports.
 */
export function stampHealthSource(
  kind: FfiSourceKind.HealthConnect | FfiSourceKind.AppleHealth,
  failure?: { error: unknown }
): void {
  try {
    settings.stampSource(kind, failure ? healthReadReason(failure.error) : null);
  } catch {
    // empty-on-error: the stamp is a report, and the next read stamps again.
  }
}
