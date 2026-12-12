/**
 * The section's name, tap to rename. The tap opens the rename sheet, which
 * owns the text being typed, so a keystroke renders the sheet and not the
 * screen that mounts the header.
 */

import React, { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { HeroNameRow } from '@/shared/ui';
import type { MaterialIconName } from '@/shared/activity/activityUtils';
import type { NameSaveOutcome } from '@/features/routes/lib/sectionRenameFailure';
import { openRenameSheet } from '@/features/routes/lib/renameSheet';

interface SectionNameEditorProps {
  /** The name shown on the card. */
  name: string;
  /** The text the sheet starts from, empty for a section that has no name. */
  startText: string;
  iconName: MaterialIconName;
  activityColor: string;
  /** Called with the typed name, untrimmed, when the athlete saves. */
  onSaveName: (name: string) => Promise<NameSaveOutcome>;
  /** A control drawn beside the name. */
  accessory?: React.ReactNode;
  /** Drawn on a sheet's surface in the theme's text, rather than over the map in white. */
  onSurface?: boolean;
}

export function SectionNameEditor({
  name,
  startText,
  iconName,
  activityColor,
  onSaveName,
  accessory,
  onSurface = false,
}: SectionNameEditorProps) {
  const { t } = useTranslation();
  const label = t('sections.sectionNamePlaceholder');

  const handleStart = useCallback(() => {
    void openRenameSheet({
      title: t('sections.renameTitle'),
      label,
      initial: startText,
      save: onSaveName,
    });
  }, [label, onSaveName, startText, t]);

  return (
    <HeroNameRow
      onSurface={onSurface}
      name={name}
      icon={{ name: iconName, color: activityColor }}
      editable={{ testIDPrefix: 'section', onStartEdit: handleStart }}
      accessory={accessory}
    />
  );
}
