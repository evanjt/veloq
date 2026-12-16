/**
 * The controls above the performance plot, in fixed rows: the sport menu at
 * the start and the range menu and info button at the end, then the track of
 * views, then the track of directions. A slot a subject cannot fill takes no
 * space, and a view that can be drawn is always drawn, disabled when it has
 * no data, so data changing never adds, removes or moves a control. The menu
 * row is never shorter than a compact select, and grows with it at larger
 * font scales.
 */

import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { SegmentedSwitch } from '@/shared/ui';
import { controlHeight, spacing } from '@/theme';
import {
  PLOT_LABEL_KEYS,
  PLOT_TYPES,
  type PerformancePlotType,
} from '@/features/routes/lib/performancePanel';

interface PerformanceControlsRowProps {
  sport?: React.ReactNode;
  view?: React.ReactNode;
  direction?: React.ReactNode;
  range?: React.ReactNode;
}

export function PerformanceControlsRow({
  sport,
  view,
  direction,
  range,
}: PerformanceControlsRowProps) {
  return (
    <View testID="performance-controls" style={styles.controls}>
      <View style={styles.menus}>
        {sport}
        <View style={styles.spacer} />
        {range}
      </View>
      {view}
      {direction}
    </View>
  );
}

interface PerformanceViewTabsProps {
  available: readonly PerformancePlotType[];
  value: PerformancePlotType;
  onChange: (type: PerformancePlotType) => void;
}

/** The view track: every view is drawn, and one without data is disabled. */
export function PerformanceViewTabs({ available, value, onChange }: PerformanceViewTabsProps) {
  const { t } = useTranslation();
  return (
    <SegmentedSwitch
      testID="chart-view"
      value={value}
      onChange={onChange}
      options={PLOT_TYPES.map((type) => ({
        value: type,
        label: t(PLOT_LABEL_KEYS[type]),
        disabled: !available.includes(type),
      }))}
    />
  );
}

const styles = StyleSheet.create({
  controls: {
    gap: spacing.sm,
    marginBottom: spacing.sm,
  },
  menus: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: controlHeight.chip,
  },
  spacer: {
    flex: 1,
  },
});
