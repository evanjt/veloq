import React, { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { FfiWeightUnit } from 'veloqrs';
import type { LiveStrengthEdit } from 'veloqrs';

import { useTheme } from '@/shared/app';
import { goBack } from '@/shared/app/navigation';
import { useSheetRequest } from '@/shared/app/sheetRequest';
import { SegmentedSwitch, SheetActions, SheetHeader, Stack } from '@/shared/ui';
import { Button } from '@/shared/ui/Button';
import { Icon } from '@/shared/ui/Icon';
import { IconButton } from '@/shared/ui/IconButton';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import {
  useLiveStrengthSession,
  emptyEntry,
  entryText,
  entryValue,
  keypadEntry,
  type KeypadKey,
  type KeypadMode,
  type KeypadState,
} from '@/features/recording';
import { ABSENT } from '@/shared/format/absent';
import { colors, darkColors, iconSize, layout, spacing, typography } from '@/theme';

type Field = KeypadMode;

/** The engine's fixed step of a held time, in seconds, which the ending stepper repeats locally. */
const END_TIME_STEP_SECS = 5;

const KEY_ROWS: KeypadKey[][] = [
  ['1', '2', '3'],
  ['4', '5', '6'],
  ['7', '8', '9'],
  ['.', '0', 'back'],
];

const clock = (seconds: number) => {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
};

function RestLine({ startedAt }: { startedAt: number }) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now() / 1000), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <Text
      testID="strength-set-rest"
      style={[styles.caption, { color: (isDark ? darkColors : colors).textSecondary }]}
    >
      {t('strength.recorder.setRest', { time: clock(now - startedAt) })}
    </Text>
  );
}

