/**
 * The one row of controls above the performance plot: the sport menu, the
 * view menu and the range menu, in that order. A control a screen does not
 * offer is left out, and the range keeps the row's end.
 */

import React from 'react';
import { StyleSheet, View } from 'react-native';

import { spacing } from '@/theme';

interface PerformanceControlsRowProps {
  sport?: React.ReactNode;
  view?: React.ReactNode;
  range?: React.ReactNode;
}

export function PerformanceControlsRow({ sport, view, range }: PerformanceControlsRowProps) {
  return (
    <View testID="performance-controls" style={styles.controls}>
      {sport}
      {view}
      <View style={styles.spacer} />
      {range}
    </View>
  );
}

const styles = StyleSheet.create({
  controls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginBottom: spacing.sm,
  },
  spacer: {
    flex: 1,
  },
});
