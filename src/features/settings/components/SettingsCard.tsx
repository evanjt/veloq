/**
 * The card a settings list sits in: `Card` with no padding so its rows run to the edge, inset from
 * the screen by the screen padding. `Card` carries no margin, so the inset and the 16 dp gap to
 * the next card live on this wrapper.
 */

import React from 'react';
import { View } from 'react-native';

import { Card, type CardPadding } from '@/shared/ui/Card';
import { layout, spacing } from '@/theme';

interface SettingsCardProps {
  testID?: string;
  padding?: CardPadding;
  /** Space between the card's children. */
  gap?: number;
  children?: React.ReactNode;
}

export function SettingsCard({ testID, padding = 'none', gap, children }: SettingsCardProps) {
  return (
    <View
      style={{
        marginHorizontal: layout.screenPadding,
        marginBottom: spacing.md,
      }}
    >
      <Card
        variant="flat"
        padding={padding}
        {...(testID !== undefined && { testID })}
        {...(gap !== undefined && { style: { gap } })}
      >
        {children}
      </Card>
    </View>
  );
}
