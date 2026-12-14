/**
 * Heart rate at a matched pace on a section or a route: each counted effort's heart rate
 * moved to the trend's reference pace (or power), oldest to newest. The engine computes
 * the series and the regression in the performance read, this only plots them.
 */

import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { ChangeChip, ChartCard, Stack, Txt } from '@/shared/ui';
import {
  lanesSummary,
  Sparkline,
  SPARKLINE_RANGE_WIDTH,
  useMeasuredWidth,
  type SparklinePoint,
  type SummarySeries,
} from '@/shared/charts';
import { formatDecimal, formatSigned } from '@/shared/format';
import { formatShortDate } from '@/shared/format/format';
import { wallClockSecondsToLocalDate } from '@/shared/time/startDate';
import type { TrendDirection } from '@/shared/format/trend';
import { efficiencyReference } from '@/shared/format/efficiencyReference';
import { useMetricSystem } from '@/shared/app/useMetricSystem';
import { colors, darkColors, spacing, typography } from '@/theme';
import { EfficiencyDirection, type EfficiencyTrend } from 'veloqrs';

const CHART_HEIGHT = 56;

interface SectionEfficiencyCardProps {
  /** The performance read's trend for the sport on screen, absent while it is read. */
  trend: EfficiencyTrend | null | undefined;
  isDark: boolean;
}

export function SectionEfficiencyCard({ trend, isDark }: SectionEfficiencyCardProps) {
  const { t } = useTranslation();
  const { width, onLayout } = useMeasuredWidth();
  const isMetric = useMetricSystem();

  const reading = useMemo(() => {
    if (!trend || trend.points.length === 0) return null;
    const unit = 'bpm';
    const format = (bpm: number) => `${Math.round(bpm)} ${unit}`;
    const name = t('insights.efficiencyTrend.quantity');
    // Efforts sit at their date, so a long gap between two of them reads as one.
    const points: SparklinePoint[] = trend.points.map((p) => ({
      label: formatShortDate(wallClockSecondsToLocalDate(p.date)),
      key: String(p.date),
      value: p.hrAtReferencePace,
      date: p.date,
    }));
    const series: SummarySeries = { name, unit, points, format };
    return {
      name,
      unit,
      points,
      format,
      summary: lanesSummary(
        t('sections.aerobicEfficiencySpoken', {
          title: t('sections.aerobicEfficiency'),
          efforts: trend.effortCount,
        }),
        [series],
        t
      ),
    };
  }, [trend, t]);

  if (!trend) return null;

  const reference = efficiencyReference(trend, isMetric);
  const interval = formatDecimal(trend.hrChangeIntervalBpm, 1);
  const tooFew = trend.effortsNeeded > 0;
  const called = trend.direction !== EfficiencyDirection.Flat;
  const signedHrChange = formatSigned(trend.hrChangeBpm, 0);
  const detail = tooFew
    ? t('sections.aerobicEfficiencyTooFew', { count: trend.effortsNeeded })
    : t(called ? 'sections.aerobicEfficiencyDetail' : 'sections.aerobicEfficiencyDetailFlat', {
        reference,
        efforts: trend.effortCount,
        hrChange: signedHrChange,
        interval,
      });
  // The chip states the measured change, never a judgement of it.
  const chip = tooFew
    ? null
    : {
        text: called ? `${signedHrChange} bpm` : t('sections.efficiencyVerdictFlat'),
        direction: !called ? 'flat' : trend.hrChangeBpm < 0 ? 'down' : 'up',
      };

  return (
    <ChartCard
      blockId="section-efficiency-card"
      accessibilityRole="summary"
      title={t('sections.aerobicEfficiency')}
      style={{ gap: spacing.xs }}
    >
      <Stack row gap="sm">
        <Text
          testID="section-efficiency-detail"
          style={[styles.detail, isDark && styles.detailDark]}
        >
          {detail}
        </Text>
        {chip ? (
          <ChangeChip
            testID="section-efficiency-verdict"
            text={chip.text}
            trend={{ direction: chip.direction as TrendDirection, verdict: 'moved' }}
            isDark={isDark}
          />
        ) : null}
      </Stack>

      <View onLayout={onLayout}>
        {reading ? (
          // A lower heart rate at the same pace is drawn higher.
          <Sparkline
            testID="section-efficiency-chart"
            name={reading.name}
            unit={reading.unit}
            points={reading.points}
            format={reading.format}
            summary={reading.summary}
            width={Math.max(0, width - SPARKLINE_RANGE_WIDTH - spacing.xs)}
            height={CHART_HEIGHT}
            color={isDark ? darkColors.chartSeries : colors.chartSeries}
            showRange
            invert
            showDataButton
          />
        ) : (
          <View style={styles.plot} />
        )}
      </View>

      <Txt role="caption" tone="secondary" testID="section-efficiency-axis">
        {t('sections.aerobicEfficiencyInverted')}
      </Txt>
      <Txt role="caption" tone="secondary" testID="section-efficiency-caption">
        {t('sections.aerobicEfficiencyCaption', {
          quantity: t('insights.efficiencyTrend.quantity'),
        })}
      </Txt>
    </ChartCard>
  );
}

const styles = StyleSheet.create({
  detail: {
    ...typography.bodySmall,
    color: colors.textSecondary,
    flex: 1,
  },
  detailDark: {
    color: darkColors.textSecondary,
  },
  plot: {
    height: CHART_HEIGHT,
  },
});
