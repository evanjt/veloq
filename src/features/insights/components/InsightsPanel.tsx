import React, { useState, useCallback, useEffect, useRef } from 'react';
import { ScrollView, StyleSheet, View, type ScrollViewInstance } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { useTheme } from '@/shared/app';
import { useSheetOpener } from '@/shared/app/sheetRequest';
import { TodayRows } from '@/features/routes';
import { InsightListCard } from './InsightListCard';
import { InsightDebugPanel } from './InsightDebugPanel';
import { EmptyState, ErrorState, useScrollEndInset, PressTarget } from '@/shared/ui';
import { Card } from '@/shared/ui/Card';
import { ScreenRefreshControl } from '@/shared/ui/ScreenRefreshControl';
import { formatRelativeDate } from '@/shared/format/format';
import { colors, darkColors, spacing, layout, typography } from '@/theme';
import type { Insight, TodayForm } from '@/types';
import { CONFIRM_HOLD_MS } from '@/shared/ui/holdDurations';
import { useScrollToTopOnReselect } from '@/shared/ui/tabReselect';

interface InsightsPanelProps {
  insights: Insight[];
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
  /** The newest form reading from the same bundle, null when there is no wellness */
  form?: TodayForm | null | undefined;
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
}

export const InsightsPanel = React.memo(function InsightsPanel({
  insights,
  failed,
  onRetry,
  hrvWithheldSince,
  form = null,
  initialInsightId,
  onInsightOpened,
  onRefresh,
  refreshing = false,
  routesNotice,
}: InsightsPanelProps) {
  const { isDark } = useTheme();
  const scrollEndInset = useScrollEndInset();
  const scrollRef = useRef<ScrollViewInstance>(null);
  useScrollToTopOnReselect('/insights', scrollRef);
  const { t } = useTranslation();
  const [debugOpen, setDebugOpen] = useState(false);
  const openSheet = useSheetOpener();
  const handleInsightPress = useCallback(
    (insight: Insight) => {
      void openSheet<Insight, never>('sheets/insight', insight);
    },
    [openSheet]
  );
  const handleLongPress = useCallback(() => {
    if (__DEV__) setDebugOpen(true);
  }, []);

  // Open the deep-linked insight once it appears in the list.
  useEffect(() => {
    if (!initialInsightId) return;
    const match = insights.find((i) => i.id === initialInsightId);
    if (match) {
      handleInsightPress(match);
      onInsightOpened?.();
    }
  }, [initialInsightId, insights, onInsightOpened, handleInsightPress]);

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
          {__DEV__ ? (
            <PressTarget
              accessibilityRole="button"
              accessibilityLabel={t('insights.title')}
              onLongPress={handleLongPress}
              delayLongPress={CONFIRM_HOLD_MS}
            >
              <TodayRows form={form} />
            </PressTarget>
          ) : (
            <TodayRows form={form} />
          )}
          {hrvWithheldSince ? (
            <Card variant="raised" padding="sm" testID="insights-stale-row">
              <Text
                style={[styles.staleWellness, isDark && styles.secondaryDark]}
                testID="insights-stale-wellness"
              >
                {t('insights.wellnessFromLastSync', {
                  date: formatRelativeDate(hrvWithheldSince),
                })}
              </Text>
            </Card>
          ) : null}
          {insights.length > 0 ? (
            <View style={styles.cardList} testID="insights-card-list">
              {insights.map((insight) => (
                <InsightListCard key={insight.id} insight={insight} onPress={handleInsightPress} />
              ))}
            </View>
          ) : failed && onRetry ? (
            <View testID="insights-failed">
              <ErrorState
                error={undefined}
                fallbackKey="insights.couldNotBuild"
                onRetry={onRetry}
              />
            </View>
          ) : (
            <EmptyState
              variant="compact"
              testID="insights-empty"
              icon="lightbulb-outline"
              title={t('insights.noInsights')}
              description={t('insights.noInsightsHint')}
            />
          )}
          {routesNotice}
        </View>
      </ScrollView>
      <InsightDebugPanel visible={debugOpen} onClose={() => setDebugOpen(false)} />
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
  cardList: {
    gap: spacing.xxs,
  },
  secondaryDark: {
    color: darkColors.textSecondary,
  },
  staleWellness: {
    ...typography.caption,
    color: colors.textSecondary,
  },
});
