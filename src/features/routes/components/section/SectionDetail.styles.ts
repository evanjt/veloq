import { StyleSheet } from 'react-native';
import { colors, darkColors, spacing, typography } from '@/theme';

export const styles = StyleSheet.create({
  readFailure: {
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
  },
  hiddenBlocks: {
    alignSelf: 'flex-start',
  },
  rescanRefusal: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
  },
  rescanRefusalText: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  rescanRefusalTextDark: {
    color: darkColors.textSecondary,
  },
  scrollView: {
    flex: 1,
  },
  listFooterContainer: {
    marginTop: spacing.md,
  },
  // What is left after the shared `Button` took the ground, the shape, the
  // type and the press: where this one sits on the screen, and nothing else.
});
