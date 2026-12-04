import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import type { MaterialCommunityIcons } from '@expo/vector-icons';
import { useTheme } from '@/shared/app';
import { Icon } from '@/shared/ui/Icon';
import { colors, darkColors, iconSize, spacing, typography } from '@/theme';

interface SubsectionHeaderProps {
  icon: React.ComponentProps<typeof MaterialCommunityIcons>['name'];
  label: string;
}

/** A heading inside a settings card. It is muted and not pressable, so it never reads as a row. */
export function SubsectionHeader({ icon, label }: SubsectionHeaderProps) {
  const { isDark } = useTheme();
  const tone = isDark ? darkColors.textSecondary : colors.textSecondary;
  return (
    <View style={styles.header} accessibilityRole="header">
      <Icon name={icon} size={iconSize.md} color={tone} />
      <Text style={[styles.label, { color: tone }]}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
    gap: spacing.xs,
  },
  label: {
    ...typography.captionBold,
  },
});
