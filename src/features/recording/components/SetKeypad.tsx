import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { useTheme } from '@/shared/app';
import { Button } from '@/shared/ui/Button';
import { Icon } from '@/shared/ui/Icon';
import { IconButton } from '@/shared/ui/IconButton';
import { colors, darkColors, iconSize, layout, spacing } from '@/theme';
import type { KeypadKey, KeypadMode } from '../lib/keypadEntry';

const KEY_ROWS: KeypadKey[][] = [
  ['1', '2', '3'],
  ['4', '5', '6'],
  ['7', '8', '9'],
  ['.', '0', 'back'],
];

interface SetKeypadProps {
  /** The field being typed: only a weight takes a decimal point. */
  field: KeypadMode;
  onPress: (key: KeypadKey) => void;
  /** Prefixes each key's test id, so two keypads on one screen stay apart. */
  testIDPrefix?: string;
}

/** The digit pad a set's reps, weight and time are typed on, in the live sheet and the builder. */
export function SetKeypad({ field, onPress, testIDPrefix = 'strength-set-key' }: SetKeypadProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const palette = isDark ? darkColors : colors;
  return (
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
                testID={`${testIDPrefix}-${key}`}
                accessibilityLabel={label}
                ground={palette.fillNeutral}
                ink={palette.textPrimary}
                onPress={() => onPress(key)}
                style={styles.key}
              >
                <Icon name="backspace-outline" size={iconSize.md} color={palette.textPrimary} />
              </IconButton>
            ) : (
              <Button
                key={key}
                testID={`${testIDPrefix}-${key}`}
                variant="ghost"
                label={key}
                accessibilityLabel={label}
                disabled={hidden}
                onPress={() => onPress(key)}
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
  );
}

const styles = StyleSheet.create({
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
