import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { settings } from 'veloqrs';

import { activityLaneLabels, CHART_CONFIGS } from '@/features/activity';
import { editableFitnessBlocks, useHasFitnessSource } from '@/features/fitness';
import { useHasWellnessSource } from '@/features/wellness';
import {
  layoutBlockLabels,
  layoutReorders,
  layoutScreenTitle,
} from '@/shared/app/layoutBlockLabels';
import { openLayoutSheet } from '@/shared/app/layoutSheet';
import { MenuPopup, type MenuPopupAction } from '@/shared/ui/ContextMenu';
import { NavRow } from '@/shared/ui/NavRow';

/**
 * The Settings row that arranges any screen's blocks. It lists the screens the engine's layout
 * registry holds, and a pick opens the layout editor with the blocks the engine reads for that
 * screen. The list is read when it opens, so a screen the engine adds appears without a release.
 */
export function EditScreensRow() {
  const { t } = useTranslation();
  const [screens, setScreens] = useState<string[] | null>(null);
  const hasWellnessSource = useHasWellnessSource();
  const hasFitnessSource = useHasFitnessSource();

  const edit = (screen: string) => {
    void openLayoutSheet({
      screen,
      title: t('layout.editTitle'),
      blocks:
        screen === 'fitness'
          ? editableFitnessBlocks(settings.screenLayout(screen), {
              wellness: hasWellnessSource,
              fitness: hasFitnessSource,
            })
          : settings.screenLayout(screen),
      labels: layoutBlockLabels(screen, t, activityLaneLabels(CHART_CONFIGS)),
      reorder: layoutReorders(screen),
    });
  };

  const entries: MenuPopupAction[] = (screens ?? []).map((screen) => ({
    key: screen,
    label: layoutScreenTitle(screen, t),
    onPress: () => edit(screen),
  }));

  return (
    <MenuPopup
      title={t('layout.editScreens')}
      entries={entries}
      visible={screens !== null}
      onDismiss={() => setScreens(null)}
    >
      <NavRow
        icon="view-dashboard-edit-outline"
        title={t('layout.editScreens')}
        onPress={() => setScreens(settings.layoutScreens())}
        testID="settings-nav-edit-screens"
      />
    </MenuPopup>
  );
}
