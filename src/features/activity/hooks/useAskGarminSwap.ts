import { useTranslation } from 'react-i18next';
import { FfiSwapState } from 'veloqrs';

import { usePermissionUpgrade, useWriteAccessMissing } from '@/features/recording';
import { confirmAction } from '@/shared/ui/dialog';

/**
 * The tap on a swap: a sign-in without write access asks for it first, and the
 * swap goes ahead only once it is granted and the athlete has confirmed. A
 * fillable activity keeps no earlier file, so its confirmation says there is
 * nothing to undo.
 */
export function useAskGarminSwap(swap: () => void, state?: FfiSwapState) {
  const { t } = useTranslation();
  const writeAccessMissing = useWriteAccessMissing();
  const {
    upgradePermissions,
    isUpgrading,
    error: upgradeError,
    offersApiKey,
  } = usePermissionUpgrade();

  const askToSwap = async () => {
    if (writeAccessMissing) {
      const { granted } = await upgradePermissions();
      if (!granted) return;
    }
    confirmAction({
      title: t('activity.garminSwap.confirmTitle'),
      message: t(
        state === FfiSwapState.Fillable
          ? 'activity.garminSwap.confirmStub'
          : 'activity.garminSwap.confirmMessage'
      ),
      confirmLabel: t('activity.garminSwap.button'),
      cancelLabel: t('common.cancel'),
      onConfirm: swap,
    });
  };

  return { askToSwap, isUpgrading, upgradePermissions, upgradeError, offersApiKey };
}
