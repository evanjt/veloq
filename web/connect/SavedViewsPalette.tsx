// Saved views in the palette, kept apart so the first open skips the control's dialogs.

import { useTranslation } from 'react-i18next';

import { openAddress, usePageActionsRegistered } from './paletteActions';
import type { SavedView } from './savedViews';
import { useRead } from './useRead';

/**
 * Each saved view as a palette entry that opens its address, whatever page is on view. The shell
 * mounts it once, so the entries do not depend on a page drawing the control.
 */
export function SavedViewsPalette() {
  const { t } = useTranslation();
  const list = useRead('views.list', { unused: null });
  const views: readonly SavedView[] =
    list.error?.kind === 'unsupported' ? [] : (list.data?.views ?? []);
  usePageActionsRegistered(
    views.map((view) => ({
      id: `view-${view.id}`,
      label: t('connectPage.views.paletteEntry', { name: view.name }),
      run: () => openAddress(view.address),
    }))
  );
  return null;
}
