import { StyleSheet } from 'react-native';
import { colors, darkColors, spacing } from '@/theme';

export const backupStyles = StyleSheet.create({
  fill: {
    flex: 1,
  },
  actions: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  failure: {
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.sm,
  },
  success: {
    color: colors.successText,
  },
  successDark: {
    color: darkColors.successText,
  },
});
