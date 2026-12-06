import React from 'react';
import { StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useIsFocused } from 'expo-router';

import { navigateTo } from '@/shared/app/navigation';
import { elevatedGround } from '@/shared/ui/elevatedGround';
import { useBottomClearance } from '@/shared/ui';
import { PressTarget } from '@/shared/ui/PressTarget';
import { Icon } from '@/shared/ui/Icon';
import { useFootCover } from '@/shared/ui/bottomPills';
import { useTheme } from '@/shared/app';
import { colors, floatingLayers, iconSize, layout, recording, spacing } from '@/theme';
import { useRecordingStore } from '@/features/recording/stores/RecordingStore';

const FAB_OFFSET = spacing.md;
const FAB_COVER = FAB_OFFSET + layout.recordFabSize;

/** Floating action button that opens the record screen. Hidden while a session is active. */
function RecordFABInner() {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  // Floats absolute, so a safe area around it does not lift it by its padding.
  const bottomClearance = useBottomClearance({ insetTaken: false });
  const sessionActive = useRecordingStore((s) => s.status === 'recording' || s.status === 'paused');
  const focused = useIsFocused();
  // The bottom pills stack above the button while it shows on the screen in front.
  useFootCover('recordFab', focused && !sessionActive ? FAB_COVER : null);

  if (sessionActive) return null;

  return (
    <PressTarget
      testID="record-fab"
      style={[
        styles.fab,
        elevatedGround('fab', isDark, isDark ? recording.dark : recording.light),
        { bottom: bottomClearance + FAB_OFFSET },
      ]}
      onPress={() => navigateTo('/record')}
      accessibilityRole="button"
      accessibilityLabel={t('recording.startActivity', 'Start activity')}
    >
      <Icon name="record-circle-outline" size={iconSize.xl} color={colors.textOnFill} />
    </PressTarget>
  );
}

export const RecordFAB = React.memo(RecordFABInner);

const styles = StyleSheet.create({
  fab: {
    position: 'absolute',
    right: spacing.md,
    width: layout.recordFabSize,
    height: layout.recordFabSize,
    borderRadius: layout.borderRadiusFull,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: floatingLayers.recordButton,
    minWidth: layout.minTapTarget,
    minHeight: layout.minTapTarget,
  },
});
