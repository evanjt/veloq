import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { settings, type FfiLayoutBlock } from 'veloqrs';

import {
  ACTIVITY_LAYOUT_SCREEN,
  activityLaneLabels,
  CHART_CONFIGS,
  editableActivityBlocks,
} from '@/features/activity';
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
 * The blocks the editor offers for `screen`: the engine's list less the cards and lanes its screen
 * cannot draw, so a switch is never offered for nothing.
 */
function editableBlocks(
  screen: string,
  blocks: readonly FfiLayoutBlock[],
  sources: { wellness: boolean; fitness: boolean }
): FfiLayoutBlock[] {
  if (screen === 'fitness') return editableFitnessBlocks(blocks, sources);
  if (screen === ACTIVITY_LAYOUT_SCREEN) return editableActivityBlocks(blocks);
  return [...blocks];
}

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
      blocks: editableBlocks(screen, settings.screenLayout(screen), {
        wellness: hasWellnessSource,
        fitness: hasFitnessSource,
      }),
      labels: layoutBlockLabels(screen, t, activityLaneLabels(CHART_CONFIGS, t)),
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
