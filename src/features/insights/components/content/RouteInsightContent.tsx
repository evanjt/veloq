import React, { useMemo } from 'react';
import { View, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useTheme } from '@/shared/app';
import { navigateTo } from '@/shared/app/navigation';
import { SportIcon } from '@/shared/activity/SportIcon';
import { formatDuration, formatEpochDayUtc } from '@/shared/format/format';
import { Sparkline, type SparklinePoint } from '@/shared/charts';
import { colors, darkColors, iconSize, spacing, typography } from '@/theme';
import type { Insight, SupportingRoute } from '@/types';
import { SheetContext } from './SheetContext';
import { InsightHistoryChart } from '../InsightHistoryChart';
import { composeAccessibilityLabel, GoldTrophy, Row, Stack, Txt } from '@/shared/ui';
import { Icon } from '@/shared/ui/Icon';
import type { TFunc } from '../../types';
import { sectionWithSport } from '../../lib/cardSport';
import { HISTORY_MIN_POINTS } from '../../lib/sparkline';
import { rowTrendColor, rowTrendIcon } from '../../lib/rowTrend';
import { NameText } from '@/shared/ui/NameText';

const STRIP_WIDTH = 96;
const STRIP_HEIGHT = 28;

const RouteRow = React.memo(function RouteRow({ route }: { route: SupportingRoute }) {
  const { isDark } = useTheme();
  const { t } = useTranslation();
  const points = useMemo<SparklinePoint[]>(
    () =>
      (route.recentEfforts ?? []).map((p) => ({
        label: formatEpochDayUtc(p.date),
        key: String(p.date),
        value: p.value,
        date: p.date,
      })),
    [route.recentEfforts]
  );
  const efforts = points.map((p) => p.value);
  const trendColor = rowTrendColor(route.trend, isDark);
  const label = sectionWithSport(route.routeName, route.sportType, t as unknown as TFunc);
  // The line draws the efforts in the series colour and spans their own range,
  // so the row prints and speaks that range; the verdict stays on the glyph.
  const range =
    efforts.length >= 3
      ? `${formatDuration(Math.min(...efforts))}-${formatDuration(Math.max(...efforts))}`
      : null;

  return (
    <Row
      testID={`route-insight-row-${route.rowKey}`}
      behaviour="navigate"
      onPress={() => navigateTo(route.navigationTarget)}
      accessibilityLabel={composeAccessibilityLabel(label, range)}
    >
      <View style={styles.rowMain}>
        <Stack row>
          <SportIcon
            type={route.sportType}
            size={iconSize.sm}
            color={isDark ? darkColors.textSecondary : colors.textSecondary}
            style={styles.sportIcon}
          />
          <NameText style={[styles.name, isDark && styles.nameDark]}>{label}</NameText>
          {route.isRecentRecord ? (
            <GoldTrophy
              testID={`route-insight-record-${route.rowKey}`}
              size={iconSize.sm}
              shine={false}
              label={t('a11y.personalRecord')}
            />
          ) : null}
        </Stack>
        <Txt role="caption" tone="secondary">
          {[
            route.direction === 'forward' ? t('insights.route.direction.forward') : null,
            route.direction === 'reverse' ? t('insights.route.direction.reverse') : null,
            route.isRecentRecord ? t('insights.recentPersonalRecord') : null,
            route.trend > 0 ? t('insights.route.trendFaster') : null,
            route.trend < 0 ? t('insights.route.trendSlower') : null,
            t('routes.activitiesCount', { count: route.attemptCount }),
          ]
            .filter(Boolean)
            .join(' · ')}
        </Txt>
      </View>
      {efforts.length >= HISTORY_MIN_POINTS && range ? (
        // A time is better lower, so the fastest effort sits at the top, as the
        // section timelines draw times.
        <Sparkline
          testID={`route-insight-sparkline-${route.rowKey}`}
          name={t('insights.data.recentEfforts')}
          points={points}
          format={formatDuration}
          width={STRIP_WIDTH}
          height={STRIP_HEIGHT}
          color={isDark ? darkColors.chartSeries : colors.chartSeries}
          summary={range}
          showRange
          invert
        />
      ) : null}
      <Stack row gap="xs">
        <Txt role="bodyCompactBold">{formatDuration(route.bestTime)}</Txt>
        {route.trend !== 0 ? (
          <Icon name={rowTrendIcon(route.trend)} size={iconSize.sm} color={trendColor} />
        ) : null}
      </Stack>
    </Row>
  );
});

interface RouteInsightContentProps {
  insight: Insight;
}

/**
 * Every route the card carries, one row per route, sport and direction. A
 * single route's card carries its recent efforts as a history, which opens the
 * sheet on the same labelled chart as every other card's.
 */
export const RouteInsightContent = React.memo(function RouteInsightContent({
  insight,
}: RouteInsightContentProps) {
  const { t } = useTranslation();
  const routes = insight.supportingData?.routes;
  if (!routes || routes.length === 0) return null;

  return (
    <View style={styles.container}>
      <InsightHistoryChart history={insight.supportingData?.history} category={insight.category} />
      <SheetContext meta={t('insights.route.sheetMeta')} />
      {routes.map((route) => (
        <RouteRow key={route.rowKey} route={route} />
      ))}
    </View>
  );
});

const styles = StyleSheet.create({
  container: { gap: spacing.xs },
  rowMain: { flex: 1, gap: spacing.xxs },
  sportIcon: { marginRight: spacing.xs },
  name: {
    ...typography.bodySmallBold,
    flexShrink: 1,
    marginRight: spacing.xs,
    color: colors.textPrimary,
  },
  nameDark: { color: darkColors.textPrimary },
});
