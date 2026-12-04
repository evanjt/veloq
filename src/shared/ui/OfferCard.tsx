/**
 * A card on the feed that offers or asks something, and the athlete answers or dismisses.
 *
 * Every offer drew its own header row, title and description styles in both
 * themes, and laid its buttons out its own way, so two offers on one feed read
 * as two designs. This is the one shape: a glyph and the card title through
 * `CardHeader`, the body lines, then the dismiss and the actions as one
 * `ButtonRow`, dismiss first. What the card says and whether it shows stay with
 * the caller.
 */

import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';

import { useTheme } from '@/shared/app';
import { iconSize, spacing, themePalette, typography } from '@/theme';

import type { ButtonProps } from './Button';
import { ButtonRow } from './ButtonRow';
import { Card } from './Card';
import { CardHeader } from './CardHeader';
import { Icon, type IconName } from './Icon';

/** One answer the card offers, drawn as a small button. */
export interface OfferAction {
  label: string;
  onPress: ButtonProps['onPress'];
  testID?: string;
  disabled?: boolean;
  loading?: boolean;
}

export interface OfferCardProps {
  title: string;
  /** The glyph before the title that marks what the offer is about. */
  icon: IconName;
  /** The answer that sets the offer aside, drawn first and quiet. */
  dismiss: OfferAction;
  /** A second way to set the offer aside for good, drawn beside the dismiss and as quiet. */
  dismissFor?: OfferAction;
  /** The answers that take the offer up, drawn after the dismiss. */
  actions?: readonly OfferAction[];
  /** Read out as soon as the card appears, for an ask that holds work back until answered. */
  alert?: boolean;
  testID?: string;
  /** Names the row of answers, so a check can measure how they sit. */
  actionsTestID?: string;
  /** The body: `OfferLine`s, and any link or notice that belongs to the offer. */
  children?: React.ReactNode;
}

export function OfferCard({
  title,
  icon,
  dismiss,
  dismissFor,
  actions = [],
  alert = false,
  testID,
  actionsTestID,
  children,
}: OfferCardProps) {
  const { isDark } = useTheme();
  const palette = themePalette(isDark);

  return (
    <View testID={testID} accessibilityRole={alert ? 'alert' : undefined}>
      <Card variant="raised">
        <CardHeader
          title={title}
          leading={<Icon name={icon} size={iconSize.lg} color={palette.textPrimary} />}
        />
        <View style={styles.body}>
          {children}
          <ButtonRow
            {...(actionsTestID ? { testID: actionsTestID } : {})}
            actions={[
              { ...dismiss, variant: 'ghost', size: 'sm' },
              ...(dismissFor
                ? [{ ...dismissFor, variant: 'ghost' as const, size: 'sm' as const }]
                : []),
              ...actions.map((action) => ({
                ...action,
                variant: 'primary' as const,
                size: 'sm' as const,
              })),
            ]}
          />
        </View>
      </Card>
    </View>
  );
}

export interface OfferLineProps {
  children: React.ReactNode;
  /** `primary` for the thing the offer names, such as the backup it found; `secondary` otherwise. */
  tone?: 'primary' | 'secondary';
  testID?: string | undefined;
}

/** A line of an offer's body. */
export function OfferLine({ children, tone = 'secondary', testID }: OfferLineProps) {
  const { isDark } = useTheme();
  const palette = themePalette(isDark);
  return (
    <Text
      testID={testID}
      style={
        tone === 'primary'
          ? [styles.primary, { color: palette.textPrimary }]
          : [styles.secondary, { color: palette.textSecondary }]
      }
    >
      {children}
    </Text>
  );
}

const styles = StyleSheet.create({
  body: {
    gap: spacing.sm,
  },
  primary: {
    ...typography.body,
  },
  secondary: {
    ...typography.bodySmall,
  },
});
