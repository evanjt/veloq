import { FfiCallKind, validateCredentials } from 'veloqrs';

import { releasePushRegistration, useAuthStore } from '@/shared/app/AuthStore';
import { isGarminAthleteId } from '@/shared/app/storedSession';
import { formatClockOrDate } from '@/shared/format/format';

/** What became of a key offered to a live session. */
type ReplaceApiKeyOutcome =
  | { kind: 'replaced' }
  | { kind: 'rejected' }
  | { kind: 'unreachable' }
  | { kind: 'busy'; retryAtMs: number | null };

/**
 * Swaps the session's credential for an API key, or adds one to a Garmin or files session, with the session left running.
 * The key is checked with intervals.icu first and nothing is stored until it
 * passes, so a key that fails, or that belongs to another athlete than the one
 * signed in, changes nothing: the session, its token and the library stay as
 * they were. Only an accepted key reaches `setCredentials`, which replaces the
 * stored token in place, after this device's push registration is released.
 */
export async function replaceApiKey(apiKey: string): Promise<ReplaceApiKeyOutcome> {
  const key = apiKey.trim();
  if (!key) return { kind: 'rejected' };
  const check = await validateCredentials('api_key', key);
  if (check.kind === FfiCallKind.RateLimited) {
    return { kind: 'busy', retryAtMs: check.retryAtMs ?? null };
  }
  if (check.kind !== FfiCallKind.Ok || !check.id) {
    return { kind: check.status === 401 ? 'rejected' : 'unreachable' };
  }
  const store = useAuthStore.getState();
  // A Garmin or files session holds no intervals.icu athlete to compare with.
  const heldAthlete = isGarminAthleteId(store.athleteId) ? null : store.athleteId;
  if (heldAthlete && check.id !== heldAthlete) return { kind: 'rejected' };
  // The push registration is proved by the OAuth token, which the key replaces, and a release
  // asked after the swap finds an API-key session and sends nothing. It is best effort: a failed
  // release is recorded for the launch retry and never blocks the swap.
  if (store.authMethod === 'oauth') await releasePushRegistration({ credentialEnds: true });
  await store.setCredentials(key, check.id);
  return { kind: 'replaced' };
}

/** The wait a busy answer names, as the athlete reads it. */
export function busyTime(retryAtMs: number): string {
  return formatClockOrDate(retryAtMs);
}
