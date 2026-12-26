import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';

import { useTheme } from '@/shared/app';
import { ABSENT } from '@/shared/format/absent';
import { SegmentedSwitch, Stack } from '@/shared/ui';
import { Icon } from '@/shared/ui/Icon';
import { IconButton } from '@/shared/ui/IconButton';
import { colors, darkColors, iconSize, layout, spacing, typography } from '@/theme';
import {
  emptyEntry,
  entryText,
  entryValue,
  keypadEntry,
  type KeypadKey,
  type KeypadMode,
  type KeypadState,
} from '../lib/keypadEntry';
import { SetKeypad } from './SetKeypad';

interface SetValueEditorProps {
  /** The fields the set can hold, the first shown when there is one. */
  fields: KeypadMode[];
  field: KeypadMode;
  onFieldChange: (field: KeypadMode) => void;
  /** The value held now, or undefined for none. */
  value: number | undefined;
  /** The value as it reads, a count, a weight in the athlete's unit or a clock. */
  reading: (value: number) => string;
  /** What one press of minus or plus moves the value by. */
  step: number;
  /** The new value, or undefined once it is cleared. */
  onChange: (value: number | undefined) => void;
  testIDPrefix: string;
}

/**
 * One set's value typed on the keypad or stepped by buttons. It takes a value and answers one: the
 * page that holds the set decides what the value means, so the live sheet's pad and the builder
 * share the keys.
 */
export function SetValueEditor({
  fields,
  field,
  onFieldChange,
  value,
  reading,
  step,
  onChange,
  testIDPrefix,
}: SetValueEditorProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const palette = isDark ? darkColors : colors;
  const [typed, setTyped] = useState<KeypadState | null>(null);
  const label = (f: KeypadMode) =>
    t(
      f === 'weight'
        ? 'strength.recorder.setFieldWeight'
        : f === 'reps'
          ? 'strength.recorder.setFieldReps'
          : 'strength.recorder.setFieldTime'
    );

  const press = (key: KeypadKey) => {
    const next = keypadEntry(typed ?? emptyEntry, key, field);
    setTyped(next);
    onChange(entryValue(next, field));
  };
  const move = (direction: 1 | -1) => {
    setTyped(null);
    const moved = Math.max(0, Math.round(((value ?? 0) + direction * step) * 100) / 100);
    onChange(moved);
  };
  const shown =
    typed !== null
      ? entryText(typed, field) || ABSENT
      : value === undefined
        ? ABSENT
        : reading(value);

  return (
    <Stack gap="md" testID={`${testIDPrefix}-editor`}>
      {fields.length > 1 ? (
        <SegmentedSwitch
          testID={`${testIDPrefix}-field`}
          value={field}
          options={fields.map((f) => ({ value: f, label: label(f) }))}
          onChange={(next) => {
            setTyped(null);
            onFieldChange(next);
          }}
        />
      ) : null}
      <View style={styles.row}>
        <IconButton
          testID={`${testIDPrefix}-minus`}
          round={layout.largeControl}
          ground={palette.fillNeutral}
          ink={palette.textPrimary}
          accessibilityLabel={t('strength.recorder.decrease', { what: label(field) })}
          onPress={() => move(-1)}
        >
          <Icon name="minus" size={iconSize.md} color={palette.textPrimary} />
        </IconButton>
        <Text
          testID={`${testIDPrefix}-value`}
          style={[styles.value, { color: palette.textPrimary }]}
          accessibilityLabel={`${label(field)} ${shown}`}
        >
          {shown}
        </Text>
        <IconButton
          testID={`${testIDPrefix}-plus`}
          round={layout.largeControl}
          ground={palette.fillNeutral}
          ink={palette.textPrimary}
          accessibilityLabel={t('strength.recorder.increase', { what: label(field) })}
          onPress={() => move(1)}
        >
          <Icon name="plus" size={iconSize.md} color={palette.textPrimary} />
        </IconButton>
      </View>
      <SetKeypad field={field} onPress={press} testIDPrefix={`${testIDPrefix}-key`} />
    </Stack>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  value: { ...typography.headlineNumber, flex: 1, textAlign: 'center' },
});
