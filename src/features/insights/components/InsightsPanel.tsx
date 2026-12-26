import { EmptyLibraryState } from '@/shared/app/source/EmptyLibraryState';
import React, { useCallback, useEffect, useRef } from 'react';
import { ScrollView, StyleSheet, View, type ScrollViewInstance } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSheetOpener } from '@/shared/app/sheetRequest';
import { TodayRows } from '@/features/routes';
import { InsightListCard } from './InsightListCard';
import { Button, EmptyState, ErrorState, useScrollEndInset, PressTarget, Txt } from '@/shared/ui';
import type { FfiLayoutBlock } from 'veloqrs';
import { hiddenInsightBlocks, insightsEmptyState } from '../lib/rules';
import { Card } from '@/shared/ui/Card';
import { RowDivider, RowGroup } from '@/shared/ui/RowGroup';
import { ScreenRefreshControl } from '@/shared/ui/ScreenRefreshControl';
import { formatRelativeDate } from '@/shared/format/format';
import { spacing, layout } from '@/theme';
import type { Insight } from '@/types';
import { CONFIRM_HOLD_MS } from '@/shared/ui/holdDurations';
import { useScrollToTopOnReselect } from '@/shared/ui/tabReselect';

interface InsightsPanelProps {
  insights: Insight[];
  /** Nothing is stored and nothing is filling the library, so the empty state is the library's. */
  libraryEmpty?: boolean | undefined;
  /** The pipeline threw, so the empty list says so instead of the empty-library hint. */
  failed?: boolean | undefined;
  /** Reads the insights again; offered beside the failure message. */
  onRetry?: (() => void) | undefined;
  /**
   * The date of the last wellness sync, set only when the form cards were
   * dropped because the window has no row. One quiet line says so rather
   * than letting the cards vanish unexplained.
   */
  hrvWithheldSince?: string | null | undefined;
  /** Sections holding a record set this week, by sport, as the engine counts them */
  recentPrCounts?: Readonly<Record<string, number>> | undefined;
  /** The days those records are counted over, named on the count row */
  recentRecordDays?: number | undefined;
  /**
   * If set, opens the matching insight's detail sheet on mount. Set by a tapped
   * insight notification (`/(tabs)/insights?insightId=...`). Calls
   * `onInsightOpened` once the sheet has been triggered so the parent can clear
   * the URL param.
   */
  initialInsightId?: string | undefined;
  onInsightOpened?: (() => void) | undefined;
  /** Called when the athlete pulls the page down; without it the page offers no refresh */
  onRefresh?: (() => unknown) | undefined;
  /** A refresh or the sync it asked for is running */
  refreshing?: boolean | undefined;
  /** Shown at the foot of the list while routes and sections are off, with the way back on */
  routesNotice?: React.ReactNode;
  /** The Insights layout, hidden categories included; drives the hidden footer and empty state */
  layoutBlocks?: readonly FfiLayoutBlock[] | undefined;
  /** Opens the layout editor */
  onEditLayout?: (() => void) | undefined;
}

