import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { FfiExercisePickerRow } from 'veloqrs';

import { ExercisePicker, type ExercisePickerSheetInput } from '@/features/strength';
import { goBack } from '@/shared/app/navigation';
import { useSheetRequest } from '@/shared/app/sheetRequest';
import { SheetHeader } from '@/shared/ui';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

/**
 * The exercise picker for correcting sets, a sheet route opened with `openSheet` and answered
 * with the chosen picker row.
 */
function ExercisePickerSheetContent() {
  const { t } = useTranslation();
  const { input, resolve } = useSheetRequest<ExercisePickerSheetInput, FfiExercisePickerRow>();
  if (!input) return null;

  return (
    <View testID="exercise-picker-sheet" style={styles.sheet}>
      <SheetHeader
        title={t('strength.changeExercise')}
        onCancel={() => goBack()}
        cancelTestID="exercise-picker-cancel"
      />
      <ExercisePicker gender={input.gender} after={input.after} onPick={resolve} />
    </View>
  );
}

export default withScreenBoundary(ExercisePickerSheetContent, 'Exercise picker');

const styles = StyleSheet.create({
  sheet: { flex: 1 },
});
