import { useCallback, useState } from 'react';
import type { TFunction } from 'i18next';
import { setRouteName } from '../lib/nameCommands';
import type { NameSaveOutcome } from '../lib/sectionRenameFailure';
import * as haptics from '@/shared/ui/haptics';
import { inform } from '@/shared/ui/dialog';

/**
 * `shownName` is the name the route detail read gives this route, undefined
 * while the read is loading. Whether a new name is taken by another route is
 * the engine's to judge, on the rename itself. The text being typed lives in
 * the rename sheet, so a keystroke does not render the route card.
 */
export function useRouteRenaming(
  id: string | undefined,
  shownName: string | undefined,
  t: TFunction
) {
  const [customName, setCustomName] = useState<string | null>(null);

  // Taken while rendering, so the previous route's name is never painted for
  // one commit on the next.
  const [adopted, setAdopted] = useState<{ id?: string | undefined; name?: string | undefined }>(
    {}
  );
  if (adopted.id !== id || adopted.name !== shownName) {
    setAdopted({ id, name: shownName });
    if (id && shownName) {
      setCustomName(shownName);
    }
  }

  // A refused name stays in the sheet with the reason under it, so nothing
  // typed is lost. An empty name clears the typed name and the route's
  // automatic name returns.
  const saveName = useCallback(
    async (name: string): Promise<NameSaveOutcome> => {
      if (!id) {
        return { saved: true };
      }
      const trimmedName = name.trim();
      try {
        if (setRouteName(id, trimmedName) === 'nameTaken') {
          return { saved: false, reason: t('routes.duplicateNameMessage') };
        }
      } catch (error) {
        inform({ title: t('routes.renameFailedTitle'), message: t('routes.renameFailedMessage') });
        if (__DEV__) console.error('Failed to save route name:', error);
        return { saved: false, reason: null };
      }
      // A cleared name shows the route's automatic name, which the detail read
      // brings back with the engine's refresh.
      setCustomName(trimmedName || null);
      haptics.success();
      return { saved: true };
    },
    [id, t]
  );

  return { customName, saveName };
}
