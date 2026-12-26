import React, { useCallback, useMemo, useReducer } from 'react';
import { View, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { fitness, FfiPlanTarget, type FfiPlannedEvent } from 'veloqrs';
import { useTranslation } from 'react-i18next';
import { useTheme } from '@/shared/app';
import { useTodayWorkout } from '@/features/home';
import { lineName, useWeekPlanActions, weekOf } from '@/features/fitness';
import { queryClient } from '@/shared/query/QueryProvider';
import { queryKeys } from '@/shared/query/queryKeys';
import { formatLocalDate } from '@/shared/time/localDay';
import { formatDuration, formatLoad } from '@/shared/format/format';
import { SportIcon } from '@/shared/activity/SportIcon';
import { WorkoutStepBar } from '@/shared/ui/WorkoutStepBar';
import { colors, darkColors, iconSize, spacing, typography, stroke } from '@/theme';
import { PressTarget, Row, Txt } from '@/shared/ui';
import { navigateTo } from '@/shared/app/navigation';
import { Card } from '@/shared/ui/Card';
import { RowDivider } from '@/shared/ui/RowGroup';

interface TodayRowsProps {
  /** More rows follow on the same surface, so the last row here is closed by a hairline. */
  followed?: boolean;
  /** Nothing shares the surface, so the rows draw their own card, and none when they draw nothing. */
  surface?: boolean;
  /**
   * Sections holding a record set this week, by sport, as the engine counts
   * them. Absent draws no count row.
   */
  recentPrCounts?: Readonly<Record<string, number>> | undefined;
  /** The days those records are counted over, named on the count row. */
  recentRecordDays?: number | undefined;
}

/**
 * The day's rows at the head of the Insights list: the planned workout with its
 * section highlights, then the athlete's own plan lines. Each is one row of its
 * own, and a day with neither draws nothing. Form is not repeated here: the
 * Fitness page and the Feed show it.
 */
export const TodayRows = React.memo(function TodayRows({
  followed = false,
  surface = false,
  recentPrCounts,
  recentRecordDays,
}: TodayRowsProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const { todayWorkout, tomorrowWorkout, todayLines = [], isLoading } = useTodayWorkout();

  const today = formatLocalDate(new Date());
  const monday = weekOf(today).monday;
  const [version, bump] = useReducer((n: number) => n + 1, 0);
  const refresh = useCallback(() => {
    bump();
    void queryClient.invalidateQueries({ queryKey: queryKeys.calendar.eventsAll });
    void queryClient.invalidateQueries({ queryKey: queryKeys.calendar.todayPlanLinesAll });
  }, []);
  // Read when a row is pressed, so a day sheet shows the plan as it stands then.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- A write bumps the version to read again.
  const view = useMemo(() => fitness.getWeekPlanScreen(monday), [monday, version]);
  const { openDay } = useWeekPlanActions({
    monday,
    today,
    usualSport: view?.usualSport,
    hasIntervals: view?.hasIntervals,
    hasGarmin: view?.hasGarmin,
    exchangeOn: view?.exchangeOn,
    refresh,
  });
  const openDayOf = useCallback(
    (day: string) => {
      const slot = fitness.getWeekPlanScreen(monday)?.slots.find((s) => s.day === day);
      void openDay(day, slot?.entries ?? [], slot?.otherActivities ?? []);
    },
    [monday, openDay]
  );

  const sportType = todayWorkout?.sport ?? tomorrowWorkout?.sport;
  const prCount = (sportType ? recentPrCounts?.[sportType] : undefined) ?? 0;

  if (isLoading) return null;
  if (!todayWorkout && !tomorrowWorkout && todayLines.length === 0) return null;

  const isTomorrow = !todayWorkout && !!tomorrowWorkout;
  const workout = todayWorkout ?? tomorrowWorkout;

  const rows = (
    <>
      {workout ? (
        <PressTarget
          style={styles.row}
          testID="insights-workout-row"
          accessibilityRole="button"
          accessibilityLabel={workout.name}
          onPress={() => openDayOf(workout.day)}
        >
          <WorkoutCard workout={workout} isTomorrow={isTomorrow} isDark={isDark} />
          {!isTomorrow ? (
            <Txt role="caption" tone="secondary" testID="insights-workout-owner">
              {t('weekPlan.source')}
            </Txt>
          ) : null}
          {!isTomorrow && prCount > 0 && (
            <SectionPrRow
              count={prCount}
              sport={sportType}
              days={recentRecordDays}
              isDark={isDark}
            />
          )}
        </PressTarget>
      ) : null}
      {todayLines.map((line) => (
        <PressTarget
          key={line.id}
          style={styles.row}
          testID={`insights-plan-line-${line.id}`}
          accessibilityRole="button"
          accessibilityLabel={lineName(line, t)}
          onPress={() => openDayOf(line.day ?? today)}
        >
          <Txt role="bodyBold">
            <SportIcon
              type={line.sport}
              size={iconSize.md}
              color={isDark ? darkColors.textPrimary : colors.textPrimary}
            />{' '}
            {lineName(line, t)}
          </Txt>
          <Txt role="caption" tone="secondary">
            {t('weekPlan.own')}
          </Txt>
        </PressTarget>
      ))}
    </>
  );

  if (surface) {
    return (
      <Card variant="flat" padding="none">
        {rows}
      </Card>
    );
  }
  return (
    <>
      {rows}
      {followed ? <RowDivider inset="edge" /> : null}
    </>
  );
});

/** Planned workout summary card */
const WorkoutCard = React.memo(function WorkoutCard({
  workout,
  isTomorrow,
  isDark,
}: {
  workout: FfiPlannedEvent;
  isTomorrow: boolean;
  isDark: boolean;
}) {
  const { t } = useTranslation();
  const targetLabel =
    workout.target === FfiPlanTarget.Power
      ? t('routes.targetPower')
      : workout.target === FfiPlanTarget.HeartRate
        ? t('routes.targetHr')
        : workout.target === FfiPlanTarget.Pace
          ? t('routes.targetPace')
          : '';

  return (
    <View style={styles.workoutCard}>
      {isTomorrow ? (
        <Txt role="caption" tone="secondary" testID="insights-workout-tomorrow">
          {t('routeIntelligence.tomorrow', 'Tomorrow')}
        </Txt>
      ) : null}
      <Txt role="bodyBold">
        <SportIcon
          type={workout.sport}
          size={iconSize.md}
          color={isDark ? darkColors.textPrimary : colors.textPrimary}
        />{' '}
        {workout.name}
      </Txt>
      <Text style={[styles.workoutMeta, isDark && styles.textSecondary]}>
        {formatDuration(workout.movingTime ?? Number.NaN)}
        {workout.trainingLoad != null &&
          ` \u00B7 ${t('metrics.trainingLoad')} ${formatLoad(workout.trainingLoad)}`}
        {targetLabel ? ` \u00B7 ${targetLabel}` : null}
      </Text>
      <WorkoutStepBar blocks={workout.bar} />
    </View>
  );
});

/**
 * One row counting the sport's sections with a recent record, opening the
 * Sections list narrowed to that sport and those records.
 */
const SectionPrRow = React.memo(function SectionPrRow({
  count,
  sport,
  days,
  isDark,
}: {
  count: number;
  sport: string | undefined;
  days: number | undefined;
  isDark: boolean;
}) {
  const { t } = useTranslation();
  const label = t('todayBanner.prCountInDays', {
    count,
    days: days ?? 0,
    defaultValue: '{{count}} section PRs in the last {{days}} days',
  });
  const link = new URLSearchParams({ tab: 'sections', recentRecords: '1' });
  if (sport) link.set('sectionSport', sport);

  return (
    <View style={[styles.sectionsContainer, isDark && styles.sectionsContainerDark]}>
      <Row
        behaviour="navigate"
        inset="none"
        icon="trophy-outline"
        testID="insights-section-pr-row"
        onPress={() => navigateTo(`/insights?${link.toString()}`)}
        accessibilityLabel={label}
      >
        <Text style={[styles.prSummaryText, isDark && styles.prGoldDark]}>{label}</Text>
      </Row>
    </View>
  );
});

const styles = StyleSheet.create({
  row: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  textSecondary: {
    color: darkColors.textSecondary,
  },
  workoutCard: {
    marginBottom: spacing.xs,
  },
  workoutMeta: {
    ...typography.bodyCompact,
    color: colors.textSecondary,
    marginTop: spacing.xxs,
  },
  sectionsContainer: {
    marginTop: spacing.sm,
    borderTopWidth: stroke.hairline,
    borderTopColor: colors.border,
    paddingTop: spacing.sm,
  },
  sectionsContainerDark: {
    borderTopColor: darkColors.border,
  },
  prSummaryText: {
    flex: 1,
    ...typography.captionBold,
    color: colors.achievementText,
    fontVariant: ['tabular-nums'],
  },
  prGoldDark: {
    color: darkColors.achievementText,
  },
});
