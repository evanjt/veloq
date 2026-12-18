import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { endSession } from '@/features/auth';
import { useUploadPermissionStore } from '@/features/recording/light';
import { useSyncDateRange } from '@/shared/app/SyncDateRangeStore';
import { inform } from '@/shared/ui/dialog';

/**
 * The one path that ends the session, shared by every account row that signs out. `clearAll`
 * also wipes the library; a failure reports itself and leaves the session as it was.
 */
export function useEndSession() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const resetSyncDateRange = useSyncDateRange((s) => s.reset);

  return async (clearAll: boolean) => {
    try {
      await endSession(
        {
          queryClient,
          resetSyncDateRange,
          resetUploadPermission: () => useUploadPermissionStore.getState().reset(),
        },
        clearAll
      );
    } catch {
      inform({ title: t('alerts.disconnectFailedTitle'), message: t('alerts.failedToDisconnect') });
    }
  };
}
