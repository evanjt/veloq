import React from 'react';
import { View, StyleSheet } from 'react-native';
import { colors, darkColors, spacing, typography } from '@/theme';
import { Card } from '@/shared/ui';
import { Txt } from '@/shared/ui/Txt';

interface DebugInfoPanelProps {
  entries: { label: string; value: string }[];
  isDark: boolean;
}

export function DebugInfoPanel({ entries, isDark }: DebugInfoPanelProps) {
  return (
    <View style={styles.container}>
      <Card variant="outline" padding="sm">
        <Txt style={[styles.title, isDark && styles.titleDark]}>Debug Info</Txt>
        {entries.map((entry) => (
          <View key={entry.label} style={styles.row}>
            <Txt style={[styles.label, isDark && styles.textSecondary]}>{entry.label}</Txt>
            <Txt
              testID={`debug-value-${entry.label}`}
              style={[styles.value, isDark && styles.valueDark]}
            >
              {entry.value}
            </Txt>
          </View>
        ))}
      </Card>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    marginHorizontal: spacing.md,
    marginTop: spacing.md,
    marginBottom: spacing.sm,
  },
  title: {
    ...typography.label,
    fontFamily: typography.code.fontFamily,
    color: colors.textSecondary,
    marginBottom: spacing.xs,
  },
  titleDark: {
    color: darkColors.textSecondary,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: spacing.xxs,
  },
  label: {
    ...typography.caption,
    fontFamily: typography.code.fontFamily,
    color: colors.textSecondary,
  },
  textSecondary: {
    color: darkColors.textSecondary,
  },
  value: {
    ...typography.caption,
    fontFamily: typography.code.fontFamily,
    color: colors.textPrimary,
  },
  valueDark: {
    color: colors.textOnFill,
  },
});
