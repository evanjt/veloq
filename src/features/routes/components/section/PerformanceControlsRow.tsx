/**
 * The one row of controls above the performance plot, in fixed slots: the
 * sport menu at the start, the view menu after it, the direction chip, the
 * range menu and the info button at the end. A slot a subject cannot fill takes no width, and a
 * control that can be drawn is always drawn, disabled when it has nothing to
 * choose, so data changing never adds, removes or resizes a control. The row
 * is never shorter than a compact select, and grows with it at larger font
 * scales.
 */

import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { SelectButton } from '@/shared/ui';
import { controlHeight, spacing } from '@/theme';
import {
  PLOT_LABEL_KEYS,
  performanceViewMenu,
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
      {sport}
      {view}
      {direction}
      <View style={styles.spacer} />
      {range}
    </View>
  );
}

interface PerformanceViewSelectProps {
  available: readonly PerformancePlotType[];
  value: PerformancePlotType;
  onChange: (type: PerformancePlotType) => void;
}

/** The view menu: drawn on every state, disabled while one view is available. */
export function PerformanceViewSelect({ available, value, onChange }: PerformanceViewSelectProps) {
  const { t } = useTranslation();
  const { options, disabled } = performanceViewMenu(available);
  return (
    <SelectButton
      testID="chart-view"
      size="compact"
      disabled={disabled}
      accessibilityLabel={t('sections.performanceView')}
      options={options.map((type) => ({ value: type, label: t(PLOT_LABEL_KEYS[type]) }))}
      value={value}
      onChange={onChange}
    />
  );
}

const styles = StyleSheet.create({
  controls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginBottom: spacing.sm,
    minHeight: controlHeight.chip,
  },
  spacer: {
    flex: 1,
  },
});
