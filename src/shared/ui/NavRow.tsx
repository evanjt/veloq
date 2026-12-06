/**
 * A `Row` that opens another screen: a leading icon, a title and an optional
 * value, drawn as one navigate-form row. Past the dense text cap the value
 * moves under the title.
 */

import React from 'react';
import { StyleSheet, View } from 'react-native';
import type { IconName } from './Icon';
import { spacing } from '@/theme';
import { Row } from './Row';
import { useLargeText } from './useLargeText';
import { composeAccessibilityLabel } from './accessibilityLabel';
import { Txt } from './Txt';

interface NavRowProps {
  icon: IconName;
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
  // Past the dense cap a title and value side by side both cut off, so the
  // title wraps and the value moves under it.
  const stacked = useLargeText();

  return (
    <Row
      testID={testID}
      behaviour="navigate"
      onPress={onPress}
      accessibilityLabel={composeAccessibilityLabel(title, subtitle)}
      disabled={disabled}
      icon={icon}
      iconTone={tone}
    >
      {stacked ? (
        <View style={styles.stack}>
          <Txt>{title}</Txt>
          {subtitle ? (
            <Txt role="bodySmall" tone="secondary" numberOfLines={2}>
              {subtitle}
            </Txt>
          ) : null}
        </View>
      ) : (
        <>
          <Txt style={styles.titleBeside} numberOfLines={1}>
            {title}
          </Txt>
          {subtitle ? (
            <Txt role="bodySmall" tone="secondary" style={styles.subtitleBeside} numberOfLines={1}>
              {subtitle}
            </Txt>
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
  titleBeside: {
    flex: 1,
  },
  subtitleBeside: {
    marginRight: spacing.xs,
    maxWidth: '45%',
  },
});
