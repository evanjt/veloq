import React, { useMemo } from 'react';
import { View, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { useTheme } from '@/shared/app';
import { useSectionPerformances } from '@/features/routes';
import { useSectionDetail } from '@/shared/native/useSectionDetail';
import { Shimmer } from '@/shared/ui/Shimmer';
import { ErrorState } from '@/shared/ui/ErrorState';
import { SheetTrackDrawing } from './SheetTrackDrawing';
import { SectionPerformanceTimeline } from './SectionPerformanceTimeline';
import { RecentEffortsList } from './RecentEffortsList';
import { formatDuration, formatEpochDayUtc } from '@/shared/format/format';
import { formatPercent } from '@/shared/format';
import { colors, darkColors, spacing, typography } from '@/theme';
import { prRecordOf } from '@/features/insights/lib/directionBests';
import { insightGraphicColour } from '@/features/insights/lib/insightCategory';
import type { Insight } from '@/types';
import { Badge } from '@/shared/ui/Badge';
import { Card } from '@/shared/ui/Card';

interface SectionPRContentProps {
  insight: Insight;
}

export const SectionPRContent = React.memo(function SectionPRContent({
  insight,
}: SectionPRContentProps) {
  const { isDark } = useTheme();
  const { t } = useTranslation();
  const prData = insight.supportingData?.sections?.[0];
  const sectionId = prData?.sectionId ?? null;
  const { section, error: sectionError, retry: retrySection } = useSectionDetail(sectionId);
  // The timeline and effort list show the sport the record was set in.
  const {
    records,
    bests,
    isLoading,
    error: streamsError,
    refetch: refetchStreams,
  } = useSectionPerformances(section, prData?.sportType);

  // The record's sport, not the section's: shared ground holds a record in
  // each sport that travels it.
  const bestRecord = useMemo(() => prRecordOf(bests), [bests]);
  const bestTime = prData?.bestTime ?? bestRecord?.bestTime ?? null;
  const bestTimeFormatted = bestTime != null ? formatDuration(bestTime) : null;
  const effortCount = prData?.standingCount;
  const delta = prData?.deltaSeconds;
  const deltaFormatted = delta != null && delta > 0 ? formatDuration(delta) : null;
  const previousBestDate =
    prData?.previousBestDate != null ? formatEpochDayUtc(prData.previousBestDate) : undefined;
  const previousBestTimeFormatted =
    prData?.previousBestTime != null ? formatDuration(prData.previousBestTime) : null;
  const percentileFaster = prData?.percentileFaster;

  return (
    <View style={styles.container}>
      {sectionError !== undefined ? (
        <ErrorState
          variant="inline"
          error={sectionError}
          onRetry={retrySection}
          testID="section-read-failure"
        />
      ) : null}

      <SheetTrackDrawing points={section?.polyline} />

      {/* What the record beat; the time itself is the sheet's figure */}
      {bestTimeFormatted ? (
        <Card variant="tinted" padding="md" style={styles.statCard}>
          {/* Delta from previous best */}
          {deltaFormatted ? (
            <Text style={[styles.deltaText, isDark && styles.prTextDark]}>
              {t('insights.sectionPrSheet.fromPrevious', { delta: deltaFormatted })}
            </Text>
          ) : null}

          {/* Previous best context */}
          {previousBestTimeFormatted && previousBestDate ? (
            <Text style={[styles.previousText, isDark && styles.previousTextDark]}>
              {t('insights.sectionPrSheet.previous', {
                time: previousBestTimeFormatted,
                date: previousBestDate,
              })}
            </Text>
          ) : null}

          {/* Stats row: effort count + percentile */}
          <View style={styles.contextRow}>
            {effortCount != null && effortCount > 1 ? (
              <Badge
                tone="neutral"
                isDark={isDark}
                testID="section-pr-efforts-badge"
                text={t('insights.sectionPrSheet.efforts', { count: effortCount })}
              />
            ) : null}
            {percentileFaster != null && percentileFaster > 0 ? (
              <Badge
                tone="neutral"
                isDark={isDark}
                testID="section-pr-percentile-badge"
                text={t('insights.sectionPrSheet.fasterThan', {
                  percent: formatPercent(percentileFaster, 0),
                })}
              />
            ) : null}
          </View>
        </Card>
      ) : null}

      {/* Performance timeline chart */}
      {streamsError ? (
        <ErrorState
          variant="inline"
          error={streamsError}
          onRetry={refetchStreams}
          testID="section-stream-failure"
        />
      ) : isLoading ? (
        <Card variant="tinted" padding="sm">
          <Shimmer width="100%" height={160} borderRadius={8} />
        </Card>
      ) : records.length >= 2 ? (
        <SectionPerformanceTimeline
          records={records}
          bests={bests}
          lineColor={insightGraphicColour(insight.category, isDark)}
        />
      ) : null}

      {/* Recent efforts list */}
      {!streamsError && !isLoading && records.length > 0 ? (
        <RecentEffortsList records={records} bests={bests} />
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    gap: spacing.sm,
  },
  statCard: {
    alignItems: 'center',
    gap: spacing.xs,
  },
  deltaText: {
    ...typography.bodyBold,
    color: colors.achievementText,
    fontVariant: ['tabular-nums'],
  },
  prTextDark: {
    color: darkColors.achievementText,
  },
  previousText: {
    ...typography.bodyCompact,
    color: colors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  previousTextDark: {
    color: darkColors.textSecondary,
  },
  contextRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: spacing.xs,
    marginTop: spacing.xs,
  },
});
