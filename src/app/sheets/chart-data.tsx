import React from 'react';
import { StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';

import { useSheetRequest } from '@/shared/app/sheetRequest';
import { goBack } from '@/shared/app/navigation';
import { DataTable, SheetHeader, SheetScrollView } from '@/shared/ui';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { useTheme } from '@/shared/app';
import { layout, spacing, themePalette, typography } from '@/theme';

/** The numbers behind a chart, a sheet route that lists the table it is given and returns nothing. */

function ChartDataSheetContent() {
  const { input } = useSheetRequest<'sheets/chart-data'>();
  const { isDark } = useTheme();
  if (!input) return null;

  return (
    <SheetScrollView contentContainerStyle={styles.content}>
      <SheetHeader
        title={input.title}
        subtitle={input.subtitle}
        onClose={() => goBack()}
        closeTestID="chart-data-close"
      />
      <DataTable columns={input.columns} rows={input.rows} rowTestIDPrefix="chart-data-row-" />
      {input.notes?.map((note) => (
        <Text
          key={note}
          style={[styles.note, { color: themePalette(isDark).textSecondary }]}
          testID="chart-data-note"
        >
          {note}
        </Text>
      ))}
    </SheetScrollView>
  );
}

export default withScreenBoundary(ChartDataSheetContent, 'Chart Data');

const styles = StyleSheet.create({
  content: {
    paddingBottom: layout.screenPadding,
  },
  note: {
    ...typography.caption,
    marginTop: spacing.sm,
  },
});
