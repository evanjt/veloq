import React from 'react';
import { View, StyleSheet } from 'react-native';
import { spacing } from '@/theme';
import { InlineNotice } from '@/shared/ui/InlineNotice';

interface DebugWarning {
  level: 'warn' | 'error';
  message: string;
}

interface DebugWarningBannerProps {
  warnings: DebugWarning[];
}

/** A debug build's warnings about what it just read, one notice each. */
export function DebugWarningBanner({ warnings }: DebugWarningBannerProps) {
  if (warnings.length === 0) return null;

  return (
    <View style={styles.container}>
      {warnings.map((w, i) => {
        const isError = w.level === 'error';
        return (
          <InlineNotice
            key={i}
            testID={`debug-warning-${i}`}
            tone={isError ? 'error' : 'warning'}
            icon={isError ? 'alert-circle' : 'alert'}
            title={w.message}
          />
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    marginHorizontal: spacing.md,
    marginTop: spacing.sm,
    gap: spacing.xs,
  },
});
