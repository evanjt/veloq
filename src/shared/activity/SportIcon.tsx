/**
 * A sport's glyph, with its sub-sport badge in the corner when it has one.
 *
 * The badge draws at the smallest icon step on a disc in the colour of the
 * surface the icon sits on, which cuts it out of the base glyph.
 */

import React, { memo } from 'react';
import { StyleSheet, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { useTheme } from '@/shared/app';
import { Icon, type IconName } from '@/shared/ui/Icon';
import { colourTokens, iconSize, layout, spacing, type ColourToken } from '@/theme';
import { sportIcon } from './sportIcon';

type SportSurface = Extract<
  ColourToken,
  'surface-page' | 'surface' | 'surface-raised' | 'surface-input'
>;

interface SportIconProps {
  type: string;
  size: number;
  color: string;
  /** The surface the icon sits on, so the badge's ground matches it. */
  surface?: SportSurface;
  /** A raw ground colour, for an icon on a fill that is not one of the surfaces. */
  ground?: string;
  testID?: string | undefined;
  style?: StyleProp<TextStyle>;
}

const GROUND = iconSize.xs + spacing.xxs;

export const SportIcon = memo(function SportIcon({
  type,
  size,
  color,
  surface = 'surface',
  ground: groundOverride,
  testID,
  style,
}: SportIconProps) {
  const { isDark } = useTheme();
  const { glyph, badge } = sportIcon(type);
  // Below the medium rung the badge would cover the glyph, so the glyph stands alone.
  if (!badge || size < iconSize.md)
    return <Icon name={glyph} size={size} color={color} testID={testID} style={style} />;
  const ground = groundOverride ?? colourTokens[isDark ? 'dark' : 'light'][surface];
  return (
    <View testID={testID} style={[{ width: size, height: size }, style as StyleProp<ViewStyle>]}>
      <Icon name={glyph} size={size} color={color} />
      <View
        testID="sport-icon-badge-ground"
        style={[styles.ground, { backgroundColor: ground }]}
        pointerEvents="none"
      >
        <Icon name={badge} size={iconSize.xs} color={color} />
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  ground: {
    position: 'absolute',
    right: -spacing.xxs,
    bottom: -spacing.xxs,
    width: GROUND,
    height: GROUND,
    borderRadius: layout.borderRadiusFull,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

/** A glyph slot that takes an icon name, or a sport so the slot draws its corner badge too. */
export type SlotGlyph = IconName | { sport: string };

interface SlotIconProps {
  glyph: SlotGlyph;
  size: number;
  color: string;
  surface?: SportSurface;
  ground?: string;
  testID?: string | undefined;
}

/** Draws a `SlotGlyph`: a plain name as one glyph, a sport as `SportIcon`. */
export function SlotIcon({ glyph, size, color, surface, ground, testID }: SlotIconProps) {
  if (typeof glyph === 'string')
    return <Icon name={glyph} size={size} color={color} testID={testID} />;
  return (
    <SportIcon
      type={glyph.sport}
      size={size}
      color={color}
      testID={testID}
      {...(surface !== undefined && { surface })}
      {...(ground !== undefined && { ground })}
    />
  );
}
