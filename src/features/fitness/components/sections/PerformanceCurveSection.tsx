import React from 'react';
import { View, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Card, CardHeader } from '@/shared/ui';
import { Icon } from '@/shared/ui/Icon';
import {
  usePowerCurve,
  usePaceCurve,
  PowerCurveChart,
  PaceCurveChart,
  SwimPaceCurveChart,
  CurveFreshnessLine,
  curveFreshness,
} from '@/features/stats';
import { useTheme } from '@/shared/app';
import { type PrimarySport } from '@/features/fitness/stores';
import { iconSize, spacing, themePalette } from '@/theme';

interface PerformanceCurveSectionProps {
  sportMode: PrimarySport;
  days: number;
  currentFTP: number | null | undefined;
}

export const PerformanceCurveSection = React.memo(function PerformanceCurveSection({
  sportMode,
  days,
  currentFTP,
}: PerformanceCurveSectionProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const valueInk = themePalette(isDark).textPrimary;

  // The freshness line reads the same query the chart under it does, one cache entry.
  const powerCurve = usePowerCurve({ days, enabled: sportMode === 'Cycling' });
  const runCurve = usePaceCurve({ sport: 'Run', days, enabled: sportMode === 'Running' });
  const swimCurve = usePaceCurve({ sport: 'Swim', days, enabled: sportMode === 'Swimming' });

  // The curve on screen is a stored body, so the line dates its fetch.
  const sportCurve =
    sportMode === 'Cycling' ? powerCurve : sportMode === 'Running' ? runCurve : swimCurve;
  const freshness = curveFreshness({
    fetchedAt: sportCurve.fetchedAt,
    isLoading: sportCurve.isLoading,
  });

  const title =
    sportMode === 'Cycling'
      ? t('statsScreen.powerCurve')
      : sportMode === 'Swimming'
        ? t('statsScreen.swimPaceCurve')
        : t('statsScreen.paceCurve');
  return (
    <View style={styles.frame} testID="fitness-performance-curve">
      <Card variant="flat">
        <CardHeader
          testID="fitness-performance-curve-header"
          title={title}
          leading={
            <Icon
              name={sportMode === 'Cycling' ? 'lightning-bolt' : 'speedometer'}
              size={iconSize.md}
              color={valueInk}
            />
          }
        />
        <CurveFreshnessLine freshness={freshness} />
        {sportMode === 'Cycling' && <PowerCurveChart days={days} ftp={currentFTP} />}
        {sportMode === 'Running' && <PaceCurveChart days={days} />}
        {sportMode === 'Swimming' && <SwimPaceCurveChart days={days} />}
      </Card>
    </View>
  );
});

const styles = StyleSheet.create({
  frame: {
    marginBottom: spacing.sm,
  },
});
