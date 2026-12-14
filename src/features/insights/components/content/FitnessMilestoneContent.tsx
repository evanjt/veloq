import React from 'react';
import { View, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { useTheme } from '@/shared/app';
import { useLibraryOrigin } from '@/shared/app/source/useLibraryOrigin';
import { colors, darkColors, layout, spacing, typography, verdictColor, sizes } from '@/theme';
import { formatEpochDayUtc } from '@/shared/format/format';
import type { Insight } from '@/types';
import { SheetContext } from './SheetContext';
import { verdictRung } from '@/shared/format/trend';
import { ChangeChip } from '@/shared/ui/ChangeChip';
import { Card, Stack, Txt } from '@/shared/ui';
import { InsightHistoryChart } from '../InsightHistoryChart';

/**
 * What each milestone compares, named as its card names it. The summary says
 * where the estimate comes from in words: the hero carries the current value,
 * the chip the change and the timeline or chart the earlier value.
 */
const CONTEXT_COPY = {
  power: {
    heading: 'insights.milestoneSheet.powerHeading',
    summary: 'insights.milestoneSheet.powerSummary',
  },
  run: {
    heading: 'insights.milestoneSheet.runHeading',
    summary: 'insights.milestoneSheet.runSummary',
  },
  swim: {
    heading: 'insights.milestoneSheet.swimHeading',
    summary: 'insights.milestoneSheet.swimSummary',
  },
} as const;

interface FitnessMilestoneContentProps {
  insight: Insight;
}

export const FitnessMilestoneContent = React.memo(function FitnessMilestoneContent({
  insight,
}: FitnessMilestoneContentProps) {
  const { isDark } = useTheme();
  const { t } = useTranslation();
  const { intervals } = useLibraryOrigin();
  const dataPoints = insight.supportingData?.dataPoints;
  const [currentPoint, previousPoint, changePoint] = dataPoints ?? [];
  if (!currentPoint || !previousPoint) return null;

  const changeStr = changePoint ? String(changePoint.value) : '';
  const changeUnit = changePoint?.unit ?? '';
  // The move the generator judged for this milestone, never the change row's
  // own context, so the badge draws the one verdict the insight carries.
  const trend = insight.supportingData?.trend;
  const rung = trend ? verdictRung(trend.verdict) : 'neutral';
  const rungColor = verdictColor(rung, isDark);
  // The unit says which estimate moved: watts are the daily eFTP, a pace per
  // 100 metres or yards is critical swim speed, a pace per kilometre or mile
  // critical speed.
  const unit = currentPoint.unit ?? '';
  const kind = unit === 'W' ? 'power' : unit.startsWith('/100') ? 'swim' : 'run';
  // Each value carries the day it was read. The earlier one is the newest day at
  // or before the window's start, so it is named by its date, never by the window.
  const previousDate = previousPoint.date != null ? formatEpochDayUtc(previousPoint.date) : null;
  const currentDate = currentPoint.date != null ? formatEpochDayUtc(currentPoint.date) : null;
  const contextHeading = t(CONTEXT_COPY[kind].heading);
  // The eFTP sentence credits intervals.icu only in a library that holds its rows.
  const contextSummary = t(
    kind === 'power' && !intervals
      ? 'insights.milestoneSheet.powerSummaryVeloq'
      : CONTEXT_COPY[kind].summary
  );

  const lineColor = isDark ? darkColors.border : colors.border;
  const history = insight.supportingData?.history;
  const hasHistory = history != null && 'series' in history && history.series[0] != null;

  return (
    <View style={styles.container}>
      {/* Change badge, under the sheet's figure */}
      {changeStr ? (
        <ChangeChip
          text={changeUnit ? `${changeStr} ${changeUnit}` : changeStr}
          trend={trend}
          isDark={isDark}
          style={styles.changeChip}
        />
      ) : null}

      {/* The card's history in full, or the two days it compares when it had none: the
          earlier with its value, the current with its day alone, its value being the hero */}
      {hasHistory ? (
        <InsightHistoryChart history={history} category={insight.category} />
      ) : (
        <Card variant="tinted" padding="md">
          {/* Previous value */}
          <Stack row align="start">
            <View style={styles.timelineDotColumn}>
              <View style={[styles.timelineDot, { backgroundColor: lineColor }]} />
              <View style={[styles.timelineLine, { backgroundColor: lineColor }]} />
            </View>
            <View style={styles.timelineContent}>
              <Text style={[styles.timelineLabel, isDark && styles.timelineLabelDark]}>
                {previousDate ? `${previousPoint.label} · ${previousDate}` : previousPoint.label}
              </Text>
              <Txt role="metricValue">
                {String(previousPoint.value)}
                {previousPoint.unit ? ` ${previousPoint.unit}` : ''}
              </Txt>
            </View>
          </Stack>

          {/* Current value */}
          <Stack row align="start">
            <View style={styles.timelineDotColumn}>
              <View
                style={[
                  styles.timelineDot,
                  styles.timelineDotCurrent,
                  { backgroundColor: rungColor },
                ]}
              />
            </View>
            <View style={styles.timelineContent}>
              <Text style={[styles.timelineLabel, isDark && styles.timelineLabelDark]}>
                {currentDate ? `${currentPoint.label} · ${currentDate}` : currentPoint.label}
              </Text>
            </View>
          </Stack>
        </Card>
      )}

      <SheetContext heading={contextHeading} body={contextSummary} />
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    gap: spacing.sm,
  },
  changeChip: {
    alignSelf: 'center',
  },
  timelineDotColumn: {
    width: 20,
    alignItems: 'center',
    paddingTop: spacing.xs,
  },
  timelineDot: {
    width: sizes.dot,
    height: sizes.dot,
    borderRadius: layout.borderRadiusFull,
  },
  timelineDotCurrent: {
    width: sizes.dotLg,
    height: sizes.dotLg,
    borderRadius: layout.borderRadiusFull,
  },
  timelineLine: {
    width: 2,
    flex: 1,
    minHeight: 20,
    marginVertical: spacing.xxs,
  },
  timelineContent: {
    flex: 1,
    paddingLeft: spacing.sm,
    paddingBottom: spacing.sm,
  },
  timelineLabel: {
    ...typography.caption,
    color: colors.textSecondary,
    marginBottom: spacing.xxs,
  },
  timelineLabelDark: {
    color: darkColors.textSecondary,
  },
});
