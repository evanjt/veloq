import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTheme } from '@/shared/app';
import { CardHeader } from '@/shared/ui';
import { spacing, themePalette, typography } from '@/theme';

interface SheetContextProps {
  heading?: string | undefined;
  body?: string | undefined;
  meta?: string | undefined;
}

/**
 * What an insight sheet's numbers compare, above its rows. It is read, never
 * pressed, so it sits on the sheet ground with no card, titled in the card
 * title role, the body in the compact body role and the note on where to look
 * next as a caption.
 */
export function SheetContext({ heading, body, meta }: SheetContextProps) {
  const { isDark } = useTheme();
  const palette = themePalette(isDark);

  return (
    <View testID="sheet-context" style={styles.stack}>
      {heading != null ? <CardHeader title={heading} /> : null}
      {body ? <Text style={[styles.body, { color: palette.textPrimary }]}>{body}</Text> : null}
      {meta ? <Text style={[styles.meta, { color: palette.textSecondary }]}>{meta}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: spacing.xs },
  body: { ...typography.bodyCompact },
  meta: { ...typography.caption },
});
