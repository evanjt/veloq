import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { FfiCallKind, validateCredentials } from 'veloqrs';

import { clearAuthOnly } from '@/shared/storage';
import { clearLibraryForSignIn, signInFailureKey } from '@/features/auth/lib/libraryWipe';
import { resolveLoginLibrary } from '@/features/auth/lib/loginLibrary';
import { useSyncDateRange } from '@/shared/app/SyncDateRangeStore';
import { useAuthStore } from '@/shared/app/AuthStore';
import { formatClockOrDate } from '@/shared/format/format';
import { useNetwork } from '@/shared/app/NetworkContext';
import { useReconnect } from '@/shared/app/useRetryTriggers';
import {
  clearPendingApiKey,
  readPendingApiKey,
  savePendingApiKey,
  signInPlan,
} from '@/features/auth/lib/pendingSignIn';

/** What became of a sign-in attempt. */
type SignInOutcome = 'signedIn' | 'rejected' | 'unreachable' | 'noConnection' | 'refused';

interface UseApiKeyLoginParams {
  setError: (message: string | null) => void;
}

export function useApiKeyLogin({ setError }: UseApiKeyLoginParams) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const resetSyncDateRange = useSyncDateRange((state) => state.reset);
  const setCredentials = useAuthStore((state) => state.setCredentials);

  const [isApiKeyLoading, setIsApiKeyLoading] = useState(false);
  const [queuedMessage, setQueuedMessage] = useState<string | null>(null);
  const [pendingRetryRun, setPendingRetryRun] = useState(0);
  const { isOnline, hasReading } = useNetwork();
  const pendingReadRef = useRef(false);
  const pendingValidationRef = useRef(false);
  const pendingRetryRef = useRef(false);
  const pendingGenerationRef = useRef(0);

  /**
   * What became of an attempt: `unreachable` and `noConnection` keep a held
   * key, since the server never said anything about it. `noConnection` is the
   * call failing in transit, which a caller with no network reading yet reads
   * as an offline start.
   */
  const signIn = useCallback(
    async (apiKey: string): Promise<SignInOutcome> => {
      setIsApiKeyLoading(true);
      setError(null);

      try {
        // Checked against /athlete/me without being stored, so a rejected key
        // never becomes the credential the app syncs with.
        //
        // Not through the engine: the layout opens one only once the athlete is
        // authenticated, so on a fresh install there is no engine here and the
        // engine-object form answered "unavailable", which this screen rendered
        // as a connection failure for a perfectly good key.
        const check = await validateCredentials('api_key', apiKey.trim());
        if (check.kind === FfiCallKind.RateLimited) {
          // The service is refusing for quota, which says nothing about the key.
          // The key stays held, as it does for any refusal that is not a 401.
          setError(
            check.retryAtMs == null
              ? t('login.intervalsBusyShortly')
              : t('login.intervalsBusy', { time: formatClockOrDate(check.retryAtMs) })
          );
          return 'unreachable';
        }
        if (check.kind !== FfiCallKind.Ok || !check.id) {
          // Only a 401 says anything about the key. Any other answer, a 5xx included,
          // is the server not answering, so the line must not send the athlete to recheck the key.
          const rejected = check.status === 401;
          setError(rejected ? t('login.invalidApiKey') : t('login.intervalsUnreachable'));
          if (rejected) await clearPendingApiKey();
          return rejected ? 'rejected' : 'noConnection';
        }

        // Account-identity check. Engine holds at most one account at a time,
        // so a different incoming athlete means we must wipe cached data
        // before letting the new identity in. Same-account login keeps data
        // for instant resume; the query cache is cleared and the profile stays
        // hidden while signed out.
        const incomingId = check.id;
        const outcome = await resolveLoginLibrary(incomingId);
        if (outcome === 'refused') {
          await clearPendingApiKey();
          setIsApiKeyLoading(false);
          return 'refused';
        }
        if (outcome === 'keep') {
          await clearAuthOnly(queryClient);
        } else {
          await clearLibraryForSignIn(queryClient);
        }
        resetSyncDateRange();
        await setCredentials(apiKey.trim(), incomingId);
        await clearPendingApiKey();
        // The root layout takes the athlete in once the library's identity is settled.
        return 'signedIn';
      } catch (error) {
        setError(t(signInFailureKey(error, 'login.intervalsUnreachable')));
        return 'unreachable';
      } finally {
        setIsApiKeyLoading(false);
      }
    },
    [t, queryClient, resetSyncDateRange, setCredentials, setError]
  );

  const handleApiKeyLogin = useCallback(
    async (apiKey: string) => {
      switch (signInPlan(isOnline, apiKey)) {
        case 'empty':
          setError(t('login.apiKeyRequired'));
          return;
        case 'queue':
          // Held, not signed in. The check that would refuse it, and the
          // athlete-identity check that guards the cached library run on return.
          pendingGenerationRef.current += 1;
          await savePendingApiKey(apiKey);
          setError(null);
          setQueuedMessage(t('login.queuedOffline'));
          return;
        case 'validate':
          setQueuedMessage(null);
          // `isOnline` is a seed until the first reading, so a check that
          // cannot connect then is an offline start, not a server fault: the
          // key is held for the reading or the reconnect to check.
          if ((await signIn(apiKey)) === 'noConnection' && !hasReading) {
            pendingGenerationRef.current += 1;
            await savePendingApiKey(apiKey);
            setError(null);
            setQueuedMessage(t('login.queuedOffline'));
          }
      }
    },
    [isOnline, hasReading, signIn, setError, t]
  );

  const validatePending = useCallback(async () => {
    if (pendingValidationRef.current) {
      pendingRetryRef.current = true;
      return;
    }
    pendingValidationRef.current = true;
    const generation = pendingGenerationRef.current;
    try {
      const pending = await readPendingApiKey();
      if (!pending || generation !== pendingGenerationRef.current) return;
      if (!isOnline) {
        setQueuedMessage(t('login.queuedOffline'));
        return;
      }
      setQueuedMessage(null);
      const outcome = await signIn(pending);
      // The check cleared the notice before it ran. A key the server could not answer for stays
      // held, so show the notice and its discard button again, unless the athlete discarded it.
      if (
        (outcome === 'noConnection' || outcome === 'unreachable') &&
        generation === pendingGenerationRef.current
      ) {
        setQueuedMessage(t('login.queuedOffline'));
      }
    } finally {
      pendingValidationRef.current = false;
      if (pendingRetryRef.current) {
        pendingRetryRef.current = false;
        setPendingRetryRun((previous) => previous + 1);
      }
    }
  }, [isOnline, signIn, t]);

  useEffect(() => {
    if (pendingReadRef.current) return;
    pendingReadRef.current = true;
    void validatePending();
  }, [validatePending]);

  useEffect(() => {
    if (pendingRetryRun) void validatePending();
  }, [pendingRetryRun, validatePending]);

  // The radio came back, so the key that was typed without one gets the check
  // it never had. A key the server refuses is dropped rather than retried for
  // ever; one the server could not answer for at all stays held.
  useReconnect(() => {
    void validatePending();
  });

  // A first reading of online is no reconnect edge, since `isOnline` was
  // already true, so a key held through the seed is checked here.
  const hadReadingRef = useRef(hasReading);
  useEffect(() => {
    if (hasReading && !hadReadingRef.current && isOnline) void validatePending();
    hadReadingRef.current = hasReading;
  }, [hasReading, isOnline, validatePending]);

  const discardQueuedKey = useCallback(async () => {
    pendingGenerationRef.current += 1;
    await clearPendingApiKey();
    setQueuedMessage(null);
  }, []);

  return { handleApiKeyLogin, isApiKeyLoading, queuedMessage, discardQueuedKey };
}
