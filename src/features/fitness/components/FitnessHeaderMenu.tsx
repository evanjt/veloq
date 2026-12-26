import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MenuPopup, type MenuPopupAction } from '@/shared/ui/ContextMenu';
import { IconButton } from '@/shared/ui/IconButton';
import { iconSize } from '@/theme';

interface FitnessHeaderMenuProps {
  /** Opens the layout editor of the Fitness screen. */
  onEditLayout: () => void;
  /** Opens the Plan screen on this week. */
  onOpenPlan: () => void;
}

/**
 * The Fitness header's overflow menu, which holds the screen's own actions so the bar carries one
 * icon beside the best-efforts button rather than a labelled button.
 */
export function FitnessHeaderMenu({ onEditLayout, onOpenPlan }: FitnessHeaderMenuProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);

  const entries: MenuPopupAction[] = [
    {
      key: 'plan',
      label: t('plan.title'),
      icon: 'calendar-week',
      testID: 'fitness-menu-plan',
      onPress: onOpenPlan,
    },
    {
      key: 'edit-layout',
      label: t('layout.editTitle'),
      icon: 'view-dashboard-edit-outline',
      onPress: onEditLayout,
    },
  ];

  return (
    <MenuPopup
      title={t('activity.moreActions')}
      entries={entries}
      visible={open}
      onDismiss={() => setOpen(false)}
    >
      <IconButton
        testID="fitness-overflow-menu"
        accessibilityLabel={t('activity.moreActions')}
        onPress={() => setOpen(true)}
      >
        <IconButton.Glyph name="dots-vertical" size={iconSize.lg} />
      </IconButton>
    </MenuPopup>
  );
}
