import React from 'react';
import { StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { useTheme } from '@/shared/app';
import { colors, darkColors, spacing, typography } from '@/theme';

interface OtherSourceLinesProps {
  /** One line for each other source's value, its name and the value. */
  lines: readonly string[];
  testID: string;
}

/** The other sources' values under a row, one line each. */
export function OtherSourceLines({ lines, testID }: OtherSourceLinesProps) {
  const { isDark } = useTheme();
  const note = { color: isDark ? darkColors.textSecondary : colors.textSecondary };
  return (
    <>
      {lines.map((line, index) => (
        <Text
          key={`${index}-${line}`}
          style={[styles.line, note]}
          testID={`${testID}-other-${index}`}
        >
          {line}
        </Text>
      ))}
    </>
  );
}

const styles = StyleSheet.create({
  line: { ...typography.caption, marginTop: spacing.xs },
});