export const InsightsPanel = React.memo(function InsightsPanel({
  insights,
  libraryEmpty,
  failed,
  onRetry,
  hrvWithheldSince,
  recentPrCounts,
  recentRecordDays,
  initialInsightId,
  onInsightOpened,
  onRefresh,
  refreshing = false,
  routesNotice,
  layoutBlocks = [],
  onEditLayout,
}: InsightsPanelProps) {
  const scrollEndInset = useScrollEndInset();
  const scrollRef = useRef<ScrollViewInstance>(null);
  useScrollToTopOnReselect('/insights', scrollRef);
  const { t } = useTranslation();
  const openSheet = useSheetOpener();
  const handleInsightPress = useCallback(
    (insight: Insight) => {
      void openSheet('sheets/insight', insight);
    },
    [openSheet]
  );
  const handleLongPress = useCallback(() => {
    if (__DEV__) void openSheet('sheets/insight-debug', undefined);
  }, [openSheet]);

  // Open the deep-linked insight once it appears in the list.
  useEffect(() => {
    if (!initialInsightId) return;
    const match = insights.find((i) => i.id === initialInsightId);
    if (match) {
      handleInsightPress(match);
      onInsightOpened?.();
    }
  }, [initialInsightId, insights, onInsightOpened, handleInsightPress]);

  const hiddenCount = hiddenInsightBlocks(layoutBlocks);
  const emptyState = insightsEmptyState(layoutBlocks, insights.length);
  const editButton = (label: string, testID: string) =>
    onEditLayout ? (
      <Button testID={testID} label={label} variant="ghost" size="sm" onPress={onEditLayout} />
    ) : null;

  const todayRows = (rows: React.ReactElement) =>
    __DEV__ ? (
      // press-area: a long press on the insight rows, in development builds
      <PressTarget
        accessibilityRole="button"
        accessibilityLabel={t('insights.title')}
        onLongPress={handleLongPress}
        delayLongPress={CONFIRM_HOLD_MS}
      >
        {rows}
      </PressTarget>
    ) : (
      rows
    );

  return (
    <View style={styles.container} testID="insights-panel">
      <ScrollView
        ref={scrollRef}
        focusable={false}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: layout.screenPadding + scrollEndInset }}
        refreshControl={
          onRefresh ? (
            <ScreenRefreshControl refreshing={refreshing} onRefresh={onRefresh} />
          ) : undefined
        }
      >
        <View style={styles.list}>
          {insights.length > 0 || hrvWithheldSince ? (
            <Card variant="flat" padding="none" testID="insights-surface">
              {todayRows(
                <TodayRows
                  recentPrCounts={recentPrCounts}
                  recentRecordDays={recentRecordDays}
                  followed
                />
              )}
              {hrvWithheldSince ? (
                <>
                  <View style={styles.staleRow} testID="insights-stale-row">
                    <Txt role="caption" tone="secondary" testID="insights-stale-wellness">
                      {t('insights.wellnessFromLastSync', {
                        date: formatRelativeDate(hrvWithheldSince),
                      })}
                    </Txt>
                  </View>
                  {insights.length > 0 ? <RowDivider inset="edge" /> : null}
                </>
              ) : null}
              {insights.length > 0 ? (
                <View testID="insights-card-list">
                  <RowGroup>
                    {insights.map((insight) => (
                      <InsightListCard
                        key={insight.id}
                        insight={insight}
                        onPress={handleInsightPress}
                      />
                    ))}
                  </RowGroup>
                </View>
              ) : null}
            </Card>
          ) : (
            <>
              {todayRows(
                <TodayRows
                  recentPrCounts={recentPrCounts}
                  recentRecordDays={recentRecordDays}
                  surface
                />
              )}
              {failed && onRetry ? (
                <View testID="insights-failed">
                  <ErrorState
                    error={undefined}
                    fallbackKey="insights.couldNotBuild"
                    onRetry={onRetry}
                  />
                </View>
              ) : libraryEmpty ? (
                <EmptyLibraryState variant="compact" testID="insights-empty" />
              ) : (
                <EmptyState
                  variant="compact"
                  testID="insights-empty"
                  icon="lightbulb-outline"
                  title={
                    emptyState.kind === 'hidden'
                      ? t('insights.allHidden')
                      : t('insights.noInsights')
                  }
                  description={
                    emptyState.kind === 'hidden'
                      ? t('insights.allHiddenHint')
                      : t('insights.noInsightsHint')
                  }
                />
              )}
            </>
          )}
          {hiddenCount > 0
            ? editButton(t('layout.hiddenEdit', { count: hiddenCount }), 'insights-layout-hidden')
            : null}
          {routesNotice}
        </View>
      </ScrollView>
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    paddingTop: spacing.sm,
    marginBottom: spacing.xs,
  },
  list: {
    paddingTop: spacing.sm,
    paddingHorizontal: spacing.md,
    gap: spacing.xxs,
  },
  staleRow: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
});
