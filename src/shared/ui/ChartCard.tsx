/**
 * The card a chart sits in.
 *
 * Each chart card put together its own `Card`, title row and headline figure, so
 * peer charts differed in spacing and in which test ids they carried. This is the
 * one assembly: a `Card`, its `CardHeader`, an optional `StatTile` headline and the
 * body. The `blockId` is the card's stable identity, and every part's test id
 * derives from it: the card is `blockId`, its heading `blockId-header`, its
 * headline `blockId-headline`.
 *
 * A chart that already sits inside a card its screen owns takes `embedded`, which
 * draws the heading, headline and body with no card ground of their own.
 */

import React, { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { MapSheetCardCloseSpace } from '@/shared/app/MapSheetCards';
import { spacing } from '@/theme';
import { Card, type CardLayoutStyle, type CardVariant } from './Card';
import { CardHeader, type CardHeaderProps } from './CardHeader';
import { ChartCardSlotProvider, type ChartCardAction, type ChartCardSlot } from './chartCardSlot';
import { StatTile, type StatTileProps } from './StatTile';
import { TextLink } from './TextLink';

export interface ChartCardProps extends Pick<
  CardHeaderProps,
  'subtitle' | 'accessory' | 'leading' | 'value' | 'trend' | 'onValuePress'
> {
  /** The card's stable identity, from which every part's test id derives. */
  blockId: string;
  /** The heading. Absent, the card draws none: a section above it already titles the chart. */
  title?: string | undefined;
  /** The one figure the card leads with, drawn as a tile under the heading. */
  headline?: Omit<StatTileProps, 'testID'> | undefined;
  variant?: Extract<CardVariant, 'flat' | 'tinted'>;
  /** Draws the heading, headline and body with no card ground. */
  embedded?: boolean;
  /**
   * The card leads a map sheet, so the end of its header is kept clear of the sheet's close
   * control. That room is not an accessory: a chart in the card still offers its header slot.
   */
  leadsSheet?: boolean | undefined;
  style?: CardLayoutStyle;
  accessibilityRole?: 'summary';
  children?: React.ReactNode;
}

export function ChartCard({
  blockId,
  title,
  subtitle,
  accessory,
  leading,
  value,
  trend,
  onValuePress,
  headline,
  variant = 'flat',
  embedded = false,
  leadsSheet = false,
  style,
  accessibilityRole,
  children,
}: ChartCardProps) {
  const [offered, setOffered] = useState<ChartCardAction | null>(null);
  const hasHeader = title != null;
  const accessoryTaken = accessory != null;
  // A card with no header, or one whose accessory is taken, has no free slot to offer.
  const slot = useMemo<ChartCardSlot | null>(
    () => (hasHeader ? { accessoryTaken, offer: setOffered } : null),
    [hasHeader, accessoryTaken]
  );
  const trailing =
    accessory ??
    (offered ? (
      <TextLink
        label={offered.label}
        onPress={offered.onPress}
        size="caption"
        accessibilityRole="button"
        {...(offered.testID ? { testID: offered.testID } : {})}
      />
    ) : undefined);
  const headerAccessory = leadsSheet ? (
    <View style={styles.trailing}>
      {trailing}
      <MapSheetCardCloseSpace />
    </View>
  ) : (
    trailing
  );

  const content = (
    <ChartCardSlotProvider value={slot}>
      {title != null && (
        <CardHeader
          testID={`${blockId}-header`}
          title={title}
          subtitle={subtitle}
          accessory={headerAccessory}
          leading={leading}
          value={value}
          trend={trend}
          onValuePress={onValuePress}
        />
      )}
      {headline ? <StatTile {...headline} testID={`${blockId}-headline`} /> : null}
      {children}
    </ChartCardSlotProvider>
  );

  if (embedded) {
    return (
      <View testID={blockId} style={style}>
        {content}
      </View>
    );
  }

  return (
    <Card
      variant={variant}
      padding="chart"
      testID={blockId}
      {...(style && { style })}
      {...(accessibilityRole && { accessibilityRole })}
    >
      {content}
    </Card>
  );
}

const styles = StyleSheet.create({
  trailing: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
});