function StrengthSetSheetContent() {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const palette = isDark ? darkColors : colors;
  const { input, resolve } = useSheetRequest<'sheets/strength-set'>();
  const live = useLiveStrengthSession();
  const { session, edit } = live;
  const [field, setField] = useState<Field>(input?.field ?? 'reps');
  const [typed, setTyped] = useState<KeypadState | null>(null);
  const [addedWeight, setAddedWeight] = useState(input?.field === 'weight');
  const [refused, setRefused] = useState(false);
  // Ending a set: the count stepped to so far, held here and sent by the caller on confirm.
  const [stepped, setStepped] = useState<number | null>(null);
  // The digits typed and not yet sent, read when the sheet leaves by any route.
  const pending = useRef<{ field: Field; state: KeypadState } | null>(null);
  const exerciseIndex = input?.exercise;
  const setIndex = input?.set;
  const ending = input?.ending === true;

  const send = useCallback(
    (kind: Field, value: number | undefined): boolean => {
      if (exerciseIndex === undefined || setIndex === undefined) return true;
      const target = { exercise: exerciseIndex, set: setIndex };
      const change: LiveStrengthEdit =
        kind === 'weight'
          ? { kind: 'SetWeightEntered', ...target, ...(value === undefined ? {} : { value }) }
          : kind === 'reps'
            ? { kind: 'SetReps', ...target, ...(value === undefined ? {} : { value }) }
            : { kind: 'SetDuration', ...target, ...(value === undefined ? {} : { value }) };
      return edit(change) !== false;
    },
    [edit, exerciseIndex, setIndex]
  );

  /** Sends what is typed, once. False when the engine refused it. */
  const commit = useCallback((): boolean => {
    if (ending) return true;
    const held = pending.current;
    pending.current = null;
    setTyped(null);
    if (!held) return true;
    const value = entryValue(held.state, held.field);
    if (value === undefined) return true;
    return send(held.field, value);
  }, [send, ending]);

  // A Back or a swipe sends what is typed and drops a refusal: the list shows it.
  useEffect(() => () => void commit(), [commit]);

  if (!input || !session) return null;
  const exercise = session.exercises[input.exercise];
  const set = exercise?.sets[input.set];
  if (!exercise || !set) return null;

  const weightKey =
    session.weightUnit === FfiWeightUnit.Pound
      ? 'strength.recorder.weightLb'
      : 'strength.recorder.weightKg';
  const fields: Field[] = ending
    ? [field]
    : exercise.weighted || addedWeight || set.weightKg != null
      ? exercise.timed
        ? ['weight', 'time']
        : ['weight', 'reps']
      : ['reps', 'time'];
  const canAddWeight = !ending && !fields.includes('weight');
  const fieldLabel = (f: Field) =>
    t(
      f === 'weight'
        ? 'strength.recorder.setFieldWeight'
        : f === 'reps'
          ? 'strength.recorder.setFieldReps'
          : 'strength.recorder.setFieldTime'
    );

  const planned =
    field === 'weight' ? set.displayWeight : field === 'reps' ? set.reps : set.durationSecs;
  const endCount = stepped ?? planned ?? 0;
  const current = ending ? endCount : planned;
  const reading =
    typed !== null
      ? entryText(typed, field) || ABSENT
      : current == null
        ? ABSENT
        : field === 'weight'
          ? t(weightKey, { value: current })
          : field === 'time'
            ? clock(current)
            : String(current);

  const press = (key: KeypadKey) => {
    setRefused(false);
    const next = keypadEntry(typed ?? emptyEntry, key, field);
    pending.current = { field, state: next };
    setTyped(next);
  };

  const pickField = (next: Field) => {
    if (next === field) return;
    if (!commit()) setRefused(true);
    if (next === 'time' && field === 'reps') send('reps', undefined);
    else if (next === 'reps' && field === 'time') send('time', undefined);
    setField(next);
  };

  const step = (direction: 1 | -1) => {
    if (ending) {
      const held = pending.current;
      const base = (held ? entryValue(held.state, held.field) : undefined) ?? endCount;
      const unit = field === 'time' ? END_TIME_STEP_SECS : 1;
      pending.current = null;
      setTyped(null);
      setStepped(Math.max(0, base + direction * unit));
      return;
    }
    commit();
    edit({
      kind: field === 'weight' ? 'StepWeight' : field === 'reps' ? 'StepReps' : 'StepDuration',
      exercise: input.exercise,
      set: input.set,
      value: direction,
    });
  };

  const done = () => {
    if (ending) {
      const held = pending.current;
      const typedValue = held ? entryValue(held.state, held.field) : undefined;
      resolve(typedValue ?? endCount);
      return;
    }
    if (!commit()) {
      setRefused(true);
      return;
    }
    resolve(true);
  };

  const lastParts: string[] = [];
  if (set.lastDisplayWeight != null) lastParts.push(t(weightKey, { value: set.lastDisplayWeight }));
  if (set.lastReps != null) lastParts.push(String(set.lastReps));
  else if (set.lastDurationSecs != null) lastParts.push(clock(set.lastDurationSecs));
  const lastTime =
    lastParts.length > 0
      ? t('strength.recorder.setLastTime', { value: lastParts.join(' × ') })
      : null;

  const setTitle = t('strength.recorder.setTitle', {
    exercise: exercise.displayName,
    n: input.set + 1,
  });

  const actions = {
    onCancel: () => goBack(),
    cancelTestID: 'strength-set-cancel',
    confirm: {
      label: t(ending ? 'strength.recorder.confirmSet' : 'common.done'),
      onPress: done,
      testID: 'strength-set-done',
    },
  };

  return (
    <View testID="strength-set-sheet" style={styles.sheet}>
      <SheetHeader
        title={ending ? t('strength.nowBar.endSet') : setTitle}
        subtitle={ending ? setTitle : undefined}
        {...actions}
      />
      <View style={styles.body}>
        {session.restStartedAt != null ? <RestLine startedAt={session.restStartedAt} /> : null}
        {ending ? null : (
          <SegmentedSwitch
            testID="strength-set-field"
            value={field}
            options={fields.map((f) => ({ value: f, label: fieldLabel(f) }))}
            onChange={pickField}
          />
        )}
        {canAddWeight ? (
          <Button
            testID="strength-set-add-weight"
            size="sm"
            variant="ghost"
            label={t('strength.recorder.setAddWeight')}
            onPress={() => {
              setAddedWeight(true);
              pickField('weight');
            }}
          />
        ) : null}
        <Stack row justify="between">
          <IconButton
            testID="strength-set-minus"
            round={layout.largeControl}
            ground={palette.fillNeutral}
            ink={palette.textPrimary}
            accessibilityLabel={t('strength.recorder.decrease', { what: fieldLabel(field) })}
            onPress={() => step(-1)}
          >
            <Icon name="minus" size={iconSize.md} color={palette.textPrimary} />
          </IconButton>
          <Text
            testID="strength-set-value"
            style={[styles.value, { color: palette.textPrimary }]}
            accessibilityLabel={`${fieldLabel(field)} ${reading}`}
          >
            {reading}
          </Text>
          <IconButton
            testID="strength-set-plus"
            round={layout.largeControl}
            ground={palette.fillNeutral}
            ink={palette.textPrimary}
            accessibilityLabel={t('strength.recorder.increase', { what: fieldLabel(field) })}
            onPress={() => step(1)}
          >
            <Icon name="plus" size={iconSize.md} color={palette.textPrimary} />
          </IconButton>
        </Stack>
        {refused ? (
          <Text
            testID="strength-set-error"
            accessibilityRole="alert"
            style={[styles.caption, { color: palette.errorText }]}
          >
            {t('strength.recorder.setValueRefused')}
          </Text>
        ) : null}
        {lastTime ? (
          <Text
            testID="strength-set-last"
            style={[styles.caption, { color: palette.textSecondary }]}
          >
            {lastTime}
          </Text>
        ) : null}
        <View style={styles.keypad}>
          {KEY_ROWS.map((row) => (
            <View key={row.join('')} style={styles.keyRow}>
              {row.map((key) => {
                const hidden = key === '.' && field !== 'weight';
                const label =
                  key === 'back'
                    ? t('strength.recorder.setBackspace')
                    : key === '.'
                      ? t('strength.recorder.setDecimal')
                      : key;
                return key === 'back' ? (
                  <IconButton
                    key={key}
                    testID={`strength-set-key-${key}`}
                    accessibilityLabel={label}
                    ground={palette.fillNeutral}
                    ink={palette.textPrimary}
                    onPress={() => press(key)}
                    style={styles.key}
                  >
                    <Icon name="backspace-outline" size={iconSize.md} color={palette.textPrimary} />
                  </IconButton>
                ) : (
                  <Button
                    key={key}
                    testID={`strength-set-key-${key}`}
                    variant="ghost"
                    label={key}
                    accessibilityLabel={label}
                    disabled={hidden}
                    onPress={() => press(key)}
                    style={[
                      styles.key,
                      { backgroundColor: palette.fillNeutral },
                      hidden && styles.hiddenKey,
                    ]}
                  />
                );
              })}
            </View>
          ))}
        </View>
      </View>
      <SheetActions {...actions} />
    </View>
  );
}

export default withScreenBoundary(StrengthSetSheetContent, 'Strength set');

const styles = StyleSheet.create({
  sheet: { paddingBottom: spacing.xl },
  body: { paddingHorizontal: layout.screenPadding, gap: spacing.md },
  value: { ...typography.headlineNumber, flex: 1, textAlign: 'center' },
  caption: { ...typography.caption, textAlign: 'center' },
  keypad: { gap: spacing.sm },
  keyRow: { flexDirection: 'row', gap: spacing.sm },
  key: {
    flex: 1,
    minHeight: layout.largeControl,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: layout.borderRadiusMd,
  },
  hiddenKey: { opacity: 0 },
});
