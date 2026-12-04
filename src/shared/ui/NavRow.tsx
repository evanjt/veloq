/**
 * A `Row` that opens another screen: a leading icon, a title and an optional
 * value, drawn as one navigate-form row. Past the dense text cap the value
 * moves under the title.
 */

import React from 'react';
import { Text, StyleSheet, View } from 'react-native';
import type { MaterialCommunityIcons } from '@expo/vector-icons';
import { useTheme } from '@/shared/app';
import { colors, darkColors, iconSize, spacing, typography } from '@/theme';
import { Row } from './Row';
import { useLargeText } from './useLargeText';
import { composeAccessibilityLabel } from './accessibilityLabel';
import { Icon } from './Icon';

interface NavRowProps {
  icon: React.ComponentProps<typeof MaterialCommunityIcons>['name'];
  title: string;
  subtitle?: string | undefined;
  onPress: () => void;
  /** Greys the row and stops its press. */
  disabled?: boolean;
  /** `warning` draws the icon in the warning tone, for a row that reports a fixable failure. */
  tone?: 'warning';
  testID?: string;
}

export function NavRow({ icon, title, subtitle, onPress, disabled, tone, testID }: NavRowProps) {
  const { isDark } = useTheme();
  // Past the dense cap a title and value side by side both cut off, so the
  // title wraps and the value moves under it.
  const stacked = useLargeText();
  const titleStyle = [styles.title, isDark && styles.titleDark];
  const subtitleStyle = [styles.subtitle, isDark && styles.subtitleDark];

  return (
    <Row
      testID={testID}
      behaviour="navigate"
      onPress={onPress}
      accessibilityLabel={composeAccessibilityLabel(title, subtitle)}
      disabled={disabled}
    >
      <Icon
        name={icon}
        size={iconSize.lg}
        color={
          tone === 'warning'
            ? (isDark ? darkColors : colors).warningText
            : isDark
              ? darkColors.textSecondary
              : colors.textSecondary
        }
      />
      {stacked ? (
        <View style={styles.stack}>
          <Text style={titleStyle}>{title}</Text>
          {subtitle ? (
            <Text style={subtitleStyle} numberOfLines={2}>
              {subtitle}
            </Text>
          ) : null}
        </View>
      ) : (
        <>
          <Text style={[titleStyle, styles.titleBeside]} numberOfLines={1}>
            {title}
          </Text>
          {subtitle ? (
            <Text style={[subtitleStyle, styles.subtitleBeside]} numberOfLines={1}>
              {subtitle}
            </Text>
          ) : null}
        </>
      )}
    </Row>
  );
}

const styles = StyleSheet.create({
  stack: {
    flex: 1,
  },
  title: {
    ...typography.body,
    color: colors.textPrimary,
  },
  titleBeside: {
    flex: 1,
  },
  titleDark: {
    color: colors.textOnFill,
  },
  subtitle: {
    ...typography.bodySmall,
    color: colors.textSecondary,
  },
  subtitleBeside: {
    marginRight: spacing.xs,
    maxWidth: '45%',
  },
  subtitleDark: {
    color: darkColors.textSecondary,
  },
});
