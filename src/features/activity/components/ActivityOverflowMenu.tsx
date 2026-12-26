import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { controlHeight, iconSize } from '@/theme';
import { chromeMenuIcon, IconButton } from '@/shared/ui';
import { MenuPopup, type MenuPopupAction } from '@/shared/ui/ContextMenu';
import { Icon } from '@/shared/ui/Icon';

interface ActivityOverflowMenuProps {
  /** The activity holds a GPS track: only then can it be a section or sit on the heatmap. */
  hasTrack: boolean;
  /** At least one file format can be written for the activity. */
  canExport: boolean;
  /** The athlete hid this activity from the heatmap. */
  heatmapHidden: boolean;
  onExport: () => void;
  /** Opens the layout editor for the activity's charts and cards. Absent when there is no block to arrange. */
  onEditLayout?: (() => void) | undefined;
  /** Opens the sheet that edits the name, sport, description and effort. Absent before the read answers. */
  onEdit?: (() => void) | undefined;
  /** Opens the sheet that sets the activity's labels. Absent before the read answers. */
  onLabels?: (() => void) | undefined;
  /** Opens the sheet that adds the activity to a plan entry or changes its entry. Absent before the read answers. */
  onPlan?: (() => void) | undefined;
  /** The activity answers a held plan entry, so the row says Change. */
  hasPlanEntry?: boolean;
  /** Starts the section tool on the map. Absent while it already runs. */
  onCreateSection?: (() => void) | undefined;
  onToggleHeatmapHidden: () => void;
  /** Opens the activity's page on intervals.icu. Absent when there is no page to open. */
  onOpenOnIntervals?: (() => void) | undefined;
  /** The header's tint, so the trigger reads on the map and on the opaque header alike. */
  tint: string;
  /** The chip behind the trigger over a map; none where the bar or the hero is the ground. */
  chip?: string | null;
}

/**
 * The activity page's actions, in the native header's overflow menu: the edit sheet, the labels sheet, Add to plan or Change plan entry, the export
 * sheet, the layout editor, Create section, the heatmap choice, then the link to the activity's page on
 * intervals.icu. A row the activity cannot use is not drawn.
 */
export function ActivityOverflowMenu({
  hasTrack,
  canExport,
  heatmapHidden,
  onExport,
  onEditLayout,
  onEdit,
  onLabels,
  onPlan,
  hasPlanEntry = false,
  onCreateSection,
  onToggleHeatmapHidden,
  onOpenOnIntervals,
  tint,
  chip = null,
}: ActivityOverflowMenuProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);

  const entries: MenuPopupAction[] = [];
  if (onEdit) {
    entries.push({
      key: 'edit',
      label: t('activityDetail.edit.menu'),
      icon: 'pencil',
      onPress: onEdit,
    });
  }
  if (onLabels) {
    entries.push({
      key: 'labels',
      label: t('activityDetail.labels.menu'),
      icon: 'tag-outline',
      onPress: onLabels,
    });
  }
  if (onPlan) {
    entries.push({
      key: 'plan',
      label: hasPlanEntry ? t('weekPlan.changePlanEntry') : t('weekPlan.addToPlan'),
      icon: 'calendar-check-outline',
      onPress: onPlan,
    });
  }
  if (canExport) {
    entries.push({
      key: 'export',
      label: t('export.title'),
      ...chromeMenuIcon('share'),
      onPress: onExport,
    });
  }
  if (onEditLayout) {
    entries.push({
      key: 'edit-layout',
      label: t('layout.editTitle'),
      icon: 'view-dashboard-edit-outline',
      onPress: onEditLayout,
    });
  }
  if (hasTrack && onCreateSection) {
    entries.push({
      key: 'create-section',
      label: t('routes.createSection'),
      icon: 'plus',
      onPress: onCreateSection,
    });
  }
  if (hasTrack) {
    entries.push({
      key: 'heatmap',
      label: heatmapHidden
        ? t('activityDetail.showOnHeatmap')
        : t('activityDetail.hideFromHeatmap'),
      icon: heatmapHidden ? 'eye' : 'eye-off',
      onPress: onToggleHeatmapHidden,
    });
  }
  if (onOpenOnIntervals) {
    entries.push({
      key: 'open-on-intervals',
      label: t('activity.viewInIntervalsICU'),
      icon: 'open-in-new',
      onPress: onOpenOnIntervals,
    });
  }

  if (entries.length === 0) return null;

  return (
    <MenuPopup
      title={t('activity.moreActions')}
      entries={entries}
      visible={open}
      onDismiss={() => setOpen(false)}
    >
      <IconButton
        {...(chip !== null && { round: controlHeight.button, ground: chip, ink: tint })}
        testID="activity-overflow-menu"
        accessibilityLabel={t('activity.moreActions')}
        onPress={() => setOpen(true)}
      >
        <Icon name="dots-vertical" size={iconSize.md} color={tint} />
      </IconButton>
    </MenuPopup>
  );
}
