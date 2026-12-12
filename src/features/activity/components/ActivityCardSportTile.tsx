/** The coloured tile with the sport's icon that opens the header of an activity card, compact or full. */
import React from 'react';
import { StyleSheet, View } from 'react-native';

import { SportIcon } from '@/shared/activity/SportIcon';
import { colors, iconSize, layout, sizes } from '@/theme';
import type { ActivityType } from '@/types';

interface ActivityCardSportTileProps {
  sport: ActivityType;
  /** The sport's colour, which is the tile's ground. */
  color: string;
}

export function ActivityCardSportTile({ sport, color }: ActivityCardSportTileProps) {
  return (
    <View style={[styles.tile, { backgroundColor: color }]}>
      <SportIcon type={sport} size={iconSize.sm} color={colors.textOnFill} ground={color} />
    </View>
  );
}

const styles = StyleSheet.create({
  tile: {
    width: sizes.iconTile,
    height: sizes.iconTile,
    borderRadius: layout.borderRadiusSm,
    justifyContent: 'center',
    alignItems: 'center',
  },
});
