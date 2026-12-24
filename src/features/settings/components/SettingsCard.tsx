/**
 * The card a settings list sits in: `Card` with no padding so its rows run to the edge, inset from
 * the screen by the screen padding. `Card` carries no margin, so the inset and the 16 dp gap to
 * the next card live on this wrapper.
 *
 * A notice on a settings page takes the same inset through `SettingsNotice`, so it lines up with
 * the cards beside it rather than running to the screen edge.
 */

import React from 'react';
import { View, type ViewStyle } from 'react-native';

import { Card, type CardPadding } from '@/shared/ui/Card';
import { layout, spacing } from '@/theme';

const PAGE_INSET: ViewStyle = {
  marginHorizontal: layout.screenPadding,
  marginBottom: spacing.md,
};

interface SettingsCardProps {
  testID?: string;
  padding?: CardPadding;
  /** Space between the card's children. */
  gap?: number;
  children?: React.ReactNode;
}

export function SettingsCard({ testID, padding = 'none', gap, children }: SettingsCardProps) {
  return (
    <View style={PAGE_INSET}>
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

interface SettingsNoticeProps {
  testID?: string;
  children?: React.ReactNode;
}

/** A notice on a settings page, inset from the screen the way a `SettingsCard` is. */
export function SettingsNotice({ testID, children }: SettingsNoticeProps) {
  return (
    <View testID={testID} style={PAGE_INSET}>
      {children}
    </View>
  );
}
