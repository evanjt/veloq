import { StyleSheet } from 'react-native';
import { colors, darkColors, spacing, typography } from '@/theme';

export const settingsStyles = StyleSheet.create({
  // Text inside action row
  actionRowText: {
    ...typography.body,
    flex: 1,
    color: colors.textPrimary,
  },

  // Hint/caption text below controls
  hintText: {
    ...typography.caption,
    color: colors.textSecondary,
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.sm,
  },

  // Standard dark mode text overrides
  textLight: {
    color: colors.textOnFill,
  },
  textSecondary: {
    color: darkColors.textSecondary,
  },
});
