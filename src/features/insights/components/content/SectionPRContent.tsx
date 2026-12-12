import React, { useCallback } from 'react';
import { View, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useTheme } from '@/shared/app';
import { useSectionPerformances } from '@/features/routes';
import { useSectionDetail } from '@/shared/native/useSectionDetail';
import { Shimmer } from '@/shared/ui/Shimmer';
import { ErrorState } from '@/shared/ui/ErrorState';
import { SectionPerformanceTimeline } from './SectionPerformanceTimeline';
import { formatPercent } from '@/shared/format';
import { chartHeight, spacing } from '@/theme';
import { insightGraphicColour } from '@/features/insights/lib/insightCategory';
import type { Insight } from '@/types';
import { Row, Txt } from '@/shared/ui';
import { navigateTo } from '@/shared/app/navigation';
import { fromInsightsPath } from '@/shared/app/sectionOrigin';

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

  const traversalCount = prData?.traversalCount;
  const handleOpenSection = useCallback(() => {
    if (sectionId) navigateTo(fromInsightsPath(`/section/${sectionId}`));
  }, [sectionId]);
  const effortCount = prData?.standingCount;
  const percentileFaster = prData?.percentileFaster;
  const standingLine = [
    effortCount != null && effortCount > 1
      ? t('insights.sectionPrSheet.efforts', { count: effortCount })
      : null,
    percentileFaster != null && percentileFaster > 0
      ? t('insights.sectionPrSheet.fasterThan', { percent: formatPercent(percentileFaster, 0) })
      : null,
  ]
    .filter((part): part is string => part !== null)
    .join(' · ');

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

      {/* The record and what it beat are the sheet's hero; the standing is one caption line */}
      {standingLine ? (
        <Txt role="caption" tone="secondary" testID="section-pr-standing">
          {standingLine}
        </Txt>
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
        <Shimmer width="100%" height={chartHeight.trend} borderRadius={8} />
      ) : records.length >= 2 ? (
        <SectionPerformanceTimeline
          records={records}
          bests={bests}
          lineColor={insightGraphicColour(insight.category, isDark)}
        />
      ) : null}

      {/* The timeline above plots the efforts, so one row opens the section for the rest */}
      {!streamsError && !isLoading && records.length > 0 && sectionId && traversalCount != null ? (
        <Row
          behaviour="navigate"
          testID="section-pr-all-efforts"
          accessibilityLabel={t('insights.sectionPrSheet.allEfforts', { n: traversalCount })}
          onPress={handleOpenSection}
        >
          <Txt>{t('insights.sectionPrSheet.allEfforts', { n: traversalCount })}</Txt>
        </Row>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    gap: spacing.sm,
  },
});
