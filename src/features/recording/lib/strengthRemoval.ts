import type { TFunction } from 'i18next';
import type { LiveStrengthEdit } from 'veloqrs';

import * as haptics from '@/shared/ui/haptics';
import { showNotice } from '@/shared/ui/Notice';

/**
 * Remove a set or a lift at once. When the engine takes the removal, the phone plays a medium
 * impact and a notice names what went and offers Undo, which sends the engine's Undo edit. A
 * refused removal changes nothing and shows no notice: the session screen reports the refusal.
 */
export function removeWithUndo(
  edit: (change: LiveStrengthEdit) => unknown,
  removal: LiveStrengthEdit,
  message: string,
  t: TFunction
): void {
  if (!edit(removal)) return;
  haptics.medium();
  showNotice({
    message,
    action: { label: t('common.undo'), onPress: () => edit({ kind: 'Undo' }) },
  });
}
