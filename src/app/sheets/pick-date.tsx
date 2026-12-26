import React from 'react';
import { StyleSheet, View } from 'react-native';

import { goBack } from '@/shared/app/navigation';
import { useSheetRequest } from '@/shared/app/sheetRequest';
import { DatePicker, SheetActions, SheetHeader } from '@/shared/ui';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { layout } from '@/theme';

/**
 * The shared date picker, a sheet route opened with `openSheet` and answered with one
 * `YYYY-MM-DD` day. Cancel answers nothing.
 */
function PickDateSheetContent() {
  const { input, resolve } = useSheetRequest<'sheets/pick-date'>();
  if (!input) return null;

  const actions = { onCancel: () => goBack(), cancelTestID: 'pick-date-cancel' };

  return (
    <View testID="pick-date-sheet" style={styles.sheet}>
      <SheetHeader title={input.title} {...actions} />
      <DatePicker chosen={input.chosen} first={input.first} last={input.last} onPick={resolve} />
      <SheetActions {...actions} />
    </View>
  );
}

export default withScreenBoundary(PickDateSheetContent, 'Pick date');

const styles = StyleSheet.create({
  sheet: { paddingBottom: layout.screenPadding },
});
