/**
 * The mark in the lower corner of a map that opens full screen on a tap: a dim chip holding the
 * fullscreen glyph. It takes no touches of its own, the whole map is the target.
 */

import React from 'react';
import { StyleSheet, View } from 'react-native';

import { colors, colorWithOpacity, iconSize, ink, layout, opacity, spacing } from '@/theme';

import { Icon } from './Icon';

export function ExpandMark() {
  return (
    <View style={styles.mark} pointerEvents="none">
      <Icon name="fullscreen" size={iconSize.md} color={colors.textOnFill} />
    </View>
  );
}

const styles = StyleSheet.create({
  mark: {
    position: 'absolute',
    bottom: spacing.sm,
    right: spacing.sm,
    backgroundColor: colorWithOpacity(ink.black, opacity.disabled),
    borderRadius: layout.borderRadiusSm,
    padding: spacing.xs,
  },
});
