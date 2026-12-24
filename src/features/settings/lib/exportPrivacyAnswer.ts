import type { TFunction } from 'i18next';
import { settings } from 'veloqrs';
import { writeSettingsNow } from '@/shared/storage/settingsStorage';
import { chooseAction } from '@/shared/ui/dialog';

const RADIUS_KEY = '__export_privacy_radius_m';
const HOME_CHOSEN_KEY = '__export_home_chosen';

/** Metres left out at each end when the athlete asks for the start and end to be left out. */
const LEAVE_OUT_RADIUS_M = '250';

/** Whether the athlete has said what an activity or route file shows of its start and end. */
function privacyAnswered(): boolean {
  try {
    return settings.getSetting(RADIUS_KEY) != null;
  } catch {
    // A read that fails is not an unanswered question: the engine refuses the file itself.
    return true;
  }
}

/**
 * Resolves once the athlete has said what an activity file shows of its start and end. It
 * answers at once when the choice is stored. Otherwise it asks, stores the choice and answers
 * true, or answers false when the question is dismissed or the choice cannot be stored. Every
 * activity file awaits this before it is built, so no path can send the whole track while the
 * question is open. The question is asked once: a stored answer is never asked again.
 */
export function awaitExportPrivacyAnswer(t: TFunction): Promise<boolean> {
  if (privacyAnswered()) return Promise.resolve(true);
  return new Promise<boolean>((resolve) => {
    chooseAction({
      title: t('export.privacyAskTitle'),
      message: t('export.privacyAskMessage'),
      cancelLabel: t('common.cancel'),
      onCancel: () => resolve(false),
      actions: [
        {
          label: t('export.privacyAskWhole'),
          onPress: () => resolve(writeSettingsNow({ [RADIUS_KEY]: '0' })),
        },
        {
          label: t('export.privacyAskLeaveOut'),
          onPress: () =>
            resolve(
              writeSettingsNow({ [RADIUS_KEY]: LEAVE_OUT_RADIUS_M, [HOME_CHOSEN_KEY]: '1' })
            ),
        },
      ],
    });
  });
}
