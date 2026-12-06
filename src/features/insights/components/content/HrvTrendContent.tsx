import React from 'react';
import { View, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';

import { useTheme } from '@/shared/app';
import { iconSize, insightToneColor, spacing } from '@/theme';
import { Card, ComponentErrorBoundary, Stack, Txt } from '@/shared/ui';
import { Icon } from '@/shared/ui/Icon';
import { InsightSeriesChart } from '../InsightSeriesChart';
import { markedSpan } from '../InsightHistoryChart';
import { insightGraphicColour } from '../../lib/insightCategory';
import type { Insight } from '@/types';
import { formatHrv } from '@/shared/format/format';

const CHART_HEIGHT = 180;

interface HrvTrendContentProps {
  insight: Insight;
}

export const HrvTrendContent = React.memo(function HrvTrendContent({
  insight,
}: HrvTrendContentProps) {
  const { isDark } = useTheme();
  const { t } = useTranslation();

  const history = insight.supportingData?.history;
  const series = history && 'series' in history ? history.series[0] : undefined;
  const band = history && 'series' in history ? markedSpan(history.mark) : undefined;
  const avgPoint = insight.supportingData?.dataPoints?.find((dp) => dp.key === 'hrvAverage');
  const latestPoint = insight.supportingData?.dataPoints?.find((dp) => dp.key === 'hrvLatest');

  const avgValue = typeof avgPoint?.value === 'number' ? avgPoint.value : null;
  const latestValue = typeof latestPoint?.value === 'number' ? latestPoint.value : null;

  const trendColor = insightToneColor(insight.iconTone, isDark);

  return (
    <View style={styles.container}>
      {/* The average the latest reading, the sheet's figure, is read against */}
      <Card variant="tinted" padding="md" style={{ alignItems: 'center' }}>
        <Stack row gap="xs">
          <Icon name={insight.icon as never} size={iconSize.sm} color={trendColor} />
          {avgPoint && avgValue != null && (avgValue !== latestValue || latestValue == null) ? (
            <Txt role="bodyCompact" tone="secondary">
              {avgPoint.label}: {avgValue} {t('units.ms')}
            </Txt>
          ) : avgPoint && avgValue != null ? (
            <Txt role="bodyCompact" tone="secondary">
              {avgPoint.label}
            </Txt>
          ) : null}
        </Stack>
      </Card>

      {series && series.points.length >= 2 ? (
        <ComponentErrorBoundary part="chart" height={CHART_HEIGHT}>
          <Card variant="tinted" padding="sm">
            <InsightSeriesChart
              samples={series.points}
              title={series.label}
              color={insightGraphicColour(insight.category, isDark)}
              formatValue={formatHrv}
              band={band}
            />
          </Card>
        </ComponentErrorBoundary>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    gap: spacing.sm,
  },
});
