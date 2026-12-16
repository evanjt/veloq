import { i18n } from '@/i18n';
import { onSettingRefused } from '@/shared/storage/settingsStorage';
import { NOTICE_LONG_MS, showNotice } from '@/shared/ui/Notice';

/** Say on screen that a setting could not be stored. Returns the unsubscribe. */
export function watchRefusedSettings(): () => void {
  return onSettingRefused(() => {
    showNotice({ message: i18n.t('common.settingNotSaved'), duration: NOTICE_LONG_MS });
  });
}
