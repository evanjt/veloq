import { StyleSheet } from 'react-native';
import { colors, darkColors, spacing, typography } from '@/theme';

export const settingsStyles = StyleSheet.create({
  // The scroll view of every settings screen: the first card sits 16 dp under the header and the
  // content ends 32 dp below the last card. A card carries 16 dp below it (SettingsCard), so two
  // cards sit 16 dp apart.
  scrollContent: {
    paddingTop: spacing.md,
    paddingBottom: spacing.xl,
  },

  // A group label between two cards: the card above already gives 16 dp, so the label sits flush
  // under it and 16 dp above the card below.
  groupLabel: {
    marginTop: 0,
    marginBottom: spacing.md,
  },

  // Text inside action row
  actionRowText: {
    ...typography.body,
    flex: 1,
    color: colors.textPrimary,
  },

  // Standard dark mode text overrides
  textLight: {
    color: colors.textOnFill,
  },
  textSecondary: {
    color: darkColors.textSecondary,
  },
});
