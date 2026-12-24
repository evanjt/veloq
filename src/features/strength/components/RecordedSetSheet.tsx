import React, { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { goBack } from '@/shared/app/navigation';
import { useSheetRequest } from '@/shared/app/sheetRequest';
import { parseDecimalInput } from '@/shared/format/decimalInput';
import { useEngineRead } from '@/shared/native/useEngineSubscription';
import { displayWeightValue, weightFromDisplay, weightSymbol } from '@/shared/format/weight';
import { SegmentedSwitch, SheetActions, SheetHeader, Stack, TextField } from '@/shared/ui';
import { layout, spacing } from '@/theme';

/** The side of a one-sided set, or `both` for a set with none. */
type Side = 'left' | 'right' | 'both';

/** One set of a lift recorded on the phone, as the sheet opens on it. */
export interface RecordedSetSheetInput {
  title: string;
  reps?: number | undefined;
  weightKg?: number | undefined;
  /** The set's time in seconds; a set with one and no reps is a hold, and its time is editable. */
  durationSecs?: number | undefined;
  side?: string | undefined;
  isMetric: boolean;
}

/** The set's values as the athlete left them, weight in kilograms. */
export interface RecordedSetValues {
  reps?: number | undefined;
  weightKg?: number | undefined;
  /** Only for a hold: its corrected time in seconds. Absent leaves the set's time as it is. */
  durationSecs?: number | undefined;
  side?: string | undefined;
}

/** The text a field opens on: the value in the athlete's unit, or nothing. */
const fieldText = (value: number | undefined) => (value === undefined ? '' : String(value));

/** A typed reps count: empty is none, and anything but a whole number above zero is refused. */
function parseReps(text: string): number | undefined | null {
  if (text.trim() === '') return undefined;
  const value = parseDecimalInput(text);
  return value !== null && Number.isInteger(value) && value > 0 ? value : null;
}

/** A typed weight in the athlete's unit: empty is none, and a negative one is refused. */
function parseWeight(text: string): number | undefined | null {
  if (text.trim() === '') return undefined;
  const value = parseDecimalInput(text);
  return value !== null && value >= 0 ? value : null;
}

/** A typed time in whole seconds: empty is none, and anything but a whole number of zero or more is refused. */
function parseSeconds(text: string): number | undefined | null {
  if (text.trim() === '') return undefined;
  const value = parseDecimalInput(text);
  return value !== null && Number.isInteger(value) && value >= 0 ? value : null;
}

/** The reps, weight and side of one set of a lift the phone recorded, resolved on save. */
export function RecordedSetSheet() {
  const { t } = useTranslation();
  const { input, resolve } = useSheetRequest<'sheets/recorded-set'>();
  const isMetric = input?.isMetric ?? true;
  const readEngine = useEngineRead([]);
  const weightUnit = useMemo(
    () => readEngine(() => weightSymbol(isMetric)),
    [readEngine, isMetric]
  );
  const [repsText, setRepsText] = useState(fieldText(input?.reps));
  const [openedWeight] = useState(() =>
    fieldText(
      input?.weightKg === undefined
        ? undefined
        : Math.round(displayWeightValue(input.weightKg, isMetric) * 10) / 10
    )
  );
  const [weightText, setWeightText] = useState(openedWeight);
  const [secondsText, setSecondsText] = useState(fieldText(input?.durationSecs));
  const [side, setSide] = useState<Side>(
    input?.side === 'left' || input?.side === 'right' ? input.side : 'both'
  );
  if (!input) return null;

  const reps = parseReps(repsText);
  const weight = parseWeight(weightText);
  // A hold is timed and counted in no reps, so its time is what there is to correct.
  const isHold = input.durationSecs !== undefined && input.reps === undefined;
  const seconds = isHold ? parseSeconds(secondsText) : undefined;
  const refused = reps === null || weight === null || seconds === null;

  const save = () => {
    if (refused) return;
    // A weight left as it opened keeps its stored kilograms: the field shows them rounded in the
    // athlete's unit, and converting that back would move a weight nobody changed.
    const weightKg =
      weightText === openedWeight
        ? input.weightKg
        : weight === undefined
          ? undefined
          : weightFromDisplay(weight, isMetric);
    resolve({
      reps,
      weightKg,
      ...(isHold && seconds !== undefined ? { durationSecs: seconds } : {}),
      side: side === 'both' ? undefined : side,
    });
  };

  const actions = {
    onCancel: () => goBack(),
    cancelTestID: 'recorded-set-cancel',
    confirm: {
      label: t('common.save'),
      onPress: save,
      disabled: refused,
      testID: 'recorded-set-save',
    },
  };

  return (
    <View testID="recorded-set-sheet">
      <SheetHeader title={input.title} {...actions} />
      <Stack style={styles.body} gap="md">
        <TextField
          testID="recorded-set-reps"
          label={t('strength.repsColumn')}
          value={repsText}
          onChangeText={setRepsText}
          keyboardType="number-pad"
          selectTextOnFocus
          error={reps === null ? t('strength.editSet.invalidReps') : null}
        />
        <TextField
          testID="recorded-set-weight"
          label={t('strength.weightColumn')}
          unit={weightUnit}
          value={weightText}
          onChangeText={setWeightText}
          onSubmitEditing={save}
          keyboardType="decimal-pad"
          selectTextOnFocus
          error={weight === null ? t('strength.editSet.invalidWeight') : null}
        />
        {isHold ? (
          <TextField
            testID="recorded-set-seconds"
            label={t('strength.timeColumn')}
            value={secondsText}
            onChangeText={setSecondsText}
            keyboardType="number-pad"
            selectTextOnFocus
          />
        ) : null}
        <SegmentedSwitch
          testID="recorded-set-side"
          value={side}
          options={[
            { value: 'both', label: t('strength.recorder.sideBoth') },
            { value: 'left', label: t('strength.recorder.sideLeft') },
            { value: 'right', label: t('strength.recorder.sideRight') },
          ]}
          onChange={setSide}
        />
      </Stack>
      <SheetActions {...actions} />
    </View>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: layout.screenPadding, paddingBottom: spacing.md },
});
