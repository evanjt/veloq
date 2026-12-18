import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';

import { Icon, type IconName } from '@/shared/ui/Icon';
import { colorWithOpacity, iconSize, layout, opacity, spacing, typography } from '@/theme';

interface RecordingStatusChipProps {
  testID: string;
  icon: IconName;
  color: string;
  label: string;
  /** Drawn under the name rather than at the row's trailing edge. */
  stacked: boolean;
}

/** An upload state a recordings row shows when it has no action to offer, in its colour over a tint. */
export function RecordingStatusChip({
  testID,
  icon,
  color,
  label,
  stacked,
}: RecordingStatusChipProps) {
  return (
    <View
      testID={testID}
      style={[
        styles.chip,
        stacked && styles.stacked,
        { backgroundColor: colorWithOpacity(color, opacity.tint2) },
      ]}
    >
      <Icon name={icon} size={iconSize.sm} color={color} />
      <Text style={[styles.text, { color }]}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    borderRadius: layout.borderRadiusSm,
  },
  stacked: {
    alignSelf: 'flex-start',
    marginTop: spacing.xs,
  },
  text: {
    ...typography.badge,
  },
});
