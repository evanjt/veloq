import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { iconSize } from '@/theme';
import { chromeMenuIcon, IconButton } from '@/shared/ui';
import { MenuPopup, type MenuPopupAction } from '@/shared/ui/ContextMenu';
import { Icon } from '@/shared/ui/Icon';
import { sectionSwipeKind } from '../SectionSwipeAction';

interface SectionOverflowMenuProps {
  sectionType: string;
  isSectionDisabled: boolean;
  isRematching: boolean;
  /** Detection is held, so a rematch would be refused. */
  isRematchHeld: boolean;
  onDelete: () => void;
  onToggleDisable: () => void;
  onRematch?: (() => void) | undefined;
  /** Shows the section on the map behind the page. Absent when there is no map to show it on. */
  onShowOnMap?: (() => void) | undefined;
  /** Leaves the page for the Map tab, on the section's popup. */
  onOpenInMap?: (() => void) | undefined;
  /** Enters the bounds tool on the map. Absent for a section with no line to edit. */
  onEditBounds?: (() => void) | undefined;
  /** Sends the section to the watch guide. Absent when the watch link is not on. */
  onSendToWatch?: (() => void) | undefined;
  /** Opens the editor of the card's blocks. */
  onEditLayout?: (() => void) | undefined;
  /** The header's tint, so the trigger reads on the map and on the opaque header alike. */
  tint: string;
}

/**
 * The section page's actions, in the native header's overflow menu: Show on map
 * first, then Open in map, then Edit bounds, then send to watch, then Edit this screen, then rematch, then delete (custom) or remove and restore
 * (detected). The destructive row sits last, and delete asks for confirmation in its
 * handler.
 */
export function SectionOverflowMenu({
  sectionType,
  isSectionDisabled,
  isRematching,
  isRematchHeld,
  onDelete,
  onToggleDisable,
  onRematch,
  onShowOnMap,
  onOpenInMap,
  onEditBounds,
  onSendToWatch,
  onEditLayout,
  tint,
}: SectionOverflowMenuProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const kind = sectionSwipeKind(sectionType, isSectionDisabled);

  const entries: MenuPopupAction[] = [];
  if (onShowOnMap) {
    entries.push({
      key: 'show-on-map',
      label: t('sections.showOnMap'),
      icon: 'map-outline',
      onPress: onShowOnMap,
    });
  }
  if (onOpenInMap) {
    entries.push({
      key: 'open-in-map',
      label: t('sections.openInMap'),
      icon: 'map-search-outline',
      onPress: onOpenInMap,
    });
  }
  if (onEditBounds) {
    entries.push({
      key: 'edit-bounds',
      label: t('sections.editBounds'),
      icon: 'content-cut',
      onPress: onEditBounds,
    });
  }
  if (onSendToWatch) {
    entries.push({
      key: 'send-to-watch',
      label: t('sections.sendToWatch'),
      icon: 'watch',
      onPress: onSendToWatch,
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
  if (onRematch && !isRematching && !isRematchHeld) {
    entries.push({
      key: 'rematch',
      label: t('sections.rematchActivities'),
      icon: 'refresh',
      onPress: onRematch,
    });
  }
  if (kind === 'delete') {
    entries.push({
      key: 'delete',
      label: t('sections.deleteSection'),
      ...chromeMenuIcon('delete'),
      onPress: onDelete,
      destructive: true,
    });
  } else {
    entries.push({
      key: kind,
      label: kind === 'restore' ? t('sections.restoreSection') : t('sections.removeSection'),
      icon: kind === 'restore' ? 'undo' : 'minus-circle-outline',
      onPress: onToggleDisable,
      destructive: kind === 'remove',
    });
  }

  return (
    <MenuPopup
      title={t('activity.moreActions')}
      entries={entries}
      visible={open}
      onDismiss={() => setOpen(false)}
    >
      <IconButton
        testID="section-overflow-menu"
        accessibilityLabel={t('activity.moreActions')}
        onPress={() => setOpen(true)}
      >
        <Icon name="dots-vertical" size={iconSize.md} color={tint} />
      </IconButton>
    </MenuPopup>
  );
}
