import { useState, useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { switchToApiKeySignIn } from '@/features/auth';
import { useUploadPermissionStore } from '@/features/recording/stores/UploadPermissionStore';
import { useSyncDateRange } from '@/shared/app/SyncDateRangeStore';

interface UseSwitchToApiKey {
  /** Signs out keeping the library and opens the API key form on the login screen. */
  switchToApiKey: () => Promise<void>;
  /** Why the last switch failed, or null. */
  error: string | null;
}

/**
 * The API key route for a prompt whose sign-in service cannot be reached. Every
 * prompt that offers it takes the sign-out wiring from here, so the session
 * ends the same way wherever the athlete chose it.
 */
export function useSwitchToApiKey(): UseSwitchToApiKey {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const resetSyncDateRange = useSyncDateRange((s) => s.reset);
  const [error, setError] = useState<string | null>(null);

  const switchToApiKey = useCallback(async () => {
    setError(null);
    try {
      await switchToApiKeySignIn({
        queryClient,
        resetSyncDateRange,
        resetUploadPermission: () => useUploadPermissionStore.getState().reset(),
      });
    } catch {
      setError(t('alerts.failedToDisconnect'));
    }
  }, [queryClient, resetSyncDateRange, t]);

  return { switchToApiKey, error };
}
