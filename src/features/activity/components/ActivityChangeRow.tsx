import React from 'react';
import { View, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { Row } from '@/shared/ui';
import { textStyle } from '@/shared/ui/Txt';
import { NameText } from '@/shared/ui/NameText';
import { spacing, typography, themedStyles, type Palette } from '@/theme';

interface ActivityChangeRowProps {
  testID: string;
  isDark: boolean;
  /** What the change is on: a section's or a route's name. */
  name: string;
  /** What the change did, under the name. Absent when the name already says it. */
  headline?: string | null;
  /** The reason and anything else the change names, one line each. */
  lines: readonly string[];
  /** The change's date, formatted. */
  date: string;
  accessibilityLabel: string;
  /** Opens the change in its own history. */
  onPress: () => void;
}

/** One change on an activity's tab, drawn the same whether a section's or a route's. */
export function ActivityChangeRow({
  testID,
  isDark,
  name,
  headline = null,
  lines,
  date,
  accessibilityLabel,
  onPress,
}: ActivityChangeRowProps) {
  const styles = themedStyles(makeStyles, isDark);
  return (
    <Row
      testID={testID}
      onPress={onPress}
      accessibilityLabel={accessibilityLabel}
      behaviour="navigate"
    >
      <View style={styles.rowText}>
        <NameText style={textStyle('bodyBold', 'primary', isDark)}>{name}</NameText>
        {headline != null && <Text style={styles.detail}>{headline}</Text>}
        {lines.map((line) => (
          <Text key={line} style={styles.detail}>
            {line}
          </Text>
        ))}
        <Text style={styles.detail}>{date}</Text>
      </View>
    </Row>
  );
}

const makeStyles = (palette: Palette) =>
  StyleSheet.create({
    rowText: {
      flex: 1,
    },
    detail: {
      ...typography.bodyCompact,
      color: palette.textSecondary,
      marginTop: spacing.xxs,
    },
  });
