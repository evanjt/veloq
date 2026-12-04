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

import React from 'react';
import { View } from 'react-native';

import { Card, type CardLayoutStyle, type CardVariant } from './Card';
import { CardHeader, type CardHeaderProps } from './CardHeader';
import { StatTile, type StatTileProps } from './StatTile';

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
  variant?: CardVariant;
  /** Draws the heading, headline and body with no card ground. */
  embedded?: boolean;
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
  style,
  accessibilityRole,
  children,
}: ChartCardProps) {
  const content = (
    <>
      {title != null && (
        <CardHeader
          testID={`${blockId}-header`}
          title={title}
          subtitle={subtitle}
          accessory={accessory}
          leading={leading}
          value={value}
          trend={trend}
          onValuePress={onValuePress}
        />
      )}
      {headline ? <StatTile {...headline} testID={`${blockId}-headline`} /> : null}
      {children}
    </>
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
      testID={blockId}
      {...(style && { style })}
      {...(accessibilityRole && { accessibilityRole })}
    >
      {content}
    </Card>
  );
}
