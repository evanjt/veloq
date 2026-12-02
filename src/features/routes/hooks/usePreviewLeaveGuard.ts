import type { MutableRefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { useBackIntercept } from '@/shared/app/useBackIntercept';
import { chooseAction } from '@/shared/ui/dialog';

/**
 * Holds back while a preview has values the athlete has not applied, and asks
 * what to do with them. `decided` is set by the screen's own Keep or Discard,
 * so their exit goes through without a second question. `save` is null where
 * the screen cannot apply the values, which leaves Discard as the only exit.
 */
export function usePreviewLeaveGuard(
  dirty: boolean,
  decided: MutableRefObject<boolean>,
  save: ((carryOut: () => void) => void) | null
): void {
  const { t } = useTranslation();
  useBackIntercept(dirty, (carryOut) => {
    if (decided.current) {
      carryOut();
      return;
    }
    const discard = {
      label: t('common.discard'),
      destructive: true,
      onPress: () => {
        decided.current = true;
        carryOut();
      },
    };
    const saveAction = { label: t('common.save'), onPress: () => save?.(carryOut) };
    chooseAction({
      title: t('settings.previewLeaveTitle'),
      message: t('settings.previewLeaveMessage'),
      actions: save ? [discard, saveAction] : [discard],
      cancelLabel: t('common.keepEditing'),
    });
  });
}
