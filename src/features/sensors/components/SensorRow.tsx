import React from 'react';
import { StyleSheet, View } from 'react-native';

import { useTheme } from '@/shared/app';
import { Card } from '@/shared/ui/Card';
import { Icon } from '@/shared/ui/Icon';
import { NameText } from '@/shared/ui/NameText';
import { Row } from '@/shared/ui/Row';
import { Stack } from '@/shared/ui/Stack';
import { colors, darkColors, iconSize, spacing, typography } from '@/theme';

import { SIGNAL_ICONS } from '../lib/sensorDisplay';
import type { SignalLevel } from '../lib/sensorRows';

export interface SensorRowProps {
  testID: string;
  /** The sensor's name as it reads on screen. */
  name: string;
  /** The link strength beside the name, with the label a screen reader reads for it. */
  signal?: { level: SignalLevel; label: string; testID: string } | undefined;
  /** Lines under the name: what it measures, its state, its live values. */
  children?: React.ReactNode;
  /** Controls at the trailing edge, beside the row rather than inside its press target. */
  accessory?: React.ReactNode;
  /** What the row does when pressed, drawn after the body. Without it the row only reports. */
  press?: { onPress: () => void; accessibilityLabel: string; trailing?: React.ReactNode };
  /** Draw the row on a flat card, for a list that has no surface of its own. */
  framed?: boolean;
}

/**
 * One sensor in a list: its name and link strength over the lines that describe it, with the
 * controls that act on it. The pre-ride list, the paired list and the scan results are all this
 * row, so a sensor reads the same wherever it is listed.
 */
export function SensorRow({
  testID,
  name,
  signal,
  children,
  accessory,
  press,
  framed,
}: SensorRowProps) {
  const { isDark } = useTheme();
  const palette = isDark ? darkColors : colors;

  const body = (
    <View style={styles.body}>
      <Stack row gap="xs">
        <NameText style={[styles.name, { color: palette.textPrimary }]}>{name}</NameText>
        {signal ? (
          <Icon
            testID={signal.testID}
            name={SIGNAL_ICONS[signal.level]}
            size={iconSize.sm}
            color={palette.textSecondary}
            accessibilityLabel={signal.label}
          />
        ) : null}
      </Stack>
      {children}
    </View>
  );

  const row = press ? (
    <Row
      testID={testID}
      behaviour="act"
      inset={framed ? 'row' : 'none'}
      accessibilityLabel={press.accessibilityLabel}
      onPress={press.onPress}
      accessory={accessory}
    >
      {body}
      {press.trailing}
    </Row>
  ) : (
    <Row testID={testID} inset={framed ? 'row' : 'none'} accessory={accessory}>
      {body}
    </Row>
  );

  return framed ? (
    <Card variant="flat" padding="none" testID={`card-${testID}`}>
      {row}
    </Card>
  ) : (
    row
  );
}

const styles = StyleSheet.create({
  body: { flex: 1, gap: spacing.xxs },
  name: { ...typography.bodyBold, flexShrink: 1 },
});
